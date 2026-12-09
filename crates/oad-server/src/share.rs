//! 公开分享的页面：`/s/{token}`、`/s/{token}/{page}`。不用登录、只读，服务器直接把 oad-markdown 的节点树渲染成 HTML：
//! 卡片用链接解析的缓存画成静态卡片，图片用缩略图；一个小脚本负责代码高亮、公式、Mermaid（用到时才从 CDN 加载）、
//! 视频门面（点了才换成播放器）、数据库表格往下翻。不加载编辑器。管理分享的接口在 `/api/v1/pages/{id}/share`。
use crate::api::{ApiResult, Auth};
use crate::i18n::{SERVER, t};
use crate::openapi::ErrorBody;
use crate::{ApiError, AppState};
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use oad_core::db::{PublicRow, PublicView, PublicViewQuery};
use oad_core::i18n::{CORE, DB_ENGINE, Lang, translate};
use oad_core::{Node, Page, Share};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::fmt::Write;
use utoipa::{OpenApi, ToSchema};

/// 数据库表格（画廊、列表也是）先出几行（往下翻再取）。
const TABLE_ROWS: usize = 200;
/// 看板每列先画几张卡片。
const BOARD_CARDS: usize = 50;
/// 日历一天最多列几条（多的写“还有 N 条”）。
const DAY_ITEMS: usize = 3;
/// 页面树最多列几页。
const TREE_MAX: usize = 500;

/// 公开页面的参数：库页面用哪个视图、日历画哪个月。
#[derive(Deserialize, Default)]
struct ViewQ {
    view: Option<String>,
    month: Option<String>,
}

/// `/s` 下面的路由（不在 `/api/v1` 里）。每个都按 `OAA_RATE_LIMIT` 限流（登录的人按人算，访客按 IP），
/// 图片、文件单独一个桶（额度是 [`crate::FILES_RATE_FACTOR`] 倍：一个页面常常有上百张图，浏览器缓存一年不重复取；
/// 和页面、接口挤一个桶，看几页图多的页面就把作品的接口挤掉了）。实时事件流（`/_/events`）只在连上时算一次。
/// JSON 的错误按访客的语言翻，大的 JSON 压缩。
pub fn public_routes(state: &AppState) -> Router<AppState> {
    let errors = || axum::middleware::from_fn_with_state(state.clone(), crate::i18n::errors);
    let main = Router::new()
        .route("/{token}", get(root_page))
        .route("/{token}/{page}", get(child_page))
        .route("/{token}/_/rows/{db}", get(more_rows))
        .route("/{token}/_/state", get(public_state))
        .route("/{token}/_/db/{collection}", get(public_rows))
        .route("/{token}/_/db/{collection}/{row}", get(public_row))
        .route("/{token}/_/content/{*path}", get(public_content))
        .route("/{token}/_/events", get(crate::share_events::events))
        .route("/{token}/_/databases/{db}", get(public_database))
        .route(
            "/{token}/_/databases/{db}/query",
            post(public_database_query),
        )
        .route_layer(axum::middleware::from_fn_with_state(
            state.clone(),
            crate::rate_limit,
        ))
        .route_layer(errors())
        .route_layer(crate::compress_json());
    let files = Router::new()
        .route("/{token}/_/files/{id}/{name}", get(file))
        .route("/{token}/_/media/{hash}", get(media))
        .route_layer(axum::middleware::from_fn_with_state(
            state.clone(),
            crate::rate_limit_files,
        ))
        .route_layer(errors());
    main.merge(files)
}

/// `/api/v1` 下管分享的接口。
pub fn api_routes() -> Router<AppState> {
    Router::new().route(
        "/pages/{id}/share",
        get(get_share).post(put_share).delete(del_share),
    )
}

/// 页面的公开分享链接。
#[derive(Serialize, ToSchema)]
pub(crate) struct ShareView {
    /// 公开的网址（`/s/<token>`）
    url: String,
    token: String,
    /// 子页面也公开
    include_children: bool,
    /// 允许搜索引擎收录
    indexable: bool,
    created_at: i64,
}

fn share_json(s: &AppState, sh: &Share) -> ShareView {
    ShareView {
        url: s.core.share_url(&sh.token),
        token: sh.token.clone(),
        include_children: sh.include_children,
        indexable: sh.indexable,
        created_at: sh.created_at,
    }
}

#[utoipa::path(get, path = "/pages/{id}/share", tag = "share", params(("id" = String, Path, description = "页面")),
    responses((status = 200, body = ShareView), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody, description = "页面不存在或没分享")))]
pub(crate) async fn get_share(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
) -> ApiResult<Json<ShareView>> {
    let sh = s.core.get_share(&id, &p).await?;
    Ok(Json(share_json(&s, &sh)))
}

/// 分享设置；不给正文就都是 false。
#[derive(Deserialize, Default, ToSchema)]
pub(crate) struct PutShare {
    /// 子页面也公开
    #[serde(default)]
    include_children: bool,
    /// 允许搜索引擎收录
    #[serde(default)]
    indexable: bool,
}

