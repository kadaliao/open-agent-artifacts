//! 双语（中文 / 英文）。中文原文就是键：`t(lang, "页面 {id} 不存在", &[("id", x)])` 英文时查表换成英文，查不到用中文。
//! 已经拼好的中文（错误信息）也能翻：[`translate`] 按模板反过来认出变量再填进英文模板；套在里面的一句也会翻。
//! 每个 crate 的字符串表放在它自己的一个地方（这里是 [`CORE`]，服务器、MCP 各有一份）。
use crate::{Error, Result};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum Lang {
    #[default]
    Zh,
    En,
}

impl Lang {
    pub fn parse(s: &str) -> Option<Lang> {
        let s = s.trim().to_ascii_lowercase();
        if s == "zh" || s.starts_with("zh-") || s.starts_with("zh_") {
            Some(Lang::Zh)
        } else if s == "en" || s.starts_with("en-") || s.starts_with("en_") {
            Some(Lang::En)
        } else {
            None
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Lang::Zh => "zh",
            Lang::En => "en",
        }
    }

    /// `Accept-Language`：按权重取第一个认识的（中文、英文）；都不认识就是 None。
    pub fn from_accept(header: &str) -> Option<Lang> {
        let mut items: Vec<(f32, Lang)> = header
            .split(',')
            .filter_map(|p| {
                let mut it = p.split(';');
                let lang = Lang::parse(it.next()?)?;
                let q = it
                    .find_map(|x| x.trim().strip_prefix("q="))
                    .and_then(|q| q.parse::<f32>().ok())
                    .unwrap_or(1.0);
                Some((q, lang))
            })
            .collect();
        items.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
        items.first().map(|x| x.1)
    }
}

/// 存进偏好的语言：zh / en / 清掉。
pub fn check_locale(l: Option<String>) -> Result<Option<String>> {
    match l.as_deref().map(str::trim) {
        None | Some("") => Ok(None),
        Some(s) => match Lang::parse(s) {
            Some(x) => Ok(Some(x.as_str().to_string())),
            None => Err(Error::BadRequest(format!(
                "不支持的语言 {s}（只能是 zh、en）"
            ))),
        },
    }
}

/// 一张表：(中文模板, 英文模板)，变量写成 `{名字}`。
pub type Table = &'static [(&'static str, &'static str)];

fn find(tables: &[Table], zh: &str) -> Option<&'static str> {
    tables
        .iter()
        .flat_map(|t| t.iter())
        .find(|(z, _)| *z == zh)
        .map(|(_, e)| *e)
}

