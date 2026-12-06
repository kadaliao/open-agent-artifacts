//! 作品的 db 能力（docs/m2-contract.md §1）：一个个集合，每行是一个 JSON 对象，有归属（谁建的）和修订号。
//! 和共享状态的区别是有规则：声明里每个集合写 `read` / `write`（all / own / editors / none），
//! 网页会话按规则检查；agent 不受规则限制（read 范围的 agent 只能读）。
//!
//! 查询：`where` 是字段 → 值的等值匹配（`$by: "me"` 是自己建的），`order` 是字段名（`-` 倒序），
//! 按 created_at / updated_at 排时在库里翻页，按数据字段排时在内存里排（一个作品的数据最多 64 MB）。
//! 游标是不透明的字符串（base64 的 JSON），只跟同样的 where / order 一起用。
use crate::artifacts::{declared, not_declared};
use crate::comments::AuthorRef;
use crate::events::{Audience, Event};
use crate::model::*;
use crate::{Core, Error, Result};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::cmp::Ordering;
use std::collections::HashMap;

/// 一次最多给几行。
pub const MAX_LIMIT: i64 = 500;
/// 不给 limit 时给几行。
pub const DEFAULT_LIMIT: i64 = 100;
/// 声明里最多几个集合（和存储的限额一样）。
const MAX_DECLARED: usize = 50;
/// 从库里一批扫几行（带 where 时一批批往下扫，凑够一页为止）。
const SCAN_BATCH: i64 = 500;

/// 集合的读 / 写规则。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Rule {
    /// 能看作品的人都行
    All,
    /// 读：只读自己建的（对作品有编辑权限的人能读全部）；写：只能新建，以及改、删自己建的
    Own,
    /// 对作品有编辑权限的人（工作区里 editor 起）
    Editors,
    /// 只有 agent
    None,
}

impl Rule {
    fn parse(s: &str) -> Option<Rule> {
        match s {
            "all" => Some(Rule::All),
            "own" => Some(Rule::Own),
            "editors" => Some(Rule::Editors),
            "none" => Some(Rule::None),
            _ => None,
        }
    }
}

/// 声明里一个集合的规则。没写的默认读 all、写 editors（保守：不写明就不让普通访客改）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rules {
    pub read: Rule,
    pub write: Rule,
}

/// 集合名、行 id：1–64 个字符，`[A-Za-z0-9_-]`。
fn valid_name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

pub fn check_collection(name: &str) -> Result<()> {
    if valid_name(name) {
        Ok(())
    } else {
        Err(Error::BadRequest(format!(
            "集合名「{name}」不对：要 1–64 个字符，只能是字母、数字、_、-"
        )))
    }
}

pub fn check_row_id(id: &str) -> Result<()> {
    if valid_name(id) {
        Ok(())
    } else {
        Err(Error::BadRequest(format!(
            "行 id「{id}」不对：要 1–64 个字符，只能是字母、数字、_、-"
        )))
    }
}

/// 整理 `db` 的声明：`{ collections: { 名字: { read, write } } }`，规则补全成两个都有。
pub(crate) fn normalize_db(v: &Value) -> Result<Value> {
    let empty = Map::new();
    let cols = match v.get("collections") {
        None | Some(Value::Null) => &empty,
        Some(Value::Object(m)) => m,
        Some(_) => {
            return Err(Error::BadRequest(
                "db.collections 要是对象，如 {\"signups\": {\"read\": \"all\", \"write\": \"own\"}}"
                    .into(),
            ));
        }
    };
    if cols.len() > MAX_DECLARED {
        return Err(Error::BadRequest(format!(
            "db 最多声明 {MAX_DECLARED} 个集合"
        )));
    }
    let mut out = Map::new();
    for (name, r) in cols {
        check_collection(name)?;
        let rule = |k: &str, default: &str| -> Result<String> {
            match r.get(k) {
                None | Some(Value::Null) => Ok(default.into()),
                Some(Value::String(s)) if Rule::parse(s).is_some() => Ok(s.clone()),
                Some(x) => Err(Error::BadRequest(format!(
                    "集合 {name} 的 {k} 规则不认识：{x}（能用 all、own、editors、none）"
                ))),
            }
        };
        if !(r.is_object() || r.is_null() || r == &Value::Bool(true)) {
            return Err(Error::BadRequest(format!(
                "集合 {name} 的规则要是对象，如 {{\"read\": \"all\", \"write\": \"own\"}}"
            )));
        }
        out.insert(
            name.clone(),
            json!({ "read": rule("read", "all")?, "write": rule("write", "editors")? }),
        );
    }
    Ok(json!({ "collections": out }))
}