#[utoipa::path(post, path = "/pages/{id}/share", tag = "share", params(("id" = String, Path, description = "页面")),
    request_body(content = Option<PutShare>, description = "可以不给"),
    description = "打开分享或改设置（已经分享了的，链接不变）。",
    responses((status = 200, body = ShareView), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub(crate) async fn put_share(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
    body: Option<Json<PutShare>>,
) -> ApiResult<Json<ShareView>> {
    let b = body.map(|Json(b)| b).unwrap_or_default();
    let sh = s
        .core
        .put_share(&id, &p, b.include_children, b.indexable)
        .await?;
    Ok(Json(share_json(&s, &sh)))
}

#[utoipa::path(delete, path = "/pages/{id}/share", tag = "share", params(("id" = String, Path, description = "页面")),
    description = "关掉分享，链接马上失效。",
    responses((status = 204), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub(crate) async fn del_share(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
) -> ApiResult<StatusCode> {
    s.core.revoke_share(&id, &p).await?;
    Ok(StatusCode::NO_CONTENT)
}

// ---------- 公开页面 ----------

async fn root_page(
    State(s): State<AppState>,
    Path(token): Path<String>,
    Query(q): Query<ViewQ>,
    h: HeaderMap,
) -> Response {
    render(&s, &token, None, &q, &h).await
}

/// 公开页面不用登录：语言按浏览器的。
fn lang_of(h: &HeaderMap) -> Lang {
    h.get(header::ACCEPT_LANGUAGE)
        .and_then(|v| v.to_str().ok())
        .and_then(Lang::from_accept)
        .unwrap_or_default()
}

async fn child_page(
    State(s): State<AppState>,
    Path((token, page)): Path<(String, String)>,
    Query(q): Query<ViewQ>,
    h: HeaderMap,
) -> Response {
    render(&s, &token, Some(&page), &q, &h).await
}

async fn render(
    s: &AppState,
    token: &str,
    page: Option<&str>,
    q: &ViewQ,
    h: &HeaderMap,
) -> Response {
    let lang = lang_of(h);
    match build(s, token, page, lang, q, h).await {
        Ok(html) => html,
        Err(e) => {
            let (code, msg) = match &e {
                oad_core::Error::NotFound(m) => (
                    StatusCode::NOT_FOUND,
                    translate(&[SERVER, CORE, DB_ENGINE], lang, m),
                ),
                _ => (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    t(lang, "服务器出错了", &[]),
                ),
            };
            let body = format!(
                "<!doctype html><html lang=\"{1}\"><meta charset=\"utf-8\"><meta name=\"robots\" content=\"noindex\">\
                 <meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>{0}</title>\
                 <style>{CSS}</style><main class=\"page\"><p class=\"gone\">{0}</p></main></html>",
                esc(&msg),
                lang.as_str()
            );
            let mut r = (code, body).into_response();
            set_headers(r.headers_mut(), false, None);
            r
        }
    }
}

/// 页面的头：类型、不缓存旧内容、noindex、CSP（脚本只许本页带 nonce 的和 jsDelivr，iframe 只许视频网站）。
fn set_headers(h: &mut HeaderMap, indexable: bool, nonce: Option<&str>) {
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/html; charset=utf-8"),
    );
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    h.insert(
        "referrer-policy",
        HeaderValue::from_static("strict-origin-when-cross-origin"),
    );
    h.insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    if !indexable {
        h.insert(
            "x-robots-tag",
            HeaderValue::from_static("noindex, nofollow"),
        );
    }
    let script = match nonce {
        Some(n) => format!("'nonce-{n}' https://cdn.jsdelivr.net"),
        None => "'none'".into(),
    };
    let csp = format!(
        "default-src 'self'; script-src {script}; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; \
         img-src * data: blob:; font-src https://cdn.jsdelivr.net data:; media-src *; connect-src 'self'; \
         frame-src https://www.youtube-nocookie.com https://player.bilibili.com; base-uri 'none'; form-action 'none'; frame-ancestors *"
    );
    if let Ok(v) = HeaderValue::from_str(&csp) {
        h.insert(header::CONTENT_SECURITY_POLICY, v);
    }
}

/// 渲染要用到的：分享、能链过去的页面、卡片数据、文件信息、内嵌的库表格。
struct Ctx {
    token: String,
    share: Share,
    root: Page,
    /// 节点里提到的页面 → (标题, 在不在分享里)
    pages: HashMap<String, (String, bool)>,
    /// 网址 → 解析缓存
    cards: HashMap<String, Value>,
    files: HashMap<String, oad_core::FileRow>,
    /// 内嵌的库（在分享里的）→ 表格 HTML
    tables: HashMap<String, String>,
    /// 用到了哪些需要脚本的东西
    needs: HashSet<&'static str>,
    lang: Lang,
}

impl Ctx {
    fn page_href(&self, id: &str) -> String {
        if id == self.root.id {
            format!("/s/{}", self.token)
        } else {
            format!("/s/{}/{id}", self.token)
        }
    }

    fn file_href(&self, f: &oad_core::FileRow) -> String {
        format!("/s/{}/_/files/{}/{}", self.token, f.id, pct(&f.name))
    }

    /// 卡片里的图：转存的图片换成分享下的地址，外面的原样。
    fn img(&self, url: &str) -> String {
        match url.strip_prefix("/api/v1/media/") {
            Some(h) => format!("/s/{}/_/media/{h}", self.token),
            None => url.to_string(),
        }
    }
}

/// 节点树里的网址：(网址, 要不要卡片)。embed 和提到的链接要卡片；图片、普通链接只看是不是本站的。
fn walk<'a>(n: &'a Node, urls: &mut Vec<(&'a str, bool)>) {
    let card = matches!(n.ty.as_str(), "embed" | "linkMention");
    for k in ["url", "src", "href"] {
        if let Some(u) = n.attr_str(k) {
            urls.push((u, card));
        }
    }
    for m in &n.marks {
        if let Some(u) = m.attrs.get("href").and_then(|v| v.as_str()) {
            urls.push((u, false));
        }
    }
    for c in &n.content {
        walk(c, urls);
    }
}

async fn build(
    s: &AppState,
    token: &str,
    page: Option<&str>,
    lang: Lang,
    q: &ViewQ,
    h: &HeaderMap,
) -> oad_core::Result<Response> {
    let core = &s.core;
    let (share, root, target) = core.open_share(token, page).await?;
    if target.kind == oad_core::artifacts::KIND {
        return artifact_page(s, token, &share, &root, &target, lang, h).await;
    }
    let (doc, _) = core.hub.content(&target.id).await?;
    // 分享出去的是原文：修订建议按全部拒绝，占位块不显示
    let doc = oad_markdown::suggest::original(&doc);
    let mut cx = Ctx {
        token: token.to_string(),
        share: share.clone(),
        root: root.clone(),
        pages: HashMap::new(),
        cards: HashMap::new(),
        files: HashMap::new(),
        tables: HashMap::new(),
        needs: HashSet::new(),
        lang,
    };
    // 先把要查的都查好
    let mut urls = Vec::new();
    walk(&doc, &mut urls);
    let mut seen = HashSet::new();
    let mut dbs = HashSet::new();
    for (u, want_card) in urls {
        if !seen.insert(u) {
            continue;
        }
        if let Some(id) = oad_core::media::own_file_id(u) {
            // 归属节点在分享范围里的文件才给（正文里写了别人私密文件的地址不算）
            if !cx.files.contains_key(&id)
                && let Some(f) = core.storage.file(&id).await?
                && core.share_has_file(&share, &root, &f).await?
            {
                cx.files.insert(id, f);
            }
            continue;
        }
        if let Some((id, view)) = oad_core::media::own_page_ref(u) {
            if !cx.pages.contains_key(&id)
                && let Some(p) = core.storage.page(&id).await?
                && p.deleted_at.is_none()
                && p.workspace_id == root.workspace_id
            {
                let ok = core.in_scope(&share, &root, &id).await?;
                if ok && p.kind == "database" {
                    dbs.insert(id.clone());
                }
                // 不在分享里的页面不给标题（M5 安全修复：提及、卡片里只写“页面”）
                let title = if ok { p.title } else { String::new() };
                cx.pages.insert(id.clone(), (title, ok));
            }
            // 同一个库可以按不同的视图嵌几次
            let k = tkey(&id, view.as_deref());
            if dbs.contains(&id) && !cx.tables.contains_key(&k) {
                let t = db_html(&cx, s, &id, view.as_deref(), None, false).await?;
                cx.tables.insert(k, t);
            }
            continue;
        }
        if want_card && oad_markdown::is_bare_url(u) && !cx.cards.contains_key(u) {
            let key = oad_unfurl::cache_key(u);
            if let Some(row) = core.storage.unfurl(&key).await?
                && row.ok
                && let Some(d) = row.data
            {
                cx.cards.insert(u.to_string(), d);
            }
        }
    }
    let nonce = oad_core::ids::new_token()[..24].to_string();
    let mut body = String::with_capacity(16 * 1024);
    // 面包屑：分享的页面 → … → 这一页
    if target.id != root.id {
        let anc = core.storage.ancestors(&target.id).await?;
        let mut crumbs = Vec::new();
        for a in anc.iter().rev() {
            if let Some(i) = anc.iter().position(|x| x == &root.id)
                && anc.iter().position(|x| x == a).unwrap_or(0) > i
            {
                continue;
            }
            if let Some(p) = core.storage.page(a).await? {
                crumbs.push(format!(
                    "<a href=\"{}\">{}</a>",
                    cx.page_href(a),
                    esc(&title_of(&p, lang))
                ));
            }
        }
        if !crumbs.is_empty() {
            let _ = write!(body, "<nav class=\"crumbs\">{}</nav>", crumbs.join(" / "));
        }
    }
    let icon = target
        .icon
        .as_deref()
        .map(|i| format!("<span class=\"icon\">{}</span>", esc(i)))
        .unwrap_or_default();
    let _ = write!(
        body,
        "<h1 class=\"title\">{icon}{}</h1>",
        esc(&title_of(&target, lang))
    );
    // 行：先列属性
    if target.kind == "row" {
        let hide = match &target.parent_id {
            Some(db) => core.share_hidden_dbs(&cx.share, &cx.root, db).await?,
            None => Default::default(),
        };
        let props = core.row_props_public(&target, lang, &hide).await?;
        if !props.is_empty() {
            body.push_str("<dl class=\"props\">");
            for (k, v) in props {
                let _ = write!(body, "<dt>{}</dt><dd>{}</dd>", esc(&k), esc(&v));
            }
            body.push_str("</dl>");
        }
    }
    // 库：视图标签 + 选中的视图
    if target.kind == "database" {
        let t = db_html(
            &cx,
            s,
            &target.id,
            q.view.as_deref(),
            q.month.as_deref(),
            true,
        )
        .await?;
        body.push_str(&t);
        cx.needs.insert("table");
    }
    body.push_str("<article class=\"doc\">");
    blocks(&mut body, &doc.content, &mut cx);
    body.push_str("</article>");
    if !cx.tables.is_empty() {
        cx.needs.insert("table");
    }
    // 子页面
    if share.include_children && target.kind != "database" {
        // 有自己访问设置的子页面不在分享里，不列
        let ix = core.access_index(&root.workspace_id).await?;
        let kids: Vec<Page> = core
            .storage
            .pages(&root.workspace_id)
            .await?
            .into_iter()
            .filter(|p| p.parent_id.as_deref() == Some(target.id.as_str()) && !ix.has_own(&p.id))
            .collect();
        let mut kids = kids;
        kids.sort_by(|a, b| a.position.cmp(&b.position));
        if !kids.is_empty() {
            body.push_str("<nav class=\"children\"><ul>");
            for k in kids {
                let icon = page_icon(&k);
                let _ = write!(
                    body,
                    "<li><a href=\"{}\">{icon}<span>{}</span></a></li>",
                    cx.page_href(&k.id),
                    esc(&title_of(&k, lang))
                );
            }
            body.push_str("</ul></nav>");
        }
    }
    let tree = tree_html(&cx, s, &target.id).await?;
    let robots = if share.indexable {
        ""
    } else {
        "<meta name=\"robots\" content=\"noindex, nofollow\">"
    };
    let desc: String = doc
        .plain_text()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(160)
        .collect();
    let script = if cx.needs.is_empty() {
        String::new()
    } else {
        let flags: Vec<&str> = cx.needs.iter().copied().collect();
        format!(
            "<script nonce=\"{nonce}\">window.OAD_NEEDS={};{SCRIPT}</script>",
            serde_json::to_string(&flags).unwrap_or_default()
        )
    };
    let html = format!(
        "<!doctype html><html lang=\"{l}\"><head><meta charset=\"utf-8\">\
         <meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">{robots}\
         <meta name=\"color-scheme\" content=\"light dark\">\
         <title>{t}</title><meta name=\"description\" content=\"{d}\">\
         <meta property=\"og:title\" content=\"{t}\"><meta property=\"og:description\" content=\"{d}\">\
         <style>{CSS}</style></head><body{cls}>{tree}<main class=\"page\">{body}</main>\
         <footer class=\"foot\">Open Agent Artifacts</footer>{script}</body></html>",
        cls = match (tree.is_some(), target.kind == "database") {
            (true, true) => " class=\"has-tree wide\"",
            (true, false) => " class=\"has-tree\"",
            (false, true) => " class=\"wide\"",
            (false, false) => "",
        },
        tree = tree.as_deref().unwrap_or(""),
        t = esc(&title_of(&target, lang)),
        d = esc(&desc),
        l = lang.as_str(),
    );
    let mut r = html.into_response();
    set_headers(r.headers_mut(), share.indexable, Some(&nonce));
    Ok(r)
}

/// 公开分享的作品：标题栏 + 全屏 iframe（票据的看的人是这个分享），宿主桥用只读适配器：
/// user 是匿名访客；state 读 `/s/{token}/_/state`（作品声明了 state 才给）；db 读 `read: all` 的集合；
/// databases 只读、只给声明了而且在这个分享范围里的库（一个都没有就不给）；downloads 在访客的电脑上存文件。别的能力不给。
async fn artifact_page(
    s: &AppState,
    token: &str,
    share: &Share,
    root: &Page,
    target: &Page,
    lang: Lang,
    h: &HeaderMap,
) -> oad_core::Result<Response> {
    let base = crate::artifacts::content_base(s, h);
    let (ticket, row) = s.core.share_ticket(share, target, &base).await?;
    let declared = oad_core::artifacts::declared_names(&row.capabilities);
    let dbs = if declared.contains(&"databases") {
        s.core
            .shared_databases(share, root, &row.capabilities)
            .await?
    } else {
        Vec::new()
    };
    let caps: Vec<&str> = declared
        .into_iter()
        .filter(|c| match *c {
            "user" | "state" | "db" | "downloads" | "content" => true,
            "databases" => !dbs.is_empty(),
            _ => false,
        })
        .collect();
    // 类型作品：content.read() 不给路径时读主内容文件
    let pkg = s
        .core
        .artifact_pkg(&target.workspace_id, &row)
        .await
        .ok()
        .flatten();
    let content = match (&pkg, caps.contains(&"content")) {
        (Some(p), true) => json!({ "index": p.meta.content.index }),
        _ => Value::Null,
    };
    let databases = if dbs.is_empty() {
        Value::Null
    } else {
        json!({ "ids": dbs, "write": false })
    };
    // 带子页面的分享里的作品：状态接口要带 ?page=
    let page = (target.id != root.id).then(|| target.id.clone());
    let title = title_of(target, lang);
    let cfg = json!({
        "channel": ticket.channel,
        "src": ticket.url,
        "shareToken": token,
        "page": page,
        "artifact": { "id": target.id, "title": title, "version": ticket.version, "live": true },
        "capabilities": caps,
        "databases": databases,
        "content": content,
        // 页面自己读新版本（类型作品）；别的作品有了新版本在标题栏提示刷新
        "typed": pkg.is_some(),
        "visitor": t(lang, "访客", &[]),
    });
    let nonce = oad_core::ids::new_token()[..24].to_string();
    let icon = target
        .icon
        .as_deref()
        .map(|i| format!("<span class=\"icon\">{}</span>", esc(i)))
        .unwrap_or_default();
    let robots = if share.indexable {
        ""
    } else {
        "<meta name=\"robots\" content=\"noindex, nofollow\">"
    };
    let cx = Ctx {
        token: token.to_string(),
        share: share.clone(),
        root: root.clone(),
        pages: HashMap::new(),
        cards: HashMap::new(),
        files: HashMap::new(),
        tables: HashMap::new(),
        needs: HashSet::new(),
        lang,
    };
    let tree = tree_html(&cx, s, &target.id).await?.unwrap_or_default();
    // JSON 放进 <script> 里：`<` 转义，免得标题里的 </script> 截断
    let cfg = serde_json::to_string(&cfg)
        .unwrap_or_default()
        .replace('<', "\\u003c");
    let html = format!(
        "<!doctype html><html lang=\"{l}\"><head><meta charset=\"utf-8\">\
         <meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">{robots}\
         <meta name=\"color-scheme\" content=\"light dark\"><title>{t}</title>\
         <meta property=\"og:title\" content=\"{t}\"><style>{ARTIFACT_CSS}</style></head><body>\
         <header class=\"bar\">{tree}{icon}<span class=\"t\">{t}</span>\
         <a id=\"oaa-new\" class=\"nv\" href=\"\" hidden>{nv}</a><span class=\"by\">{by}</span></header>\
         <iframe id=\"oaa-frame\" title=\"{t}\" \
         sandbox=\"allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox\" \
         allow=\"fullscreen; clipboard-write\"></iframe>\
         <script src=\"/_oaa/host.js\"></script>\
         <script nonce=\"{nonce}\">window.OAA_SHARE={cfg};{ARTIFACT_SCRIPT}</script></body></html>",
        l = lang.as_str(),
        t = esc(&title),
        by = esc(&t(lang, "由 Open Agent Artifacts 托管", &[])),
        nv = esc(&t(lang, "有新版本，点这里刷新", &[])),
    );
    let mut r = html.into_response();
    set_headers(r.headers_mut(), share.indexable, Some(&nonce));
    // 宿主桥从本站加载；iframe 指向内容域名（同域名模式就是本站）
    let frame = if s.config.content_url.is_some() {
        base
    } else {
        "'self'".into()
    };
    let csp = format!(
        "default-src 'self'; script-src 'self' 'nonce-{nonce}'; style-src 'self' 'unsafe-inline'; \
         img-src 'self' data:; connect-src 'self'; frame-src {frame}; base-uri 'none'; form-action 'none'; \
         object-src 'none'; frame-ancestors *"
    );
    if let Ok(v) = HeaderValue::from_str(&csp) {
        r.headers_mut().insert(header::CONTENT_SECURITY_POLICY, v);
    }
    Ok(r)
}

#[derive(Deserialize)]
struct StateQuery {
    prefix: Option<String>,
    /// 带子页面的分享里的作品
    page: Option<String>,
}

/// 公开分享的作品的共享状态（只读；作品声明了 state 才有）。不给谁建的、谁写的（created_by、updated_by 是 null）。
async fn public_state(
    State(s): State<AppState>,
    Path(token): Path<String>,
    Query(q): Query<StateQuery>,
    h: HeaderMap,
) -> Response {
    let lang = lang_of(&h);
    let res = async {
        let (_, _, target) = s.core.open_share(&token, q.page.as_deref()).await?;
        if target.kind != oad_core::artifacts::KIND {
            return Err(oad_core::Error::NotFound(format!(
                "作品 {} 不存在",
                target.id
            )));
        }
        s.core
            .public_state_list(&target, q.prefix.as_deref().unwrap_or(""))
            .await
    }
    .await;
    match res {
        Ok(entries) => {
            let entries: Vec<Value> = entries
                .into_iter()
                .map(|e| {
                    json!({ "key": e.key, "value": e.value, "rev": e.rev, "created_by": null, "updated_at": e.updated_at, "updated_by": null })
                })
                .collect();
            let mut r = Json(json!({ "entries": entries })).into_response();
            r.headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
            r
        }
        Err(e) => {
            let mut e = ApiError::from(e);
            e.message = translate(&[SERVER, CORE, DB_ENGINE], lang, &e.message);
            e.into_response()
        }
    }
}

#[derive(Deserialize)]
struct PageQuery {
    /// 带子页面的分享里的作品
    page: Option<String>,
}

/// 公开分享里的作品（不是作品 404）。
async fn shared_artifact(s: &AppState, token: &str, page: Option<&str>) -> oad_core::Result<Page> {
    let (_, _, target) = s.core.open_share(token, page).await?;
    if target.kind != oad_core::artifacts::KIND {
        return Err(oad_core::Error::NotFound(format!(
            "作品 {} 不存在",
            target.id
        )));
    }
    Ok(target)
}

/// 公开接口的 JSON 响应：不缓存；出错按访客的语言翻。
fn public_json<T: Serialize>(res: oad_core::Result<T>, lang: Lang) -> Response {
    match res {
        Ok(v) => {
            let mut r = Json(v).into_response();
            r.headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
            r
        }
        Err(e) => {
            let mut e = ApiError::from(e);
            e.message = translate(&[SERVER, CORE, DB_ENGINE], lang, &e.message);
            e.into_response()
        }
    }
}

/// 公开分享的作品的 db（只读；只有 `read: all` 的集合）。不给写的人是谁（created_by、updated_by 是 null）。
async fn public_rows(
    State(s): State<AppState>,
    Path((token, collection)): Path<(String, String)>,
    Query(q): Query<PageQuery>,
    Query(rq): Query<crate::artifact_db::RowsQuery>,
    h: HeaderMap,
) -> Response {
    let lang = lang_of(&h);
    let res = async {
        let target = shared_artifact(&s, &token, q.page.as_deref()).await?;
        let rq = rq
            .into_query()
            .map_err(|e| oad_core::Error::BadRequest(e.message))?;
        s.core.public_db_list(&target, &collection, &rq).await
    }
    .await;
    public_json(res, lang)
}

async fn public_row(
    State(s): State<AppState>,
    Path((token, collection, row)): Path<(String, String, String)>,
    Query(q): Query<PageQuery>,
    h: HeaderMap,
) -> Response {
    let lang = lang_of(&h);
    let res = async {
        let target = shared_artifact(&s, &token, q.page.as_deref()).await?;
        s.core.public_db_get(&target, &collection, &row).await
    }
    .await;
    public_json(res, lang)
}

/// 公开分享的作品读自己的文件（content 能力，只读）：作品声明了 content 才有；只给最新版、只给作品自己的文件
/// （类型作品只有 content.root 下的），和内容地址 `/c/{票据}/…` 用最新的票据给的一样，旧版本读不到。
/// 一律按纯文本给（`nosniff`、CSP sandbox、附件）：作品的 HTML 不在应用的源里渲染。`version` 参数不看。
async fn public_content(
    State(s): State<AppState>,
    Path((token, path)): Path<(String, String)>,
    Query(q): Query<PageQuery>,
    h: HeaderMap,
) -> Response {
    let lang = lang_of(&h);
    let res = async {
        let target = shared_artifact(&s, &token, q.page.as_deref()).await?;
        let none = || oad_core::Error::NotFound(format!("作品里没有文件 {path}"));
        let row = s.core.artifact_row(&target).await?.ok_or_else(none)?;
        if !oad_core::artifacts::declared(&row.capabilities, "content") {
            return Err(none());
        }
        match s
            .core
            .resolve_content(&target.id, row.live_version, &path)
            .await?
        {
            oad_core::types::Content::Own(f) => {
                let data = s.core.media.read(&f.hash, None).await?;
                Ok((f, data))
            }
            _ => Err(none()),
        }
    }
    .await;
    match res {
        Ok((f, data)) => {
            let mut r = data.into_response();
            let hs = r.headers_mut();
            hs.insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static("text/plain; charset=utf-8"),
            );
            hs.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
            hs.insert(
                "x-content-type-options",
                HeaderValue::from_static("nosniff"),
            );
            hs.insert(
                header::CONTENT_SECURITY_POLICY,
                HeaderValue::from_static("sandbox; default-src 'none'"),
            );
            hs.insert(
                header::CONTENT_DISPOSITION,
                HeaderValue::from_static("attachment"),
            );
            if let Ok(v) = HeaderValue::from_str(&format!("\"{}\"", f.hash)) {
                hs.insert(header::ETAG, v);
            }
            r
        }
        Err(e) => public_json(Err::<(), _>(e), lang),
    }
}

