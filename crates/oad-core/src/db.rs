//! 数据库：一种页面（kind = database），行也是页面（kind = row，parent 是库，有自己的正文）。
//! 属性存在 db_rows（每格最后写入为准，改动记 db_ops），表结构、视图存在 databases；算值（规范化、公式、筛选排序）交给 oad-db，见 [`crate::dbengine`]。
//! 见 docs/phase4-contract.md。
use crate::dbengine as eng;
use crate::events::Event;
use crate::i18n::Lang;
use crate::model::*;
use crate::{Core, Error, PageDoc, Result};
use oad_db::schema::{PropType, View};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::{BTreeSet, HashMap};

/// 短随机串（属性 key、视图 id）。
pub fn short_id(n: usize) -> String {
    const A: &[u8] = b"abcdefghijklmnopqrstuvwxyz0123456789";
    (0..n)
        .map(|_| A[(rand::random::<u32>() % A.len() as u32) as usize] as char)
        .collect()
}

/// 新库的表结构：只有标题。
pub fn default_schema(lang: Lang) -> Value {
    let name = if lang == Lang::En { "Name" } else { "名称" };
    json!({ "props": [{ "key": short_id(4), "name": name, "type": "title" }], "next_id": 1 })
}

pub fn default_views(lang: Lang) -> Value {
    let name = if lang == Lang::En { "Table" } else { "表格" };
    json!([{ "id": short_id(6), "name": name, "type": "table", "filter": { "op": "and", "items": [] },
             "sorts": [], "hidden": [], "order": [], "widths": {} }])
}

/// 建库（POST /workspaces/{ws}/databases 的正文）。
#[derive(Deserialize, Default, Clone, Debug, utoipa::ToSchema)]
pub struct NewDb {
    pub title: Option<String>,
    pub parent_id: Option<String>,
    /// 放在同级里这个页面后面
    pub after: Option<String>,
    /// 表结构 `{ props: [{ name, type, … }] }`，和 DbSchema 一样，但属性可以不给 key（自动分配），
    /// 选项可以只写名字（`options: ["做", "完"]`）。不给只有标题
    #[schema(value_type = Option<Object>)]
    pub schema: Option<Value>,
    /// 视图（和 DbView 一样，id 可以不给）；不给是一个表格视图
    #[schema(value_type = Option<Vec<Object>>)]
    pub views: Option<Value>,
    /// 默认的列名、视图名、状态选项用哪种语言：服务器按建库的人填，不从正文读
    #[serde(skip)]
    pub lang: Lang,
}

/// 库的信息（GET /databases/{id}）。
#[derive(Serialize, Clone, Debug, utoipa::ToSchema)]
pub struct DbInfo {
    pub page: Page,
    #[schema(value_type = crate::dbdoc::DbSchema)]
    pub schema: Value,
    #[schema(value_type = Vec<crate::dbdoc::DbView>)]
    pub views: Value,
    pub seq: i64,
}

/// 增量（GET /databases/{id}/rows）。
#[derive(Serialize, Clone, Debug, utoipa::ToSchema)]
pub struct RowsDelta {
    pub seq: i64,
    pub rows: Vec<DbRow>,
    pub deleted: Vec<String>,
}

/// 加一行：属性（存的样子或名字）、排在谁后面、正文（Markdown）。
#[derive(Clone, Debug, Default)]
pub struct RowInput {
    pub props: Map<String, Value>,
    pub after: Option<String>,
    pub body: Option<String>,
}

impl Core {
    /// 库的事件（data 里都有 db_id）：只发给能看到这个库的人。
    pub(crate) fn emit_db(&self, workspace_id: &str, name: &'static str, data: Value) {
        let db = data["db_id"].as_str().unwrap_or_default().to_string();
        self.events.emit(Event {
            workspace_id: workspace_id.to_string(),
            name,
            data,
            to: crate::events::Audience::Node(db),
        });
    }

    /// 库页面和权限。
    pub(crate) async fn db_for(
        &self,
        db_id: &str,
        who: &Principal,
        write: bool,
    ) -> Result<(Page, DbMeta)> {
        let (page, _) = self.page_for(db_id, who, write).await?;
        if page.kind != "database" {
            return Err(Error::NotFound(format!("{db_id} 不是数据库")));
        }
        let meta = self
            .storage
            .database(db_id)
            .await?
            .ok_or_else(|| Error::NotFound(format!("数据库 {db_id} 不存在")))?;
        Ok((page, meta))
    }

    /// 建库。schema 不给就只有标题；给了的话检查一遍（第一个必须是标题、key 补全）。
    pub async fn create_database(
        &self,
        workspace_id: &str,
        who: &Principal,
        d: NewDb,
    ) -> Result<DbInfo> {
        let NewDb {
            title,
            parent_id,
            after,
            schema,
            views,
            lang,
        } = d;
        let _tree = self
            .check_place(workspace_id, who, parent_id.as_deref())
            .await?;
        let schema = match schema {
            Some(s) => eng::check_schema(s, lang)?,
            None => default_schema(lang),
        };
        let views = match views {
            Some(v) if v.as_array().is_some_and(|a| !a.is_empty()) => eng::check_views(v, &schema)?,
            _ => default_views(lang),
        };
        let title = title.unwrap_or_default();
        let doc = PageDoc::new(oad_doc::server_client_id());
        doc.set_title(&title);
        let page = self
            .storage
            .create_database(
                NewPage {
                    workspace_id: workspace_id.into(),
                    parent_id,
                    place: after.map(Placement::After).unwrap_or(Placement::Last),
                    title,
                    icon: None,
                    created_by: Some(who.user_id.clone()),
                    initial_state: doc.encode_state(),
                    kind: "database".into(),
                },
                schema.clone(),
                views.clone(),
            )
            .await?;
        self.access.note_page(&page);
        self.events.page(crate::EventKind::Created, page.clone());
        Ok(DbInfo {
            page,
            schema,
            views,
            seq: 0,
        })
    }

    pub async fn database_info(&self, db_id: &str, who: &Principal) -> Result<DbInfo> {
        let (page, meta) = self.db_for(db_id, who, false).await?;
        Ok(DbInfo {
            page,
            schema: meta.schema,
            views: meta.views,
            seq: meta.seq,
        })
    }

    /// 行：不给 since 是全部；给了是之后改过的和删掉的。
    pub async fn db_rows(
        &self,
        db_id: &str,
        who: &Principal,
        since: Option<i64>,
    ) -> Result<RowsDelta> {
        let (page, meta) = self.db_for(db_id, who, false).await?;
        let (seq, mut rows, deleted) = self.storage.db_rows(db_id, since).await?;
        // 关联到看不到的库：只给 { id, hidden: true }
        let hidden = self
            .hidden_props(&page, &eng::parse_schema(&meta.schema)?, who)
            .await?;
        if !hidden.is_empty() {
            for r in &mut rows {
                crate::access::mask_props(&mut r.props, &hidden);
            }
        }
        Ok(RowsDelta { seq, rows, deleted })
    }

    /// 加行。属性可以写存的样子，也可以写名字（Agent），都规范化成存的样子；标题同时是行页面的标题；有 body 的写进正文。
    pub async fn add_db_rows(
        &self,
        db_id: &str,
        who: &Principal,
        rows: Vec<RowInput>,
    ) -> Result<(Vec<String>, i64)> {
        let (page, meta) = self.db_for(db_id, who, true).await?;
        if rows.is_empty() {
            return Err(Error::BadRequest("没有要加的行".into()));
        }
        if rows.len() > 10_000 {
            return Err(Error::BadRequest("一次最多加 1 万行".into()));
        }
        self.check_hidden_writes(&page, &meta, who, rows.iter().flat_map(|r| r.props.keys()))
            .await?;
        let mut rows = rows;
        {
            let mut c = self.engine(&page, &meta).await?;
            for (i, r) in rows.iter_mut().enumerate() {
                r.props = eng::normalize_props(&mut c, &r.props, true)
                    .map_err(|e| Error::BadRequest(format!("第 {} 行：{}", i + 1, e)))?;
            }
            let added = c.new_options.then(|| c.schema_value());
            drop(c);
            self.save_new_options(&page, &meta, added, who).await?;
        }
        self.add_db_rows_raw(&page, who, rows).await
    }