/// 填变量：`{名字}` 换成值；没给的原样留着。
pub fn fill(tpl: &str, args: &[(&str, &str)]) -> String {
    let mut out = String::with_capacity(tpl.len() + 16);
    let mut rest = tpl;
    while let Some(i) = rest.find('{') {
        out.push_str(&rest[..i]);
        let after = &rest[i + 1..];
        match after.find('}') {
            Some(j) if after[..j].chars().all(|c| c.is_alphanumeric() || c == '_') && j > 0 => {
                let name = &after[..j];
                match args.iter().find(|(k, _)| *k == name) {
                    Some((_, v)) => out.push_str(v),
                    None => {
                        out.push('{');
                        out.push_str(name);
                        out.push('}');
                    }
                }
                rest = &after[j + 1..];
            }
            _ => {
                out.push('{');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

/// 按语言出一句话：中文直接填变量，英文查表（查不到用中文）。
pub fn t_in(tables: &[Table], lang: Lang, zh: &str, args: &[(&str, &str)]) -> String {
    match lang {
        Lang::Zh => fill(zh, args),
        Lang::En => fill(find(tables, zh).unwrap_or(zh), args),
    }
}

/// 模板拆成（字面量, 变量名）交替的片段。
fn pieces(tpl: &str) -> (Vec<&str>, Vec<&str>) {
    let mut lits = Vec::new();
    let mut names = Vec::new();
    let mut rest = tpl;
    loop {
        match rest
            .find('{')
            .and_then(|i| rest[i..].find('}').map(|j| (i, i + j)))
        {
            Some((i, j))
                if j > i + 1
                    && rest[i + 1..j]
                        .chars()
                        .all(|c| c.is_alphanumeric() || c == '_') =>
            {
                lits.push(&rest[..i]);
                names.push(&rest[i + 1..j]);
                rest = &rest[j + 1..];
            }
            _ => {
                lits.push(rest);
                return (lits, names);
            }
        }
    }
}

/// 一句中文对上模板：返回变量的值。
fn match_tpl<'a>(tpl: &str, msg: &'a str) -> Option<Vec<(String, &'a str)>> {
    let (lits, names) = pieces(tpl);
    if names.is_empty() {
        return (tpl == msg).then(Vec::new);
    }
    let mut rest = msg.strip_prefix(lits[0])?;
    let mut vals = Vec::new();
    for (k, name) in names.iter().enumerate() {
        let next = lits[k + 1];
        let v = if k + 1 == names.len() {
            let v = rest.strip_suffix(next)?;
            rest = "";
            v
        } else if next.is_empty() {
            return None;
        } else {
            let i = rest.find(next)?;
            let v = &rest[..i];
            rest = &rest[i + next.len()..];
            v
        };
        vals.push((name.to_string(), v));
    }
    rest.is_empty().then_some(vals)
}

/// 已经拼好的中文按表翻成英文（变量里套着的一句也翻）；对不上的原样返回。
pub fn translate(tables: &[Table], lang: Lang, msg: &str) -> String {
    if lang == Lang::Zh || msg.is_empty() {
        return msg.to_string();
    }
    // 中文的列表分隔号（“现在有：甲、乙”）换成英文的
    translate_depth(tables, msg, 0).replace('、', ", ")
}

fn translate_depth(tables: &[Table], msg: &str, depth: u8) -> String {
    if let Some(e) = find(tables, msg) {
        return e.to_string();
    }
    // 套在里面的属性类型名、汇总方式名（数字、单选、求和……）：换成英文的写法
    if depth > 0 {
        if let Some(t) = oad_db::PropType::ALL.iter().find(|t| t.zh() == msg) {
            return t.key().replace('_', " ");
        }
        if let Some(a) = oad_db::Agg::all().find(|a| a.zh() == msg) {
            return a.key().replace('_', " ");
        }
    }
    // 变量多的模板先试（更具体）
    // (模板里字面量的长度, 英文模板, 变量)
    type Best<'a> = Option<(usize, &'static str, Vec<(String, &'a str)>)>;
    let mut best: Best = None;
    for (zh, en) in tables.iter().flat_map(|t| t.iter()) {
        if !zh.contains('{') {
            continue;
        }
        if let Some(vals) = match_tpl(zh, msg) {
            let lit_len = zh.len() - vals.iter().map(|(n, _)| n.len() + 2).sum::<usize>();
            if best.as_ref().is_none_or(|b| lit_len > b.0) {
                best = Some((lit_len, en, vals));
            }
        }
    }
    match best {
        Some((_, en, vals)) => {
            let vals: Vec<(String, String)> = vals
                .into_iter()
                .map(|(n, v)| {
                    let v = if depth < 3 {
                        translate_depth(tables, v, depth + 1)
                    } else {
                        v.to_string()
                    };
                    (n, v)
                })
                .collect();
            let args: Vec<(&str, &str)> =
                vals.iter().map(|(n, v)| (n.as_str(), v.as_str())).collect();
            fill(en, &args)
        }
        None => msg.to_string(),
    }
}

impl crate::Core {
    /// 这个人 / Agent 设的语言（没设是 None）。
    pub async fn locale_of(&self, user_id: &str) -> Option<Lang> {
        self.storage
            .user_prefs(user_id)
            .await
            .ok()?
            .locale
            .as_deref()
            .and_then(Lang::parse)
    }

    /// 这个人 / Agent 的语言：设过的，没设过用中文。
    pub async fn lang_of(&self, user_id: &str) -> Lang {
        self.locale_of(user_id).await.unwrap_or_default()
    }

    /// oad-core 的一句话。
    pub fn t(&self, lang: Lang, zh: &str, args: &[(&str, &str)]) -> String {
        t_in(&[CORE], lang, zh, args)
    }
}

/// oad-core 自己的话（错误信息、通知），也包括 oad-doc 的错误。
pub static CORE: Table = &[
    // 第 6 阶段：JWT、S3、翻页
    (
        "OAA_AUTH=jwt 要给 OAA_JWT_SECRET 或 OAA_JWT_JWKS_URL",
        "OAA_AUTH=jwt needs OAA_JWT_SECRET or OAA_JWT_JWKS_URL",
    ),
    (
        "cursor 不对：用上一页给的 next_cursor",
        "Invalid cursor: use the next_cursor from the previous page",
    ),
    ("OAA_BLOB_URL 不对：{e}", "Invalid OAA_BLOB_URL: {e}"),
    (
        "OAA_BLOB_URL 要是 s3://bucket/前缀",
        "OAA_BLOB_URL must be s3://bucket/prefix",
    ),
    ("OAA_BLOB_URL 里没有 bucket", "OAA_BLOB_URL has no bucket"),
    ("S3 要设 AWS_ACCESS_KEY_ID", "S3 needs AWS_ACCESS_KEY_ID"),
    (
        "S3 要设 AWS_SECRET_ACCESS_KEY",
        "S3 needs AWS_SECRET_ACCESS_KEY",
    ),
    ("取 JWKS 失败：{e}", "Fetching JWKS failed: {e}"),
    ("JWKS 格式不对：{e}", "Invalid JWKS: {e}"),
    ("S3 请求失败：{e}", "S3 request failed: {e}"),
    ("S3 返回 {status}", "S3 returned {status}"),
    ("S3 bucket 不存在", "S3 bucket does not exist"),
    // 页面、块
    ("页面 {id} 不存在", "Page {id} not found"),
    // 表结构给 Agent 看（dbengine::schema_text）
    (
        "：《{name}》那边关联的反向，自动算",
        ": reverse side of the relation in \"{name}\", computed",
    ),
    ("：指向《{name}》的行", ": rows of \"{name}\""),
    (
        "：沿「{rel}」取「{prop}」，{agg}",
        ": \"{prop}\" via \"{rel}\", {agg}",
    ),
    ("，格式 {format}", ", format {format}"),
    (" · 只读", " · read-only"),
    ("页面不存在", "Page not found"),
    ("父页面 {parent} 不存在", "Parent page {parent} not found"),
    ("找不到块 {id}", "Block {id} not found"),
    ("第 {n} 步：{why}", "Step {n}: {why}"),
    ("ops 是空的", "ops is empty"),
    (
        "after={id} 不是同级页面",
        "after={id} is not a sibling page",
    ),
    (
        "不能移到自己或子页面下面",
        "Can't move a page under itself or its subpages",
    ),
    ("只读权限", "Read-only access"),
    ("不是这个工作区的成员", "Not a member of this workspace"),
    ("工作区 {id} 不存在", "Workspace {id} not found"),
    // 协同、版本
    ("服务器正在关闭", "Server is shutting down"),
    (
        "页面 {id} 加载或处理失败",
        "Failed to load or process page {id}",
    ),
    ("页面 {id} 加载失败", "Failed to load page {id}"),
    (
        "base 要和写入者一起给",
        "base must be given together with a writer",
    ),
    ("base 版本不对：{e}", "Invalid base version: {e}"),
    ("存版本失败", "Failed to save version"),
    ("没有第 {v} 版", "Version {v} not found"),
    ("读不出这一版：{e}", "Can't read this version: {e}"),
    ("恢复到第 {v} 版", "Restored version {v}"),
    // oad-doc
    ("增量格式不对：{e}", "Malformed update: {e}"),
    ("合并增量失败：{e}", "Failed to apply update: {e}"),
    ("版本不对：{m}", "Invalid version: {m}"),
    ("时钟超出范围", "clock out of range"),
    ("删除集超出范围", "delete set out of range"),
    // 错误类型
    ("存储出错：{e}", "Storage error: {e}"),
    ("内部错误：{e}", "Internal error: {e}"),
    ("写线程已退出", "Writer thread has exited"),
    ("数据库地址不对：{e}", "Invalid database URL: {e}"),
    ("schema 名不合法：{s}", "Invalid schema name: {s}"),
    ("建 {path}：{e}", "Create {path}: {e}"),
    ("改动没存进去，请重试", "The change wasn't saved, try again"),
    // 单进程锁（storage::instance）
    (
        "另一个服务器进程正在用这个数据库（库 {db}，schema {schema}）。一个数据库只支持一个服务器进程：先停掉另一个进程再启动",
        "Another server process is already using this database (database {db}, schema {schema}). Only one server process per database is supported: stop the other process first",
    ),
    (
        "另一个服务器进程正在用这个数据目录（{dir}）。一个数据库只支持一个服务器进程：先停掉另一个进程再启动",
        "Another server process is already using this data directory ({dir}). Only one server process per database is supported: stop the other process first",
    ),
    (
        "服务器进程正在用这个数据库，库的表结构是第 {have} 版，这个程序要第 {want} 版：用和服务器同一个版本的程序运行这个命令，或者先停掉服务器",
        "A server process is using this database, whose schema is at version {have} while this program needs version {want}: run this command with the same version as the server, or stop the server first",
    ),
    (
        "和数据库的连接断了，这个进程不再拿着库 {db}（schema {schema}）的单进程锁，已停止写入：重启服务器进程",
        "The connection to the database was lost, so this process no longer holds the single-process lock on database {db} (schema {schema}) and has stopped writing: restart the server process",
    ),
    (
        "集群里别的节点接替了这个节点，这个进程已停止写入：重启服务器进程",
        "Another cluster node has taken over from this one, so this process has stopped writing: restart the server process",
    ),
    (
        "打不开锁文件 {path}：{e}",
        "Can't open lock file {path}: {e}",
    ),
    ("锁不上 {path}：{e}", "Can't lock {path}: {e}"),
    (
        "拿单进程锁的线程退出了",
        "The thread taking the single-process lock exited",
    ),
    // 登录、成员、邀请
    (
        "当前登录方式不支持密码登录",
        "Password sign-in isn't supported by the current auth mode",
    ),
    ("邮箱或密码不对", "Wrong email or password"),
    ("邮箱格式不对", "Invalid email address"),
    ("密码至少 8 位", "Password must be at least 8 characters"),
    (
        "邮箱 {email} 已经注册过",
        "Email {email} is already registered",
    ),
    ("名字不能是空的", "Name can't be empty"),
    ("Agent 不能管成员", "Agents can't manage members"),
    (
        "只有管理员能管成员和邀请",
        "Only admins can manage members and invites",
    ),
    (
        "不能邀请比自己权限高的角色",
        "Can't invite a role higher than your own",
    ),
    (
        "expires_in 要是正数（秒）",
        "expires_in must be a positive number (seconds)",
    ),
    ("没有这个邀请", "Invite not found"),
    ("邀请链接无效", "Invalid invite link"),
    ("邀请链接已失效", "Invite link has expired"),
    ("Agent 不能接受邀请", "Agents can't accept invites"),
    (
        "当前登录方式不支持注册",
        "Sign-up isn't supported by the current auth mode",
    ),
    ("这个站点不开放注册", "Sign-up is closed on this site"),
    ("要凭邀请链接注册", "Sign-up requires an invite link"),
    ("只有所有者能改所有者", "Only owners can change owners"),
    (
        "不能给比自己权限高的角色",
        "Can't grant a role higher than your own",
    ),
    (
        "工作区至少要有一个所有者",
        "A workspace needs at least one owner",
    ),
    ("只有所有者能移出所有者", "Only owners can remove owners"),
    (
        "Agent 在 Agent 设置里撤销",
        "Revoke agents in agent settings",
    ),
    (
        "不认识的时区 {tz}（要写 IANA 名字，如 Asia/Shanghai）",
        "Unknown time zone {tz} (use an IANA name such as Asia/Shanghai)",
    ),
    ("头像要是网址", "Avatar must be a URL"),
    (
        "当前登录方式不支持改密码",
        "Changing the password isn't supported by the current auth mode",
    ),
    ("现在的密码不对", "Current password is wrong"),
    (
        "不支持的语言 {s}（只能是 zh、en）",
        "Unsupported language {s} (must be zh or en)",
    ),
    // Agent
    ("名字要 1 到 40 个字", "Name must be 1 to 40 characters"),
    (
        "名字里不能有空白和 @ [ ] ( ) < > 引号 逗号（@ 的时候要用）",
        "Name can't contain whitespace, @ [ ] ( ) < >, quotes or commas (they're used for @mentions)",
    ),
    (
        "只有 admin 权限的 Agent 能管 Agent",
        "Only agents with admin scope can manage agents",
    ),
    ("Agent 不能管自己", "An agent can't manage itself"),
    ("Agent {id} 不存在", "Agent {id} not found"),
    ("Agent 不存在", "Agent not found"),
    ("Agent 已撤销", "Agent has been revoked"),
    (
        "这个工作区已经有叫 {name} 的 Agent",
        "This workspace already has an agent named {name}",
    ),
    ("建 Agent 失败", "Failed to create agent"),
    // 通知、webhook
    ("webhook 地址不对：{e}", "Invalid webhook URL: {e}"),
    ("webhook 只能是 http(s)", "webhook must be http(s)"),
    ("webhook 地址不允许：{e}", "webhook URL not allowed: {e}"),
    ("没有设 webhook", "No webhook set"),
    (
        "只有 Agent 能收 Agent 通知",
        "Only agents can receive agent notifications",
    ),
    ("不允许连接的地址：{e}", "Address not allowed: {e}"),
    ("{host}: 解析不出地址", "{host}: can't resolve address"),
    // 评论
    (
        "notify 只能是 false 或 [\"agent:<id>\", ...]",
        "notify must be false or [\"agent:<id>\", ...]",
    ),
    (
        "评论串 {thread_id} 不存在",
        "Comment thread {thread_id} not found",
    ),
    ("评论 {id} 不存在", "Comment {id} not found"),
    ("只能改自己的评论", "You can only edit your own comments"),
    ("只能删自己的评论", "You can only delete your own comments"),
    ("评论不能是空的", "Comment can't be empty"),
    ("评论太长了", "Comment is too long"),
    // 写给 Agent 的通知（prompt_for）
    ("（无标题）", "(Untitled)"),
    (
        "你在 Open Agent Artifacts 里被叫到了。{who} 在页面《{title}》（page_id: {page}）的块 ⟦{block}⟧ 上写了评论：",
        "You were mentioned in Open Agent Artifacts. {who} commented on block ⟦{block}⟧ of page \"{title}\" (page_id: {page}):",
    ),
    (
        "你在 Open Agent Artifacts 里被叫到了。{who} 在页面《{title}》（page_id: {page}）的块 ⟦{block}⟧ 上回复了评论：",
        "You were mentioned in Open Agent Artifacts. {who} replied to a comment on block ⟦{block}⟧ of page \"{title}\" (page_id: {page}):",
    ),
    (
        "你在 Open Agent Artifacts 里被叫到了。{who} 在页面《{title}》（page_id: {page}）里写了评论：",
        "You were mentioned in Open Agent Artifacts. {who} commented on page \"{title}\" (page_id: {page}):",
    ),
    (
        "你在 Open Agent Artifacts 里被叫到了。{who} 在页面《{title}》（page_id: {page}）里回复了评论：",
        "You were mentioned in Open Agent Artifacts. {who} replied to a comment on page \"{title}\" (page_id: {page}):",
    ),
    ("选中的原文：「{quote}」", "Selected text: \"{quote}\""),
    ("评论：{body}", "Comment: {body}"),
    (
        "先用 read_page(page_id: \"{page}\") 看上下文，用 list_comments 看这串之前的对话。\
回复评论用 comment(thread_id: \"{thread}\", body: \"...\")；要改页面用 edit_page(page_id, base, ops)（base 来自 read_page）；\
处理完用 comment(thread_id: \"{thread}\", resolve: true) 把这串标成已解决。",
        "First call read_page(page_id: \"{page}\") for context, and list_comments to see the earlier messages in this thread. \
Reply with comment(thread_id: \"{thread}\", body: \"...\"); to edit the page use edit_page(page_id, base, ops) (base comes from read_page); \
when done, mark the thread resolved with comment(thread_id: \"{thread}\", resolve: true).",
    ),
    (
        "先用 read_page(page_id: \"{page}\") 看上下文。\
回复评论用 comment(thread_id: \"{thread}\", body: \"...\")；要改页面用 edit_page(page_id, base, ops)（base 来自 read_page）；\
处理完用 comment(thread_id: \"{thread}\", resolve: true) 把这串标成已解决。",
        "First call read_page(page_id: \"{page}\") for context. \
Reply with comment(thread_id: \"{thread}\", body: \"...\"); to edit the page use edit_page(page_id, base, ops) (base comes from read_page); \
when done, mark the thread resolved with comment(thread_id: \"{thread}\", resolve: true).",
    ),
    // 文件、链接解析
    ("不合法的内容键：{key}", "Invalid content key: {key}"),
    ("文件太大（最多 {n} MB）", "File too large (max {n} MB)"),
    ("文件是空的", "File is empty"),
    ("内容不见了", "Content is missing"),
    ("文件不存在", "File not found"),
    ("网址不对", "Invalid URL"),
    ("解析失败", "Failed to fetch preview"),
    ("没有开链接解析", "Link previews are not enabled"),
    // 搜索、分享、回收站
    ("要给搜索词", "A search query is required"),
    (
        "kind 只能是 page、row、all，不是 {k}",
        "kind must be page, row or all, not {k}",
    ),
    ("这个页面没有分享", "This page isn't shared"),
    (
        "库里的一行不能单独分享，分享整个库",
        "A database row can't be shared on its own; share the whole database",
    ),
    (
        "分享链接无效或已关闭",
        "Share link is invalid or has been turned off",
    ),
    ("这个页面不在回收站里", "This page isn't in the trash"),
    (
        "这一行所在的库也在回收站里，先恢复库",
        "This row's database is also in the trash; restore the database first",
    ),
    (
        "要先移到回收站才能彻底删除",
        "Move it to the trash before deleting it permanently",
    ),
    // 数据库
    ("{db_id} 不是数据库", "{db_id} is not a database"),
    ("数据库 {db_id} 不存在", "Database {db_id} not found"),
    ("数据库 {db_id} 没有视图", "Database {db_id} has no views"),
    ("数据库不存在", "Database not found"),
    ("没有要加的行", "No rows to add"),
    ("一次最多加 1 万行", "At most 10,000 rows per request"),
    ("第 {n} 行：{why}", "Row {n}: {why}"),
    ("没有按钮「{key}」", "No button \"{key}\""),
    ("库里没有行 {row_id}", "No row {row_id} in this database"),
    (
        "after 不是这个库里的行",
        "after is not a row in this database",
    ),
    (
        "第 {seq} 次没有格子改动",
        "Change #{seq} has no cell changes",
    ),
    ("加了一行", "Added a row"),
    ("删了一行", "Deleted a row"),
    ("至少要有一个视图", "At least one view is required"),
    ("视图要是对象", "Each view must be an object"),
    ("视图要是数组", "Views must be an array"),
    ("没有视图 {view_id}", "View {view_id} not found"),
    ("要是对象", "Must be an object"),
    ("最后一个视图不能删", "Can't delete the last view"),
    ("视图不对：{e}", "Invalid view: {e}"),
    ("sorts 不对：{e}", "Invalid sorts: {e}"),
    (
        "公开链接里不能按「{name}」筛选、排序：不给看是谁",
        "Public links can't filter or sort by \"{name}\": they don't show who people are",
    ),
    ("查询的格式不对：{e}", "Invalid query: {e}"),
    (
        "不认识的视图类型 {t}（只能是 {list}）",
        "Unknown view type {t} (must be one of {list})",
    ),
    ("CSV 读不了：{e}", "Can't read CSV: {e}"),
    ("CSV 是空的", "CSV is empty"),
    ("最多 {n} 列", "At most {n} columns"),
    ("最多导入 {n} 行", "At most {n} rows can be imported"),
    // 表结构
    ("表结构不对：{e}", "Invalid schema: {e}"),
    ("表结构里没有标题", "Schema has no title"),
    (
        "每个属性要是 { name, type, ... }",
        "Each property must be { name, type, ... }",
    ),
    ("不认识的类型「{t}」", "Unknown type \"{t}\""),
    ("属性要有名字", "Property needs a name"),
    (
        "有两个叫「{name}」的属性",
        "Two properties are named \"{name}\"",
    ),
    ("「{name}」的类型不认识", "Unknown type for \"{name}\""),
    ("只能有一个标题属性", "Only one title property is allowed"),
    ("type 要是字符串", "type must be a string"),
    (
        "不认识的类型「{s}」，能用的：{list}",
        "Unknown type \"{s}\"; available: {list}",
    ),
    ("名字要是字符串", "name must be a string"),
    (
        "已经有叫「{name}」的属性了",
        "A property named \"{name}\" already exists",
    ),
    (
        "要给 prop（属性的 key 或名字）",
        "prop is required (property key or name)",
    ),
    (
        "没有属性「{r}」，现在有：{list}",
        "No property \"{r}\"; existing: {list}",
    ),
    ("options 要是数组", "options must be an array"),
    (
        "选项要是名字或 { name, color? }",
        "Each option must be a name or { name, color? }",
    ),
    ("选项要有名字", "Option needs a name"),
    ("formula 要是字符串", "formula must be a string"),
    ("「{name}」不是关联", "\"{name}\" is not a relation"),
    ("关联的库 {t} 不存在", "Related database {t} not found"),
    (
        "看不到「{name}」关联的库，不能改这一列",
        "You can't see the database \"{name}\" links to, so you can't change this column",
    ),
    (
        "看不到「{name}」关联的库，不能改这一列的类型和设置",
        "You can't see the database \"{name}\" links to, so you can't change this column's type or settings",
    ),
    (
        "关联的库里没有属性「{t}」",
        "The related database has no property \"{t}\"",
    ),
    ("不认识的汇总方式「{f}」", "Unknown rollup function \"{f}\""),
    ("没有要改的", "Nothing to change"),
    ("每个改动都要是一个对象", "Each change must be an object"),
    ("最多 {n} 个属性", "At most {n} properties"),
    (
        "已经有标题了，只能有一个",
        "There's already a title; only one is allowed",
    ),
    ("标题不能删", "The title can't be deleted"),
    ("标题总在第一个", "The title always comes first"),
    ("要给 type", "type is required"),
    ("标题的类型不能改", "The title's type can't be changed"),
    (
        "「{name}」是另一个库的关联在这边的一半，不能改类型（不要了就删掉）",
        "\"{name}\" is this side of another database's relation; its type can't be changed (delete it if you don't need it)",
    ),
    (
        "「{name}」不是单选、多选或状态，没有选项",
        "\"{name}\" is not a select, multi-select or status; it has no options",
    ),
    ("「{name}」不是公式", "\"{name}\" is not a formula"),
    ("每个改动要有 op", "Each change needs an op"),
    (
        "不认识的改动 {k}（能用的：add、rename、change_type、delete、set_options、set_formula、update、move）",
        "Unknown change {k} (available: add, rename, change_type, delete, set_options, set_formula, update, move)",
    ),
    ("「{name}」：{msg}", "\"{name}\": {msg}"),
    (
        "{msg}（第 {i} 个字附近：{src}）",
        "{msg} (near character {i}: {src})",
    ),
    ("没有第 {seq} 次表结构改动", "No schema change #{seq}"),
    // 表结构改动的说明（schema_summary）
    ("撤销了第 {seq} 次改动", "Undid change #{seq}"),
    ("加了「{name}」", "Added \"{name}\""),
    ("删了「{name}」", "Deleted \"{name}\""),
    (
        "「{from}」改名为「{name}」",
        "Renamed \"{from}\" to \"{name}\"",
    ),
    ("「{name}」改了类型", "Changed the type of \"{name}\""),
    ("改了「{name}」的选项", "Changed the options of \"{name}\""),
    ("改了「{name}」的公式", "Changed the formula of \"{name}\""),
    ("挪了「{name}」", "Moved \"{name}\""),
    ("改了「{name}」", "Changed \"{name}\""),
    ("加了选项", "Added options"),
    ("改了表结构", "Changed the schema"),
    ("，", ", "),
    // 作品（artifacts）
    ("作品 {id} 不存在", "Artifact {id} not found"),
    ("作品 {id} 没有 v{seq}", "Artifact {id} has no v{seq}"),
    (
        "作品 {id} 没有共享状态",
        "Artifact {id} has no shared state",
    ),
    (
        "{id} 是作品，不是文档：用 /artifacts/{id}（MCP 用 read_artifact）",
        "{id} is an artifact, not a document: use /artifacts/{id} (read_artifact in MCP)",
    ),
    (
        "路径「{path}」不对：{why}",
        "Invalid path \"{path}\": {why}",
    ),
    ("路径不能是空的", "The path can't be empty"),
    ("超过 512 字节", "longer than 512 bytes"),
    ("不能以 / 开头或结尾", "it can't start or end with /"),
    ("不能有反斜杠", "backslashes aren't allowed"),
    ("不能有控制字符", "control characters aren't allowed"),
    (
        "不能有空段、. 或 ..",
        "empty, . or .. segments aren't allowed",
    ),
    (
        "__oaa/ 开头的路径是保留的",
        "paths starting with __oaa/ are reserved",
    ),
    (
        "状态的键要 1–256 个字符",
        "State keys must be 1–256 characters",
    ),
    (
        "状态的键不能有控制字符",
        "State keys can't contain control characters",
    ),
    (
        "不认识的能力 {k}（能用的：{list}）",
        "Unknown capability {k} (available: {list})",
    ),
    (
        "capabilities 要是对象，如 {\"state\": {}}",
        "capabilities must be an object, e.g. {\"state\": {}}",
    ),
    (
        "能力 {k} 的设置要是对象",
        "The settings of capability {k} must be an object",
    ),
    ("能力声明太大了", "The capability declaration is too large"),
    (
        "作品没有声明 {cap} 能力",
        "The artifact hasn't declared the {cap} capability",
    ),
    ("edits 是空的", "edits is empty"),
    ("第 {n} 段的 old_text 是空的", "Edit {n}: old_text is empty"),
    (
        "第 {n} 段的 old_text 在文件里找不到（要和文件原文一字不差，包括空白）",
        "Edit {n}: old_text was not found in the file (it must match the file exactly, including whitespace)",
    ),
    (
        "第 {n} 段的 old_text 在文件里出现了不止一次，多带一些上下文让它唯一",
        "Edit {n}: old_text appears more than once in the file; include more context to make it unique",
    ),
    ("zip 读不出来：{e}", "Can't read the zip: {e}"),
    (
        "一个版本最多 {n} 个文件",
        "A version can have at most {n} files",
    ),
    (
        "文件 {path} 太大（单个文件最多 {n} MB）",
        "File {path} is too large (at most {n} MB per file)",
    ),
    (
        "一个版本的文件合计不能超过 {n} MB",
        "The files of a version can total at most {n} MB",
    ),
    (
        "文件 {path} 的 content_base64 不是 base64",
        "content_base64 of file {path} is not valid base64",
    ),
    (
        "文件 {path} 要给 content 或 content_base64（恰好一个）",
        "File {path} needs exactly one of content or content_base64",
    ),
    ("文件 {path} 给了两次", "File {path} was given twice"),
    ("作品要有 index.html", "An artifact must have an index.html"),
    ("作品里没有文件 {path}", "The artifact has no file {path}"),
    (
        "文件 {path} 不是文本，只能整个替换",
        "File {path} is not text; replace the whole file instead",
    ),
    ("文件 {id} 不存在", "File {id} not found"),
    (
        "base_version {base} 不是最新版（最新是 v{live}），先读最新版再改",
        "base_version {base} is not the latest version (the latest is v{live}); read the latest version and try again",
    ),
    ("状态里没有 {key}", "No state key {key}"),
    (
        "状态的值太大了（序列化后最多 {n} KB）",
        "The state value is too large (at most {n} KB serialized)",
    ),
    (
        "共享状态最多 {n} 个键",
        "Shared state can have at most {n} keys",
    ),
    (
        "共享状态合计不能超过 {n} 字节",
        "Shared state can total at most {n} bytes",
    ),
    (
        "状态 {key} 已经被改过（现在是 rev {rev}）",
        "State {key} has changed (now rev {rev})",
    ),
    ("状态 {key} 现在不存在", "State {key} doesn't exist now"),
    // 共享状态的写入规则（state 的 write / rules）
    (
        "state.write 不认识：{x}（能用 editors、own、all）",
        "Unknown state.write rule: {x} (use editors, own or all)",
    ),
    (
        "state.rules 最多 {n} 条",
        "state.rules can have at most {n} rules",
    ),
    (
        "state.rules 的前缀最长 {n} 个字符",
        "Prefixes in state.rules can be at most {n} characters",
    ),
    (
        "state.rules 里前缀 {p} 的规则不认识：{x}（能用 editors、own、all）",
        "Unknown rule for prefix {p} in state.rules: {x} (use editors, own or all)",
    ),
    (
        "state.rules 要是对象：键的前缀 → 规则，如 {\"votes/\": \"own\"}",
        "state.rules must be an object mapping key prefixes to rules, e.g. {\"votes/\": \"own\"}",
    ),
    (
        "只有对作品有编辑权限的人能写状态 {key}（声明里 state.rules 的前缀 {p} 是 editors）",
        "Only people who can edit the artifact can write state {key} (the declared state.rules prefix {p} is editors)",
    ),
    (
        "只有对作品有编辑权限的人能写状态 {key}（声明里 state.write 是 editors）",
        "Only people who can edit the artifact can write state {key} (the declared state.write is editors)",
    ),
    (
        "只有对作品有编辑权限的人能写状态 {key}（共享状态默认是 editors，声明里的 state.write、state.rules 可以放开）",
        "Only people who can edit the artifact can write state {key} (shared state defaults to editors; state.write and state.rules in the declaration can open it up)",
    ),
    (
        "状态 {key} 是别人建的，只有建它的人能改、删（声明里 state.rules 的前缀 {p} 是 own）",
        "State {key} was created by someone else; only its creator can change or delete it (the declared state.rules prefix {p} is own)",
    ),
    (
        "状态 {key} 是别人建的，只有建它的人能改、删（声明里 state.write 是 own）",
        "State {key} was created by someone else; only its creator can change or delete it (the declared state.write is own)",
    ),
    (
        "anchor.data 太大了（最多 4 KB）",
        "anchor.data is too large (at most 4 KB)",
    ),
    (
        "你在 Open Agent Artifacts 里被叫到了。{who} 在作品《{title}》（artifact_id: {id}，最新版 v{v}）上写了评论：",
        "You were mentioned in Open Agent Artifacts. {who} commented on the artifact \"{title}\" (artifact_id: {id}, latest version v{v}):",
    ),
    (
        "你在 Open Agent Artifacts 里被叫到了。{who} 在作品《{title}》（artifact_id: {id}，最新版 v{v}）上回复了评论：",
        "You were mentioned in Open Agent Artifacts. {who} replied to a comment on the artifact \"{title}\" (artifact_id: {id}, latest version v{v}):",
    ),
    (
        "锚点（页面给的数据）：{anchor}",
        "Anchor (data from the page): {anchor}",
    ),
    (
        "先用 read_artifact(artifact_id: \"{id}\") 看作品现在的样子（要看这串之前的对话用 list_comments）。\
要改作品：小改用 edit_artifact(artifact_id, base_version: {v}, edits)，大改用 publish_artifact(artifact_id, base_version: {v}, files)；\
版本冲突就重新 read_artifact 再改。回复评论用 comment(thread_id: \"{thread}\", body: \"...\")；\
处理完用 comment(thread_id: \"{thread}\", resolve: true) 把这串标成已解决。",
        "First call read_artifact(artifact_id: \"{id}\") to see the artifact as it is now (list_comments shows the earlier messages in this thread). \
To change it, use edit_artifact(artifact_id, base_version: {v}, edits) for small changes or publish_artifact(artifact_id, base_version: {v}, files) for larger ones; \
on a version conflict, read_artifact again and retry. Reply with comment(thread_id: \"{thread}\", body: \"...\"); \
when done, mark the thread resolved with comment(thread_id: \"{thread}\", resolve: true).",
    ),
    // 作品 M2：db、databases、agent、sample
    (
        "集合名「{name}」不对：要 1–64 个字符，只能是字母、数字、_、-",
        "Invalid collection name \"{name}\": use 1–64 letters, digits, _ or -",
    ),
    (
        "行 id「{id}」不对：要 1–64 个字符，只能是字母、数字、_、-",
        "Invalid row id \"{id}\": use 1–64 letters, digits, _ or -",
    ),
    (
        "db.collections 要是对象，如 {\"signups\": {\"read\": \"all\", \"write\": \"own\"}}",
        "db.collections must be an object, e.g. {\"signups\": {\"read\": \"all\", \"write\": \"own\"}}",
    ),
    (
        "db 最多声明 {n} 个集合",
        "db can declare at most {n} collections",
    ),
    (
        "集合 {name} 的 {k} 规则不认识：{x}（能用 all、own、editors、none）",
        "Unknown {k} rule for collection {name}: {x} (use all, own, editors or none)",
    ),
    (
        "集合 {name} 的规则要是对象，如 {\"read\": \"all\", \"write\": \"own\"}",
        "The rules of collection {name} must be an object, e.g. {\"read\": \"all\", \"write\": \"own\"}",
    ),
    (
        "这个集合只有对作品有编辑权限的人能读",
        "Only people who can edit the artifact can read this collection",
    ),
    (
        "这个集合只有 agent 能读",
        "Only agents can read this collection",
    ),
    (
        "这个集合只能改、删自己建的行",
        "In this collection you can only change or delete rows you created",
    ),
    (
        "这个集合只有对作品有编辑权限的人能写",
        "Only people who can edit the artifact can write to this collection",
    ),
    (
        "这个集合只有 agent 能写",
        "Only agents can write to this collection",
    ),
    ("公开链接只能看", "Public links are read-only"),
    (
        "公开链接只能读所有人都能读的集合",
        "Public links can only read collections everyone can read",
    ),
    (
        "这个集合只能读自己建的行",
        "In this collection you can only read rows you created",
    ),
    ("order 不能只有 -", "order can't be just -"),
    (
        "where 里 $by 只能是 \"me\"",
        "$by in where can only be \"me\"",
    ),
    (
        "where 里不认识 {k}（只支持字段等值和 $by: \"me\"）",
        "Unknown {k} in where (only field equality and $by: \"me\" are supported)",
    ),
    (
        "where 要是 JSON 对象，如 {\"status\": \"open\"}",
        "where must be a JSON object, e.g. {\"status\": \"open\"}",
    ),
    (
        "cursor 不对（用上一页返回的 cursor）",
        "Invalid cursor (use the cursor returned with the previous page)",
    ),
    (
        "集合 {collection} 里没有行 {id}",
        "Collection {collection} has no row {id}",
    ),
    ("data 要是 JSON 对象", "data must be a JSON object"),
    (
        "一行的数据太大了（序列化后最多 {n} KB）",
        "The row is too large (at most {n} KB serialized)",
    ),
    (
        "集合 {collection} 的行 {id} 已经被改过（现在是 rev {rev}）",
        "Row {id} in collection {collection} has changed (now rev {rev})",
    ),
    (
        "集合 {collection} 里已经有行 {id}",
        "Collection {collection} already has a row {id}",
    ),
    (
        "集合 {collection} 的行 {id} 现在不存在",
        "Row {id} in collection {collection} doesn't exist now",
    ),
    (
        "作品的数据最多 {n} 行",
        "An artifact's data can have at most {n} rows",
    ),
    (
        "作品的数据最多 {n} 个集合",
        "An artifact's data can have at most {n} collections",
    ),
    (
        "作品的数据合计不能超过 {n} MB",
        "An artifact's data can total at most {n} MB",
    ),
    (
        "databases.ids 要是库的 page_id 的数组",
        "databases.ids must be an array of database page_ids",
    ),
    (
        "databases 最多列 50 个库",
        "databases can list at most 50 databases",
    ),
    (
        "databases.write 要是 true 或 false",
        "databases.write must be true or false",
    ),
    (
        "agent.name 要是 agent 的名字（1–100 个字符）",
        "agent.name must be an agent's name (1–100 characters)",
    ),
    (
        "databases 里的 {id} 不能用：{why}",
        "Can't use {id} in databases: {why}",
    ),
    (
        "limit 要在 1 到 200 之间",
        "limit must be between 1 and 200",
    ),
    (
        "cursor 不对：用上一页返回的 cursor",
        "Invalid cursor: pass the cursor returned by the previous page",
    ),
    ("sort 只支持 updated", "sort only supports updated"),
    // 作品类型（M3）
    (
        "type.json 的 runtime 是 {r}，这个服务器只认识 {known}",
        "type.json's runtime is {r}; this server only knows {known}",
    ),
    (
        "{path} 不在 {root} 下面：类型作品自己的文件只能放在 {root} 里，别的路径是类型的",
        "{path} isn't under {root}: an artifact made from a type can only have its own files in {root}; other paths belong to the type",
    ),
    (
        "作品的类型 {id}（{major}.x）不可用：先装回这个类型，或者换一个装着的大版本",
        "The artifact's type {id} ({major}.x) is unavailable: reinstall the type, or switch to an installed major version",
    ),
    (
        "类型作品要有主内容文件 {index}（类型的模板里没有，要自己给）",
        "An artifact made from this type needs the main content file {index} (the type's template doesn't have it; provide it)",
    ),
    ("缺 {index}", "{index} is missing"),
    (
        "主内容文件 {index} 不是合法的 JSON：{e}",
        "The main content file {index} isn't valid JSON: {e}",
    ),
    (
        "主内容文件 {index} 不符合类型的 schema（{n} 处，见 errors）",
        "The main content file {index} doesn't match the type's schema ({n} problems, see errors)",
    ),
    (
        "类型 {id} 没有声明 {cap} 能力，从它建的作品也不能声明（作品只能改类型声明了的能力的设置）",
        "Type {id} doesn't declare the {cap} capability, so artifacts made from it can't declare it either (an artifact can only change the settings of capabilities its type declares)",
    ),
    ("类型 {id} 不存在", "Type {id} not found"),
    ("类型 {id} 没有 {v} 版", "Type {id} has no version {v}"),
    ("类型 {id} 没有文件 {path}", "Type {id} has no file {path}"),
    (
        "类型 {id} 的 {version} 版已经装过了",
        "Version {version} of type {id} is already installed",
    ),
    (
        "{id} 是内置类型的名字，工作区装的类型不能和它重名",
        "{id} is the name of a built-in type; a type installed in a workspace can't use the same name",
    ),
    (
        "还有 {n} 个作品在用类型 {id} 的这个大版本，不能卸载（先删掉这些作品，或者先装一个同一大版本的新版）",
        "{n} artifacts still use this major version of type {id}, so it can't be uninstalled (delete those artifacts first, or install a newer version with the same major version first)",
    ),
    (
        "{id} 是原生或内置类型，不能卸载",
        "{id} is a native or built-in type and can't be uninstalled",
    ),
    (
        "只有工作区管理员能装、卸类型",
        "Only workspace admins can install or uninstall types",
    ),
    (
        "{t} 是原生类型，不是作品：文档、数据库用各自的接口建（MCP 的 create_from_type 可以建文档）",
        "{t} is a native type, not an artifact: create documents and databases with their own endpoints (MCP's create_from_type can create documents)",
    ),
    (
        "自由作品没有类型，不能给 type_major",
        "A free-form artifact has no type; type_major isn't allowed",
    ),
    ("类型里没有 type.json", "The type has no type.json"),
    (
        "类型里没有 SKILL.md（给 agent 看的写作说明）",
        "The type has no SKILL.md (the writing guide for agents)",
    ),
    ("SKILL.md 要是 UTF-8 文本", "SKILL.md must be UTF-8 text"),
    ("类型里有重复的文件", "The type has duplicate files"),
    (
        "类型里的文件路径不对：{why}",
        "A file path in the type is invalid: {why}",
    ),
    (
        "一个类型最多 {n} 个文件",
        "A type can have at most {n} files",
    ),
    (
        "一个类型的文件合计不能超过 {n} MB",
        "A type's files can't exceed {n} MB in total",
    ),
    (
        "type.json 不是合法的 JSON：{e}",
        "type.json isn't valid JSON: {e}",
    ),
    (
        "type.json 要是一个 JSON 对象",
        "type.json must be a JSON object",
    ),
    ("type.json 缺 {field}", "type.json is missing {field}"),
    (
        "type.json 缺 runtime（现在写 \"1\"）",
        "type.json is missing runtime (currently \"1\")",
    ),
    (
        "type.json 的 runtime 要是字符串，如 \"1\"",
        "type.json's runtime must be a string, such as \"1\"",
    ),
    (
        "type.json 的 id「{id}」不对：要是 2–40 个小写字母、数字或 -",
        "type.json's id \"{id}\" is invalid: it must be 2-40 lowercase letters, digits or -",
    ),
    (
        "type.json 的 id 不能是 {id}（原生类型的名字）",
        "type.json's id can't be {id} (the name of a native type)",
    ),
    (
        "type.json 的 version「{version}」不是 semver（如 1.2.0）",
        "type.json's version \"{version}\" isn't semver (such as 1.2.0)",
    ),
    (
        "type.json 的 {field} 太长（最多 {max} 个字符）",
        "type.json's {field} is too long (at most {max} characters)",
    ),
    (
        "type.json 的 {field} 要是字符串",
        "type.json's {field} must be a string",
    ),
    (
        "type.json 的 icon 要是一个词或 emoji（最多 64 个字符）",
        "type.json's icon must be a word or an emoji (at most 64 characters)",
    ),
    (
        "type.json 的 entry「{entry}」要是 HTML 文件",
        "type.json's entry \"{entry}\" must be an HTML file",
    ),
    (
        "type.json 的 entry「{entry}」不能在 content.root（{root}）下面",
        "type.json's entry \"{entry}\" can't be under content.root ({root})",
    ),
    (
        "type.json 缺 content（至少要有 content.index：主内容文件）",
        "type.json is missing content (at least content.index, the main content file)",
    ),
    (
        "type.json 的 content 要是对象",
        "type.json's content must be an object",
    ),
    (
        "type.json 缺 content.index（主内容文件）",
        "type.json is missing content.index (the main content file)",
    ),
    (
        "type.json 的 content.index「{index}」要在 content.root（{root}）下面",
        "type.json's content.index \"{index}\" must be under content.root ({root})",
    ),
    (
        "type.json 的 content.root 和 content.template 不能互相包含",
        "type.json's content.root and content.template can't contain each other",
    ),
    (
        "type.json 的 {field} 不对：{why}",
        "type.json's {field} is invalid: {why}",
    ),
    (
        "type.json 的 capabilities 不对：{why}",
        "type.json's capabilities are invalid: {why}",
    ),
    (
        "type.json 的 entry 指向的文件 {path} 不存在",
        "The file {path} that type.json's entry points to doesn't exist",
    ),
    (
        "type.json 的 content.schema 指向的文件 {path} 不存在",
        "The file {path} that type.json's content.schema points to doesn't exist",
    ),
    (
        "类型的文件 {path} 不能放在 content.root（{root}）下面：那是作品自己的文件（初始内容放进 {tpl}）",
        "The type's file {path} can't be under content.root ({root}): that's for the artifact's own files (put initial content in {tpl})",
    ),
    (
        "模板里的文件 {path} 要在 {dir} 下面（复制进作品后要在 content.root 里）",
        "The template file {path} must be under {dir} (once copied into the artifact it must be in content.root)",
    ),
    (
        "模板里没有主内容文件 {path}",
        "The template doesn't have the main content file {path}",
    ),
    (
        "{path} 不是合法的 JSON：{e}",
        "{path} isn't valid JSON: {e}",
    ),
    (
        "{path} 不是能用的 JSON Schema：{e}",
        "{path} isn't a usable JSON Schema: {e}",
    ),
    (
        "模板里的主内容文件不符合 {path}：{why}",
        "The template's main content file doesn't match {path}: {why}",
    ),
    (
        "不能引用外部的 schema：{url}",
        "External schemas can't be referenced: {url}",
    ),
    ("网址不对：{e}", "Invalid URL: {e}"),
    (
        "只能从 http(s) 网址装",
        "Types can only be installed from http(s) URLs",
    ),
    ("网址不允许：{e}", "URL not allowed: {e}"),
    ("下载类型失败：{e}", "Downloading the type failed: {e}"),
    (
        "类型太大（最多 {n} MB）",
        "The type is too large (at most {n} MB)",
    ),
    (
        "找不到这个库，或者它不在作品所在的工作区",
        "the database doesn't exist or isn't in the artifact's workspace",
    ),
    ("你没有这个库的写权限", "you can't write to this database"),
    ("你没有这个库的读权限", "you can't read this database"),
    (
        "这个作品没有能接请求的 agent（声明里的名字找不到，作者和创建者也不是 agent）",
        "This artifact has no agent to take requests (the declared name wasn't found, and neither the author nor the creator is an agent)",
    ),
    (
        "你在 Open Agent Artifacts 里收到一个页面请求：{who} 在作品《{title}》（artifact_id: {id}，最新版 v{v}）的页面里发来了请求。",
        "You received a page request in Open Agent Artifacts: {who} sent a request from the page of the artifact \"{title}\" (artifact_id: {id}, latest version v{v}).",
    ),
    ("请求：{body}", "Request: {body}"),
    ("页面附带的数据：{data}", "Data from the page: {data}"),
    (
        "先用 read_artifact(artifact_id: \"{id}\") 看作品现在的样子。做完在这串里回复：comment(thread_id: \"{thread}\", body: \"...\")；\
需要改作品就发新版本（edit_artifact 或 publish_artifact，base_version: {v}）。\
最后用 comment(thread_id: \"{thread}\", resolve: true) 把这串标成已解决，页面上这条请求就显示为已完成。",
        "First call read_artifact(artifact_id: \"{id}\") to see the artifact as it is now. When you're done, reply in this thread with comment(thread_id: \"{thread}\", body: \"...\"); \
if the artifact needs changes, publish a new version (edit_artifact or publish_artifact, base_version: {v}). \
Finally mark the thread resolved with comment(thread_id: \"{thread}\", resolve: true) so the page shows the request as done.",
    ),
    (
        "让模型写的次数太多了（每人每分钟最多 {n} 次）",
        "Too many model requests (at most {n} per person per minute)",
    ),
    (
        "服务器没有配置模型（OAA_LLM_BASE_URL、OAA_LLM_MODEL）",
        "The server has no model configured (OAA_LLM_BASE_URL, OAA_LLM_MODEL)",
    ),
    (
        "模型服务出错了（HTTP {status}）",
        "The model service returned an error (HTTP {status})",
    ),
    ("连不上模型服务", "Can't reach the model service"),
    (
        "messages 最多 {n} 条",
        "messages can have at most {n} items",
    ),
    (
        "messages 里的 role 只能是 user 或 assistant",
        "role in messages must be user or assistant",
    ),
    ("要给 prompt 或 messages", "Give prompt or messages"),
    (
        "文字太长了（合计最多 {n} KB）",
        "The text is too long (at most {n} KB in total)",
    ),
    ("图片合计最多 {n} MB", "Images can total at most {n} MB"),
    (
        "images 要是图片的 data URL（data:image/...;base64,...）",
        "images must be image data URLs (data:image/...;base64,...)",
    ),
    ("带图片时要有一条 user 消息", "Images need a user message"),
    // M3：修订建议、导入导出
    (
        "块 {block} 上有没处理的整块建议 {sid}，先接受或拒绝它",
        "Block {block} has an unresolved whole-block suggestion {sid}; accept or reject it first",
    ),
    (
        "建议模式下第 {a} 步和第 {b} 步改到了同一块，分两次改",
        "In suggest mode, steps {a} and {b} touch the same block; split them into two edits",
    ),
    ("找不到建议 {sid}", "Suggestion {sid} not found"),
    (
        "{who} 接受了你在页面《{title}》（page_id: {page}）里提的建议 {ids}，改动已经写进正文。要接着改先用 read_page 看最新的内容。",
        "{who} accepted your suggestions {ids} on the page \"{title}\" (page_id: {page}); the changes are now part of the text. Use read_page to see the latest content before editing further.",
    ),
    (
        "{who} 拒绝了你在页面《{title}》（page_id: {page}）里提的建议 {ids}，正文恢复原样。要接着改先用 read_page 看最新的内容。",
        "{who} rejected your suggestions {ids} on the page \"{title}\" (page_id: {page}); the text is back to how it was. Use read_page to see the latest content before editing further.",
    ),
    (
        "不是 UTF-8 编码的 Markdown 文件",
        "Not a UTF-8 Markdown file",
    ),
    ("不是 Word 文档（docx）", "Not a Word document (docx)"),
    ("docx 坏了：{e}", "The docx is damaged: {e}"),
    ("docx 解开后太大", "The docx is too large when unpacked"),
    ("docx 读不了", "Can't read the docx"),
    ("docx 读不了：{e}", "Can't read the docx: {e}"),
    ("生成 docx 失败：{e}", "Failed to build the docx: {e}"),
    // M5：访问控制、用户组
    ("要有完全权限（full）", "Full access is required"),
    (
        "页面树刚被改过，请重试",
        "The page tree just changed; please try again",
    ),
    (
        "下面还有没在回收站里的页面，先把它们挪走",
        "Pages under it are not in the trash; move them away first",
    ),
    (
        "节点 {node_id} 和文件不在同一个工作区",
        "Node {node_id} is not in the file's workspace",
    ),
    (
        "节点 {node_id} 不存在（或者在回收站里）",
        "Node {node_id} not found (or it is in the trash)",
    ),
    (
        "没有原来上级的编辑权限，不能移走",
        "You can't move it out: you can't edit its current parent",
    ),
    (
        "移过去以后能看到这一页的人会变，要有这一页的完全权限才能这样移",
        "Moving it there would change who can see this page; you need full access to this page to move it there",
    ),
    (
        "行跟着所在的数据库，不能单独设访问权限",
        "A row follows its database; it can't have its own access settings",
    ),
    (
        "general 只能是 workspace、view、none，不是 {g}",
        "general must be workspace, view or none, not {g}",
    ),
    (
        "不继承时要给 general（workspace、view、none）",
        "Give general (workspace, view or none) when not inheriting",
    ),
    (
        "改完以后你自己就没有完全权限了：先把自己加进单子（full）",
        "You would no longer have full access afterwards: add yourself to the grants (full) first",
    ),
    ("单子太长了（最多 500 项）", "Too many grants (at most 500)"),
    (
        "role 只能是 viewer、editor、full，不是 {r}",
        "role must be viewer, editor or full, not {r}",
    ),
    (
        "{id} 不是这个工作区的成员",
        "{id} is not a member of this workspace",
    ),
    (
        "type 只能是 user、agent、group，不是 {t}",
        "type must be user, agent or group, not {t}",
    ),
    (
        "{id} 在单子里出现了两次",
        "{id} appears twice in the grants",
    ),
    ("组 {id} 不存在", "Group {id} not found"),
    ("组名不能是空的", "The group name can't be empty"),
    (
        "组名最多 100 个字",
        "The group name can be at most 100 characters",
    ),
    (
        "说明最多 2000 个字",
        "The description can be at most 2000 characters",
    ),
    (
        "已经有叫 {name} 的组了",
        "A group named {name} already exists",
    ),
    (
        "external 最多 200 个字",
        "external can be at most 200 characters",
    ),
    ("只有管理员能管用户组", "Only admins can manage user groups"),
    ("成员 {user_id} 不存在", "Member {user_id} not found"),
    (
        "成员 {user_id} 不在这个组里",
        "Member {user_id} is not in this group",
    ),
    ("无权查看", "No access"),
    // M5 审计、OIDC、工作区设置
    ("Agent 不能看审计日志", "Agents can't read the audit log"),
    (
        "只有管理员能看审计日志",
        "Only admins can read the audit log",
    ),
    (
        "OIDC 要配 OAA_OIDC_ISSUER 和 OAA_OIDC_CLIENT_ID",
        "OIDC needs OAA_OIDC_ISSUER and OAA_OIDC_CLIENT_ID",
    ),
    (
        "OAA_OIDC_ISSUER 要是 http(s):// 开头的地址",
        "OAA_OIDC_ISSUER must start with http(s)://",
    ),
    (
        "OIDC 登录只能和本地登录（OAA_AUTH=local）一起用",
        "OIDC login only works with local login (OAA_AUTH=local)",
    ),
    (
        "content_csp_sources 里的 {v} 不行：只能是 https://主机[:端口]、https://*.主机，或者 http://localhost[:端口]、http://127.0.0.1[:端口]",
        "{v} isn't allowed in content_csp_sources: use https://host[:port], https://*.host, http://localhost[:port] or http://127.0.0.1[:port]",
    ),
    (
        "content_csp_sources 最多 {n} 项",
        "content_csp_sources can have at most {n} items",
    ),
    (
        "sample.rate 要是 1 到 10000 的整数（每人每分钟几次），或者写成 \"30/min\"",
        "sample.rate must be a whole number from 1 to 10000 (per person per minute), or \"30/min\"",
    ),
    (
        "sample.{f} 不对（最长 {n} 个字，不能有换行之类的控制字符）",
        "sample.{f} is invalid (at most {n} characters, no line breaks or other control characters)",
    ),
    (
        "sample.base_url 要是 http:// 或 https:// 开头的地址",
        "sample.base_url must start with http:// or https://",
    ),
    (
        "sample.base_url 要是 http:// 或 https:// 开头的地址（不带用户名、? 和 #）",
        "sample.base_url must start with http:// or https:// (no user name, ? or #)",
    ),
    (
        "sample.base_url 不允许：{e}",
        "sample.base_url isn't allowed: {e}",
    ),
    (
        "sample.api_key 里不能有空白",
        "sample.api_key can't contain spaces",
    ),
    (
        "要用 sample 得有 base_url 和 model（这个工作区填，或者服务器配 OAA_LLM_*）",
        "sample needs a base_url and a model (set them here, or OAA_LLM_* on the server)",
    ),
    (
        "Agent 不能看、改工作区设置",
        "Agents can't read or change workspace settings",
    ),
    (
        "只有管理员能看、改工作区设置",
        "Only admins can read or change workspace settings",
    ),
    (
        "只有编辑者以上能装、卸类型",
        "Only editors and above can install or uninstall types",
    ),
];

/// oad-db 的话的英文（DbError、公式错误）：oad-db 只出中文，用到它的地方带上这张表翻。
pub static DB_ENGINE: Table = &[
    // 汇总、引用
    (
        "汇总还没设置要沿哪个关联、取哪个属性",
        "Rollup isn't set up yet: choose a relation and a property",
    ),
    (
        "汇总用的关联属性不存在了",
        "The rollup's relation property no longer exists",
    ),
    (
        "关联的库里没有属性「{p}」了",
        "The related database no longer has property \"{p}\"",
    ),
    (
        "没有属性「{name}」，现在有：{list}",
        "No property \"{name}\"; existing: {list}",
    ),
    ("没有属性「{key}」", "No property \"{key}\""),
    ("公式不能用到它自己", "A formula can't refer to itself"),
    (
        "「{name}」和别的公式 / 汇总互相引用成了环",
        "\"{name}\" forms a cycle with other formulas / rollups",
    ),
    // 公式
    ("公式第 {n} 个字：{msg}", "Formula, character {n}: {msg}"),
    ("看不懂的数「{text}」", "Can't parse number \"{text}\""),
    (
        "引号没有配对：这段文字少了结束的引号",
        "Unmatched quote: this text is missing its closing quote",
    ),
    ("这里看不懂：{near}", "Can't understand this: {near}"),
    (
        "公式没写完：这里少了「{op}」",
        "Incomplete formula: missing \"{op}\" here",
    ),
    (
        "这里应该是「{op}」，不是「{t}」",
        "Expected \"{op}\" here, not \"{t}\"",
    ),
    ("结尾", "the end"),
    ("公式嵌套太深", "Formula is nested too deeply"),
    ("公式没写完", "Incomplete formula"),
    (
        "「.」后面应该是函数名，比如 .length()",
        "Expected a function name after \".\", e.g. .length()",
    ),
    (
        "「.{name}」后面要跟括号：.{f}()",
        "\".{name}\" must be followed by parentheses: .{f}()",
    ),
    (
        "{f} 的变量名要写成名字，比如 let(x, 1, x + 1)",
        "{f}: the variable must be a name, e.g. let(x, 1, x + 1)",
    ),
    (
        "{f} 的变量名后面要跟「,」和值",
        "{f}: the variable name must be followed by \",\" and a value",
    ),
    (
        "{f} 的参数个数不对（{usage}）",
        "{f}: wrong number of arguments ({usage})",
    ),
    (
        "「{name}」不是属性也不是变量：取属性的值写 prop(\"{name}\")",
        "\"{name}\" is neither a property nor a variable: to get a property's value write prop(\"{name}\")",
    ),
    (
        "prop 里写属性名，比如 prop(\"数量\")",
        "prop takes a property name, e.g. prop(\"Quantity\")",
    ),
    (
        "prop 里只写一个属性名，比如 prop(\"数量\")",
        "prop takes exactly one property name, e.g. prop(\"Quantity\")",
    ),
    ("这里多了「{t}」", "Unexpected \"{t}\" here"),
    ("没有函数「{name}」", "No function \"{name}\""),
    (
        "没有函数「{name}」，是不是 {n}？",
        "No function \"{name}\"; did you mean {n}?",
    ),
    ("公式是空的", "Formula is empty"),
    (
        "公式太长（最多 {n} 字）",
        "Formula is too long (max {n} characters)",
    ),
    ("公式多了「{t}」", "Unexpected \"{t}\" in formula"),
    // 函数的用法（参数个数不对时带上）
    ("if(条件, 是的话, 不是的话)", "if(condition, then, else)"),
    (
        "ifs(条件1, 值1, 条件2, 值2, …, 都不是的话)",
        "ifs(condition1, value1, condition2, value2, …, else)",
    ),
    ("and(甲, 乙, …)", "and(a, b, …)"),
    ("or(甲, 乙, …)", "or(a, b, …)"),
    ("not(甲)", "not(a)"),
    ("empty(值)", "empty(value)"),
    ("let(名字, 值, 表达式)", "let(name, value, expression)"),
    (
        "lets(名字1, 值1, 名字2, 值2, …, 表达式)",
        "lets(name1, value1, name2, value2, …, expression)",
    ),
    ("length(文字或列表)", "length(text or list)"),
    ("concat(甲, 乙, …)", "concat(a, b, …)"),
    ("join(列表, 分隔)", "join(list, separator)"),
    (
        "contains(文字或列表, 找什么)",
        "contains(text or list, search)",
    ),
    ("replace(文字, 旧, 新)", "replace(text, old, new)"),
    ("lower(文字)", "lower(text)"),
    ("upper(文字)", "upper(text)"),
    ("trim(文字)", "trim(text)"),
    (
        "slice(文字或列表, 从, 到)",
        "slice(text or list, start, end)",
    ),
    ("split(文字, 分隔)", "split(text, separator)"),
    ("repeat(文字, 次数)", "repeat(text, times)"),
    ("startsWith(文字, 开头)", "startsWith(text, prefix)"),
    ("endsWith(文字, 结尾)", "endsWith(text, suffix)"),
    (
        "padStart(文字, 长度, 补什么)",
        "padStart(text, length, pad)",
    ),
    ("padEnd(文字, 长度, 补什么)", "padEnd(text, length, pad)"),
    ("toNumber(值)", "toNumber(value)"),
    ("toText(值)", "toText(value)"),
    ("round(数, 小数位)", "round(number, places)"),
    ("floor(数)", "floor(number)"),
    ("ceil(数)", "ceil(number)"),
    ("abs(数)", "abs(number)"),
    ("sqrt(数)", "sqrt(number)"),
    ("cbrt(数)", "cbrt(number)"),
    ("pow(底, 次方)", "pow(base, exponent)"),
    ("mod(被除数, 除数)", "mod(dividend, divisor)"),
    ("sign(数)", "sign(number)"),
    ("exp(数)", "exp(number)"),
    ("ln(数)", "ln(number)"),
    ("log10(数)", "log10(number)"),
    ("log2(数)", "log2(number)"),
    ("min(甲, 乙, …)", "min(a, b, …)"),
    ("max(甲, 乙, …)", "max(a, b, …)"),
    ("sum(甲, 乙, …)", "sum(a, b, …)"),
    ("average(甲, 乙, …)", "average(a, b, …)"),
    ("median(甲, 乙, …)", "median(a, b, …)"),
    (
        "dateAdd(日期, 数, \"days\")",
        "dateAdd(date, number, \"days\")",
    ),
    (
        "dateSubtract(日期, 数, \"days\")",
        "dateSubtract(date, number, \"days\")",
    ),
    (
        "dateBetween(日期1, 日期2, \"days\")：日期1 减 日期2",
        "dateBetween(date1, date2, \"days\"): date1 minus date2",
    ),
    ("dateRange(开始, 结束)", "dateRange(start, end)"),
    ("dateStart(日期)", "dateStart(date)"),
    ("dateEnd(日期)", "dateEnd(date)"),
    (
        "formatDate(日期, \"YYYY-MM-DD\")",
        "formatDate(date, \"YYYY-MM-DD\")",
    ),
    ("year(日期)", "year(date)"),
    ("month(日期)", "month(date)"),
    ("day(日期)：几号", "day(date): day of the month"),
    (
        "weekday(日期)：周一是 1，周日是 7",
        "weekday(date): Monday is 1, Sunday is 7",
    ),
    (
        "week(日期)：一年里第几周（ISO）",
        "week(date): week of the year (ISO)",
    ),
    ("hour(日期)", "hour(date)"),
    ("minute(日期)", "minute(date)"),
    (
        "timestamp(日期)：毫秒时间戳",
        "timestamp(date): timestamp in milliseconds",
    ),
    ("fromTimestamp(毫秒时间戳)", "fromTimestamp(milliseconds)"),
    ("first(列表)", "first(list)"),
    ("last(列表)", "last(list)"),
    (
        "at(列表, 第几个)：从 0 起，负数从后数",
        "at(list, index): starts at 0, negative counts from the end",
    ),
    ("reverse(列表)", "reverse(list)"),
    ("sort(列表)", "sort(list)"),
    ("unique(列表)", "unique(list)"),
    ("flat(列表)", "flat(list)"),
    ("map(列表, current * 2)", "map(list, current * 2)"),
    ("filter(列表, current > 1)", "filter(list, current > 1)"),
    ("find(列表, current > 1)", "find(list, current > 1)"),
    (
        "findIndex(列表, current > 1)",
        "findIndex(list, current > 1)",
    ),
    ("some(列表, current > 1)", "some(list, current > 1)"),
    ("every(列表, current > 1)", "every(list, current > 1)"),
    // 写格子
    ("「{name}」写选项的名字", "\"{name}\": write an option name"),
    ("（还没有选项）", "(no options yet)"),
    (
        "「{name}」没有选项「{s}」，可选：{names}",
        "\"{name}\" has no option \"{s}\"; choose from: {names}",
    ),
    (
        "「{name}」的选项名不能超过 {n} 字",
        "Option names in \"{name}\" can't exceed {n} characters",
    ),
    (
        "「{name}」最多 {n} 个选项",
        "\"{name}\" can have at most {n} options",
    ),
    (
        "「{name}」是自动算的，不能改",
        "\"{name}\" is computed automatically and can't be changed",
    ),
    (
        "「{name}」是按钮，没有值",
        "\"{name}\" is a button and has no value",
    ),
    ("「{name}」要写一段文字", "\"{name}\" needs text"),
    (
        "「{name}」太长（最多 {n} 字）",
        "\"{name}\" is too long (max {n} characters)",
    ),
    (
        "「{name}」不像邮箱：{s}",
        "\"{name}\" doesn't look like an email: {s}",
    ),
    (
        "「{name}」要写数字，不是「{v}」",
        "\"{name}\" needs a number, not \"{v}\"",
    ),
    ("「{name}」只能选一个", "\"{name}\" allows only one choice"),
    (
        "「{name}」的日期写成 2026-11-15、2026-11-15 14:00、2026年11月15日 或 今天 / 明天 / 昨天，不是「{v}」",
        "\"{name}\": write dates like 2026-11-15, 2026-11-15 14:00 or today / tomorrow / yesterday, not \"{v}\"",
    ),
    (
        "「{name}」的结束日期写成 2026-11-15、2026-11-15 14:00、2026年11月15日 或 今天 / 明天 / 昨天，不是「{v}」",
        "\"{name}\": write the end date like 2026-11-15, 2026-11-15 14:00 or today / tomorrow / yesterday, not \"{v}\"",
    ),
    (
        "「{name}」的结束日期在开始日期前面",
        "\"{name}\": the end date is before the start date",
    ),
    (
        "「{name}」没有叫「{s}」的人",
        "\"{name}\": no person named \"{s}\"",
    ),
    (
        "「{name}」要写 是 / 否（true / false）",
        "\"{name}\" needs yes / no (true / false)",
    ),
    ("不认识的类型：{k}", "Unknown type: {k}"),
    (
        "「{name}」写行 id 或者那一行的名称",
        "\"{name}\": write a row id or the row's name",
    ),
    (
        "「{name}」关联的库里没有叫「{s}」的行",
        "\"{name}\": the related database has no row named \"{s}\"",
    ),
    (
        "「{name}」最多关联 {n} 行",
        "\"{name}\" can link at most {n} rows",
    ),
    (
        "「{name}」要写网址（https://…）或者传上来的文件，不是「{url}」",
        "\"{name}\" needs a URL (https://…) or an uploaded file, not \"{url}\"",
    ),
    (
        "「{name}」最多 {n} 个文件",
        "\"{name}\" can have at most {n} files",
    ),
    // 筛选、排序、分组
    ("筛选嵌套太深", "Filter is nested too deeply"),
    (
        "筛选要指明属性（prop）",
        "Each filter needs a property (prop)",
    ),
    (
        "筛选的格式不对：{ op: \"and\", items: [{ prop, cond, value }] }",
        "Bad filter format: { op: \"and\", items: [{ prop, cond, value }] }",
    ),
    (
        "筛选里没有属性「{prop}」",
        "Filter refers to unknown property \"{prop}\"",
    ),
    (
        "「{name}」（{kind}）不能用条件「{cond}」，能用：{list}",
        "\"{name}\" ({kind}) doesn't support condition \"{cond}\"; available: {list}",
    ),
    (
        "「{name}」写编号，比如 {prefix}12",
        "\"{name}\": write an ID, e.g. {prefix}12",
    ),
    (
        "「{name}」的范围写 today、this_week、this_month、this_year、past_week、past_month、past_year、next_week、next_month、next_year 或 past_N_days / next_N_days，不是「{v}」",
        "\"{name}\": ranges are today, this_week, this_month, this_year, past_week, past_month, past_year, next_week, next_month, next_year or past_N_days / next_N_days, not \"{v}\"",
    ),
    (
        "「{name}」的日期写成 2026-11-15 或 today / 明天 / one_week_ago…，不是「{v}」",
        "\"{name}\": write dates like 2026-11-15 or today / tomorrow / one_week_ago…, not \"{v}\"",
    ),
    ("「{name}」不能筛选", "\"{name}\" can't be filtered"),
    (
        "排序里没有属性「{p}」",
        "Sort refers to unknown property \"{p}\"",
    ),
    (
        "分组里没有属性「{k}」",
        "Group refers to unknown property \"{k}\"",
    ),
];

#[cfg(test)]
mod tests {
    use super::*;

    static T: Table = &[
        ("页面 {id} 不存在", "Page {id} not found"),
        ("第 {n} 步：{why}", "Step {n}: {why}"),
        ("找不到块 {id}", "Block {id} not found"),
        ("没有变化", "No changes"),
        (
            "「{name}」要写数字，不是「{v}」",
            "\"{name}\" needs a number, not \"{v}\"",
        ),
    ];

    #[test]
    fn forward_and_back() {
        assert_eq!(
            t_in(&[T], Lang::En, "页面 {id} 不存在", &[("id", "abc")]),
            "Page abc not found"
        );
        assert_eq!(
            t_in(&[T], Lang::Zh, "页面 {id} 不存在", &[("id", "abc")]),
            "页面 abc 不存在"
        );
        assert_eq!(t_in(&[T], Lang::En, "表里没有的话", &[]), "表里没有的话");
        assert_eq!(translate(&[T], Lang::En, "没有变化"), "No changes");
        assert_eq!(
            translate(&[T], Lang::En, "页面 x1 不存在"),
            "Page x1 not found"
        );
        assert_eq!(
            translate(&[T], Lang::En, "第 3 步：找不到块 b9"),
            "Step 3: Block b9 not found"
        );
        assert_eq!(
            translate(&[T], Lang::En, "「价格」要写数字，不是「很贵」"),
            "\"价格\" needs a number, not \"很贵\""
        );
        assert_eq!(translate(&[T], Lang::En, "对不上的"), "对不上的");
        assert_eq!(fill("{a}{b} {c}", &[("a", "1"), ("b", "2")]), "12 {c}");
        assert_eq!(fill("JSON {\"x\": 1}", &[]), "JSON {\"x\": 1}");
    }

    #[test]
    fn accept_language() {
        assert_eq!(
            Lang::from_accept("en-US,en;q=0.9,zh-CN;q=0.8"),
            Some(Lang::En)
        );
        assert_eq!(Lang::from_accept("zh-CN,zh;q=0.9,en;q=0.8"), Some(Lang::Zh));
        assert_eq!(Lang::from_accept("fr-FR,en;q=0.5"), Some(Lang::En));
        assert_eq!(Lang::from_accept("fr"), None);
        assert_eq!(
            check_locale(Some("en-GB".into())).unwrap().as_deref(),
            Some("en")
        );
        assert!(check_locale(Some("fr".into())).is_err());
    }
}