/// 公开分享的作品读工作区的库（databases 能力，只读）：表结构和视图。作品要在分享里、声明了这个库，
/// 库也要在同一个分享范围里（[`oad_core::Core::share_database`]），不然 404。
async fn public_database(
    State(s): State<AppState>,
    Path((token, db)): Path<(String, String)>,
    Query(q): Query<PageQuery>,
    h: HeaderMap,
) -> Response {
    let lang = lang_of(&h);
    let res = async {
        let (share, root, target) = s.core.open_share(&token, q.page.as_deref()).await?;
        s.core.share_db_info(&share, &root, &target, &db).await
    }
    .await;
    public_json(res, lang)
}

/// 公开分享的作品查库：正文 `{ view_id?, filter?, sorts?, limit?, offset? }`（和 `/api/v1/databases/{id}/query` 一样的写法），
/// 回 `{ total, rows: [{ id, props, computed }], hidden }`。读不了的库先回 404，再说正文对不对。
async fn public_database_query(
    State(s): State<AppState>,
    Path((token, db)): Path<(String, String)>,
    Query(q): Query<PageQuery>,
    h: HeaderMap,
    body: axum::body::Bytes,
) -> Response {
    let lang = lang_of(&h);
    let res = async {
        let (share, root, target) = s.core.open_share(&token, q.page.as_deref()).await?;
        let parsed = if body.iter().all(u8::is_ascii_whitespace) {
            Ok(oad_core::db::PublicQuery::default())
        } else {
            serde_json::from_slice::<oad_core::db::PublicQuery>(&body)
                .map_err(|e| oad_core::Error::BadRequest(format!("查询的格式不对：{e}")))
        };
        let pq = match parsed {
            Ok(pq) => pq,
            Err(e) => {
                s.core.share_database(&share, &root, &target, &db).await?;
                return Err(e);
            }
        };
        s.core.share_db_query(&share, &root, &target, &db, pq).await
    }
    .await;
    public_json(res, lang)
}

/// 公开作品页的样式：顶上一条标题栏，下面全是 iframe。
const ARTIFACT_CSS: &str = "html,body{margin:0;height:100%;background:#fff;color:#1f2328;\
font:14px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif}\
body{display:flex;flex-direction:column}\
.bar{display:flex;align-items:center;gap:8px;padding:8px 14px;border-bottom:1px solid #e5e7eb;flex:none;position:relative}\
svg.i{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.3;stroke-linecap:round;stroke-linejoin:round;flex:none}\
.tt{position:absolute;opacity:0;pointer-events:none}.ttb{display:inline-flex;align-items:center;gap:6px;padding:3px 8px;border:1px solid #e5e7eb;border-radius:6px;cursor:pointer;user-select:none;font-size:13px}\
.tt:focus-visible+.ttb{outline:2px solid #2563eb}\
.tree{display:none;position:absolute;top:100%;left:8px;z-index:10;width:300px;max-width:calc(100vw - 16px);max-height:70vh;overflow:auto;margin-top:4px;padding:6px;background:#fff;border:1px solid #e5e7eb;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.12)}\
.tt:checked~.tree{display:block}.tree ul{list-style:none;margin:0;padding:0}.tree ul ul{padding-left:12px}\
.tree a{display:flex;align-items:center;gap:6px;min-width:0;flex:1;padding:4px 6px;border-radius:5px;color:inherit;text-decoration:none}.tree a:hover,.tree a.on{background:#f3f4f6}.tree a.on{font-weight:600}\
.tree .ic{width:18px;flex:none;display:inline-flex;justify-content:center;color:#6b7280}.tree .tx{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\
.tree details{margin:0}.tree summary{list-style:none;display:flex;align-items:center;cursor:pointer}.tree summary::-webkit-details-marker{display:none}\
.tree summary::before{content:'\\203A';flex:none;width:14px;text-align:center;color:#9ca3af;transition:transform .12s}.tree details[open]>summary::before{transform:rotate(90deg)}\
.tree .lf{display:flex;align-items:center}.tree .sp{width:14px;flex:none}.tree .tmore{color:#6b7280;font-size:12px;padding:4px 8px;margin:0}\
.bar .t{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\
.bar .by{margin-left:auto;color:#6b7280;font-size:12px;white-space:nowrap}\
.bar .nv{margin-left:auto;color:#2563eb;font-size:12px;white-space:nowrap}.bar .nv+.by{margin-left:12px}[hidden]{display:none!important}\
iframe{flex:1;width:100%;border:0;display:block}\
@media (prefers-color-scheme:dark){html,body{background:#111827;color:#e5e7eb}.bar{border-color:#374151}.bar .by{color:#9ca3af}\
.ttb{border-color:#374151}.tree{background:#1f2937;border-color:#374151}.tree a:hover,.tree a.on{background:#374151}}";