/// 声明里这个集合的规则（没声明 db 或没列出这个集合是 None）。
pub fn collection_rules(caps: &Value, name: &str) -> Option<Rules> {
    if !declared(caps, "db") {
        return None;
    }
    let r = caps.get("db")?.get("collections")?.get(name)?;
    let get = |k: &str, d: Rule| {
        r.get(k)
            .and_then(Value::as_str)
            .map_or(Some(d), Rule::parse)
    };
    Some(Rules {
        read: get("read", Rule::All)?,
        write: get("write", Rule::Editors)?,
    })
}

// ---- 输出 ----

/// 一行（给页面、agent 的样子）。
#[derive(Serialize, Clone, Debug, utoipa::ToSchema)]
pub struct RowView {
    pub id: String,
    pub collection: String,
    /// 这一行的数据（JSON 对象）
    #[schema(value_type = Object)]
    pub data: Value,
    /// 修订号：新建是 1，每次写 +1
    pub rev: i64,
    pub created_at: i64,
    /// 建这行的人（公开访客看到的是 null）
    pub created_by: Option<AuthorRef>,
    pub updated_at: i64,
    pub updated_by: Option<AuthorRef>,
}

/// 一页行。
#[derive(Serialize, Clone, Debug, utoipa::ToSchema)]
pub struct RowList {
    pub rows: Vec<RowView>,
    /// 还有下一页时给下一页的游标
    pub cursor: Option<String>,
}

/// 查询参数（接口里的 query string、MCP 的参数）。
#[derive(Clone, Debug, Default)]
pub struct RowQuery {
    /// 字段 → 值，等值匹配；`{"$by": "me"}` 是自己建的
    pub filter: Option<Value>,
    /// 字段名，`-` 开头倒序；`created_at` / `updated_at` 是行的时间。默认按建的先后
    pub order: Option<String>,
    pub limit: Option<i64>,
    pub cursor: Option<String>,
}

// ---- 访问 ----

/// 谁在读写：agent 不受规则限制；人（网页会话）按集合的规则；公开访客只能读 `read: all` 的集合。
#[derive(Clone, Copy, Debug)]
enum Access<'a> {
    Agent,
    Member {
        rules: Rules,
        /// 对作品有编辑权限（工作区角色能写）
        editor: bool,
        me: &'a str,
    },
    Public,
}

fn forbidden(msg: &str) -> Error {
    Error::Forbidden(msg.into())
}

impl Access<'_> {
    /// 读整个集合时只能看谁建的（Some = 只看这个人的）。读不了报 403。
    fn read_scope(&self) -> Result<Option<String>> {
        match *self {
            Access::Agent | Access::Public => Ok(None),
            Access::Member { rules, editor, me } => match rules.read {
                Rule::All => Ok(None),
                Rule::Own if editor => Ok(None),
                Rule::Own => Ok(Some(me.to_string())),
                Rule::Editors if editor => Ok(None),
                Rule::Editors => Err(forbidden("这个集合只有对作品有编辑权限的人能读")),
                Rule::None => Err(forbidden("这个集合只有 agent 能读")),
            },
        }
    }

    fn can_read_row(&self, r: &RecordRow) -> bool {
        match self.read_scope() {
            Ok(None) => true,
            Ok(Some(me)) => r.created_by.as_deref() == Some(me.as_str()),
            Err(_) => false,
        }
    }

    /// 写：`owner` 是现有那一行的建者（新建时 None）。
    fn check_write(&self, existing: Option<&RecordRow>) -> Result<()> {
        match *self {
            Access::Agent => Ok(()),
            Access::Public => Err(forbidden("公开链接只能看")),
            Access::Member { rules, editor, me } => match rules.write {
                Rule::All => Ok(()),
                Rule::Own => match existing {
                    None => Ok(()),
                    Some(r) if r.created_by.as_deref() == Some(me) => Ok(()),
                    Some(_) => Err(forbidden("这个集合只能改、删自己建的行")),
                },
                Rule::Editors if editor => Ok(()),
                Rule::Editors => Err(forbidden("这个集合只有对作品有编辑权限的人能写")),
                Rule::None => Err(forbidden("这个集合只有 agent 能写")),
            },
        }
    }
}