    /// 改行时不能碰看不到的关联列（§1.2）：按名字写关联时要在那个库里找行，能拿来试探它里面有什么。
    /// 在规范化之前查，错误和那个库里有没有这一行无关。
    async fn check_hidden_writes<'a>(
        &self,
        page: &Page,
        meta: &DbMeta,
        who: &Principal,
        keys: impl Iterator<Item = &'a String>,
    ) -> Result<()> {
        let schema = eng::parse_schema(&meta.schema)?;
        if crate::access::related_dbs(page, &schema).is_empty() {
            return Ok(());
        }
        let mask = self.relation_mask(page, &schema, who).await?;
        if mask.props.is_empty() {
            return Ok(());
        }
        for k in keys {
            if let Some(p) = schema.find(k)
                && mask.props.contains(&p.key)
            {
                return Err(Error::Forbidden(format!(
                    "看不到「{}」关联的库，不能改这一列",
                    p.name
                )));
            }
        }
        Ok(())
    }

    /// 加已经规范化好的行。
    pub(crate) async fn add_db_rows_raw(
        &self,
        page: &Page,
        who: &Principal,
        rows: Vec<RowInput>,
    ) -> Result<(Vec<String>, i64)> {
        let meta = self
            .storage
            .database(&page.id)
            .await?
            .ok_or_else(|| Error::NotFound("数据库不存在".into()))?;
        let title_key = eng::title_key(&meta.schema)?;
        let mut news = Vec::with_capacity(rows.len());
        let mut bodies = Vec::new();
        let files: Vec<Vec<String>> = rows
            .iter()
            .map(|r| crate::access::props_files(&r.props))
            .collect();
        // 格子里引用的别处的文件：按这一次是谁写的复制（归到这个库，行跟着库的访问设置）、改写
        let all: Vec<String> = files.iter().flatten().cloned().collect();
        let map = self
            .place_files(&page.workspace_id, Some(&page.id), who, &all)
            .await?;
        let mut rows = rows;
        if !map.is_empty() {
            for r in &mut rows {
                for v in r.props.values_mut() {
                    crate::media::rewrite_file_ids_json(v, &map);
                }
            }
        }
        for r in rows {
            let title = r
                .props
                .get(&title_key)
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let doc = PageDoc::new(oad_doc::server_client_id());
            doc.set_title(&title);
            news.push(NewRow {
                props: r.props,
                after: r.after,
                title,
                initial_state: doc.encode_state(),
            });
            bodies.push(r.body);
        }
        let (ids, seq) = self
            .storage
            .add_db_rows(&page.id, news, &eng::person_ref(who))
            .await?;
        for ((id, body), files) in ids.iter().zip(bodies).zip(files) {
            // 格子里的文件：写的人是上传者（或管理员）时归到这一行
            self.claim_files(&page.workspace_id, id, who, files).await?;
            if let Some(md) = body.filter(|b| !b.trim().is_empty()) {
                self.set_content(id, who, oad_markdown::parse(&md), None)
                    .await?;
            }
        }
        self.emit_db(
            &page.workspace_id,
            "db.changed",
            json!({ "db_id": page.id, "seq": seq }),
        );
        Ok((ids, seq))
    }

    /// 改格子（每格最后写入为准）。值可以是存的样子，也可以是名字；只读的属性（公式、汇总、自动的）不能写。
    /// 改标题同时改行页面的标题（经同步中心，网页马上看到）。
    pub async fn patch_db_rows(
        &self,
        db_id: &str,
        who: &Principal,
        ops: Vec<CellOp>,
    ) -> Result<(i64, Vec<CellChange>)> {
        let (page, meta) = self.db_for(db_id, who, true).await?;
        if ops.is_empty() {
            return Ok((meta.seq, vec![]));
        }
        self.check_hidden_writes(&page, &meta, who, ops.iter().flat_map(|o| o.set.keys()))
            .await?;
        // 格子里引用的别处的文件：按这一次是谁写的复制（归到这个库）、改写
        let mut ops = ops;
        let files: Vec<String> = ops
            .iter()
            .flat_map(|o| crate::access::props_files(&o.set))
            .collect();
        let map = self
            .place_files(&page.workspace_id, Some(&page.id), who, &files)
            .await?;
        if !map.is_empty() {
            for o in &mut ops {
                for v in o.set.values_mut() {
                    crate::media::rewrite_file_ids_json(v, &map);
                }
            }
        }
        let title_key = eng::title_key(&meta.schema)?;
        let mut clean = Vec::with_capacity(ops.len());
        {
            let mut c = self.engine(&page, &meta).await?;
            for op in ops {
                let set = eng::normalize_props(&mut c, &op.set, true)?;
                clean.push(CellOp {
                    row_id: op.row_id,
                    set,
                    after: op.after,
                });
            }
            let added = c.new_options.then(|| c.schema_value());
            drop(c);
            self.save_new_options(&page, &meta, added, who).await?;
        }
        let (seq, changes) = self
            .storage
            .patch_db_rows(db_id, &title_key, clean, &eng::person_ref(who))
            .await?;
        for c in &changes {
            let mut files = Vec::new();
            if let Some(v) = &c.new {
                let mut m = serde_json::Map::new();
                m.insert(String::new(), v.clone());
                files = crate::access::props_files(&m);
            }
            self.claim_files(&page.workspace_id, &c.row_id, who, files)
                .await?;
        }
        for c in changes.iter().filter(|c| c.prop == title_key) {
            let t = c
                .new
                .as_ref()
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            self.hub.set_title(&c.row_id, t).await?;
        }
        if !changes.is_empty() {
            self.emit_db(
                &page.workspace_id,
                "db.changed",
                json!({ "db_id": db_id, "seq": seq }),
            );
        }
        Ok((seq, changes))
    }

    /// 删行（进回收站）。和删除页面（[`Core::delete_page`]）走同一个流程（M5 安全修复第三轮）：在树锁里，
    /// 先把行下面调用者不能编辑的子树挪到库的上级下面，再把行连同它下面的其余页面一起放进回收站。
    /// 以前只动行自己：行下面的私密页还挂在回收站里的行下面，彻底删行（到期自动清）时被连带删掉。
    pub async fn delete_db_rows(
        &self,
        db_id: &str,
        who: &Principal,
        ids: Vec<String>,
    ) -> Result<i64> {
        // 先查一遍（不是成员、看不到的不排队），拿到树锁以后再查一遍
        let (page, _) = self.db_for(db_id, who, true).await?;
        let _tree = self.tree_lock(&page.workspace_id).await;
        let (page, _) = self.db_for(db_id, who, true).await?;
        for rid in &ids {
            if let Some(r) = self.storage.page(rid).await?
                && r.kind == "row"
                && r.deleted_at.is_none()
                && r.parent_id.as_deref() == Some(db_id)
            {
                self.spare_protected(&r, who).await?;
            }
        }
        let (seq, gone) = self
            .storage
            .delete_db_rows(db_id, ids.clone(), &eng::person_ref(who))
            .await?;
        self.emit_db(
            &page.workspace_id,
            "db.changed",
            json!({ "db_id": db_id, "seq": seq }),
        );
        self.storage
            .set_deleted_by(ids, &eng::person_ref(who))
            .await?;
        // 跟着行进回收站的页面：侧栏、搜索去掉（行不在侧栏里）
        for p in gone.into_iter().filter(|p| p.kind != "row") {
            self.events.page(crate::EventKind::Deleted, p);
        }
        Ok(seq)
    }

    /// 规范化时新建了选项：存回表结构（记一条表结构改动，能撤销）。
    async fn save_new_options(
        &self,
        page: &Page,
        meta: &DbMeta,
        after: Option<Value>,
        who: &Principal,
    ) -> Result<()> {
        let Some(after) = after else { return Ok(()) };
        let w = SchemaWrite {
            schema: after.clone(),
            views: None,
            op: json!([{ "op": "add_options" }]).to_string(),
            before: json!({ "schema": meta.schema }),
            after: json!({ "schema": after }),
            cells: vec![],
        };
        self.storage
            .set_db_schema(&page.id, w, &eng::person_ref(who))
            .await?;
        self.emit_db(&page.workspace_id, "db.schema", json!({ "db_id": page.id }));
        Ok(())
    }

    /// 按视图（或给的条件）查。返回 { total, ids, rows（这一段的行，带算出来的值 computed）, groups?, totals? }。
    pub async fn query_db(&self, db_id: &str, who: &Principal, q: QueryReq) -> Result<Value> {
        let (page, meta) = self.db_for(db_id, who, false).await?;
        let view = build_view(&meta.views, &q)?;
        // 看不到的关联库不装进引擎：按这些列筛选、排序、分组时关联当作不存在
        let mask = self
            .relation_mask(&page, &eng::parse_schema(&meta.schema)?, who)
            .await?;
        let hidden = &mask.props;
        let c = self.engine_masked(&page, &meta, &mask.dbs).await?;
        let r = c.eng.query(&view).map_err(|e| Error::BadRequest(e.msg))?;
        let rows: Vec<Value> = r
            .ids
            .iter()
            .filter_map(|id| {
                let d = c.eng.row(id)?;
                let mut v = serde_json::to_value(d).ok()?;
                let mut computed = c.eng.computed(id);
                // 关联到看不到的库：只给 { id, hidden: true }，算出来的不给
                if !hidden.is_empty() {
                    if let Some(Value::Object(props)) = v.get_mut("props") {
                        crate::access::mask_props(props, hidden);
                    }
                    for k in hidden {
                        if computed.contains_key(k) {
                            computed.insert(k.clone(), Value::Null);
                        }
                    }
                }
                v["computed"] = Value::Object(computed);
                Some(v)
            })
            .collect();
        let mut out = serde_json::to_value(&r).unwrap_or_default();
        out["rows"] = Value::Array(rows);
        out["seq"] = json!(meta.seq);
        Ok(out)
    }

    /// 查，结果是给人看的文字（列名、每格的名字）：MCP 的 db_query 用。
    pub async fn query_shown(
        &self,
        db_id: &str,
        who: &Principal,
        q: QueryReq,
    ) -> Result<(Page, Shown)> {
        let (page, meta) = self.db_for(db_id, who, false).await?;
        let lang = self.lang_of(&who.user_id).await;
        let offset = q.offset.unwrap_or(0);
        let view = build_view(&meta.views, &q)?;
        let mask = self
            .relation_mask(&page, &eng::parse_schema(&meta.schema)?, who)
            .await?;
        let masked = &mask.props;
        let c = self.engine_masked(&page, &meta, &mask.dbs).await?;
        let r = c.eng.query(&view).map_err(|e| Error::BadRequest(e.msg))?;
        // 视图里隐藏的列不列；按钮不列
        let hidden: Vec<String> = q
            .view_id
            .as_deref()
            .and_then(|v| find_view(&meta.views, v))
            .and_then(|v| v["hidden"].as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|x| x.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default();
        let cols: Vec<_> = c
            .eng
            .schema()
            .props
            .iter()
            .filter(|p| p.kind != PropType::Button && !hidden.contains(&p.key))
            .cloned()
            .collect();
        let rows = r
            .ids
            .iter()
            .map(|id| ShownRow {
                id: id.clone(),
                cells: cols
                    .iter()
                    .map(|p| {
                        if masked.contains(&p.key) {
                            return crate::access::hidden_text(lang);
                        }
                        eng::localize_display(
                            &c.eng.display(&p.key, &c.eng.value(id, &p.key)),
                            lang,
                        )
                    })
                    .collect(),
            })
            .collect();
        let shown = Shown {
            columns: cols.iter().map(|p| p.name.clone()).collect(),
            rows,
            total: r.total,
            offset,
        };
        Ok((page, shown))
    }

    /// 行页面上面列的属性：[(名字, 文字)]，空的不列。不是行就是 None。
    pub async fn row_props_text(
        &self,
        row_id: &str,
        who: &Principal,
    ) -> Result<Option<(Page, Vec<(String, String)>)>> {
        let (page, _) = self.page_for(row_id, who, false).await?;
        if page.kind != "row" {
            return Ok(None);
        }
        let lang = self.lang_of(&who.user_id).await;
        let Some(db) = page.parent_id.clone() else {
            return Ok(None);
        };
        let (dbp, meta) = self.db_for(&db, who, false).await?;
        let mask = self
            .relation_mask(&dbp, &eng::parse_schema(&meta.schema)?, who)
            .await?;
        let hidden = &mask.props;
        let c = self.engine_masked(&dbp, &meta, &mask.dbs).await?;
        let mut out = Vec::new();
        for p in &c.eng.schema().props {
            if matches!(p.kind, PropType::Title | PropType::Button) {
                continue;
            }
            if hidden.contains(&p.key) {
                out.push((p.name.clone(), crate::access::hidden_text(lang)));
                continue;
            }
            let t =
                eng::localize_display(&c.eng.display(&p.key, &c.eng.value(row_id, &p.key)), lang);
            if !t.is_empty() {
                out.push((p.name.clone(), t));
            }
        }
        Ok(Some((dbp, out)))
    }

    /// 按一行上的按钮：按设置改属性（`set: { 属性: 值 }`，名字也认；已经删了的属性、认不出的值跳过），
    /// 有 `comment` 的在这一行上发一条评论（`agent` 给了就叫那个 Agent）。返回 { seq, changes, thread_id? }。
    pub async fn press_button(
        &self,
        db_id: &str,
        who: &Principal,
        row_id: &str,
        key: &str,
    ) -> Result<Value> {
        let (page, meta) = self.db_for(db_id, who, true).await?;
        let schema = eng::parse_schema(&meta.schema)?;
        let btn = schema
            .find(key)
            .filter(|p| p.kind == PropType::Button)
            .ok_or_else(|| Error::NotFound(format!("没有按钮「{key}」")))?
            .clone();
        if self
            .storage
            .db_row(row_id)
            .await?
            .is_none_or(|r| r.db_id != db_id || r.deleted_at.is_some())
        {
            return Err(Error::NotFound(format!("库里没有行 {row_id}")));
        }
        let mut set = Map::new();
        if let Some(Value::Object(want)) = btn.extra.get("set") {
            let c = self.engine(&page, &meta).await?;
            for (k, v) in want {
                let Some(p) = c.eng.find_prop(k) else {
                    continue;
                };
                if p.is_writable() && c.eng.normalize(&p.key, v).is_ok() {
                    set.insert(p.key.clone(), v.clone());
                }
            }
        }
        let (seq, changes) = if set.is_empty() {
            (meta.seq, vec![])
        } else {
            self.patch_db_rows(
                db_id,
                who,
                vec![CellOp {
                    row_id: row_id.into(),
                    set,
                    after: None,
                }],
            )
            .await?
        };
        let mut out = json!({ "seq": seq, "changes": changes });
        if let Some(text) = btn
            .extra
            .get("comment")
            .and_then(Value::as_str)
            .filter(|t| !t.trim().is_empty())
        {
            let notify = match btn.extra.get("agent").and_then(Value::as_str) {
                Some(a) => {
                    crate::NotifySpec::Only(vec![a.trim_start_matches("agent:").to_string()])
                }
                None => crate::NotifySpec::Auto,
            };
            let t = self.create_thread(row_id, who, None, text, notify).await?;
            out["thread_id"] = json!(t.id);
        }
        Ok(out)
    }

    /// 库的表结构给 Agent 看（关联写库名）。
    pub async fn schema_text(
        &self,
        db_id: &str,
        who: &Principal,
    ) -> Result<(Page, DbMeta, String)> {
        let (page, meta) = self.db_for(db_id, who, false).await?;
        let s = eng::parse_schema(&meta.schema)?;
        let mut names = std::collections::HashMap::new();
        for p in &s.props {
            // 看不到的库不写库名（和不存在一样）
            if let Some(r) = &p.relation
                && let Some(x) = self.storage.page(&r.db_id).await?
                && x.workspace_id == page.workspace_id
                && self.node_role(&r.db_id, who).await?.can_view()
            {
                names.insert(r.db_id.clone(), x.title);
            }
        }
        let lang = self.lang_of(&who.user_id).await;
        let t = eng::schema_text(&s, lang, &|id| names.get(id).cloned());
        Ok((page, meta, t))
    }

    /// 库的历史（新的在前，最多 limit 条）：格子改动 `cell`、加 / 删行 `row`、表结构改动 `schema`（只看全部时有）。
    /// 可以只看一行、一个属性（写名字也行）。
    pub async fn db_history(
        &self,
        db_id: &str,
        who: &Principal,
        h: HistoryQuery<'_>,
        lang: crate::i18n::Lang,
    ) -> Result<Value> {
        let HistoryQuery {
            row,
            prop,
            limit,
            cursor,
        } = h;
        let before = crate::parse_cursor(cursor)?;
        let (page, meta) = self.db_for(db_id, who, false).await?;
        let schema = eng::parse_schema(&meta.schema)?;
        // 看不到的关联库：关联到它们的列（和因此算出来的）在历史里也遮掉，连关联行的编号都不给（M5 安全修复）
        let mask = self.relation_mask(&page, &schema, who).await?;
        let prop = prop.map(|p| {
            schema
                .find(p)
                .map(|x| x.key.clone())
                .unwrap_or_else(|| p.to_string())
        });
        let limit = limit.clamp(1, 1000);
        let ops = self
            .storage
            .db_ops(db_id, row, prop.as_deref(), limit + 1, before)
            .await?;
        let schema_ops = if row.is_none() && prop.is_none() {
            self.storage.db_schema_ops(db_id, limit + 1, before).await?
        } else {
            vec![]
        };
        // 撤销过的：之后有一条 undo 指向它
        let undone: std::collections::HashSet<i64> = schema_ops
            .iter()
            .filter_map(|o| serde_json::from_str::<Value>(&o.op).ok())
            .filter_map(|v| v[0]["seq"].as_i64().filter(|_| v[0]["op"] == "undo"))
            .collect();
        let mut people: std::collections::HashMap<String, Option<Value>> = Default::default();
        let mut titles: std::collections::HashMap<String, String> = Default::default();
        let mut items: Vec<(i64, i64, Value)> = Vec::new();
        for o in ops {
            let by = match &o.by {
                Some(b) if !b.is_empty() => {
                    if !people.contains_key(b) {
                        let p = self.person_json(b).await;
                        people.insert(b.clone(), p);
                    }
                    people[b].clone().unwrap_or(Value::String(b.clone()))
                }
                _ => Value::Null,
            };
            if !titles.contains_key(&o.row_id) {
                let t = self
                    .storage
                    .page(&o.row_id)
                    .await?
                    .map(|p| p.title)
                    .unwrap_or_default();
                titles.insert(o.row_id.clone(), t);
            }
            let kind = if o.prop == "*" { "row" } else { "cell" };
            let mut v = json!({
                "seq": o.seq,
                "kind": kind,
                "row_id": o.row_id,
                "row_title": titles[&o.row_id],
                "by": by,
                "at": o.at,
            });
            if kind == "row" {
                v["summary"] = json!(self.t(
                    lang,
                    if o.old.is_none() {
                        "加了一行"
                    } else {
                        "删了一行"
                    },
                    &[]
                ));
            } else {
                v["prop"] = json!(o.prop);
                v["prop_name"] = json!(
                    schema
                        .prop(&o.prop)
                        .map(|p| p.name.clone())
                        .unwrap_or_else(|| o.prop.clone())
                );
                if mask.props.contains(&o.prop) {
                    let hide = |x: Option<Value>| match x {
                        None | Some(Value::Null) => Value::Null,
                        Some(_) => json!({ "hidden": true }),
                    };
                    v["old"] = hide(o.old);
                    v["new"] = hide(o.new);
                    v["hidden"] = json!(true);
                } else {
                    v["old"] = o.old.unwrap_or(Value::Null);
                    v["new"] = o.new.unwrap_or(Value::Null);
                }
            }
            items.push((o.seq, o.at, v));
        }
        for o in schema_ops {
            let ops: Value = serde_json::from_str(&o.op).unwrap_or_default();
            if ops[0]["op"] == "internal" {
                continue;
            }
            let changes = o.before.get("changes").cloned().unwrap_or(json!([]));
            let by = match &o.by {
                Some(b) if !b.is_empty() => self
                    .person_json(b)
                    .await
                    .unwrap_or(Value::String(b.clone())),
                _ => Value::Null,
            };
            items.push((
                o.seq,
                o.at,
                json!({
                    "seq": o.seq,
                    "kind": "schema",
                    "summary": schema_summary(&ops, &changes, |zh, args| self.t(lang, zh, args)),
                    "changes": changes,
                    "cells": o.before.get("cells").and_then(Value::as_array).map(|a| a.len()).unwrap_or(0),
                    "by": by,
                    "at": o.at,
                    "undone": undone.contains(&o.seq),
                }),
            ));
        }
        items.sort_by_key(|x| std::cmp::Reverse((x.0, x.1)));
        // 多了一条说明还有：按 seq 整组切（同一次改动的格子不分到两页），下一页从最后一组之前开始
        let mut next = None;
        if items.len() > limit {
            items.truncate(limit);
            let last = items.last().map(|x| x.0).unwrap_or(0);
            if items.iter().any(|x| x.0 != last) {
                items.retain(|x| x.0 != last);
                next = Some(last + 1);
            } else {
                next = Some(last);
            }
        }
        Ok(json!({
            "items": items.into_iter().map(|x| x.2).collect::<Vec<_>>(),
            "seq": meta.seq,
            "next_cursor": next.map(|n| n.to_string()),
        }))
    }

    /// 撤销第 seq 次改动：表结构改动走表结构的撤销；格子改动把值换回去（加的行删掉、删的行放回），之后又被改过的格子不动。
    pub async fn undo_db(&self, db_id: &str, who: &Principal, seq: i64) -> Result<Value> {
        let (page, meta) = self.db_for(db_id, who, true).await?;
        if self.storage.db_schema_op(db_id, seq).await?.is_some() {
            return self.undo_schema(db_id, who, seq).await;
        }
        let ops = self.storage.db_op_cells(db_id, seq).await?;
        // 加 / 删行（`*`）会改树（行和行下面的页面进出回收站）：和删除、放回一样在树锁里做，拿到锁以后再查一遍
        // （M5 安全修复第三轮）
        let rows = ops.iter().any(|(_, p)| p == "*");
        let _tree = if rows {
            Some(self.tree_lock(&page.workspace_id).await)
        } else {
            None
        };
        let (page, meta) = if rows {
            self.db_for(db_id, who, true).await?
        } else {
            (page, meta)
        };
        // 撤销格子改动等于写这些列：看不到的关联列不能撤（M5 安全修复）。加 / 删行（`*`）照旧可以
        let cells: Vec<String> = ops
            .into_iter()
            .map(|(_, p)| p)
            .filter(|p| p != "*")
            .collect();
        self.check_hidden_writes(&page, &meta, who, cells.iter())
            .await?;
        // 撤销加行就是删行：先把行下面调用者不能编辑的子树挪出来（同 delete_db_rows）
        if rows {
            for rid in self.storage.db_op_added_rows(db_id, seq).await? {
                if let Some(r) = self.storage.page(&rid).await?
                    && r.kind == "row"
                    && r.deleted_at.is_none()
                    && r.parent_id.as_deref() == Some(db_id)
                {
                    self.spare_protected(&r, who).await?;
                }
            }
        }
        let title_key = eng::title_key(&meta.schema)?;
        let undo = self
            .storage
            .undo_db_ops(db_id, seq, &title_key, &eng::person_ref(who))
            .await?;
        for (row, t) in undo.titles {
            self.hub.set_title(&row, t).await?;
        }
        if !undo.back.is_empty()
            && let Ok(ix) = self.access_index(&page.workspace_id).await
        {
            ix.note_all(&undo.back);
        }
        // 放回来的行和行下面的页面：正文重新进搜索；页面回到侧栏
        for p in undo.back {
            self.search.touch_page(&p.id);
            if p.kind != "row" {
                self.events.page(crate::EventKind::Created, p);
            }
        }
        // 跟着行进回收站的页面：侧栏、搜索去掉
        for p in undo.gone.into_iter().filter(|p| p.kind != "row") {
            self.events.page(crate::EventKind::Deleted, p);
        }
        self.emit_db(
            &page.workspace_id,
            "db.changed",
            json!({ "db_id": db_id, "seq": undo.seq }),
        );
        Ok(json!({ "seq": undo.seq }))
    }

    /// 公开分享里的表格（不查权限，调用方确认过在分享范围里）：按第一个视图（或给的视图）的筛选、排序、隐藏的列，
    /// 返回 (列名, 这一段的行 (id, 每格的文字), 总行数)。`hide` 是看的人看不到的关联库（分享范围外的、导出的人
    /// 看不到的）：关联到它们的列和因此算出来的列写“无权查看”，引擎里也不装它们（筛选、排序拿不到）。
    pub async fn db_public_table(
        &self,
        db_id: &str,
        view_id: Option<&str>,
        offset: usize,
        limit: usize,
        lang: crate::i18n::Lang,
        hide: &BTreeSet<String>,
    ) -> Result<(Vec<String>, Vec<(String, Vec<String>)>, usize)> {
        let page = self
            .storage
            .page(db_id)
            .await?
            .filter(|p| p.kind == "database" && p.deleted_at.is_none())
            .ok_or_else(|| Error::NotFound(format!("数据库 {db_id} 不存在")))?;
        let meta = self
            .storage
            .database(db_id)
            .await?
            .ok_or_else(|| Error::NotFound(format!("数据库 {db_id} 不存在")))?;
        let vid = view_id
            .filter(|v| find_view(&meta.views, v).is_some())
            .map(str::to_string)
            .or_else(|| meta.views[0]["id"].as_str().map(str::to_string));
        let q = QueryReq {
            view_id: vid.clone(),
            limit: Some(limit),
            offset: Some(offset),
            ..Default::default()
        };
        let view = build_view(&meta.views, &q)?;
        let hidden: Vec<String> = vid
            .as_deref()
            .and_then(|v| find_view(&meta.views, v))
            .and_then(|v| v["hidden"].as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|x| x.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default();
        let mask = crate::access::RelMask::new(&eng::parse_schema(&meta.schema)?, hide.clone());
        let c = self.engine_masked(&page, &meta, &mask.dbs).await?;
        let r = c.eng.query(&view).map_err(|e| Error::BadRequest(e.msg))?;
        let cols: Vec<_> = c
            .eng
            .schema()
            .props
            .iter()
            .filter(|p| p.kind != PropType::Button && !hidden.contains(&p.key))
            .cloned()
            .collect();
        let rows = r
            .ids
            .iter()
            .map(|id| {
                (
                    id.clone(),
                    cols.iter()
                        .map(|p| {
                            if mask.props.contains(&p.key) {
                                return crate::access::hidden_text(lang);
                            }
                            eng::localize_display(
                                &c.eng.display(&p.key, &c.eng.value(id, &p.key)),
                                lang,
                            )
                        })
                        .collect(),
                )
            })
            .collect();
        Ok((cols.iter().map(|p| p.name.clone()).collect(), rows, r.total))
    }

    /// 公开页面画库的一个视图（表格、看板、日历、画廊、列表）要的东西；不查权限。`hide` 同 [`Core::db_public_table`]。
    /// 表格、画廊、列表按 offset / limit 分段；看板每列先给 `per_group` 张卡片；日历给 `month`（YYYY-MM，
    /// 不给或不对时：这个月有条目就是这个月，没有就是离现在最近的有条目的月）那张月历上的行。
    pub async fn db_public_view(
        &self,
        db_id: &str,
        q: &PublicViewQuery<'_>,
        lang: crate::i18n::Lang,
        hide: &BTreeSet<String>,
    ) -> Result<PublicView> {
        let page = self
            .storage
            .page(db_id)
            .await?
            .filter(|p| p.kind == "database" && p.deleted_at.is_none())
            .ok_or_else(|| Error::NotFound(format!("数据库 {db_id} 不存在")))?;
        let meta = self
            .storage
            .database(db_id)
            .await?
            .ok_or_else(|| Error::NotFound(format!("数据库 {db_id} 不存在")))?;
        let tabs: Vec<PublicTab> = meta
            .views
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|v| {
                        let id = v["id"].as_str()?.to_string();
                        let kind = view_kind(v);
                        let name = v["name"].as_str().unwrap_or("").trim().to_string();
                        Some(PublicTab { id, name, kind })
                    })
                    .collect()
            })
            .unwrap_or_default();
        let Some(tab) = q
            .view
            .and_then(|v| tabs.iter().find(|t| t.id == v))
            .or_else(|| tabs.first())
            .cloned()
        else {
            return Err(Error::NotFound(format!("数据库 {db_id} 没有视图")));
        };
        let vj = find_view(&meta.views, &tab.id)
            .cloned()
            .unwrap_or(Value::Null);
        let strs = |k: &str| -> Vec<String> {
            vj[k]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default()
        };
        let (hidden, order) = (strs("hidden"), strs("order"));
        let mask = crate::access::RelMask::new(&eng::parse_schema(&meta.schema)?, hide.clone());
        let c = self.engine_masked(&page, &meta, &mask.dbs).await?;
        let props = &c.eng.schema().props;
        // 列：标题在最前，别的按视图里的顺序（没排过的按表结构），去掉隐藏的和按钮
        let mut rest: Vec<(usize, &oad_db::schema::Prop)> = props
            .iter()
            .enumerate()
            .filter(|(_, p)| p.kind != PropType::Title && p.kind != PropType::Button)
            .collect();
        rest.sort_by_key(|(i, p)| {
            order
                .iter()
                .position(|k| *k == p.key)
                .unwrap_or(1_000_000 + i)
        });
        let cols: Vec<&oad_db::schema::Prop> = props
            .iter()
            .filter(|p| p.kind == PropType::Title)
            .take(1)
            .chain(
                rest.into_iter()
                    .map(|(_, p)| p)
                    .filter(|p| !hidden.contains(&p.key)),
            )
            .collect();
        let masked = |k: &str| mask.props.contains(k);
        // 看板没设分组时和应用里新建看板一样：状态 > 单选 > 人
        let group_by = (tab.kind == "board")
            .then(|| {
                vj["group_by"]
                    .as_str()
                    .filter(|k| props.iter().any(|p| p.key == *k))
                    .map(str::to_string)
                    .or_else(|| {
                        [PropType::Status, PropType::Select, PropType::Person]
                            .iter()
                            .find_map(|t| props.iter().find(|p| p.kind == *t))
                            .map(|p| p.key.clone())
                    })
            })
            .flatten()
            .filter(|k| !masked(k));
        let paged = matches!(tab.kind.as_str(), "table" | "gallery" | "list");
        let req = QueryReq {
            view_id: Some(tab.id.clone()),
            group_by: group_by.clone(),
            limit: Some(if paged { q.limit } else { MAX_QUERY_ROWS }),
            offset: Some(if paged { q.offset } else { 0 }),
            ..Default::default()
        };
        let mut view = build_view(&meta.views, &req)?;
        if tab.kind != "board" {
            // 表格的分组公开页面不画，别多算
            view.group_by = None;
            view.sub_group_by = None;
        } else {
            view.sub_group_by = None;
        }
        let r = c.eng.query(&view).map_err(|e| Error::BadRequest(e.msg))?;
        let mut out = PublicView {
            tabs: tabs.clone(),
            view: tab.id.clone(),
            kind: tab.kind.clone(),
            group_by: group_by.clone(),
            total: r.total,
            ..Default::default()
        };
        // 要画的行
        let mut ids: Vec<String> = Vec::new();
        let mut dates: HashMap<String, (String, String)> = HashMap::new();
        match tab.kind.as_str() {
            "board" => {
                for g in r.groups.as_deref().unwrap_or_default() {
                    let take: Vec<String> = g.ids.iter().take(q.per_group).cloned().collect();
                    ids.extend(take.iter().cloned());
                    out.groups.push(PublicGroup {
                        // 空值那组的名字（“无状态”）由调用方按语言写
                        name: if g.key.is_empty() {
                            String::new()
                        } else {
                            g.name.clone()
                        },
                        color: g.color.clone(),
                        count: g.count,
                        ids: take,
                    });
                }
                if r.groups.is_none() {
                    // 没有能分组的属性：一列放全部
                    let take: Vec<String> = r.ids.iter().take(q.per_group).cloned().collect();
                    ids.extend(take.iter().cloned());
                    out.groups.push(PublicGroup {
                        name: String::new(),
                        color: None,
                        count: r.total,
                        ids: take,
                    });
                }
            }
            "calendar" => {
                let key = vj["calendar_by"]
                    .as_str()
                    .filter(|k| props.iter().any(|p| p.key == *k))
                    .map(str::to_string)
                    .or_else(|| {
                        props
                            .iter()
                            .find(|p| p.kind == PropType::Date)
                            .map(|p| p.key.clone())
                    })
                    .filter(|k| !masked(k));
                if let Some(key) = key {
                    let tz = self.timezone_for(None);
                    for id in &r.ids {
                        if let Some(d) = day_range(&c.eng.value(id, &key), &tz) {
                            dates.insert(id.clone(), d);
                        }
                    }
                    let today = tz.to_datetime(jiff::Timestamp::now()).date();
                    let this = format!("{:04}-{:02}", today.year(), today.month());
                    let month = q
                        .month
                        .filter(|m| month_first(m).is_some())
                        .map(str::to_string)
                        .unwrap_or_else(|| pick_month(&this, dates.values()));
                    let grid = month_grid(&month).unwrap_or_default();
                    if let (Some(lo), Some(hi)) = (grid.first(), grid.last()) {
                        ids = r
                            .ids
                            .iter()
                            .filter(|id| {
                                dates.get(*id).is_some_and(|(s, e)| {
                                    s.as_str() <= hi.as_str() && e.as_str() >= lo.as_str()
                                })
                            })
                            .cloned()
                            .collect();
                    }
                    out.month = Some(month);
                    out.date_by = Some(key);
                    out.today = Some(today.to_string());
                }
            }
            _ => ids = r.ids.clone(),
        }
        // 画廊的封面：视图选的文件属性里的第一个文件（正文当封面的不画：要读每一行的正文）
        let cover = (tab.kind == "gallery")
            .then(|| vj["cover"].as_str())
            .flatten()
            .filter(|k| *k != "body" && !masked(k))
            .and_then(|k| {
                props
                    .iter()
                    .find(|p| p.key == k && p.kind == PropType::Files)
            })
            .map(|p| p.key.clone());
        out.cover = cover.clone();
        out.cols = cols
            .iter()
            .map(|p| PublicCol {
                key: p.key.clone(),
                name: p.name.clone(),
                kind: serde_json::to_value(p.kind)
                    .ok()
                    .and_then(|v| v.as_str().map(str::to_string))
                    .unwrap_or_default(),
            })
            .collect();
        out.rows =
            ids.iter()
                .map(|id| PublicRow {
                    id: id.clone(),
                    cells: cols
                        .iter()
                        .map(|p| {
                            if masked(&p.key) {
                                return crate::access::hidden_text(lang);
                            }
                            eng::localize_display(
                                &c.eng.display(&p.key, &c.eng.value(id, &p.key)),
                                lang,
                            )
                        })
                        .collect(),
                    date: dates.get(id).cloned(),
                    cover: cover.as_ref().and_then(|k| {
                        c.eng.value(id, k).as_array()?.iter().find_map(|f| {
                            f.as_str().or_else(|| f["url"].as_str()).map(str::to_string)
                        })
                    }),
                })
                .collect();
        Ok(out)
    }

    /// 行的属性（名字, 文字），空的不列；不查权限。`hide` 同 [`Core::db_public_table`]。
    pub async fn row_props_public(
        &self,
        row: &Page,
        lang: crate::i18n::Lang,
        hide: &BTreeSet<String>,
    ) -> Result<Vec<(String, String)>> {
        let Some(db) = row.parent_id.clone().filter(|_| row.kind == "row") else {
            return Ok(vec![]);
        };
        let Some(dbp) = self.storage.page(&db).await? else {
            return Ok(vec![]);
        };
        let Some(meta) = self.storage.database(&db).await? else {
            return Ok(vec![]);
        };
        let mask = crate::access::RelMask::new(&eng::parse_schema(&meta.schema)?, hide.clone());
        let c = self.engine_masked(&dbp, &meta, &mask.dbs).await?;
        Ok(c.eng
            .schema()
            .props
            .iter()
            .filter(|p| !matches!(p.kind, PropType::Title | PropType::Button))
            .filter_map(|p| {
                if mask.props.contains(&p.key) {
                    return Some((p.name.clone(), crate::access::hidden_text(lang)));
                }
                let t = eng::localize_display(
                    &c.eng.display(&p.key, &c.eng.value(&row.id, &p.key)),
                    lang,
                );
                (!t.is_empty()).then(|| (p.name.clone(), t))
            })
            .collect())
    }

    /// 公开分享里查库（作品的 `databases` 能力；不查权限，调用方用 [`Core::share_database`] 确认过）。
    /// 返回 `{ total, rows: [{ id, props, computed }], hidden }`：
    /// - `hide` 是分享范围外的关联库（[`Core::share_hidden_dbs`]）：引擎里不装它们，关联到它们的列和因此算出来的列不给值
    ///   （和分享页的表格写“无权查看”一样，不给对方行的 id，也看不出有没有关联）；
    /// - “是谁”的列（[`Core::person_props`]）不给值，按它们筛选、排序回 400；
    /// - 文件只给名字（表格里也只显示名字），按钮不给；
    /// - 行上不给谁建的、谁改的、什么时候改的，也不给分组、合计。
    ///
    /// `hidden` 是这些不给值的列的 key。一次最多 [`PUBLIC_QUERY_ROWS`] 行。
    pub(crate) async fn db_public_query(
        &self,
        page: &Page,
        meta: &DbMeta,
        hide: &BTreeSet<String>,
        q: PublicQuery,
    ) -> Result<Value> {
        self.db_public_rows(page, meta, hide, q, PUBLIC_QUERY_ROWS)
            .await
    }

    /// 公开分享里一个库“访客看得到的样子”的摘要（SHA-256，十六进制）：表结构和视图（[`public_db_info`]）、
    /// 全部行看得到的列（和 [`Core::db_public_query`] 一样遮掉）。公开链接的实时事件只在它变了时才告诉访客这个库变了，
    /// 只改了访客看不到的列（人、关联到分享范围外的库……）不出声。
    pub(crate) async fn db_public_digest(
        &self,
        page: &Page,
        meta: &DbMeta,
        hide: &BTreeSet<String>,
    ) -> Result<String> {
        use sha2::{Digest, Sha256};
        let mut h = Sha256::new();
        h.update(serde_json::to_vec(&public_db_info(page, meta)?).unwrap_or_default());
        let mut offset = 0;
        loop {
            let q = PublicQuery {
                limit: Some(MAX_QUERY_ROWS),
                offset: Some(offset),
                ..Default::default()
            };
            let v = self
                .db_public_rows(page, meta, hide, q, MAX_QUERY_ROWS)
                .await?;
            let n = v["rows"].as_array().map_or(0, Vec::len);
            h.update(serde_json::to_vec(&v).unwrap_or_default());
            offset += n;
            if n < MAX_QUERY_ROWS || offset as u64 >= v["total"].as_u64().unwrap_or(0) {
                break;
            }
        }
        Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
    }

    /// [`Core::db_public_query`]，一次最多 `max` 行。
    async fn db_public_rows(
        &self,
        page: &Page,
        meta: &DbMeta,
        hide: &BTreeSet<String>,
        q: PublicQuery,
        max: usize,
    ) -> Result<Value> {
        let schema = eng::parse_schema(&meta.schema)?;
        let people = self.person_props(page, &schema).await?;
        // 视图自己的筛选、排序也算（没被请求里的盖掉时）：视图名字看得到，“张三的单子”这种视图一样是在说是谁
        let view = q
            .view_id
            .as_deref()
            .and_then(|id| find_view(&meta.views, id));
        let from_view = |k: &str, mine: &Option<Value>| match (mine, view) {
            (None, Some(v)) => v.get(k).filter(|x| !x.is_null()).cloned(),
            _ => None,
        };
        let (vf, vs) = (from_view("filter", &q.filter), from_view("sorts", &q.sorts));
        for v in [&q.filter, &q.sorts, &vf, &vs].into_iter().flatten() {
            if let Some(name) = refers_to(&schema, &people, v) {
                return Err(Error::BadRequest(format!(
                    "公开链接里不能按「{name}」筛选、排序：不给看是谁"
                )));
            }
        }
        let req = QueryReq {
            view_id: q.view_id,
            filter: q.filter,
            sorts: q.sorts,
            limit: Some(q.limit.unwrap_or(100).clamp(1, max)),
            offset: q.offset,
            ..Default::default()
        };
        let view = build_view(&meta.views, &req)?;
        let mask = crate::access::RelMask::new(&schema, hide.clone());
        let mut withheld: Vec<String> = mask.props.iter().chain(&people).cloned().collect();
        withheld.sort();
        withheld.dedup();
        let of_kind = |k: PropType| -> Vec<String> {
            schema
                .props
                .iter()
                .filter(|p| p.kind == k)
                .map(|p| p.key.clone())
                .collect()
        };
        let (files, buttons) = (of_kind(PropType::Files), of_kind(PropType::Button));
        let c = self.engine_masked(page, meta, &mask.dbs).await?;
        let r = c.eng.query(&view).map_err(|e| Error::BadRequest(e.msg))?;
        let mut rows = Vec::with_capacity(r.ids.len());
        for id in &r.ids {
            let Some(d) = c.eng.row(id) else { continue };
            let mut props = d.props.clone();
            let mut computed = c.eng.computed(id);
            for k in withheld.iter().chain(&buttons) {
                props.remove(k);
                computed.remove(k);
            }
            for k in &files {
                if let Some(v) = props.get_mut(k) {
                    *v = file_names(v);
                }
            }
            rows.push(json!({ "id": id, "props": props, "computed": computed }));
        }
        Ok(json!({ "total": r.total, "rows": rows, "hidden": withheld }))
    }

    /// 给出“是谁”的列：人、创建人、编辑人；用到它们的公式（名字或 key 写在公式里就算）；
    /// 汇总对方库里这类列的汇总（对方库里经公式用到的也算），再往下用到这些汇总的公式。
    pub(crate) async fn person_props(
        &self,
        page: &Page,
        schema: &oad_db::schema::Schema,
    ) -> Result<std::collections::HashSet<String>> {
        let mut out = person_props_local(schema);
        for p in &schema.props {
            let Some(r) = &p.rollup else { continue };
            let Some(rel) = schema.find(&r.relation).and_then(|x| x.relation.as_ref()) else {
                continue;
            };
            let theirs = if rel.db_id == page.id {
                Some(schema.clone())
            } else {
                match self.storage.database(&rel.db_id).await? {
                    // 读不出对方的表结构：当它是
                    Some(m) => eng::parse_schema(&m.schema).ok(),
                    None => continue,
                }
            };
            let hit = match theirs {
                Some(t) => t
                    .find(&r.prop)
                    .is_some_and(|x| person_props_local(&t).contains(&x.key)),
                None => true,
            };
            if hit {
                out.insert(p.key.clone());
            }
        }
        spread_formulas(schema, &mut out);
        Ok(out)
    }

    // ---- 视图 ----

    async fn save_views(&self, page: &Page, meta: &DbMeta, views: Value) -> Result<Value> {
        let views = eng::check_views(views, &meta.schema)?;
        self.storage.set_db_views(&page.id, views.clone()).await?;
        self.emit_db(&page.workspace_id, "db.schema", json!({ "db_id": page.id }));
        Ok(views)
    }

    /// 整个换掉。
    pub async fn put_views(&self, db_id: &str, who: &Principal, views: Value) -> Result<Value> {
        let (page, meta) = self.db_for(db_id, who, true).await?;
        if !views.as_array().is_some_and(|a| !a.is_empty()) {
            return Err(Error::BadRequest("至少要有一个视图".into()));
        }
        self.save_views(&page, &meta, views).await
    }

    /// 加一个视图，返回它（带上 id）。
    pub async fn add_view(&self, db_id: &str, who: &Principal, mut view: Value) -> Result<Value> {
        let (page, meta) = self.db_for(db_id, who, true).await?;
        let o = view
            .as_object_mut()
            .ok_or_else(|| Error::BadRequest("视图要是对象".into()))?;
        let id = short_id(6);
        o.insert("id".into(), id.clone().into());
        o.entry("type").or_insert("table".into());
        o.entry("name").or_insert("视图".into());
        let mut views = meta.views.as_array().cloned().unwrap_or_default();
        views.push(view);
        let views = self.save_views(&page, &meta, Value::Array(views)).await?;
        Ok(find_view(&views, &id).cloned().unwrap_or_default())
    }

    /// 改一个视图的几项（给了的字段覆盖，null 去掉）。
    pub async fn patch_view(
        &self,
        db_id: &str,
        who: &Principal,
        view_id: &str,
        patch: Value,
    ) -> Result<Value> {
        let (page, meta) = self.db_for(db_id, who, true).await?;
        let mut views = meta.views.as_array().cloned().unwrap_or_default();
        let v = views
            .iter_mut()
            .find(|v| v["id"] == view_id)
            .ok_or_else(|| Error::NotFound(format!("没有视图 {view_id}")))?;
        let p = patch
            .as_object()
            .ok_or_else(|| Error::BadRequest("要是对象".into()))?;
        let o = v.as_object_mut().unwrap();
        for (k, x) in p {
            if k == "id" {
                continue;
            }
            if x.is_null() {
                o.remove(k);
            } else {
                o.insert(k.clone(), x.clone());
            }
        }
        let views = self.save_views(&page, &meta, Value::Array(views)).await?;
        Ok(find_view(&views, view_id).cloned().unwrap_or_default())
    }

    pub async fn delete_view(&self, db_id: &str, who: &Principal, view_id: &str) -> Result<()> {
        let (page, meta) = self.db_for(db_id, who, true).await?;
        let mut views = meta.views.as_array().cloned().unwrap_or_default();
        let before = views.len();
        views.retain(|v| v["id"] != view_id);
        if views.len() == before {
            return Err(Error::NotFound(format!("没有视图 {view_id}")));
        }
        if views.is_empty() {
            return Err(Error::BadRequest("最后一个视图不能删".into()));
        }
        self.save_views(&page, &meta, Value::Array(views)).await?;
        Ok(())
    }
}