/// 公开作品页的脚本：用宿主桥（`/_oaa/host.js`，`window.OaaHost`）和只读适配器连上 iframe；连上公开链接的实时事件
/// （`/s/{token}/_/events`），状态、数据、库、新版本推给页面。类型作品自己读新版本，别的作品有了新版本在标题栏提示刷新。
/// 先连事件再设 iframe 的地址：页面第一次读数据之前事件流已经在了。
const ARTIFACT_SCRIPT: &str = r#"(function(){
var c=window.OAA_SHARE,H=window.OaaHost,f=document.getElementById("oaa-frame");
var anon={id:"anonymous",name:c.visitor,kind:"anonymous",avatar:null,role:null};
var mq=window.matchMedia?matchMedia("(prefers-color-scheme: dark)"):null;
if(H&&H.createArtifactHost&&H.createShareAdapter){
var o={shareToken:c.shareToken};if(c.page)o.page=c.page;
var host=H.createArtifactHost({iframe:f,channel:c.channel,
info:{artifact:c.artifact,theme:mq&&mq.matches?"dark":"light",lang:/^zh/i.test(document.documentElement.lang)?"zh":"en",capabilities:c.capabilities,databases:c.databases,content:c.content,viewer:anon,readonly:true},
adapter:H.createShareAdapter(o)});
if(mq&&mq.addEventListener)mq.addEventListener("change",function(e){host.setTheme(e.matches?"dark":"light");});
var nv=document.getElementById("oaa-new");
if(H.connectShareEvents)H.connectShareEvents(Object.assign({host:host,version:c.artifact.version,onVersion:function(){if(!c.typed&&nv)nv.hidden=false;}},o));
}else console.warn("[oaa] host.js unavailable");
f.src=c.src;
})();"#;

fn title_of(p: &Page, lang: Lang) -> String {
    if p.title.trim().is_empty() {
        t(lang, "无标题", &[])
    } else {
        p.title.clone()
    }
}

/// 嵌入的库按 (库, 视图) 缓存的键。
fn tkey(id: &str, view: Option<&str>) -> String {
    format!("{id}#{}", view.unwrap_or(""))
}

/// 视图类型的名字（视图没起名字时用）。
fn kind_name(kind: &str, lang: Lang) -> String {
    let zh = match kind {
        "board" => "看板",
        "calendar" => "日历",
        "gallery" => "画廊",
        "list" => "列表",
        _ => "表格",
    };
    t(lang, zh, &[])
}

/// 小图标（描边，跟着文字的颜色）。
fn svg(paths: &str) -> String {
    format!("<svg class=\"i\" viewBox=\"0 0 16 16\" aria-hidden=\"true\">{paths}</svg>")
}

fn kind_icon(kind: &str) -> String {
    svg(match kind {
        "board" => {
            "<rect x=\"2\" y=\"2.5\" width=\"3.5\" height=\"11\" rx=\"1\"/><rect x=\"6.25\" y=\"2.5\" width=\"3.5\" height=\"7.5\" rx=\"1\"/><rect x=\"10.5\" y=\"2.5\" width=\"3.5\" height=\"5\" rx=\"1\"/>"
        }
        "calendar" => {
            "<rect x=\"2\" y=\"3\" width=\"12\" height=\"11\" rx=\"1.5\"/><path d=\"M2 6.5h12M5.5 1.5v3M10.5 1.5v3\"/>"
        }
        "gallery" => {
            "<rect x=\"2\" y=\"2\" width=\"5\" height=\"5\" rx=\"1\"/><rect x=\"9\" y=\"2\" width=\"5\" height=\"5\" rx=\"1\"/><rect x=\"2\" y=\"9\" width=\"5\" height=\"5\" rx=\"1\"/><rect x=\"9\" y=\"9\" width=\"5\" height=\"5\" rx=\"1\"/>"
        }
        "list" => "<path d=\"M5.5 4h8.5M5.5 8h8.5M5.5 12h8.5M2 4h1M2 8h1M2 12h1\"/>",
        _ => {
            "<rect x=\"2\" y=\"2.5\" width=\"12\" height=\"11\" rx=\"1.5\"/><path d=\"M2 6.5h12M2 10h12M6.5 6.5v7\"/>"
        }
    })
}

/// 页面在树上的图标：自己设了就用（表情），没设按种类画。
fn page_icon(p: &Page) -> String {
    match p.icon.as_deref().filter(|i| !i.trim().is_empty()) {
        Some(i) => format!("<span class=\"ic\">{}</span>", esc(i)),
        None => format!(
            "<span class=\"ic\">{}</span>",
            match p.kind.as_str() {
                "database" => kind_icon("table"),
                oad_core::artifacts::KIND => svg(
                    "<rect x=\"2\" y=\"2.5\" width=\"12\" height=\"11\" rx=\"1.5\"/><path d=\"M2 5.5h12\"/>"
                ),
                _ => svg("<path d=\"M4 1.5h5l3 3v10H4z\"/><path d=\"M9 1.5v3h3\"/>"),
            }
        ),
    }
}

/// 卡片、列表上值前面带属性名的类型（光看值不知道是什么）：和应用里一样。
const LABELED: [&str; 12] = [
    "number",
    "formula",
    "rollup",
    "date",
    "created_time",
    "updated_time",
    "checkbox",
    "unique_id",
    "url",
    "email",
    "phone",
    "text",
];

/// 行的标题（第一列是标题列时）。
fn row_title(v: &PublicView, r: &PublicRow, lang: Lang) -> String {
    let title = match v.cols.first() {
        Some(c) if c.kind == "title" => r.cells.first().map(String::as_str).unwrap_or(""),
        _ => "",
    };
    if title.trim().is_empty() {
        t(lang, "无标题", &[])
    } else {
        title.to_string()
    }
}

/// 卡片上的属性：除了标题（和看板分组用的那个），有值的。
fn card_props(h: &mut String, v: &PublicView, r: &PublicRow, skip: Option<&str>) {
    for (c, val) in v.cols.iter().zip(&r.cells) {
        if c.kind == "title" || Some(c.key.as_str()) == skip || val.trim().is_empty() {
            continue;
        }
        h.push_str("<span class=\"pp\">");
        if LABELED.contains(&c.kind.as_str()) {
            let _ = write!(h, "<i>{}</i>", esc(&c.name));
        }
        let _ = write!(h, "<span>{}</span></span>", esc(val));
    }
}

/// 一行的开头、结尾：能打开行页面时是链接。
fn row_tag(cx: &Ctx, id: &str, link: bool, class: &str) -> (String, &'static str) {
    if link {
        (
            format!("<a class=\"{class}\" href=\"/s/{}/{id}\">", cx.token),
            "</a>",
        )
    } else {
        (format!("<div class=\"{class}\">"), "</div>")
    }
}

/// 画廊的封面：本站上传的、在这个分享里的图片 → 缩略图地址。
async fn covers(
    cx: &Ctx,
    s: &AppState,
    rows: &[PublicRow],
) -> oad_core::Result<HashMap<String, String>> {
    let mut out = HashMap::new();
    for r in rows {
        let Some(id) = r.cover.as_deref().and_then(oad_core::media::own_file_id) else {
            continue;
        };
        if let Some(f) = s.core.storage.file(&id).await?
            && f.blob.mime.starts_with("image/")
            && s.core.share_has_file(&cx.share, &cx.root, &f).await?
        {
            let href = cx.file_href(&f);
            let animated = f.blob.mime == "image/gif" || f.blob.mime == "image/svg+xml";
            out.insert(
                r.id.clone(),
                if animated {
                    href
                } else {
                    format!("{href}?w=640")
                },
            );
        }
    }
    Ok(out)
}

/// 表格、画廊、列表的几行（第一段和往下翻共用）。
fn items_html(
    h: &mut String,
    cx: &Ctx,
    v: &PublicView,
    link: bool,
    covers: &HashMap<String, String>,
) {
    for r in &v.rows {
        match v.kind.as_str() {
            "gallery" => {
                let (open, close) = row_tag(cx, &r.id, link, "dcard gcard");
                h.push_str(&open);
                if v.cover.is_some() {
                    match covers.get(&r.id) {
                        Some(src) => {
                            let _ = write!(
                                h,
                                "<span class=\"cover\"><img src=\"{}\" alt=\"\" loading=\"lazy\" decoding=\"async\"></span>",
                                esc(src)
                            );
                        }
                        None => h.push_str("<span class=\"cover\"></span>"),
                    }
                }
                let _ = write!(h, "<b>{}</b>", esc(&row_title(v, r, cx.lang)));
                card_props(h, v, r, v.cover.as_deref());
                h.push_str(close);
            }
            "list" => {
                h.push_str("<li>");
                let (open, close) = row_tag(cx, &r.id, link, "li");
                h.push_str(&open);
                let _ = write!(h, "<b>{}</b>", esc(&row_title(v, r, cx.lang)));
                card_props(h, v, r, None);
                h.push_str(close);
                h.push_str("</li>");
            }
            _ => {
                h.push_str("<tr>");
                for (i, c) in r.cells.iter().enumerate() {
                    if i == 0 && link {
                        let untitled = t(cx.lang, "无标题", &[]);
                        let _ = write!(
                            h,
                            "<td><a href=\"/s/{}/{}\">{}</a></td>",
                            cx.token,
                            r.id,
                            esc(if c.is_empty() { &untitled } else { c })
                        );
                    } else {
                        let _ = write!(h, "<td>{}</td>", esc(c));
                    }
                }
                h.push_str("</tr>");
            }
        }
    }
}