// ---- 查询 ----

enum Order {
    /// 按行的时间（库里排、库里翻页）
    Time { updated: bool, desc: bool },
    /// 按数据里的一个字段（内存里排）
    Field { name: String, desc: bool },
}

fn parse_order(o: Option<&str>) -> Result<Order> {
    let o = o.map(str::trim).unwrap_or("");
    let (desc, name) = match o.strip_prefix('-') {
        Some(n) => (true, n),
        None => (false, o),
    };
    Ok(match name {
        "" if desc => return Err(Error::BadRequest("order 不能只有 -".into())),
        "" | "created_at" => Order::Time {
            updated: false,
            desc,
        },
        "updated_at" => Order::Time {
            updated: true,
            desc,
        },
        n => Order::Field {
            name: n.to_string(),
            desc,
        },
    })
}

/// where 拆成：只要谁建的（`$by: "me"`）、字段等值条件。
struct Filter {
    by_me: bool,
    eq: Vec<(String, Value)>,
}

fn parse_filter(v: Option<&Value>) -> Result<Filter> {
    let mut f = Filter {
        by_me: false,
        eq: Vec::new(),
    };
    match v {
        None | Some(Value::Null) => {}
        Some(Value::Object(m)) => {
            for (k, x) in m {
                if k == "$by" {
                    if x != "me" {
                        return Err(Error::BadRequest("where 里 $by 只能是 \"me\"".into()));
                    }
                    f.by_me = true;
                } else if k.starts_with('$') {
                    return Err(Error::BadRequest(format!(
                        "where 里不认识 {k}（只支持字段等值和 $by: \"me\"）"
                    )));
                } else {
                    f.eq.push((k.clone(), x.clone()));
                }
            }
        }
        Some(_) => {
            return Err(Error::BadRequest(
                "where 要是 JSON 对象，如 {\"status\": \"open\"}".into(),
            ));
        }
    }
    Ok(f)
}

/// where 的字段条件对不对得上（没有的字段当 null）。
fn matches(eq: &[(String, Value)], data: &Value) -> bool {
    eq.iter()
        .all(|(k, v)| data.get(k).unwrap_or(&Value::Null) == v)
}

/// JSON 值的先后：null < 布尔 < 数字 < 字符串 < 数组 < 对象；同类比值（数组、对象比序列化后的文本）。
fn cmp_json(a: &Value, b: &Value) -> Ordering {
    fn rank(v: &Value) -> u8 {
        match v {
            Value::Null => 0,
            Value::Bool(_) => 1,
            Value::Number(_) => 2,
            Value::String(_) => 3,
            Value::Array(_) => 4,
            Value::Object(_) => 5,
        }
    }
    match (a, b) {
        (Value::Bool(x), Value::Bool(y)) => x.cmp(y),
        (Value::Number(x), Value::Number(y)) => x
            .as_f64()
            .unwrap_or(0.0)
            .partial_cmp(&y.as_f64().unwrap_or(0.0))
            .unwrap_or(Ordering::Equal),
        (Value::String(x), Value::String(y)) => x.cmp(y),
        (Value::Array(_), Value::Array(_)) | (Value::Object(_), Value::Object(_)) => {
            a.to_string().cmp(&b.to_string())
        }
        _ => rank(a).cmp(&rank(b)),
    }
}

/// 游标：按时间排是 `["t", 时间, id]`，按字段排是 `["f", 值, created_at, id]`。
fn encode_cursor(v: Value) -> String {
    URL_SAFE_NO_PAD.encode(v.to_string())
}

fn decode_cursor(s: &str) -> Result<Value> {
    URL_SAFE_NO_PAD
        .decode(s)
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .filter(Value::is_array)
        .ok_or_else(|| Error::BadRequest("cursor 不对（用上一页返回的 cursor）".into()))
}