/// 看库的历史：只看一行、一个属性（key 或名字），翻页。
#[derive(Clone, Copy, Debug, Default)]
pub struct HistoryQuery<'a> {
    pub row: Option<&'a str>,
    pub prop: Option<&'a str>,
    pub limit: usize,
    pub cursor: Option<&'a str>,
}

/// 服务器算的查询（给 Agent、给不想加载全部数据的客户端）。给了 view_id 就从那个视图出发，别的字段覆盖它。
#[derive(Deserialize, Default, Clone, Debug, utoipa::ToSchema)]
pub struct QueryReq {
    pub view_id: Option<String>,
    /// 筛选 `{ op: "and" | "or", items: [...] }`
    #[schema(value_type = Option<Object>)]
    pub filter: Option<Value>,
    /// 排序 `[{ key, dir }]`
    #[schema(value_type = Option<Vec<Object>>)]
    pub sorts: Option<Value>,
    pub group_by: Option<String>,
    pub search: Option<String>,
    /// 每列底部的汇总：`{ 属性 key: 汇总方式 }`
    #[schema(value_type = Option<Object>)]
    pub totals: Option<Map<String, Value>>,
    pub limit: Option<usize>,
    pub offset: Option<usize>,
}

/// [`Core::db_public_view`] 的参数。
#[derive(Debug, Clone, Default)]
pub struct PublicViewQuery<'a> {
    /// 哪个视图（没有或不对就是第一个）
    pub view: Option<&'a str>,
    /// 表格、画廊、列表从第几行开始、给几行
    pub offset: usize,
    pub limit: usize,
    /// 看板每列先给几张卡片
    pub per_group: usize,
    /// 日历画哪个月：YYYY-MM
    pub month: Option<&'a str>,
}