/// 库的一个视图：库页面上带视图标签（点了换 `?view=`）；嵌在正文里的按嵌入时的视图画，不带标签。
/// 表格、画廊、列表先画一段，后面还有就带上往下翻的地址；看板每列先画几张；日历画一个月，带上个月、下个月。
async fn db_html(
    cx: &Ctx,
    s: &AppState,
    db: &str,
    view: Option<&str>,
    month: Option<&str>,
    tabs: bool,
) -> oad_core::Result<String> {
    let hide = s.core.share_hidden_dbs(&cx.share, &cx.root, db).await?;
    let q = PublicViewQuery {
        view,
        offset: 0,
        limit: TABLE_ROWS,
        per_group: BOARD_CARDS,
        month,
    };
    let v = s.core.db_public_view(db, &q, cx.lang, &hide).await?;
    let link = cx.share.include_children || cx.root.id == db;
    let here = cx.page_href(db);
    let lang = cx.lang;
    let mut h = String::new();
    if tabs && v.tabs.len() > 1 {
        h.push_str("<nav class=\"views\">");
        for tb in &v.tabs {
            let name = if tb.name.is_empty() {
                kind_name(&tb.kind, lang)
            } else {
                tb.name.clone()
            };
            let on = if tb.id == v.view {
                " class=\"on\" aria-current=\"true\""
            } else {
                ""
            };
            let _ = write!(
                h,
                "<a href=\"{here}?view={}\"{on}>{}<span>{}</span></a>",
                pct(&tb.id),
                kind_icon(&tb.kind),
                esc(&name)
            );
        }
        h.push_str("</nav>");
    }
    let more = |n: usize| -> String {
        if n < v.total {
            format!(
                " data-more=\"/s/{}/_/rows/{db}?offset={n}&amp;view={}\"",
                cx.token,
                pct(&v.view)
            )
        } else {
            String::new()
        }
    };
    let count = format!(
        "<p class=\"count\">{}</p>",
        t(lang, "{n} 行", &[("n", &v.total.to_string())])
    );
    match v.kind.as_str() {
        "board" => {
            let rows: HashMap<&str, &PublicRow> =
                v.rows.iter().map(|r| (r.id.as_str(), r)).collect();
            let gname = v
                .group_by
                .as_deref()
                .and_then(|k| v.cols.iter().find(|c| c.key == k))
                .map(|c| c.name.clone())
                .unwrap_or_default();
            h.push_str("<div class=\"dbv board\">");
            for g in &v.groups {
                let name = if !g.name.is_empty() {
                    g.name.clone()
                } else if v.group_by.is_some() {
                    t(lang, "无{p}", &[("p", &gname)])
                } else {
                    t(lang, "全部", &[])
                };
                let _ = write!(
                    h,
                    "<section class=\"bcol\"><h4><i class=\"dot c-{}\"></i><span>{}</span><small>{}</small></h4>",
                    esc(g.color.as_deref().unwrap_or("default")),
                    esc(&name),
                    g.count
                );
                for id in &g.ids {
                    let Some(r) = rows.get(id.as_str()) else {
                        continue;
                    };
                    let (open, close) = row_tag(cx, id, link, "dcard");
                    h.push_str(&open);
                    let _ = write!(h, "<b>{}</b>", esc(&row_title(&v, r, lang)));
                    card_props(&mut h, &v, r, v.group_by.as_deref());
                    h.push_str(close);
                }
                if g.count > g.ids.len() {
                    let _ = write!(
                        h,
                        "<p class=\"bmore\">{}</p>",
                        t(
                            lang,
                            "还有 {n} 张",
                            &[("n", &(g.count - g.ids.len()).to_string())]
                        )
                    );
                }
                h.push_str("</section>");
            }
            h.push_str("</div>");
            h.push_str(&count);
        }
        "calendar" => {
            let (Some(m), Some(grid)) = (
                v.month.as_deref(),
                v.month.as_deref().and_then(oad_core::db::month_grid),
            ) else {
                let _ = write!(
                    h,
                    "<p class=\"missing\">{}</p>",
                    t(lang, "这个日历没有日期属性", &[])
                );
                return Ok(h);
            };
            let (y, mo) = m.split_once('-').unwrap_or((m, "01"));
            let title = match lang {
                Lang::En => {
                    const MONTHS: [&str; 12] = [
                        "January",
                        "February",
                        "March",
                        "April",
                        "May",
                        "June",
                        "July",
                        "August",
                        "September",
                        "October",
                        "November",
                        "December",
                    ];
                    let i = mo.parse::<usize>().unwrap_or(1).clamp(1, 12) - 1;
                    format!("{} {y}", MONTHS[i])
                }
                _ => format!("{y} 年 {} 月", mo.trim_start_matches('0')),
            };
            let nav = |n: i32| -> String {
                oad_core::db::month_add(m, n)
                    .map(|x| format!("{here}?view={}&amp;month={x}", pct(&v.view)))
                    .unwrap_or_default()
            };
            let _ = write!(
                h,
                "<div class=\"dbv cal\"><div class=\"calhead\"><a href=\"{}\" aria-label=\"{}\">‹</a><b>{}</b><a href=\"{}\" aria-label=\"{}\">›</a></div><div class=\"calgrid\">",
                nav(-1),
                esc(&t(lang, "上个月", &[])),
                esc(&title),
                nav(1),
                esc(&t(lang, "下个月", &[]))
            );
            let wd: [&str; 7] = match lang {
                Lang::En => ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
                _ => ["一", "二", "三", "四", "五", "六", "日"],
            };
            for d in wd {
                let _ = write!(h, "<div class=\"wd\">{d}</div>");
            }
            for day in &grid {
                let mut cls = String::from("day");
                if !day.starts_with(m) {
                    cls.push_str(" out");
                }
                if v.today.as_deref() == Some(day.as_str()) {
                    cls.push_str(" today");
                }
                let n = day.get(8..).unwrap_or("").trim_start_matches('0');
                let _ = write!(h, "<div class=\"{cls}\"><span class=\"dn\">{n}</span>");
                let items: Vec<&PublicRow> = v
                    .rows
                    .iter()
                    .filter(|r| {
                        r.date.as_ref().is_some_and(|(s, e)| {
                            s.as_str() <= day.as_str() && e.as_str() >= day.as_str()
                        })
                    })
                    .collect();
                for r in items.iter().take(DAY_ITEMS) {
                    let (open, close) = row_tag(cx, &r.id, link, "ev");
                    let _ = write!(h, "{open}{}{close}", esc(&row_title(&v, r, lang)));
                }
                if items.len() > DAY_ITEMS {
                    let _ = write!(
                        h,
                        "<span class=\"evmore\">{}</span>",
                        t(
                            lang,
                            "还有 {n} 条",
                            &[("n", &(items.len() - DAY_ITEMS).to_string())]
                        )
                    );
                }
                h.push_str("</div>");
            }
            h.push_str("</div></div>");
            h.push_str(&count);
        }
        "gallery" => {
            let cv = covers(cx, s, &v.rows).await?;
            let _ = write!(h, "<div class=\"dbv gallery\"{}>", more(v.rows.len()));
            items_html(&mut h, cx, &v, link, &cv);
            h.push_str("</div>");
            h.push_str(&count);
        }
        "list" => {
            let _ = write!(h, "<ul class=\"dbv dblist\"{}>", more(v.rows.len()));
            items_html(&mut h, cx, &v, link, &HashMap::new());
            h.push_str("</ul>");
            h.push_str(&count);
        }
        _ => {
            let _ = write!(
                h,
                "<div class=\"dbwrap\"><table class=\"db\"{}><thead><tr>",
                more(v.rows.len())
            );
            for c in &v.cols {
                let _ = write!(h, "<th>{}</th>", esc(&c.name));
            }
            h.push_str("</tr></thead><tbody>");
            items_html(&mut h, cx, &v, link, &HashMap::new());
            let _ = write!(h, "</tbody></table>{count}</div>");
        }
    }
    Ok(h)
}

#[derive(Deserialize)]
struct MoreQ {
    offset: Option<usize>,
    view: Option<String>,
}

/// 表格、画廊、列表往下翻：`{ html（几行 <tr>、几张卡片或几个 <li>）, next? }`。
async fn more_rows(
    State(s): State<AppState>,
    Path((token, db)): Path<(String, String)>,
    Query(q): Query<MoreQ>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let lang = lang_of(&headers);
    let (share, root, _) = s.core.open_share(&token, None).await?;
    let ok = db == root.id || s.core.in_scope(&share, &root, &db).await?;
    if !ok {
        return Err(ApiError::not_found("分享链接无效或已关闭"));
    }
    let offset = q.offset.unwrap_or(0);
    let hide = s.core.share_hidden_dbs(&share, &root, &db).await?;
    let pq = PublicViewQuery {
        view: q.view.as_deref(),
        offset,
        limit: TABLE_ROWS,
        per_group: BOARD_CARDS,
        month: None,
    };
    let v = s.core.db_public_view(&db, &pq, lang, &hide).await?;
    let cx = Ctx {
        token: token.clone(),
        share: share.clone(),
        root: root.clone(),
        pages: HashMap::new(),
        cards: HashMap::new(),
        files: HashMap::new(),
        tables: HashMap::new(),
        needs: HashSet::new(),
        lang,
    };
    // 看板、日历不分段：只给表格、画廊、列表
    if !matches!(v.kind.as_str(), "table" | "gallery" | "list") {
        return Ok(Json(json!({ "html": "", "next": null })));
    }
    let cv = if v.kind == "gallery" {
        covers(&cx, &s, &v.rows).await?
    } else {
        HashMap::new()
    };
    let mut h = String::new();
    items_html(
        &mut h,
        &cx,
        &v,
        share.include_children || root.id == db,
        &cv,
    );
    let end = offset + v.rows.len();
    let next = (end < v.total && !v.rows.is_empty())
        .then(|| format!("/s/{token}/_/rows/{db}?offset={end}&view={}", pct(&v.view)));
    Ok(Json(json!({ "html": h, "next": next })))
}

/// 页面树：带子页面的分享里，分享的页面在最上面，下面是范围里的页面（自己设了访问权限的和它下面的不列，库里的行不列）。
/// 当前这页高亮，它的上级都展开，别的分支收起。只有分享的页面自己（没有子页面）时不画。
async fn tree_html(cx: &Ctx, s: &AppState, current: &str) -> oad_core::Result<Option<String>> {
    if !cx.share.include_children {
        return Ok(None);
    }
    let ws = &cx.root.workspace_id;
    let ix = s.core.access_index(ws).await?;
    let pages = s.core.storage.pages(ws).await?;
    let mut kids: HashMap<&str, Vec<&Page>> = HashMap::new();
    for p in &pages {
        if let Some(parent) = p.parent_id.as_deref()
            && !ix.has_own(&p.id)
        {
            kids.entry(parent).or_default().push(p);
        }
    }
    for v in kids.values_mut() {
        v.sort_by(|a, b| a.position.cmp(&b.position));
    }
    if kids.get(cx.root.id.as_str()).is_none_or(Vec::is_empty) {
        return Ok(None);
    }
    let mut open: HashSet<String> = s
        .core
        .storage
        .ancestors(current)
        .await?
        .into_iter()
        .collect();
    open.insert(current.to_string());
    open.insert(cx.root.id.clone());
    let mut h = String::from("<ul>");
    let mut shown = 0usize;
    tree_node(&mut h, cx, &cx.root, &kids, &open, current, &mut shown);
    h.push_str("</ul>");
    // 太多了只列前面的：数一下没列出来的
    let mut all = 0usize;
    let mut stack = vec![cx.root.id.as_str()];
    while let Some(id) = stack.pop() {
        all += 1;
        if let Some(ks) = kids.get(id) {
            stack.extend(ks.iter().map(|p| p.id.as_str()));
        }
    }
    if all > shown {
        let _ = write!(
            h,
            "<p class=\"tmore\">{}</p>",
            t(cx.lang, "还有 {n} 页", &[("n", &(all - shown).to_string())])
        );
    }
    let label = t(cx.lang, "目录", &[]);
    Ok(Some(format!(
        "<input type=\"checkbox\" id=\"oaa-tt\" class=\"tt\" aria-label=\"{l}\">\
         <label for=\"oaa-tt\" class=\"ttb\">{}<span>{l}</span></label>\
         <nav class=\"tree\" aria-label=\"{l}\">{h}</nav>",
        svg("<path d=\"M2.5 4h11M2.5 8h11M2.5 12h11\"/>"),
        l = esc(&label),
    )))
}

fn tree_node(
    h: &mut String,
    cx: &Ctx,
    p: &Page,
    kids: &HashMap<&str, Vec<&Page>>,
    open: &HashSet<String>,
    current: &str,
    shown: &mut usize,
) {
    if *shown >= TREE_MAX {
        return;
    }
    *shown += 1;
    let on = if p.id == current {
        " class=\"on\" aria-current=\"page\""
    } else {
        ""
    };
    let a = format!(
        "<a href=\"{}\"{on}>{}<span class=\"tx\">{}</span></a>",
        cx.page_href(&p.id),
        page_icon(p),
        esc(&title_of(p, cx.lang))
    );
    // 库下面是行，不列
    let ks = (p.kind != "database")
        .then(|| kids.get(p.id.as_str()))
        .flatten()
        .filter(|k| !k.is_empty());
    match ks {
        None => {
            let _ = write!(
                h,
                "<li><div class=\"lf\"><span class=\"sp\"></span>{a}</div></li>"
            );
        }
        Some(ks) => {
            let o = if open.contains(&p.id) { " open" } else { "" };
            let _ = write!(h, "<li><details{o}><summary>{a}</summary><ul>");
            for k in ks {
                tree_node(h, cx, k, kids, open, current, shown);
            }
            h.push_str("</ul></details></li>");
        }
    }
}

/// 分享页面里的图片、文件：归属节点要在分享范围里（M5 安全修复：以前看“分享范围里的页面用过”，
/// 往自己分享的页面里写别人私密文件的地址就能公开出去）。
async fn file(
    State(s): State<AppState>,
    Path((token, id, _name)): Path<(String, String, String)>,
    Query(q): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let nf = || ApiError::not_found("文件不存在");
    let (share, root, _) = s.core.open_share(&token, None).await.map_err(|_| nf())?;
    let f = s.core.storage.file(&id).await?.ok_or_else(nf)?;
    if !s.core.share_has_file(&share, &root, &f).await? {
        return Err(nf());
    }
    crate::files::serve(&s, &f.blob, Some(&f.name), &q, &headers).await
}