fn bad_cursor() -> Error {
    Error::BadRequest("cursor 不对（用上一页返回的 cursor）".into())
}

fn data_of(r: &RecordRow) -> Value {
    serde_json::from_str(&r.data).unwrap_or(Value::Null)
}

impl Core {
    /// 作品、调用者对这个集合的权限。网页会话：集合要在声明里（403 `capability_not_declared`，`db:<集合>`）。
    async fn db_access<'a>(
        &self,
        id: &str,
        who: &'a Principal,
        collection: &str,
        write: bool,
    ) -> Result<(Page, ArtifactRow, Access<'a>)> {
        check_collection(collection)?;
        let (page, row, role) = self.artifact_for(id, who, false).await?;
        if write {
            Self::take_part(who, role)?;
        }
        if who.kind == PrincipalKind::Agent {
            return Ok((page, row, Access::Agent));
        }
        let rules = collection_rules(&row.capabilities, collection)
            .ok_or_else(|| not_declared(&format!("db:{collection}")))?;
        Ok((
            page,
            row,
            Access::Member {
                rules,
                editor: role.can_write(),
                me: &who.user_id,
            },
        ))
    }

    /// 公开访客：只能读声明了 `read: all` 的集合。
    fn public_access(row: &ArtifactRow, collection: &str) -> Result<Access<'static>> {
        check_collection(collection)?;
        let rules = collection_rules(&row.capabilities, collection)
            .ok_or_else(|| not_declared(&format!("db:{collection}")))?;
        if rules.read != Rule::All {
            return Err(forbidden("公开链接只能读所有人都能读的集合"));
        }
        Ok(Access::Public)
    }

    async fn row_view(
        &self,
        r: RecordRow,
        public: bool,
        cache: &mut HashMap<String, AuthorRef>,
    ) -> RowView {
        let mut person = async |u: &Option<String>| match u {
            Some(u) if !public => Some(self.author_ref(cache, u).await),
            _ => None,
        };
        let created_by = person(&r.created_by).await;
        let updated_by = person(&r.updated_by).await;
        RowView {
            data: data_of(&r),
            id: r.id,
            collection: r.collection,
            rev: r.rev,
            created_at: r.created_at,
            created_by,
            updated_at: r.updated_at,
            updated_by,
        }
    }

    /// 查一页。`me` 是调用者（公开访客 None）；`scope` 是规则限定的“只看谁建的”。
    async fn query_records(
        &self,
        page_id: &str,
        collection: &str,
        q: &RowQuery,
        me: Option<&str>,
        scope: Option<String>,
    ) -> Result<(Vec<RecordRow>, Option<String>)> {
        let f = parse_filter(q.filter.as_ref())?;
        let order = parse_order(q.order.as_deref())?;
        let limit = q.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);
        // 规则限定和 $by: "me" 合起来：只要一个人的
        let by = match (f.by_me, scope) {
            (true, _) => match me {
                Some(m) => Some(m.to_string()),
                None => return Ok((Vec::new(), None)),
            },
            (false, s) => s,
        };
        let cursor = q.cursor.as_deref().map(decode_cursor).transpose()?;
        match order {
            Order::Time { updated, desc } => {
                let mut after = match &cursor {
                    None => None,
                    Some(c) => match (c[0].as_str(), c[1].as_i64(), c[2].as_str()) {
                        (Some("t"), Some(t), Some(i)) => Some((t, i.to_string())),
                        _ => return Err(bad_cursor()),
                    },
                };
                let time = |r: &RecordRow| if updated { r.updated_at } else { r.created_at };
                let batch = if f.eq.is_empty() {
                    limit + 1
                } else {
                    SCAN_BATCH
                };
                let mut out = Vec::new();
                'scan: loop {
                    let rows = self
                        .storage
                        .artifact_records(
                            page_id,
                            RecordScan {
                                collection: collection.to_string(),
                                by: by.clone(),
                                by_updated: updated,
                                desc,
                                after: after.clone(),
                                limit: batch,
                            },
                        )
                        .await?;
                    let n = rows.len() as i64;
                    for r in rows {
                        after = Some((time(&r), r.id.clone()));
                        if matches(&f.eq, &data_of(&r)) {
                            out.push(r);
                            if out.len() as i64 > limit {
                                break 'scan;
                            }
                        }
                    }
                    if n < batch {
                        break;
                    }
                }
                let next = if out.len() as i64 > limit {
                    out.truncate(limit as usize);
                    out.last()
                        .map(|r| encode_cursor(json!(["t", time(r), r.id])))
                } else {
                    None
                };
                Ok((out, next))
            }
            Order::Field { name, desc } => {
                // 全部扫出来再排（同值按建的先后、id）
                let mut all: Vec<(Value, RecordRow)> = Vec::new();
                let mut after = None;
                loop {
                    let rows = self
                        .storage
                        .artifact_records(
                            page_id,
                            RecordScan {
                                collection: collection.to_string(),
                                by: by.clone(),
                                by_updated: false,
                                desc: false,
                                after: after.clone(),
                                limit: SCAN_BATCH * 4,
                            },
                        )
                        .await?;
                    let n = rows.len() as i64;
                    for r in rows {
                        after = Some((r.created_at, r.id.clone()));
                        let d = data_of(&r);
                        if matches(&f.eq, &d) {
                            let k = d.get(&name).cloned().unwrap_or(Value::Null);
                            all.push((k, r));
                        }
                    }
                    if n < SCAN_BATCH * 4 {
                        break;
                    }
                }
                let key_cmp = |a: (&Value, i64, &str), b: (&Value, i64, &str)| {
                    let o = cmp_json(a.0, b.0)
                        .then(a.1.cmp(&b.1))
                        .then_with(|| a.2.cmp(b.2));
                    if desc { o.reverse() } else { o }
                };
                all.sort_by(|a, b| {
                    key_cmp(
                        (&a.0, a.1.created_at, &a.1.id),
                        (&b.0, b.1.created_at, &b.1.id),
                    )
                });
                let start = match &cursor {
                    None => 0,
                    Some(c) => match (c[0].as_str(), c[2].as_i64(), c[3].as_str()) {
                        (Some("f"), Some(t), Some(i)) => {
                            let ck = (&c[1], t, i);
                            all.partition_point(|(k, r)| {
                                key_cmp((k, r.created_at, &r.id), ck) != Ordering::Greater
                            })
                        }
                        _ => return Err(bad_cursor()),
                    },
                };
                let mut page: Vec<(Value, RecordRow)> = all
                    .into_iter()
                    .skip(start)
                    .take(limit as usize + 1)
                    .collect();
                let next = if page.len() as i64 > limit {
                    page.truncate(limit as usize);
                    page.last()
                        .map(|(k, r)| encode_cursor(json!(["f", k, r.created_at, r.id])))
                } else {
                    None
                };
                Ok((page.into_iter().map(|(_, r)| r).collect(), next))
            }
        }
    }

    /// 读一页行。规则是 `own` 时没有编辑权限的人只看到自己建的。
    pub async fn db_list(
        &self,
        id: &str,
        who: &Principal,
        collection: &str,
        q: &RowQuery,
    ) -> Result<RowList> {
        let (_, _, acc) = self.db_access(id, who, collection, false).await?;
        let scope = acc.read_scope()?;
        let (rows, cursor) = self
            .query_records(id, collection, q, Some(&who.user_id), scope)
            .await?;
        let mut cache = HashMap::new();
        let mut out = Vec::with_capacity(rows.len());
        for r in rows {
            out.push(self.row_view(r, false, &mut cache).await);
        }
        Ok(RowList { rows: out, cursor })
    }

    pub async fn db_get(
        &self,
        id: &str,
        who: &Principal,
        collection: &str,
        row_id: &str,
    ) -> Result<RowView> {
        let (_, _, acc) = self.db_access(id, who, collection, false).await?;
        acc.read_scope()?;
        let r = self.record(id, collection, row_id).await?;
        if !acc.can_read_row(&r) {
            return Err(forbidden("这个集合只能读自己建的行"));
        }
        Ok(self.row_view(r, false, &mut HashMap::new()).await)
    }

    async fn record(&self, id: &str, collection: &str, row_id: &str) -> Result<RecordRow> {
        check_row_id(row_id)?;
        self.storage
            .artifact_record(id, collection, row_id)
            .await?
            .ok_or_else(|| Error::NotFound(format!("集合 {collection} 里没有行 {row_id}")))
    }

    /// 新建一行（id 不给就生成）。id 已经有了：409 `row_exists`（`current` 是现有那一行，读不到时 null）。
    pub async fn db_insert(
        &self,
        id: &str,
        who: &Principal,
        collection: &str,
        data: Value,
        row_id: Option<String>,
    ) -> Result<RowView> {
        let (page, row, acc) = self.db_access(id, who, collection, true).await?;
        acc.check_write(None)?;
        let row_id = match row_id.filter(|r| !r.is_empty()) {
            Some(r) => {
                check_row_id(&r)?;
                r
            }
            None => crate::ids::new_id(),
        };
        match self
            .write_record(
                &page,
                &row,
                acc,
                who,
                collection,
                row_id.clone(),
                data,
                Some(0),
            )
            .await
        {
            Err(Error::Coded {
                code: "rev_conflict",
                extra,
                ..
            }) => Err(Error::coded(
                409,
                "row_exists",
                format!("集合 {collection} 里已经有行 {row_id}"),
                extra,
            )),
            r => r,
        }
    }

    /// 浅合并：patch 里的字段盖上去，值是 null 的删掉。没给 if_rev 时以读到的 rev 为准，被别人抢先就重来几次。
    #[allow(clippy::too_many_arguments)]
    pub async fn db_update(
        &self,
        id: &str,
        who: &Principal,
        collection: &str,
        row_id: &str,
        patch: Value,
        if_rev: Option<i64>,
    ) -> Result<RowView> {
        let (page, row, acc) = self.db_access(id, who, collection, true).await?;
        let Value::Object(patch) = patch else {
            return Err(Error::BadRequest("data 要是 JSON 对象".into()));
        };
        let mut tries = 0;
        loop {
            let cur = self.record(id, collection, row_id).await?;
            acc.check_write(Some(&cur))?;
            if let Some(want) = if_rev
                && want != cur.rev
            {
                return Err(self.row_conflict(acc, collection, row_id, Some(cur)).await);
            }
            let mut data = match data_of(&cur) {
                Value::Object(m) => m,
                _ => Map::new(),
            };
            for (k, v) in &patch {
                if v.is_null() {
                    data.remove(k);
                } else {
                    data.insert(k.clone(), v.clone());
                }
            }
            match self
                .write_record(
                    &page,
                    &row,
                    acc,
                    who,
                    collection,
                    row_id.to_string(),
                    Value::Object(data),
                    Some(cur.rev),
                )
                .await
            {
                Err(Error::Coded {
                    code: "rev_conflict",
                    ..
                }) if if_rev.is_none() && tries < 3 => tries += 1,
                r => return r,
            }
        }
    }

    /// 整行替换；行不存在就建（if_rev 给 0 表示必须是新建）。
    #[allow(clippy::too_many_arguments)]
    pub async fn db_replace(
        &self,
        id: &str,
        who: &Principal,
        collection: &str,
        row_id: &str,
        data: Value,
        if_rev: Option<i64>,
    ) -> Result<RowView> {
        let (page, row, acc) = self.db_access(id, who, collection, true).await?;
        check_row_id(row_id)?;
        let cur = self.storage.artifact_record(id, collection, row_id).await?;
        acc.check_write(cur.as_ref())?;
        // 没给 if_rev：以刚读到的为准（中间被人改了就报冲突，免得越过规则覆盖别人新建的行）
        let want = if_rev.unwrap_or(cur.as_ref().map_or(0, |r| r.rev));
        self.write_record(
            &page,
            &row,
            acc,
            who,
            collection,
            row_id.to_string(),
            data,
            Some(want),
        )
        .await
    }

    /// 删一行（本来就没有也算成功）。
    pub async fn db_delete(
        &self,
        id: &str,
        who: &Principal,
        collection: &str,
        row_id: &str,
        if_rev: Option<i64>,
    ) -> Result<()> {
        let (page, row, acc) = self.db_access(id, who, collection, true).await?;
        check_row_id(row_id)?;
        let Some(cur) = self.storage.artifact_record(id, collection, row_id).await? else {
            return match if_rev {
                Some(r) if r != 0 => Err(self.row_conflict(acc, collection, row_id, None).await),
                _ => Ok(()),
            };
        };
        acc.check_write(Some(&cur))?;
        let want = if_rev.unwrap_or(cur.rev);
        match self
            .storage
            .delete_artifact_record(id, collection, row_id, Some(want))
            .await?
        {
            RecordOutcome::Done(Some(r)) => {
                self.emit_row(&page, &row, &r, true, who, None);
                Ok(())
            }
            RecordOutcome::Done(None) => Ok(()),
            RecordOutcome::Conflict(cur) => {
                Err(self.row_conflict(acc, collection, row_id, cur).await)
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    async fn write_record(
        &self,
        page: &Page,
        row: &ArtifactRow,
        acc: Access<'_>,
        who: &Principal,
        collection: &str,
        row_id: String,
        data: Value,
        if_rev: Option<i64>,
    ) -> Result<RowView> {
        if !data.is_object() {
            return Err(Error::BadRequest("data 要是 JSON 对象".into()));
        }
        let lim = self.artifacts.limits();
        let raw = data.to_string();
        if raw.len() > lim.db_row_max {
            return Err(Error::coded(
                413,
                "too_large",
                format!(
                    "一行的数据太大了（序列化后最多 {} KB）",
                    lim.db_row_max >> 10
                ),
                Value::Null,
            ));
        }
        let out = self
            .storage
            .put_artifact_record(
                &page.id,
                RecordWrite {
                    collection: collection.to_string(),
                    id: row_id.clone(),
                    data: raw,
                    if_rev,
                    by: Some(who.user_id.clone()),
                    limits: RecordLimits {
                        max_rows: lim.db_max_rows,
                        max_bytes: lim.db_max_bytes,
                        max_collections: lim.db_max_collections,
                    },
                },
            )
            .await?;
        match out {
            RecordOutcome::Done(Some(r)) => {
                let v = self.row_view(r.clone(), false, &mut HashMap::new()).await;
                self.emit_row(page, row, &r, false, who, Some(&v));
                Ok(v)
            }
            RecordOutcome::Done(None) => Err(Error::Internal("写行没有结果".into())),
            RecordOutcome::Conflict(cur) => {
                Err(self.row_conflict(acc, collection, &row_id, cur).await)
            }
        }
    }

    /// 409 `rev_conflict`：`current` 是现在那一行（不存在、调用者读不到时 null）。
    async fn row_conflict(
        &self,
        acc: Access<'_>,
        collection: &str,
        row_id: &str,
        cur: Option<RecordRow>,
    ) -> Error {
        let msg = match &cur {
            Some(r) => format!(
                "集合 {collection} 的行 {row_id} 已经被改过（现在是 rev {}）",
                r.rev
            ),
            None => format!("集合 {collection} 的行 {row_id} 现在不存在"),
        };
        let current = match cur {
            Some(r) if acc.can_read_row(&r) => {
                Some(self.row_view(r, false, &mut HashMap::new()).await)
            }
            _ => None,
        };
        Error::coded(409, "rev_conflict", msg, json!({ "current": current }))
    }

    /// `artifact.db` 事件：按集合的读规则只发给能读这一行的人（agent 都发）。
    /// 行的数据序列化后 ≤ 8 KB 时带上整行（`row`），省得订阅的人再取一次。
    fn emit_row(
        &self,
        page: &Page,
        art: &ArtifactRow,
        r: &RecordRow,
        deleted: bool,
        who: &Principal,
        view: Option<&RowView>,
    ) {
        let mut data = json!({
            "page_id": page.id,
            "collection": r.collection,
            "id": r.id,
            "rev": r.rev,
            "by": { "id": who.user_id, "name": who.name, "kind": who.kind },
        });
        if deleted {
            data["deleted"] = json!(true);
        } else if let Some(v) = view
            && r.data.len() <= 8 << 10
        {
            data["row"] = serde_json::to_value(v).unwrap_or(Value::Null);
        }
        self.events.emit(Event {
            workspace_id: page.workspace_id.clone(),
            name: "artifact.db",
            data,
            to: Audience::Rows {
                node: page.id.clone(),
                read: collection_rules(&art.capabilities, &r.collection).map(|x| x.read),
                owner: r.created_by.clone(),
            },
        });
    }

    // ---- 公开分享 ----

    fn public_artifact_row(row: Option<ArtifactRow>, page: &Page) -> Result<ArtifactRow> {
        row.ok_or_else(|| Error::NotFound(format!("作品 {} 不存在", page.id)))
    }

    /// 公开分享里读一页（只有 `read: all` 的集合；不给写的人是谁）。调用方已经验过分享和范围。
    pub async fn public_db_list(
        &self,
        page: &Page,
        collection: &str,
        q: &RowQuery,
    ) -> Result<RowList> {
        let row = Self::public_artifact_row(self.artifact_row(page).await?, page)?;
        Self::public_access(&row, collection)?;
        let (rows, cursor) = self
            .query_records(&page.id, collection, q, None, None)
            .await?;
        let mut cache = HashMap::new();
        let mut out = Vec::with_capacity(rows.len());
        for r in rows {
            out.push(self.row_view(r, true, &mut cache).await);
        }
        Ok(RowList { rows: out, cursor })
    }

    pub async fn public_db_get(
        &self,
        page: &Page,
        collection: &str,
        row_id: &str,
    ) -> Result<RowView> {
        let row = Self::public_artifact_row(self.artifact_row(page).await?, page)?;
        Self::public_access(&row, collection)?;
        let r = self.record(&page.id, collection, row_id).await?;
        Ok(self.row_view(r, true, &mut HashMap::new()).await)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn declaration() {
        let v = normalize_db(&json!({ "collections": {
            "signups": { "read": "all", "write": "own" },
            "config": {}
        }}))
        .unwrap();
        assert_eq!(
            v,
            json!({ "collections": {
                "signups": { "read": "all", "write": "own" },
                "config": { "read": "all", "write": "editors" }
            }})
        );
        assert_eq!(
            normalize_db(&json!({})).unwrap(),
            json!({ "collections": {} })
        );
        assert!(normalize_db(&json!({ "collections": [] })).is_err());
        assert!(normalize_db(&json!({ "collections": { "a": { "read": "everyone" } } })).is_err());
        assert!(normalize_db(&json!({ "collections": { "a b": {} } })).is_err());
        let caps = json!({ "db": v });
        assert_eq!(
            collection_rules(&caps, "signups"),
            Some(Rules {
                read: Rule::All,
                write: Rule::Own
            })
        );
        assert_eq!(collection_rules(&caps, "other"), None);
        assert_eq!(collection_rules(&json!({}), "signups"), None);
    }

    #[test]
    fn names_and_order() {
        assert!(check_collection("sign_ups-2").is_ok());
        assert!(check_collection("").is_err());
        assert!(check_collection(&"a".repeat(65)).is_err());
        assert!(check_row_id("中文").is_err());
        assert!(matches!(
            parse_order(Some("-updated_at")).unwrap(),
            Order::Time {
                updated: true,
                desc: true
            }
        ));
        assert!(matches!(
            parse_order(Some("score")).unwrap(),
            Order::Field { desc: false, .. }
        ));
        assert!(parse_order(Some("-")).is_err());
        assert!(parse_filter(Some(&json!({ "$by": "you" }))).is_err());
        assert!(parse_filter(Some(&json!({ "$or": [] }))).is_err());
        assert!(parse_filter(Some(&json!([1]))).is_err());
        let f = parse_filter(Some(&json!({ "$by": "me", "status": "open" }))).unwrap();
        assert!(f.by_me);
        assert!(matches(&f.eq, &json!({ "status": "open", "x": 1 })));
        assert!(!matches(&f.eq, &json!({ "status": "done" })));
        assert!(matches(&[("gone".into(), Value::Null)], &json!({})));
    }

    #[test]
    fn json_order() {
        let mut v = vec![
            json!("b"),
            json!(2),
            Value::Null,
            json!(true),
            json!("a"),
            json!(10),
            json!([1]),
        ];
        v.sort_by(cmp_json);
        assert_eq!(
            v,
            vec![
                Value::Null,
                json!(true),
                json!(2),
                json!(10),
                json!("a"),
                json!("b"),
                json!([1])
            ]
        );
        let c = encode_cursor(json!(["t", 5, "x"]));
        assert_eq!(decode_cursor(&c).unwrap(), json!(["t", 5, "x"]));
        assert!(decode_cursor("!!").is_err());
    }
}