/// 公开页面上画库的一个视图要的东西。
#[derive(Debug, Clone, Default)]
pub struct PublicView {
    /// 库的全部视图
    pub tabs: Vec<PublicTab>,
    /// 画的是哪个视图
    pub view: String,
    /// table | board | calendar | gallery | list
    pub kind: String,
    /// 列：标题在最前，别的按视图里的顺序，去掉隐藏的
    pub cols: Vec<PublicCol>,
    /// 行，每行的 `cells` 和 `cols` 一一对应
    pub rows: Vec<PublicRow>,
    /// 筛选以后一共几行
    pub total: usize,
    /// 看板按哪个属性分列
    pub group_by: Option<String>,
    /// 看板的列
    pub groups: Vec<PublicGroup>,
    /// 日历：按哪个日期属性、画哪个月（YYYY-MM）；没有日期属性时都是 None
    pub date_by: Option<String>,
    pub month: Option<String>,
    /// 日历：今天（服务器时区，YYYY-MM-DD）
    pub today: Option<String>,
    /// 画廊：当封面的文件属性（卡片上不再列它）
    pub cover: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct PublicTab {
    pub id: String,
    /// 视图的名字（可能是空的）
    pub name: String,
    pub kind: String,
}

#[derive(Debug, Clone, Default)]
pub struct PublicCol {
    pub key: String,
    pub name: String,
    /// 属性类型（title、number、date……）
    pub kind: String,
}

#[derive(Debug, Clone, Default)]
pub struct PublicRow {
    pub id: String,
    /// 显示的文字（看不到的关联写成“无权查看”）
    pub cells: Vec<String>,
    /// 日历：开始、结束那天（YYYY-MM-DD）
    pub date: Option<(String, String)>,
    /// 画廊：封面文件的地址（存的原样，是不是本站的、在不在分享里由调用方查）
    pub cover: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct PublicGroup {
    /// 分组的名字（空值那组是 ""）
    pub name: String,
    pub color: Option<String>,
    /// 这一列一共几张
    pub count: usize,
    /// 先画的这几张
    pub ids: Vec<String>,
}

/// 视图的类型，不认识的当表格。
fn view_kind(v: &Value) -> String {
    let k = v["type"].as_str().unwrap_or("table");
    if eng::VIEW_TYPES.contains(&k) {
        k.to_string()
    } else {
        "table".to_string()
    }
}

/// 日期值 → (开始那天, 结束那天)，YYYY-MM-DD。存的是 `"2026-12-09"`、`{start, end}` 或毫秒（创建、修改时间）。
fn day_range(v: &Value, tz: &jiff::tz::TimeZone) -> Option<(String, String)> {
    let day = |v: &Value| -> Option<String> {
        match v {
            Value::String(s) => {
                let d = s.get(..10)?;
                jiff::civil::Date::strptime("%Y-%m-%d", d).ok()?;
                Some(d.to_string())
            }
            Value::Number(n) => {
                let t = jiff::Timestamp::from_millisecond(n.as_f64()? as i64).ok()?;
                Some(tz.to_datetime(t).date().to_string())
            }
            _ => None,
        }
    };
    let (s, e) = match v {
        Value::Object(o) => (day(o.get("start")?)?, o.get("end").and_then(day)),
        _ => (day(v)?, None),
    };
    let e = e.filter(|e| *e >= s).unwrap_or_else(|| s.clone());
    Some((s, e))
}

/// `YYYY-MM` 那个月的一号。
fn month_first(m: &str) -> Option<jiff::civil::Date> {
    let (y, mo) = m.split_once('-')?;
    if y.len() != 4 || mo.len() != 2 {
        return None;
    }
    jiff::civil::Date::new(y.parse().ok()?, mo.parse().ok()?, 1).ok()
}

/// 月历上的 42 天（周一开头，含前后月的几天），YYYY-MM-DD。
pub fn month_grid(m: &str) -> Option<Vec<String>> {
    let first = month_first(m)?;
    let back = first.weekday().to_monday_zero_offset();
    let start = first.checked_sub(jiff::Span::new().days(back)).ok()?;
    (0..42)
        .map(|i| {
            start
                .checked_add(jiff::Span::new().days(i))
                .ok()
                .map(|d| d.to_string())
        })
        .collect()
}

/// 隔几个月的那个月：`month_add("2026-12", 1)` = `"2027-01"`。
pub fn month_add(m: &str, n: i32) -> Option<String> {
    let d = month_first(m)?
        .checked_add(jiff::Span::new().months(n))
        .ok()?;
    Some(format!("{:04}-{:02}", d.year(), d.month()))
}

/// 日历默认画哪个月：这个月有条目就是这个月；没有就是离这个月最近的有条目的月（一样近取以后的）；一条都没有还是这个月。
fn pick_month<'a>(this: &str, dates: impl Iterator<Item = &'a (String, String)>) -> String {
    let idx = |m: &str| -> Option<i32> {
        let (y, mo) = m.split_once('-')?;
        Some(y.parse::<i32>().ok()? * 12 + mo.get(..2)?.parse::<i32>().ok()? - 1)
    };
    let Some(now) = idx(this) else {
        return this.to_string();
    };
    // 离得一样近时以后的在前（false < true）
    let key = |m: i32| ((m - now).abs(), m < now);
    let mut best: Option<i32> = None;
    for (s, e) in dates {
        let (Some(a), Some(b)) = (idx(s), idx(e)) else {
            continue;
        };
        if a <= now && now <= b {
            return this.to_string();
        }
        let m = if b < now { b } else { a };
        if best.is_none_or(|x| key(m) < key(x)) {
            best = Some(m);
        }
    }
    match best {
        Some(m) => format!("{:04}-{:02}", m.div_euclid(12), m.rem_euclid(12) + 1),
        None => this.to_string(),
    }
}

/// 查询最多一次给几行。
pub const MAX_QUERY_ROWS: usize = 10_000;

/// 公开分享里查库一次最多给几行（和宿主桥对页面的上限一样）。
pub const PUBLIC_QUERY_ROWS: usize = 500;

/// 公开分享里作品查库（`POST /s/{token}/_/databases/{db}/query`）：[`QueryReq`] 里页面用得到的几样，
/// 别的（分组、合计、搜索）不认。`limit` 默认 100，最多 [`PUBLIC_QUERY_ROWS`]。
#[derive(Deserialize, Default, Clone, Debug)]
pub struct PublicQuery {
    pub view_id: Option<String>,
    pub filter: Option<Value>,
    pub sorts: Option<Value>,
    pub limit: Option<usize>,
    pub offset: Option<usize>,
}

/// 公开分享里库的表结构：`{ page: { id, title }, schema: { props }, views }`。属性只给 key、名字、类型、选项、
/// 显示格式（公式的写法、关联到哪个库、汇总和按钮的设置不给），按钮不列；视图只给 id、名字、类型。
pub(crate) fn public_db_info(page: &Page, meta: &DbMeta) -> Result<Value> {
    let schema = eng::parse_schema(&meta.schema)?;
    let props: Vec<Value> = schema
        .props
        .iter()
        .filter(|p| p.kind != PropType::Button)
        .map(|p| {
            let mut o = Map::new();
            o.insert("key".into(), json!(p.key));
            o.insert("name".into(), json!(p.name));
            o.insert("type".into(), json!(p.kind));
            if !p.options.is_empty() {
                let opts: Vec<Value> = p
                    .options
                    .iter()
                    .map(|x| {
                        let mut v = json!({ "id": x.id, "name": x.name, "color": x.color });
                        if let Some(g) = &x.group {
                            v["group"] = json!(g);
                        }
                        v
                    })
                    .collect();
                o.insert("options".into(), Value::Array(opts));
            }
            if let Some(f) = &p.format {
                o.insert("format".into(), json!(f));
            }
            if let Some(n) = p.precision {
                o.insert("precision".into(), json!(n));
            }
            if let Some(d) = &p.date_format {
                o.insert("date_format".into(), json!(d));
            }
            if let Some(x) = &p.prefix {
                o.insert("prefix".into(), json!(x));
            }
            Value::Object(o)
        })
        .collect();
    let views: Vec<Value> = meta
        .views
        .as_array()
        .map(|a| {
            a.iter()
                .map(|v| json!({ "id": v["id"], "name": v["name"], "type": v["type"] }))
                .collect()
        })
        .unwrap_or_default();
    Ok(json!({
        "page": { "id": page.id, "title": page.title },
        "schema": { "props": props },
        "views": views,
    }))
}

fn is_person(k: PropType) -> bool {
    matches!(
        k,
        PropType::Person | PropType::CreatedBy | PropType::UpdatedBy
    )
}

/// 一个库自己的“是谁”的列：人、创建人、编辑人，和用到它们的公式（不看汇总）。
fn person_props_local(schema: &oad_db::schema::Schema) -> std::collections::HashSet<String> {
    let mut out = schema
        .props
        .iter()
        .filter(|p| is_person(p.kind))
        .map(|p| p.key.clone())
        .collect();
    spread_formulas(schema, &mut out);
    out
}

/// 公式里写了 `out` 里的列（名字或 key）的，也放进 `out`，一直传下去（同 [`crate::access::RelMask`]）。
fn spread_formulas(schema: &oad_db::schema::Schema, out: &mut std::collections::HashSet<String>) {
    loop {
        let before = out.len();
        for p in &schema.props {
            if out.contains(&p.key) {
                continue;
            }
            let uses = p.formula.as_ref().is_some_and(|f| {
                schema
                    .props
                    .iter()
                    .any(|q| out.contains(&q.key) && (f.contains(&q.name) || f.contains(&q.key)))
            });
            if uses {
                out.insert(p.key.clone());
            }
        }
        if out.len() == before {
            break;
        }
    }
}

/// 筛选、排序里用到了 `keys` 里的哪一列（按 `prop` 找，名字、key 都认）：给它的名字。
fn refers_to(
    schema: &oad_db::schema::Schema,
    keys: &std::collections::HashSet<String>,
    v: &Value,
) -> Option<String> {
    match v {
        Value::Array(a) => a.iter().find_map(|x| refers_to(schema, keys, x)),
        Value::Object(o) => {
            let here = o.get("prop").and_then(|p| {
                let r = match p {
                    Value::String(s) => s.clone(),
                    other => other.to_string(),
                };
                schema
                    .find(&r)
                    .filter(|x| keys.contains(&x.key))
                    .map(|x| x.name.clone())
            });
            here.or_else(|| o.values().find_map(|x| refers_to(schema, keys, x)))
        }
        _ => None,
    }
}

/// 文件列的值只留名字（分享页的表格也只显示名字；网址可能是别处的私密链接）。
fn file_names(v: &Value) -> Value {
    let one = |x: &Value| match x {
        Value::Object(o) => json!({ "name": o.get("name").and_then(Value::as_str).unwrap_or("") }),
        _ => json!({ "name": "" }),
    };
    match v {
        Value::Array(a) => Value::Array(a.iter().map(one).collect()),
        Value::Null => Value::Null,
        x => Value::Array(vec![one(x)]),
    }
}

/// 一行给 Agent 看：每格的文字（名字，不是 id）。
#[derive(Serialize, Clone, Debug, utoipa::ToSchema)]
pub struct ShownRow {
    pub id: String,
    pub cells: Vec<String>,
}

/// 查询结果给人看的样子（MCP 用）：列、行、总数。
pub struct Shown {
    pub columns: Vec<String>,
    pub rows: Vec<ShownRow>,
    pub total: usize,
    pub offset: usize,
}

pub fn find_view<'a>(views: &'a Value, id: &str) -> Option<&'a Value> {
    views.as_array()?.iter().find(|v| v["id"] == id)
}