async fn media(
    State(s): State<AppState>,
    Path((token, hash)): Path<(String, String)>,
    Query(q): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    s.core
        .open_share(&token, None)
        .await
        .map_err(|_| ApiError::not_found("没有这张图"))?;
    if !s.core.storage.is_media(&hash).await? {
        return Err(ApiError::not_found("没有这张图"));
    }
    let b = s
        .core
        .storage
        .blob(&hash)
        .await?
        .ok_or_else(|| ApiError::not_found("没有这张图"))?;
    crate::files::serve(&s, &b, None, &q, &headers).await
}

// ---------- 节点 → HTML ----------

fn esc(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '<' => o.push_str("&lt;"),
            '>' => o.push_str("&gt;"),
            '&' => o.push_str("&amp;"),
            '"' => o.push_str("&quot;"),
            '\'' => o.push_str("&#39;"),
            c => o.push(c),
        }
    }
    o
}

fn pct(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            out.push(b as char);
        } else {
            let _ = write!(out, "%{b:02X}");
        }
    }
    out
}

/// 只许 http(s)、mailto、站内地址；别的（javascript: 之类）不当链接。
fn safe_href(u: &str) -> Option<&str> {
    let l = u.trim().to_ascii_lowercase();
    (l.starts_with("http://")
        || l.starts_with("https://")
        || l.starts_with("mailto:")
        || l.starts_with('/')
        || l.starts_with('#'))
    .then_some(u.trim())
}

fn link_href(cx: &Ctx, u: &str) -> Option<String> {
    if let Some((id, _)) = oad_core::media::own_page_ref(u) {
        return match cx.pages.get(&id) {
            Some((_, true)) => Some(cx.page_href(&id)),
            _ => None,
        };
    }
    if let Some(id) = oad_core::media::own_file_id(u) {
        return cx.files.get(&id).map(|f| cx.file_href(f));
    }
    safe_href(u).map(str::to_string)
}

fn blocks(out: &mut String, nodes: &[Node], cx: &mut Ctx) {
    for n in nodes {
        block(out, n, cx);
    }
}

fn block(out: &mut String, n: &Node, cx: &mut Ctx) {
    match n.ty.as_str() {
        "paragraph" => {
            out.push_str("<p>");
            inline(out, &n.content, cx);
            out.push_str("</p>");
        }
        "heading" => {
            let l = n.attr_i64("level").unwrap_or(1).clamp(1, 6) + 1;
            let l = l.min(6);
            let id = n
                .attr_str("id")
                .map(|i| format!(" id=\"{}\"", esc(i)))
                .unwrap_or_default();
            let _ = write!(out, "<h{l}{id}>");
            inline(out, &n.content, cx);
            let _ = write!(out, "</h{l}>");
        }
        "blockquote" => {
            out.push_str("<blockquote>");
            blocks(out, &n.content, cx);
            out.push_str("</blockquote>");
        }
        "callout" => {
            let kind = n.attr_str("kind").unwrap_or("note").to_ascii_lowercase();
            let kind: String = kind.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
            let _ = write!(out, "<aside class=\"callout {kind}\">");
            if let Some(t) = n.attr_str("title").filter(|t| !t.is_empty()) {
                let _ = write!(out, "<p class=\"callout-title\">{}</p>", esc(t));
            }
            blocks(out, &n.content, cx);
            out.push_str("</aside>");
        }
        "bulletList" => list(out, n, cx, "ul", ""),
        "orderedList" => {
            let start = n
                .attr_i64("start")
                .filter(|s| *s != 1)
                .map(|s| format!(" start=\"{s}\""))
                .unwrap_or_default();
            list(out, n, cx, "ol", &start)
        }
        "taskList" => list(out, n, cx, "ul", " class=\"tasks\""),
        "listItem" | "taskItem" => {
            out.push_str("<li>");
            blocks(out, &n.content, cx);
            out.push_str("</li>");
        }
        "codeBlock" => {
            let lang = n.attr_str("language").unwrap_or("");
            let lang: String = lang
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '+')
                .collect();
            let text = n.plain_text();
            if lang == "mermaid" {
                cx.needs.insert("mermaid");
                let _ = write!(out, "<pre class=\"mermaid\">{}</pre>", esc(&text));
                return;
            }
            if !lang.is_empty() {
                cx.needs.insert("code");
            }
            let wrap = if n.attr_bool("wrap") { " wrap" } else { "" };
            let class = if lang.is_empty() {
                String::new()
            } else {
                format!(" class=\"language-{lang}\"")
            };
            let _ = write!(
                out,
                "<pre class=\"code{wrap}\"><code{class}>{}</code></pre>",
                esc(&text)
            );
        }
        "mathBlock" => {
            cx.needs.insert("math");
            let l = n.attr_str("latex").unwrap_or("");
            let _ = write!(
                out,
                "<div class=\"math block\" data-latex=\"{}\">{}</div>",
                esc(l),
                esc(l)
            );
        }
        "horizontalRule" => out.push_str("<hr>"),
        "image" => image(out, n, cx),
        "embed" => embed(out, n, cx),
        "table" => {
            out.push_str("<div class=\"tablewrap\"><table>");
            for row in &n.content {
                out.push_str("<tr>");
                for c in &row.content {
                    let tag = if c.ty == "tableHeader" { "th" } else { "td" };
                    let span = |k: &str| {
                        c.attr_i64(k)
                            .filter(|x| *x > 1)
                            .map(|x| format!(" {k}=\"{x}\""))
                            .unwrap_or_default()
                    };
                    let _ = write!(out, "<{tag}{}{}>", span("colspan"), span("rowspan"));
                    blocks(out, &c.content, cx);
                    let _ = write!(out, "</{tag}>");
                }
                out.push_str("</tr>");
            }
            out.push_str("</table></div>");
        }
        "details" => {
            let open = if n.attr_bool("open") { " open" } else { "" };
            let _ = write!(out, "<details{open}>");
            for c in &n.content {
                match c.ty.as_str() {
                    "detailsSummary" => {
                        out.push_str("<summary>");
                        inline(out, &c.content, cx);
                        out.push_str("</summary>");
                    }
                    "detailsContent" => blocks(out, &c.content, cx),
                    _ => block(out, c, cx),
                }
            }
            out.push_str("</details>");
        }
        _ => {
            if n.content.iter().any(|c| !c.is_text())
                && !n.content.iter().all(|c| c.is_text() || c.ty == "hardBreak")
            {
                blocks(out, &n.content, cx);
            } else {
                out.push_str("<p>");
                inline(out, &n.content, cx);
                out.push_str("</p>");
            }
        }
    }
}

fn list(out: &mut String, n: &Node, cx: &mut Ctx, tag: &str, attrs: &str) {
    let _ = write!(out, "<{tag}{attrs}>");
    for item in &n.content {
        if item.ty == "taskItem" {
            let checked = if item.attr_bool("checked") {
                " checked"
            } else {
                ""
            };
            let _ = write!(
                out,
                "<li class=\"task\"><input type=\"checkbox\" disabled{checked}><div>"
            );
            blocks(out, &item.content, cx);
            out.push_str("</div></li>");
        } else {
            block(out, item, cx);
        }
    }
    let _ = write!(out, "</{tag}>");
}

fn image(out: &mut String, n: &Node, cx: &mut Ctx) {
    let src = n.attr_str("src").unwrap_or("");
    let alt = esc(n.attr_str("alt").unwrap_or(""));
    let width = n
        .attr_i64("width")
        .filter(|w| (10..=100).contains(w))
        .map(|w| format!(" style=\"width:{w}%\""))
        .unwrap_or_default();
    let caption = n.attr_str("caption").filter(|c| !c.is_empty());
    let _ = write!(out, "<figure class=\"img\"{width}>");
    match oad_core::media::own_file_id(src).and_then(|id| cx.files.get(&id)) {
        Some(f) => {
            let base = cx.file_href(f);
            let wh = match (f.blob.width, f.blob.height) {
                (Some(w), Some(h)) => format!(" width=\"{w}\" height=\"{h}\""),
                _ => String::new(),
            };
            let animated = f.blob.mime == "image/gif" || f.blob.mime == "image/svg+xml";
            if animated {
                let _ = write!(
                    out,
                    "<img src=\"{base}\" alt=\"{alt}\"{wh} loading=\"lazy\" decoding=\"async\">"
                );
            } else {
                let set: Vec<String> = [640, 960, 1280, 1920]
                    .iter()
                    .filter(|w| f.blob.width.is_none_or(|bw| **w as i64 <= bw.max(640)))
                    .map(|w| format!("{base}?w={w} {w}w"))
                    .collect();
                let _ = write!(
                    out,
                    "<img src=\"{base}?w=1280\" srcset=\"{}\" sizes=\"(max-width: 760px) 100vw, 720px\" alt=\"{alt}\"{wh} loading=\"lazy\" decoding=\"async\">",
                    set.join(", ")
                );
            }
        }
        None => match safe_href(src).filter(|_| oad_core::media::own_file_id(src).is_none()) {
            Some(u) => {
                let _ = write!(
                    out,
                    "<img src=\"{}\" alt=\"{alt}\" loading=\"lazy\" decoding=\"async\">",
                    esc(&cx.img(u))
                );
            }
            None => {
                let _ = write!(out, "<span class=\"missing\">{alt}</span>");
            }
        },
    }
    if let Some(c) = caption {
        let _ = write!(out, "<figcaption>{}</figcaption>", esc(c));
    }
    out.push_str("</figure>");
}

/// 单独一行的网址：本站的库画表格、本站的页面画链接、上传的文件画文件卡片，别的按解析缓存画卡片。
fn embed(out: &mut String, n: &Node, cx: &mut Ctx) {
    let url = n.attr_str("url").unwrap_or("");
    if let Some((id, view)) = oad_core::media::own_page_ref(url) {
        if let Some(t) = cx.tables.get(&tkey(&id, view.as_deref())) {
            let title = cx.pages.get(&id).map(|p| p.0.clone()).unwrap_or_default();
            let _ = write!(
                out,
                "<section class=\"embed-db\"><h3><a href=\"{}\">{}</a></h3>{t}</section>",
                cx.page_href(&id),
                esc(&title)
            );
            return;
        }
        match cx.pages.get(&id) {
            Some((title, true)) => {
                let _ = write!(
                    out,
                    "<p><a class=\"pagelink\" href=\"{}\">📄 {}</a></p>",
                    cx.page_href(&id),
                    esc(title)
                );
            }
            _ => {
                let _ = write!(
                    out,
                    "<p class=\"missing\">{}</p>",
                    t(cx.lang, "（没有分享的页面）", &[])
                );
            }
        }
        return;
    }
    if let Some(f) = oad_core::media::own_file_id(url).and_then(|id| cx.files.get(&id)) {
        let size = human_size(f.blob.size);
        let href = cx.file_href(f);
        if f.blob.mime.starts_with("video/") {
            let _ = write!(
                out,
                "<video class=\"video\" controls preload=\"metadata\" src=\"{href}\"></video>"
            );
        } else if f.blob.mime.starts_with("audio/") {
            let _ = write!(
                out,
                "<audio controls preload=\"metadata\" src=\"{href}\"></audio>"
            );
        } else {
            let _ = write!(
                out,
                "<a class=\"card file\" href=\"{href}\"><span class=\"fileicon\">📎</span><span><b>{}</b><small>{} · {size}</small></span></a>",
                esc(&f.name),
                esc(&f.blob.mime)
            );
        }
        return;
    }
    let Some(href) = safe_href(url) else {
        let _ = write!(out, "<p>{}</p>", esc(url));
        return;
    };
    let Some(d) = cx.cards.get(url).cloned() else {
        let _ = write!(
            out,
            "<p><a class=\"bare\" href=\"{0}\" rel=\"noopener nofollow\">{0}</a></p>",
            esc(href)
        );
        return;
    };
    card(out, href, &d, cx, n.attr_str("view") == Some("bookmark"));
}

fn human_size(n: i64) -> String {
    let n = n as f64;
    if n >= 1048576.0 {
        format!("{:.1} MB", n / 1048576.0)
    } else if n >= 1024.0 {
        format!("{:.0} KB", n / 1024.0)
    } else {
        format!("{n} B")
    }
}

fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

/// 静态卡片。
fn card(out: &mut String, href: &str, d: &Value, cx: &mut Ctx, bookmark: bool) {
    let kind = s(d, "kind");
    let href = esc(href);
    let title = esc(s(d, "title"));
    let desc = esc(s(d, "description"));
    let site = esc(if s(d, "site_name").is_empty() {
        s(d, "provider")
    } else {
        s(d, "site_name")
    });
    let thumb = d["thumbnail"]["url"].as_str().map(|u| esc(&cx.img(u)));
    // 视频：门面（封面 + 播放键），点了才加载播放器
    let player = d["embed"]["embed_url"].as_str().filter(|u| {
        u.starts_with("https://www.youtube-nocookie.com/")
            || u.starts_with("https://player.bilibili.com/")
    });
    if kind == "video"
        && !bookmark
        && let Some(p) = player
    {
        cx.needs.insert("video");
        let poster = thumb
            .clone()
            .map(|t| format!("<img src=\"{t}\" alt=\"\" loading=\"lazy\">"))
            .unwrap_or_default();
        let _ = write!(
            out,
            "<figure class=\"video facade\" data-embed=\"{}\"><button type=\"button\" aria-label=\"{play}\">{poster}<span class=\"play\">▶</span></button>\
             <figcaption><a href=\"{href}\" rel=\"noopener nofollow\">{title}</a></figcaption></figure>",
            esc(p),
            play = t(cx.lang, "播放", &[]),
        );
        return;
    }
    if kind == "image" && !bookmark {
        let src = thumb.unwrap_or_else(|| href.clone());
        let _ = write!(
            out,
            "<figure class=\"img\"><img src=\"{src}\" alt=\"{title}\" loading=\"lazy\"></figure>"
        );
        return;
    }
    if kind == "post" && !bookmark {
        let a = &d["author"];
        let avatar = a["avatar"]
            .as_str()
            .map(|u| {
                format!(
                    "<img class=\"avatar\" src=\"{}\" alt=\"\" loading=\"lazy\">",
                    esc(&cx.img(u))
                )
            })
            .unwrap_or_default();
        let text = d["embed"]["text"]
            .as_str()
            .map(esc)
            .unwrap_or_else(|| desc.clone());
        let media = d["media"][0]["url"]
            .as_str()
            .or_else(|| d["media"][0]["poster"].as_str())
            .map(|u| {
                format!(
                    "<img class=\"media\" src=\"{}\" alt=\"\" loading=\"lazy\">",
                    esc(&cx.img(u))
                )
            })
            .unwrap_or_default();
        let _ = write!(
            out,
            "<a class=\"card post\" href=\"{href}\" rel=\"noopener nofollow\"><span class=\"who\">{avatar}<b>{}</b> <small>@{}</small></span>\
             <span class=\"text\">{text}</span>{media}<small class=\"site\">{site}</small></a>",
            esc(a["name"].as_str().unwrap_or("")),
            esc(a["handle"].as_str().unwrap_or(""))
        );
        return;
    }
    // 书签：标题、说明、网站、封面
    let fav = d["favicon"]
        .as_str()
        .map(|u| {
            format!(
                "<img class=\"fav\" src=\"{}\" alt=\"\" loading=\"lazy\">",
                esc(&cx.img(u))
            )
        })
        .unwrap_or_default();
    let img = thumb
        .map(|t| format!("<img class=\"thumb\" src=\"{t}\" alt=\"\" loading=\"lazy\">"))
        .unwrap_or_default();
    let mut stats = String::new();
    if kind == "repo" {
        let e = &d["embed"];
        if let Some(n) = e["stars"].as_i64().or(e["stargazers_count"].as_i64()) {
            let _ = write!(stats, "★ {n} ");
        }
        if let Some(l) = e["language"].as_str() {
            let _ = write!(stats, "· {} ", esc(l));
        }
    }
    let title = if title.is_empty() {
        href.clone()
    } else {
        title
    };
    let _ = write!(
        out,
        "<a class=\"card bookmark\" href=\"{href}\" rel=\"noopener nofollow\"><span class=\"body\"><b>{title}</b>\
         <small class=\"desc\">{desc}</small><small class=\"site\">{fav}{site} {stats}</small></span>{img}</a>"
    );
}

fn inline(out: &mut String, nodes: &[Node], cx: &mut Ctx) {
    for n in nodes {
        match n.ty.as_str() {
            "text" => {
                let mut open = Vec::new();
                let mut s = String::new();
                for m in &n.marks {
                    let (o, c) = match m.ty.as_str() {
                        "bold" => ("<strong>".to_string(), "</strong>"),
                        "italic" => ("<em>".into(), "</em>"),
                        "strike" => ("<s>".into(), "</s>"),
                        "underline" => ("<u>".into(), "</u>"),
                        "highlight" => ("<mark>".into(), "</mark>"),
                        "code" => ("<code>".into(), "</code>"),
                        "link" => match m
                            .attrs
                            .get("href")
                            .and_then(Value::as_str)
                            .and_then(|h| link_href(cx, h))
                        {
                            Some(h) => {
                                let ext = if h.starts_with('/') {
                                    ""
                                } else {
                                    " rel=\"noopener nofollow\""
                                };
                                (format!("<a href=\"{}\"{ext}>", esc(&h)), "</a>")
                            }
                            None => continue,
                        },
                        _ => continue,
                    };
                    s.push_str(&o);
                    open.push(c);
                }
                out.push_str(&s);
                out.push_str(&esc(n.text.as_deref().unwrap_or("")));
                for c in open.iter().rev() {
                    out.push_str(c);
                }
            }
            "hardBreak" => out.push_str("<br>"),
            "mathInline" => {
                cx.needs.insert("math");
                let l = n.attr_str("latex").unwrap_or("");
                let _ = write!(
                    out,
                    "<span class=\"math\" data-latex=\"{}\">{}</span>",
                    esc(l),
                    esc(l)
                );
            }
            "linkMention" => {
                let url = n.attr_str("url").unwrap_or("");
                match oad_core::media::own_page_ref(url) {
                    Some((id, _)) => match cx.pages.get(&id) {
                        Some((t, true)) => {
                            let _ = write!(
                                out,
                                "<a class=\"mention\" href=\"{}\">📄 {}</a>",
                                cx.page_href(&id),
                                esc(t)
                            );
                        }
                        Some((_, false)) => {
                            let _ = write!(
                                out,
                                "<span class=\"mention\">📄 {}</span>",
                                esc(&t(cx.lang, "页面", &[]))
                            );
                        }
                        None => out.push_str("<span class=\"mention\">📄</span>"),
                    },
                    None => {
                        let title = cx
                            .cards
                            .get(url)
                            .map(|d| s(d, "title").to_string())
                            .filter(|t| !t.is_empty());
                        match safe_href(url) {
                            Some(h) => {
                                let _ = write!(
                                    out,
                                    "<a class=\"mention\" href=\"{}\" rel=\"noopener nofollow\">{}</a>",
                                    esc(h),
                                    esc(title.as_deref().unwrap_or(h))
                                );
                            }
                            None => out.push_str(&esc(url)),
                        }
                    }
                }
            }
            _ => {
                if n.content.is_empty() {
                    out.push_str(&esc(&n.plain_text()));
                } else {
                    inline(out, &n.content, cx);
                }
            }
        }
    }
}