/// 查询用的视图：从 view_id 那个视图出发，给了的字段覆盖。
fn build_view(views: &Value, q: &QueryReq) -> Result<View> {
    let mut v: View = match &q.view_id {
        Some(id) => {
            let x =
                find_view(views, id).ok_or_else(|| Error::NotFound(format!("没有视图 {id}")))?;
            serde_json::from_value(x.clone())
                .map_err(|e| Error::BadRequest(format!("视图不对：{e}")))?
        }
        None => View::default(),
    };
    if let Some(f) = &q.filter {
        v.filter = Some(f.clone());
    }
    if let Some(s) = &q.sorts {
        v.sorts = serde_json::from_value(s.clone())
            .map_err(|e| Error::BadRequest(format!("sorts 不对：{e}")))?;
    }
    if q.group_by.is_some() {
        v.group_by = q.group_by.clone();
    }
    if q.search.is_some() {
        v.search = q.search.clone();
    }
    if let Some(t) = &q.totals {
        v.totals = t.clone();
    }
    v.limit = Some(q.limit.unwrap_or(MAX_QUERY_ROWS).min(MAX_QUERY_ROWS));
    v.offset = q.offset;
    Ok(v)
}

/// 一次表结构改动的说明（给人看）。tr 按语言出一句话。
fn schema_summary(
    ops: &Value,
    changes: &Value,
    tr: impl Fn(&str, &[(&str, &str)]) -> String,
) -> String {
    if ops[0]["op"] == "undo" {
        return tr(
            "撤销了第 {seq} 次改动",
            &[("seq", &ops[0]["seq"].to_string())],
        );
    }
    let parts: Vec<String> = changes
        .as_array()
        .map(|a| {
            a.iter()
                .map(|c| {
                    let name = c["name"].as_str().unwrap_or("");
                    let from = c["from"].as_str().unwrap_or("");
                    let zh = match c["op"].as_str().unwrap_or("") {
                        "add" => "加了「{name}」",
                        "delete" => "删了「{name}」",
                        "rename" => "「{from}」改名为「{name}」",
                        "change_type" => "「{name}」改了类型",
                        "set_options" => "改了「{name}」的选项",
                        "set_formula" => "改了「{name}」的公式",
                        "move" => "挪了「{name}」",
                        _ => "改了「{name}」",
                    };
                    tr(zh, &[("name", name), ("from", from)])
                })
                .collect()
        })
        .unwrap_or_default();
    if parts.is_empty() {
        match ops[0]["op"].as_str() {
            Some("add_options") => tr("加了选项", &[]),
            _ => tr("改了表结构", &[]),
        }
    } else {
        parts.join(&tr("，", &[]))
    }
}