const CSS: &str = r#"
:root{--bg:#fff;--fg:#37352f;--muted:#787774;--line:#e9e9e7;--soft:#f7f6f3;--link:#2383e2;--mark:#fbf3db;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#191919;--fg:#e6e6e4;--muted:#9b9a97;--line:#2f2f2f;--soft:#252525;--link:#529cca;--mark:#594a1f}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.65 -apple-system,BlinkMacSystemFont,'Segoe UI Variable Text','Segoe UI','PingFang SC','Hiragino Sans GB','Noto Sans SC','Source Han Sans SC','Microsoft YaHei',system-ui,sans-serif;word-wrap:break-word}
.page{max-width:720px;margin:0 auto;padding:56px 24px 96px}
.title{font-size:40px;line-height:1.2;font-weight:700;margin:0 0 24px}.title .icon{margin-right:.3em}
.crumbs{font-size:14px;color:var(--muted);margin-bottom:24px}.crumbs a{color:inherit}
a{color:var(--link);text-decoration:none}a:hover{text-decoration:underline}
h2{font-size:30px;margin:2em 0 .4em;line-height:1.3}h3{font-size:24px;margin:1.6em 0 .3em}h4,h5,h6{font-size:20px;margin:1.4em 0 .3em}
p{margin:.35em 0}blockquote{margin:.6em 0;padding:0 0 0 14px;border-left:3px solid var(--fg)}
ul,ol{padding-left:1.6em;margin:.3em 0}ul.tasks{list-style:none;padding-left:.2em}li.task{display:flex;gap:.5em}li.task input{margin-top:.4em}
code{font:85% 'SF Mono','JetBrains Mono',ui-monospace,Menlo,Consolas,'PingFang SC',monospace;background:var(--soft);padding:.15em .35em;border-radius:4px}
pre.code .hljs,pre.code code.hljs{background:none;padding:0}pre.code{background:var(--soft);padding:16px;border-radius:6px;overflow:auto;font-size:14px;line-height:1.5}pre.code code{background:none;padding:0;font-size:inherit}pre.wrap{white-space:pre-wrap}
mark{background:var(--mark);color:inherit}hr{border:0;border-top:1px solid var(--line);margin:1.5em 0}
figure{margin:1em 0}figure.img img{max-width:100%;height:auto;border-radius:4px;display:block}figcaption{color:var(--muted);font-size:14px;margin-top:6px}
.tablewrap,.dbwrap{overflow-x:auto;margin:1em 0}table{border-collapse:collapse;font-size:15px}th,td{border:1px solid var(--line);padding:6px 10px;vertical-align:top;text-align:left}th{background:var(--soft);font-weight:600}
table.db{min-width:100%;white-space:nowrap}table.db td{max-width:320px;overflow:hidden;text-overflow:ellipsis}.count{color:var(--muted);font-size:13px}
.callout{display:block;background:var(--soft);border-radius:6px;padding:12px 16px;margin:.8em 0}.callout-title{font-weight:600}
.callout.warning,.callout.caution{background:#fdebec}.callout.tip{background:#edf3ec}@media (prefers-color-scheme:dark){.callout.warning,.callout.caution{background:#3b2525}.callout.tip{background:#243127}}
details{margin:.5em 0}summary{cursor:pointer}
.card{display:flex;gap:12px;border:1px solid var(--line);border-radius:6px;padding:12px 14px;margin:.8em 0;color:inherit;text-decoration:none!important;overflow:hidden}
.card:hover{background:var(--soft)}.card b{display:block}.card small{display:block;color:var(--muted);font-size:13px}.card .desc{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.card .body{flex:1;min-width:0}.card .thumb{width:160px;height:100px;object-fit:cover;border-radius:4px;flex:none}.card .fav{width:14px;height:14px;vertical-align:-2px;margin-right:4px}
.card.post{flex-direction:column}.card.post .who{display:flex;align-items:center;gap:8px}.card.post .who b{display:inline}.card.post .avatar{width:32px;height:32px;border-radius:50%}.card.post .media{max-width:100%;border-radius:6px}.card.post .text{white-space:pre-wrap}
.card.file{align-items:center}.fileicon{font-size:24px}
.video{width:100%;aspect-ratio:16/9;position:relative;background:#000;border-radius:6px;overflow:hidden;margin:1em 0}
.facade button{all:unset;cursor:pointer;display:block;width:100%;height:100%;position:relative}.facade img{width:100%;height:100%;object-fit:cover}
.facade .play{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:68px;height:48px;border-radius:12px;background:rgba(0,0,0,.7);color:#fff;font-size:22px;display:flex;align-items:center;justify-content:center}
.facade figcaption{position:absolute;left:0;right:0;bottom:0;padding:8px 12px;background:linear-gradient(transparent,rgba(0,0,0,.7));margin:0}.facade figcaption a{color:#fff}
.video iframe{width:100%;height:100%;border:0}
.math.block{text-align:center;margin:1em 0;overflow-x:auto}.mention{background:var(--soft);border-radius:4px;padding:0 4px}
.props{display:grid;grid-template-columns:max-content 1fr;gap:6px 24px;margin:0 0 24px;padding-bottom:16px;border-bottom:1px solid var(--line);font-size:15px}.props dt{color:var(--muted)}.props dd{margin:0}
.children ul{list-style:none;padding:0;margin:2em 0 0;border-top:1px solid var(--line)}.children li a{display:flex;align-items:center;gap:8px;padding:6px 4px;color:inherit}.children li a:hover{background:var(--soft)}.children .ic{width:20px;flex:none;display:inline-flex;justify-content:center;color:var(--muted)}
.embed-db h3{font-size:18px;margin:1.2em 0 .2em}.missing{color:var(--muted)}.gone{color:var(--muted);text-align:center;margin-top:20vh}
.foot{max-width:720px;margin:0 auto;padding:0 24px 32px;color:var(--muted);font-size:12px}
.wide .page,.wide .foot{max-width:1180px}
svg.i{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.3;stroke-linecap:round;stroke-linejoin:round;flex:none}
.tt{position:absolute;opacity:0;pointer-events:none}
.ttb{display:none;align-items:center;gap:6px;margin:16px 24px 0;padding:5px 10px;border:1px solid var(--line);border-radius:6px;font-size:14px;cursor:pointer;user-select:none}
.tt:focus-visible+.ttb{outline:2px solid var(--link)}
.tree{font-size:14px;line-height:1.35}.tree ul{list-style:none;margin:0;padding:0}.tree ul ul{padding-left:12px}
.tree a{display:flex;align-items:center;gap:6px;min-width:0;flex:1;padding:4px 6px;border-radius:5px;color:inherit}.tree a:hover{background:var(--line);text-decoration:none}
.tree a.on{background:var(--line);font-weight:600}.tree .ic{width:18px;flex:none;text-align:center;display:inline-flex;justify-content:center;color:var(--muted)}
.tree .tx{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tree details{margin:0}.tree summary{list-style:none;display:flex;align-items:center}.tree summary::-webkit-details-marker{display:none}
.tree summary::before{content:'';flex:none;width:14px;height:14px;margin-right:2px;background:currentColor;opacity:.45;-webkit-mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M6 4l4 4-4 4' fill='none' stroke='black' stroke-width='1.6'/%3E%3C/svg%3E") center/14px no-repeat;mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M6 4l4 4-4 4' fill='none' stroke='black' stroke-width='1.6'/%3E%3C/svg%3E") center/14px no-repeat;transition:transform .12s}
.tree details[open]>summary::before{transform:rotate(90deg)}.tree .lf{display:flex;align-items:center}.tree .sp{width:16px;flex:none}
.tree .tmore{color:var(--muted);font-size:13px;padding:6px 8px}
@media (min-width:1100px){body.has-tree{padding-left:280px}.has-tree .tree{position:fixed;top:0;left:0;bottom:0;width:280px;overflow:auto;padding:20px 10px;border-right:1px solid var(--line);background:var(--soft)}}
@media (max-width:1099px){.has-tree .ttb{display:inline-flex}.has-tree .tree{display:none;margin:8px 24px 0;padding:8px;border:1px solid var(--line);border-radius:8px;max-height:60vh;overflow:auto}.has-tree .tt:checked~.tree{display:block}.has-tree .page{padding-top:32px}}
.views{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 12px;border-bottom:1px solid var(--line)}
.views a{display:inline-flex;align-items:center;gap:6px;padding:6px 10px;margin-bottom:-1px;color:var(--muted);font-size:14px;border-bottom:2px solid transparent}
.views a:hover{color:var(--fg);text-decoration:none}.views a.on{color:var(--fg);border-bottom-color:var(--fg);font-weight:600}
.dcard{display:flex;flex-direction:column;gap:3px;padding:8px 10px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:inherit;font-size:14px;min-width:0}
a.dcard:hover{background:var(--soft);text-decoration:none}.dcard b{font-weight:600;overflow-wrap:anywhere}
.pp{display:flex;gap:6px;font-size:13px;min-width:0}.pp i{font-style:normal;color:var(--muted);white-space:nowrap}.pp span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.board{display:flex;gap:12px;overflow-x:auto;padding-bottom:8px;margin:0 0 4px}
.bcol{flex:0 0 260px;display:flex;flex-direction:column;gap:6px;background:var(--soft);border-radius:8px;padding:8px}
.bcol h4{display:flex;align-items:center;gap:6px;margin:0 0 2px;font-size:14px}.bcol h4 small{color:var(--muted);font-weight:400}
.dot{width:8px;height:8px;border-radius:50%;flex:none;background:#91918e}.bmore{color:var(--muted);font-size:13px;margin:2px 4px}
.c-brown{background:#9f6b53}.c-orange{background:#d9730d}.c-yellow{background:#cb912f}.c-green{background:#448361}.c-blue{background:#337ea9}.c-purple{background:#9065b0}.c-pink{background:#c14c8a}.c-red{background:#d44c47}
.gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px;margin:0 0 4px}
.gcard{padding:0;overflow:hidden}.gcard b,.gcard .pp{margin:0 10px}.gcard b{margin-top:8px}.gcard>:last-child{margin-bottom:10px}
.cover{display:block;aspect-ratio:16/9;background:var(--soft);border-bottom:1px solid var(--line)}.cover img{width:100%;height:100%;object-fit:cover;display:block}
.dblist{list-style:none;padding:0;margin:0 0 4px;border-top:1px solid var(--line)}.dblist li{border-bottom:1px solid var(--line)}
.dblist .li{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 14px;padding:8px 4px;color:inherit}.dblist a.li:hover{background:var(--soft);text-decoration:none}
.cal{border:1px solid var(--line);border-radius:8px;overflow:hidden;margin:0 0 4px}
.calhead{display:flex;align-items:center;gap:12px;padding:8px 12px;border-bottom:1px solid var(--line)}.calhead b{order:-1;margin-right:auto;font-size:15px}
.calhead a{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:6px;color:inherit;font-size:20px}.calhead a:hover{background:var(--soft);text-decoration:none}
.calgrid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr))}.wd{padding:4px 8px;font-size:12px;color:var(--muted);border-bottom:1px solid var(--line)}
.day{min-height:96px;padding:4px;border-right:1px solid var(--line);border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:2px;min-width:0}.day:nth-child(7n){border-right:0}
.day.out{background:var(--soft)}.day.out .dn{opacity:.5}.dn{font-size:12px;color:var(--muted);padding:0 4px}.day.today .dn{color:#fff;background:#eb5757;border-radius:10px;align-self:flex-start;padding:0 6px}
.ev{display:block;font-size:12px;padding:1px 6px;border-radius:4px;background:var(--soft);border:1px solid var(--line);color:inherit;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}a.ev:hover{text-decoration:none;border-color:var(--muted)}
.day.out .ev{background:var(--bg)}.evmore{font-size:12px;color:var(--muted);padding:0 6px}
@media (max-width:600px){.day{min-height:64px}.ev{font-size:11px;padding:0 3px}}
@media (max-width:600px){.page{padding:32px 16px 64px}.title{font-size:32px}.card .thumb{display:none}}
"#;

/// 页面脚本：按 window.OAD_NEEDS 只做用得到的事。
const SCRIPT: &str = r#"
(function(){var N=window.OAD_NEEDS||[],has=function(k){return N.indexOf(k)>=0};
function js(u){return new Promise(function(ok,no){var s=document.createElement('script');s.src=u;s.onload=ok;s.onerror=no;document.head.appendChild(s)})}
function css(u,m){var l=document.createElement('link');l.rel='stylesheet';l.href=u;if(m)l.media=m;document.head.appendChild(l)}
var CDN='https://cdn.jsdelivr.net/npm/';
if(has('video'))document.querySelectorAll('.facade').forEach(function(f){f.querySelector('button').addEventListener('click',function(){var i=document.createElement('iframe');i.src=f.dataset.embed+(f.dataset.embed.indexOf('?')<0?'?':'&')+'autoplay=1';i.allow='autoplay; encrypted-media; picture-in-picture; fullscreen';i.allowFullscreen=true;f.innerHTML='';f.classList.remove('facade');f.appendChild(i)})});
if(has('code')){css(CDN+'@highlightjs/cdn-assets@11.11.1/styles/github.min.css','(prefers-color-scheme: light)');css(CDN+'@highlightjs/cdn-assets@11.11.1/styles/github-dark.min.css','(prefers-color-scheme: dark)');js(CDN+'@highlightjs/cdn-assets@11.11.1/highlight.min.js').then(function(){document.querySelectorAll('pre.code code[class^=language-]').forEach(function(e){try{hljs.highlightElement(e)}catch(_){}})})}
if(has('math')){css(CDN+'katex@0.16.22/dist/katex.min.css');js(CDN+'katex@0.16.22/dist/katex.min.js').then(function(){document.querySelectorAll('.math').forEach(function(e){try{katex.render(e.dataset.latex,e,{displayMode:e.classList.contains('block'),throwOnError:false})}catch(_){}})})}
if(has('mermaid'))js(CDN+'mermaid@11.4.1/dist/mermaid.min.js').then(function(){mermaid.initialize({startOnLoad:false,theme:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'default'});mermaid.run({querySelector:'pre.mermaid'})});
if(has('table'))document.querySelectorAll('[data-more]').forEach(function(t){var box=t.tBodies?t.tBodies[0]:t,next=t.dataset.more,busy=false,s=document.createElement('div');t.after(s);
var io=new IntersectionObserver(function(es){if(!es[0].isIntersecting||busy||!next)return;busy=true;fetch(next).then(function(r){return r.json()}).then(function(d){box.insertAdjacentHTML('beforeend',d.html);next=d.next;busy=false;if(!next)io.disconnect()}).catch(function(){busy=false})},{rootMargin:'600px'});io.observe(s)});
})();
"#;

/// 这个模块的接口（合进 [`crate::openapi`]）。公开页面（`/s/...`）不在 /api/v1 里，不写。
#[derive(OpenApi)]
#[openapi(paths(get_share, put_share, del_share))]
pub(crate) struct Doc;