#[cfg(test)]
mod public_view_tests {
    use super::*;

    #[test]
    fn month_grid_starts_on_monday() {
        let g = month_grid("2026-12").unwrap();
        assert_eq!(g.len(), 42);
        // 2026-12-01 是周二：前面补 11-30（周一）
        assert_eq!(g[0], "2026-11-30");
        assert_eq!(g[1], "2026-12-01");
        assert_eq!(g[41], "2027-01-10");
        assert!(month_grid("2026-13").is_none() && month_grid("x").is_none());
        assert_eq!(month_add("2026-12", 1).as_deref(), Some("2027-01"));
        assert_eq!(month_add("2026-01", -1).as_deref(), Some("2025-12"));
    }

    #[test]
    fn day_ranges() {
        let tz = jiff::tz::TimeZone::UTC;
        let r = |v: Value| day_range(&v, &tz);
        assert_eq!(
            r(json!("2026-12-09")),
            Some(("2026-12-09".into(), "2026-12-09".into()))
        );
        assert_eq!(
            r(json!({ "start": "2026-12-09T10:00", "end": "2026-12-11" })),
            Some(("2026-12-09".into(), "2026-12-11".into()))
        );
        // 结束早于开始：当一天
        assert_eq!(
            r(json!({ "start": "2026-12-09", "end": "2026-12-01" })),
            Some(("2026-12-09".into(), "2026-12-09".into()))
        );
        assert_eq!(
            r(json!(1_765_238_400_000_i64)),
            Some(("2025-12-09".into(), "2025-12-09".into()))
        );
        assert_eq!(r(json!("下周")), None);
        assert_eq!(r(Value::Null), None);
    }

    #[test]
    fn picks_a_month_with_entries() {
        let d = |s: &str, e: &str| (s.to_string(), e.to_string());
        // 这个月有：就是这个月（跨月的也算）
        assert_eq!(
            pick_month("2026-12", [d("2026-11-28", "2026-12-02")].iter()),
            "2026-12"
        );
        // 没有：最近的；一样近取以后的
        assert_eq!(
            pick_month(
                "2026-12",
                [d("2026-09-01", "2026-09-01"), d("2027-02-01", "2027-02-01")].iter()
            ),
            "2027-02"
        );
        assert_eq!(
            pick_month(
                "2026-12",
                [d("2026-10-01", "2026-10-01"), d("2027-02-01", "2027-02-01")].iter()
            ),
            "2027-02"
        );
        assert_eq!(
            pick_month(
                "2026-12",
                [d("2026-11-01", "2026-11-03"), d("2027-02-01", "2027-02-01")].iter()
            ),
            "2026-11"
        );
        assert_eq!(pick_month("2026-12", std::iter::empty()), "2026-12");
    }
}
