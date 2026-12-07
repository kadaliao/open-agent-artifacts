//! M5 安全修复（docs/m5-contract.md §9 安全修复）：独立安全审查查出的问题，每条都是反向测试。
//! 审查者原来的利用测试（往自己的页面里写别人私密文件的地址、导出 Word、editor 移动 / 放回、删上级、
//! 公开分享页的提及）改成了“做不到”的断言；另外是审查里没证实、但一起修了的几处。
mod common;
use common::*;
use oad_core::AuthConfig;
use serde_json::{Value, json};
use std::time::Duration;

const SECRET: &str = "header-secret";

fn as_user(r: reqwest::RequestBuilder, id: &str) -> reqwest::RequestBuilder {
    r.header("X-OAD-Secret", SECRET)
        .header("X-OAD-User-Id", id)
        .header("X-OAD-User-Name", id)
}

async fn header_server(dir: &std::path::Path) -> Server {
    Server::start(
        dir,
        AuthConfig::Header {
            secret: SECRET.into(),
        },
        fast_hub(),
    )
    .await
}

/// 依次登录一遍（第一个是所有者，其余是编辑者），返回各自的编号。
async fn users(s: &Server, c: &reqwest::Client, names: &[&str]) -> Vec<String> {
    let mut ids = Vec::new();
    for u in names {
        let (st, me) = json(as_user(c.get(s.api("/me")), u)).await;
        assert_eq!(st, 200, "{me}");
        ids.push(me["user"]["id"].as_str().unwrap().to_string());
    }
    ids
}

async fn new_page(
    s: &Server,
    c: &reqwest::Client,
    user: &str,
    parent: Option<&str>,
    title: &str,
) -> String {
    let ws = s.ws_id();
    let (st, v) = json(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/pages"))), user)
            .json(&json!({ "title": title, "parent_id": parent })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    v["id"].as_str().unwrap().to_string()
}

async fn put_md(s: &Server, c: &reqwest::Client, user: &str, id: &str, md: &str) {
    let r = as_user(c.put(s.api(&format!("/pages/{id}/content"))), user)
        .json(&json!({ "markdown": md }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 204);
}

async fn put_access(
    s: &Server,
    c: &reqwest::Client,
    user: &str,
    id: &str,
    body: Value,
) -> (u16, Value) {
    json(as_user(c.put(s.api(&format!("/pages/{id}/access"))), user).json(&body)).await
}

/// 上传（`page` 给了就带 `?page_id=`），返回 (文件编号, 地址)。
async fn upload(
    s: &Server,
    c: &reqwest::Client,
    user: &str,
    page: Option<&str>,
    name: &str,
    data: Vec<u8>,
) -> (u16, Value) {
    let form = reqwest::multipart::Form::new().part(
        "file",
        reqwest::multipart::Part::bytes(data).file_name(name.to_string()),
    );
    let mut url = s.api(&format!("/workspaces/{}/files", s.ws_id()));
    if let Some(p) = page {
        url.push_str(&format!("?page_id={p}"));
    }
    json(as_user(c.post(url), user).multipart(form)).await
}

async fn upload_ok(
    s: &Server,
    c: &reqwest::Client,
    user: &str,
    page: Option<&str>,
    name: &str,
    data: Vec<u8>,
) -> (String, String) {
    let (st, f) = upload(s, c, user, page, name, data).await;
    assert_eq!(st, 201, "{f}");
    (
        f["id"].as_str().unwrap().to_string(),
        f["url"].as_str().unwrap().to_string(),
    )
}

async fn get(c: &reqwest::Client, user: Option<&str>, url: &str) -> (u16, Vec<u8>) {
    let r = match user {
        Some(u) => as_user(c.get(url), u),
        None => c.get(url),
    };
    let res = r.send().await.unwrap();
    let st = res.status().as_u16();
    (st, res.bytes().await.unwrap().to_vec())
}

async fn share(s: &Server, c: &reqwest::Client, user: &str, page: &str, children: bool) -> String {
    let (st, sh) = json(
        as_user(c.post(s.api(&format!("/pages/{page}/share"))), user)
            .json(&json!({ "include_children": children, "indexable": false })),
    )
    .await;
    assert!(st == 200 || st == 201, "{st} {sh}");
    sh["token"].as_str().unwrap().to_string()
}

fn png(seed: u8) -> Vec<u8> {
    let mut img = image::RgbImage::new(3, 2);
    for (i, p) in img.pixels_mut().enumerate() {
        *p = image::Rgb([i as u8 * 40, 200, seed]);
    }
    let mut out = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgb8(img)
        .write_to(&mut out, image::ImageFormat::Png)
        .unwrap();
    out.into_inner()
}

/// 审计里最近的几条（先等写入队列写完）。
async fn audit(s: &Server, c: &reqwest::Client, admin: &str, action: &str) -> Vec<Value> {
    s.core.audit_flush().await;
    let (st, v) = json(as_user(
        c.get(s.api(&format!("/workspaces/{}/audit?action={action}", s.ws_id()))),
        admin,
    ))
    .await;
    assert_eq!(st, 200, "{v}");
    v["items"].as_array().unwrap().clone()
}

// ---- 1. 文件归属 ----

/// 审查者的 A：往自己的页面里写进别人私密文件的地址，就能读到它；再公开分享，匿名也能下载。
/// 现在按文件的归属节点判断：引用表只管垃圾回收，写进自己的页面不会让人多看到什么。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn file_ref_injection_does_not_grant_read() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ids = users(&s, &c, &["alice", "bob", "carol"]).await;

    // alice 的私密页面（单子上只有 alice 和 bob），里面放一个文件：上传时没指明节点，HTTP 写进正文时归到这一页
    let secret = new_page(&s, &c, "alice", None, "机密").await;
    let (fid, url) = upload_ok(
        &s,
        &c,
        "alice",
        None,
        "secret.txt",
        b"TOP SECRET DATA".to_vec(),
    )
    .await;
    put_md(&s, &c, "alice", &secret, &format!("[附件]({url})\n")).await;
    let (st, v) = put_access(
        &s,
        &c,
        "alice",
        &secret,
        json!({ "inherit": false, "general": "none",
                "grants": [{ "type": "user", "id": ids[1], "role": "viewer" }] }),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let file = s.api(&format!("/files/{fid}"));
    assert_eq!(get(&c, Some("alice"), &file).await.0, 200);
    // 单子上的 bob 能读（归属节点看得到），不用等索引
    assert_eq!(
        get(&c, Some("bob"), &file).await,
        (200, b"TOP SECRET DATA".to_vec())
    );
    assert_eq!(get(&c, Some("carol"), &file).await.0, 404);

    // carol 在自己的页面里写进这个地址：等索引记下引用以后仍然读不到
    let mine = new_page(&s, &c, "carol", None, "我的笔记").await;
    put_md(&s, &c, "carol", &mine, &format!("[x]({url})\n![]({url})\n")).await;
    eventually("引用照样记（垃圾回收用）", async || {
        s.core.storage.page_uses_file(&mine, &fid).await.unwrap()
    })
    .await;
    assert_eq!(get(&c, Some("carol"), &file).await.0, 404);
    // 签名也签不出来
    let (st, v) =
        json(as_user(c.post(s.api("/files/sign")), "carol").json(&json!({ "urls": [url] }))).await;
    assert_eq!(st, 200, "{v}");
    assert!(!v.to_string().contains("sig="), "{v}");
    // 把自己的页面公开分享：匿名下载不到，分享页上也不出这个文件
    let token = share(&s, &c, "carol", &mine, false).await;
    let pub_url = format!("http://{}/s/{token}/_/files/{fid}/secret.txt", s.addr);
    assert_eq!(get(&c, None, &pub_url).await.0, 404);
    let (_, html) = get(&c, None, &format!("http://{}/s/{token}", s.addr)).await;
    assert!(!String::from_utf8_lossy(&html).contains(&format!("/_/files/{fid}/")));

    // 没归属的文件（alice 传了、没写进任何页面）：carol 写进自己的页面也认领不了（她不是上传者）
    let (gid, gurl) = upload_ok(&s, &c, "alice", None, "draft.txt", b"draft".to_vec()).await;
    put_md(&s, &c, "carol", &mine, &format!("[y]({gurl})\n")).await;
    eventually("记下引用", async || {
        s.core.storage.page_uses_file(&mine, &gid).await.unwrap()
    })
    .await;
    assert_eq!(
        get(&c, Some("carol"), &s.api(&format!("/files/{gid}")))
            .await
            .0,
        404
    );
    assert_eq!(
        s.core.storage.file(&gid).await.unwrap().unwrap().home_id,
        None
    );

    // 分享范围里的文件照常能下载：alice 分享自己的公开页面
    let open = new_page(&s, &c, "alice", None, "公开").await;
    let (hid, hurl) = upload_ok(&s, &c, "alice", Some(&open), "ok.txt", b"hello".to_vec()).await;
    put_md(&s, &c, "alice", &open, &format!("[ok]({hurl})\n")).await;
    let t2 = share(&s, &c, "alice", &open, false).await;
    assert_eq!(
        get(
            &c,
            None,
            &format!("http://{}/s/{t2}/_/files/{hid}/ok.txt", s.addr)
        )
        .await,
        (200, b"hello".to_vec())
    );
    // 但分享页里换成私密文件的编号不行
    assert_eq!(
        get(
            &c,
            None,
            &format!("http://{}/s/{t2}/_/files/{fid}/secret.txt", s.addr)
        )
        .await
        .0,
        404
    );
    s.stop().await;
}

/// 上传时指明节点：归属就是它，看得到这个节点的人马上能读；看不到的节点和不存在一样。
/// 写进正文时，只有上传者（或管理员）写才认领还没有归属的文件；MCP 写也一样。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn file_home_on_upload_and_write() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ids = users(&s, &c, &["alice", "bob", "carol"]).await;
    let p = new_page(&s, &c, "bob", None, "共享").await;
    let (fid, _) = upload_ok(&s, &c, "bob", Some(&p), "a.png", png(1)).await;
    assert_eq!(
        s.core
            .storage
            .file(&fid)
            .await
            .unwrap()
            .unwrap()
            .home_id
            .as_deref(),
        Some(p.as_str())
    );
    assert_eq!(
        get(&c, Some("carol"), &s.api(&format!("/files/{fid}")))
            .await
            .0,
        200
    );

    // 看不到的节点：和不存在一样
    let private = new_page(&s, &c, "alice", None, "私密").await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &private,
        json!({ "inherit": false, "general": "none" }),
    )
    .await;
    assert_eq!(st, 200);
    for page in [private.as_str(), "nopenopenope"] {
        let (st, v) = upload(&s, &c, "bob", Some(page), "b.png", png(2)).await;
        assert_eq!(st, 404, "{v}");
        assert!(!v.to_string().contains("私密"), "{v}");
    }

    // HTTP 写正文：上传者写才认领
    let (f2, u2) = upload_ok(&s, &c, "carol", None, "c.png", png(3)).await;
    put_md(&s, &c, "bob", &p, &format!("![]({u2})\n")).await;
    assert_eq!(
        s.core.storage.file(&f2).await.unwrap().unwrap().home_id,
        None
    );
    put_md(&s, &c, "carol", &p, &format!("![]({u2})\n")).await;
    assert_eq!(
        s.core
            .storage
            .file(&f2)
            .await
            .unwrap()
            .unwrap()
            .home_id
            .as_deref(),
        Some(p.as_str())
    );
    // 已经有归属的不改归属：写进别的页面时复制一份（见 file_copy_on_paste_and_write）
    let q = new_page(&s, &c, "carol", None, "另一页").await;
    put_md(&s, &c, "carol", &q, &format!("![]({u2})\n")).await;
    assert_eq!(
        s.core
            .storage
            .file(&f2)
            .await
            .unwrap()
            .unwrap()
            .home_id
            .as_deref(),
        Some(p.as_str())
    );
    let got = file_ids(&content_md(&s, &c, "carol", &q).await);
    assert_eq!(got.len(), 1);
    assert_ne!(got[0], f2);
    assert_eq!(home_of(&s, &got[0]).await.as_deref(), Some(q.as_str()));

    // 库里的文件格子：上传者写进去时归到这一行
    let ws = s.ws_id();
    let (st, v) = json(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/databases"))), "carol").json(&json!({
            "title": "附件库",
            "schema": { "props": [{ "name": "名称", "type": "title" }, { "name": "附件", "type": "files" }] }
        })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    let db = v["page"]["id"].as_str().unwrap().to_string();
    let (f3, u3) = upload_ok(&s, &c, "carol", None, "d.png", png(4)).await;
    let (st, v) = json(
        as_user(c.post(s.api(&format!("/databases/{db}/rows"))), "carol").json(
            &json!({ "rows": [{ "props": { "名称": "一行", "附件": [{ "url": u3, "name": "d.png" }] } }] }),
        ),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    let row = v["ids"][0].as_str().unwrap().to_string();
    assert_eq!(
        s.core
            .storage
            .file(&f3)
            .await
            .unwrap()
            .unwrap()
            .home_id
            .as_deref(),
        Some(row.as_str())
    );
    assert_eq!(
        get(&c, Some("bob"), &s.api(&format!("/files/{f3}")))
            .await
            .0,
        200
    );

    // MCP：agent 传的文件，agent 写进页面时归到这一页
    let (st, a) = json(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/agents"))), "alice")
            .json(&json!({ "name": "助手", "scope": "write" })),
    )
    .await;
    assert_eq!(st, 201, "{a}");
    let token = a["token"].as_str().unwrap().to_string();
    let agent = a["agent"]["id"].as_str().unwrap().to_string();
    let (f4, u4) = {
        let form = reqwest::multipart::Form::new().part(
            "file",
            reqwest::multipart::Part::bytes(png(5)).file_name("e.png"),
        );
        let (st, f) = json(
            c.post(s.api(&format!("/workspaces/{ws}/files")))
                .bearer_auth(&token)
                .multipart(form),
        )
        .await;
        assert_eq!(st, 201, "{f}");
        (
            f["id"].as_str().unwrap().to_string(),
            f["url"].as_str().unwrap().to_string(),
        )
    };
    let m = mcp_client(&s, &token).await.unwrap();
    let (text, err) = call(
        &m,
        "edit_page",
        json!({ "page_id": p, "ops": [{ "op": "append", "markdown": format!("![]({u4})") }] }),
    )
    .await;
    assert!(!err, "{text}");
    assert_eq!(
        s.core
            .storage
            .file(&f4)
            .await
            .unwrap()
            .unwrap()
            .home_id
            .as_deref(),
        Some(p.as_str()),
        "{text}"
    );
    let _ = (ids, agent);
    s.stop().await;
}

/// 页面正文（Markdown）。
async fn content_md(s: &Server, c: &reqwest::Client, user: &str, id: &str) -> String {
    let (st, v) = json(as_user(c.get(s.api(&format!("/pages/{id}/content"))), user)).await;
    assert_eq!(st, 200, "{v}");
    v["markdown"].as_str().unwrap().to_string()
}

/// 文本里引用的文件编号（`/api/v1/files/<id>`、`__oaa/files/<id>`）。
fn file_ids(text: &str) -> Vec<String> {
    oad_core::media::file_ids_in_text(text)
}

fn home_of(s: &Server, id: &str) -> impl std::future::Future<Output = Option<String>> {
    let st = s.core.storage.clone();
    let id = id.to_string();
    async move { st.file(&id).await.unwrap().unwrap().home_id }
}

/// 把受限页面里的文件放到别的页面（用户定的“复制文件”）：写入的人当时能读，就给目标节点复制一份
/// （同一份内容，归属目标节点，内容里的引用换成新的）；读不了的不复制、不改写。
/// 覆盖：复制接口（编辑器粘贴调的）、HTTP 写正文、MCP 写正文、库的文件格子、导入 Markdown、发布作品。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn file_copy_on_paste_and_write() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    let ids = users(&s, &c, &["alice", "bob", "carol"]).await;

    // alice 的受限页面（单子上只有 alice，carol 只能看），里面一张图片
    let secret = new_page(&s, &c, "alice", None, "仅指定的人").await;
    let (fid, url) = upload_ok(&s, &c, "alice", Some(&secret), "pic.png", png(9)).await;
    put_md(&s, &c, "alice", &secret, &format!("![]({url})\n")).await;
    let (st, v) = put_access(
        &s,
        &c,
        "alice",
        &secret,
        json!({ "inherit": false, "general": "none",
                "grants": [{ "type": "user", "id": ids[2], "role": "viewer" }] }),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let open = new_page(&s, &c, "alice", None, "全工作区可见").await;
    let read = |user: &'static str, id: String| {
        let c = c.clone();
        let u = s.api(&format!("/files/{id}"));
        async move { get(&c, Some(user), &u).await.0 }
    };
    assert_eq!(read("bob", fid.clone()).await, 404);

    // ---- 复制接口（POST /files/{id}/copy）----
    let copy = |user: &'static str, id: String, page: String| {
        let c = c.clone();
        let u = s.api(&format!("/files/{id}/copy"));
        async move { json(as_user(c.post(u), user).json(&json!({ "page_id": page }))).await }
    };
    // 读不了原文件：404，不复制
    let (st, v) = copy("bob", fid.clone(), open.clone()).await;
    assert_eq!(st, 404, "{v}");
    assert!(!v.to_string().contains("pic.png"), "{v}");
    // 看不到的目标节点：404；看得到、写不了：403
    let (st, _) = copy("carol", fid.clone(), "nopenopenope".into()).await;
    assert_eq!(st, 404);
    let bobs = new_page(&s, &c, "bob", None, "bob 的").await;
    let (st, _) = put_access(
        &s,
        &c,
        "bob",
        &bobs,
        json!({ "inherit": false, "general": "view" }),
    )
    .await;
    assert_eq!(st, 200);
    let (st, v) = copy("carol", fid.clone(), bobs.clone()).await;
    assert_eq!(st, 403, "{v}");
    // alice 复制到全工作区可见的页面：新编号，归属这一页，bob 能读，原文件 bob 仍然读不了
    let (st, v) = copy("alice", fid.clone(), open.clone()).await;
    assert_eq!(st, 200, "{v}");
    let f2 = v["id"].as_str().unwrap().to_string();
    assert_ne!(f2, fid);
    assert!(v["url"].as_str().unwrap().contains(&f2), "{v}");
    assert_eq!(v["name"], "pic.png");
    assert_eq!(home_of(&s, &f2).await.as_deref(), Some(open.as_str()));
    assert_eq!(read("bob", f2.clone()).await, 200);
    assert_eq!(read("bob", fid.clone()).await, 404);
    // 同一个文件再复制到同一页：用现成的；复制归属已经是这一页的：原样
    let (_, v) = copy("alice", fid.clone(), open.clone()).await;
    assert_eq!(v["id"], f2.as_str());
    let (_, v) = copy("alice", f2.clone(), open.clone()).await;
    assert_eq!(v["id"], f2.as_str());
    // 共用同一份内容
    let (a, b) = (
        s.core.storage.file(&fid).await.unwrap().unwrap(),
        s.core.storage.file(&f2).await.unwrap().unwrap(),
    );
    assert_eq!(a.blob.hash, b.blob.hash);

    // ---- HTTP 写正文：存下去的内容里是新编号 ----
    let p2 = new_page(&s, &c, "alice", None, "HTTP 写").await;
    put_md(&s, &c, "alice", &p2, &format!("看图：\n\n![]({url})\n")).await;
    let md = content_md(&s, &c, "alice", &p2).await;
    let got = file_ids(&md);
    assert_eq!(got.len(), 1, "{md}");
    assert_ne!(got[0], fid, "{md}");
    assert_eq!(home_of(&s, &got[0]).await.as_deref(), Some(p2.as_str()));
    assert_eq!(read("bob", got[0].clone()).await, 200);
    // 读不了的人写同样的地址：不复制、不改写
    let p3 = new_page(&s, &c, "bob", None, "bob 写").await;
    put_md(&s, &c, "bob", &p3, &format!("![]({url})\n")).await;
    assert_eq!(
        file_ids(&content_md(&s, &c, "bob", &p3).await),
        std::slice::from_ref(&fid)
    );
    assert_eq!(read("bob", fid.clone()).await, 404);

    // ---- MCP 写正文：agent 从 A 页抄一张图到 B 页 ----
    let (st, a) = json(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/agents"))), "alice")
            .json(&json!({ "name": "助手", "scope": "write" })),
    )
    .await;
    assert_eq!(st, 201, "{a}");
    let token = a["token"].as_str().unwrap().to_string();
    let agent = a["agent"]["id"].as_str().unwrap().to_string();
    let m = mcp_client(&s, &token).await.unwrap();
    let p4 = new_page(&s, &c, "alice", None, "MCP 写").await;
    // agent 读不了受限页面：不复制
    let (text, err) = call(
        &m,
        "edit_page",
        json!({ "page_id": p4, "ops": [{ "op": "append", "markdown": format!("![]({url})") }] }),
    )
    .await;
    assert!(!err, "{text}");
    assert_eq!(
        file_ids(&content_md(&s, &c, "alice", &p4).await),
        std::slice::from_ref(&fid)
    );
    // 单子上加上 agent 以后能读：复制
    let (st, v) = put_access(
        &s,
        &c,
        "alice",
        &secret,
        json!({ "inherit": false, "general": "none",
                "grants": [{ "type": "user", "id": ids[2], "role": "viewer" },
                           { "type": "user", "id": agent, "role": "viewer" }] }),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let p5 = new_page(&s, &c, "alice", None, "MCP 再写").await;
    let (text, err) = call(
        &m,
        "edit_page",
        json!({ "page_id": p5, "ops": [{ "op": "append", "markdown": format!("![]({url})") }] }),
    )
    .await;
    assert!(!err, "{text}");
    let got = file_ids(&content_md(&s, &c, "alice", &p5).await);
    assert_eq!(got.len(), 1);
    assert_ne!(got[0], fid);
    assert_eq!(home_of(&s, &got[0]).await.as_deref(), Some(p5.as_str()));
    assert_eq!(read("bob", got[0].clone()).await, 200);

    // ---- 库的文件格子：复制到库（行跟着库的访问设置）----
    let (st, v) = json(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/databases"))), "alice").json(&json!({
            "title": "附件库",
            "schema": { "props": [{ "name": "名称", "type": "title" }, { "name": "附件", "type": "files" }] }
        })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    let db = v["page"]["id"].as_str().unwrap().to_string();
    let (st, v) = json(
        as_user(c.post(s.api(&format!("/databases/{db}/rows"))), "alice").json(
            &json!({ "rows": [{ "props": { "名称": "一行", "附件": [{ "url": url, "name": "pic.png" }] } }] }),
        ),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    let row = v["ids"][0].as_str().unwrap().to_string();
    let r = s.core.storage.db_row(&row).await.unwrap().unwrap();
    let got = file_ids(&serde_json::to_string(&r.props).unwrap());
    assert_eq!(got.len(), 1, "{:?}", r.props);
    assert_ne!(got[0], fid);
    assert_eq!(home_of(&s, &got[0]).await.as_deref(), Some(db.as_str()));
    assert_eq!(read("bob", got[0].clone()).await, 200);

    // ---- 导入 Markdown：新页面里的文件复制一份 ----
    let (st, v) = json(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/import"))), "alice")
            .header("content-type", "text/markdown")
            .body(format!("# 导入的\n\n![]({url})\n")),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    let imported = v["id"].as_str().unwrap().to_string();
    let got = file_ids(&content_md(&s, &c, "alice", &imported).await);
    assert_eq!(got.len(), 1);
    assert_ne!(got[0], fid);
    assert_eq!(
        home_of(&s, &got[0]).await.as_deref(),
        Some(imported.as_str())
    );

    // ---- 发布作品：新建时先复制、建好以后归到作品；之后发新版本也一样 ----
    let asset = format!("__oaa/files/{fid}/pic.png");
    let (st, v) = json(
        as_user(
            c.post(s.api(&format!("/workspaces/{ws}/artifacts"))),
            "alice",
        )
        .json(&json!({
            "title": "作品",
            "files": [{ "path": "index.html",
                        "content": format!("<img src=\"{asset}\"><img src=\"{url}\">") }]
        })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    let art = v["id"].as_str().unwrap().to_string();
    let (st, body) = get(
        &c,
        Some("alice"),
        &s.api(&format!("/artifacts/{art}/files/index.html")),
    )
    .await;
    assert_eq!(st, 200);
    let html = String::from_utf8(body).unwrap();
    let got = file_ids(&html);
    assert_eq!(got.len(), 1, "两处引用同一个文件，换成同一个复制：{html}");
    assert_ne!(got[0], fid);
    assert_eq!(home_of(&s, &got[0]).await.as_deref(), Some(art.as_str()));
    // 发新版本时写进原来的地址：同样复制（已经有一份就用它）
    let (st, v) = json(
        as_user(
            c.post(s.api(&format!("/artifacts/{art}/versions"))),
            "alice",
        )
        .json(&json!({
            "base_version": 1,
            "files": [{ "path": "b.html", "content": format!("<img src=\"{url}\">") }]
        })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    let (_, body) = get(
        &c,
        Some("alice"),
        &s.api(&format!("/artifacts/{art}/files/b.html")),
    )
    .await;
    let got = file_ids(&String::from_utf8(body).unwrap());
    assert_eq!(got.len(), 1);
    assert_ne!(got[0], fid);
    assert_eq!(home_of(&s, &got[0]).await.as_deref(), Some(art.as_str()));
    s.stop().await;
}

// ---- 2. 导出 Word ----

/// 审查者的 B：导出 Word 时页面里的本站图片不查读权限，别人没给你看的图片也能拿到。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn docx_export_skips_unreadable_images() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    users(&s, &c, &["alice", "carol"]).await;
    let theirs = png(10);
    let (gid, url) = upload_ok(&s, &c, "alice", None, "private.png", theirs.clone()).await;
    assert_eq!(
        get(&c, Some("carol"), &s.api(&format!("/files/{gid}")))
            .await
            .0,
        404
    );

    let mine = new_page(&s, &c, "carol", None, "导出").await;
    let own = png(11);
    let (_, own_url) = upload_ok(&s, &c, "carol", Some(&mine), "own.png", own.clone()).await;
    put_md(
        &s,
        &c,
        "carol",
        &mine,
        &format!("![]({url})\n\n![]({own_url})\n"),
    )
    .await;
    let res = as_user(
        c.get(s.api(&format!("/pages/{mine}/export?format=docx"))),
        "carol",
    )
    .send()
    .await
    .unwrap();
    assert_eq!(res.status().as_u16(), 200);
    let docx = res.bytes().await.unwrap().to_vec();
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(docx)).unwrap();
    let mut media = Vec::new();
    for i in 0..z.len() {
        let mut f = z.by_index(i).unwrap();
        let name = f.name().unwrap().to_string();
        if name.starts_with("word/media/") && !name.ends_with('/') {
            let mut b = Vec::new();
            std::io::Read::read_to_end(&mut f, &mut b).unwrap();
            media.push(b);
        }
    }
    assert!(!media.contains(&theirs), "docx 里不能有 alice 的图片");
    assert!(media.contains(&own), "自己的图片照常导出");
    s.stop().await;
}

// ---- 3. 移动、放回不能改有效访问 ----

/// 审查者的 D：继承私密上级的子页，单子上的 editor 移到最外层、或经回收站放回到最外层，整个工作区就看得到了。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn editor_cannot_declassify_by_move_or_restore() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ids = users(&s, &c, &["alice", "bob", "carol"]).await;
    let bob = ids[1].clone();
    let p = new_page(&s, &c, "alice", None, "董事会").await;
    let (st, v) = put_access(
        &s,
        &c,
        "alice",
        &p,
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "user", "id": bob, "role": "editor" }] }),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let c1 = new_page(&s, &c, "alice", Some(&p), "裁员名单").await;
    put_md(&s, &c, "alice", &c1, "名单内容\n").await;
    let c2 = new_page(&s, &c, "alice", Some(&p), "并购条款").await;
    put_md(&s, &c, "alice", &c2, "条款内容\n").await;
    let sib = new_page(&s, &c, "alice", Some(&p), "同一个访问根下的另一页").await;
    for x in [&c1, &c2] {
        assert_eq!(
            get(&c, Some("carol"), &s.api(&format!("/pages/{x}")))
                .await
                .0,
            404
        );
    }
    let mv = |user: &'static str, id: String, parent: Option<String>| {
        let c = c.clone();
        let url = s.api(&format!("/pages/{id}"));
        async move { json(as_user(c.patch(url), user).json(&json!({ "parent_id": parent }))).await }
    };

    // 1) 移到最外层：有效访问会变，bob 只是 editor → 403 access_would_change，带一句人话
    let (st, v) = mv("bob", c1.clone(), None).await;
    assert_eq!(st, 403, "{v}");
    assert_eq!(v["error"]["code"], "access_would_change", "{v}");
    assert!(
        v["error"]["message"].as_str().unwrap().contains("完全权限"),
        "{v}"
    );
    // 英文
    let (st, v) = json(
        as_user(c.patch(s.api(&format!("/pages/{c1}"))), "bob")
            .header("accept-language", "en")
            .json(&json!({ "parent_id": null })),
    )
    .await;
    assert_eq!(st, 403);
    assert!(
        v["error"]["message"]
            .as_str()
            .unwrap()
            .contains("full access"),
        "{v}"
    );
    assert_eq!(
        get(&c, Some("carol"), &s.api(&format!("/pages/{c1}/content")))
            .await
            .0,
        404
    );
    let page = s.core.storage.page(&c1).await.unwrap().unwrap();
    assert_eq!(page.parent_id.as_deref(), Some(p.as_str()), "没有移动");

    // 同一个访问根里移动：照旧可以
    let (st, v) = mv("bob", c1.clone(), Some(sib.clone())).await;
    assert_eq!(st, 200, "{v}");
    // 自己有设置的节点：移动不改变它的有效访问，照旧只看目标位置能不能写
    let own = new_page(&s, &c, "alice", Some(&p), "自己有设置").await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &own,
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "user", "id": bob, "role": "editor" }] }),
    )
    .await;
    assert_eq!(st, 200);
    let (st, v) = mv("bob", own.clone(), None).await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(
        get(&c, Some("carol"), &s.api(&format!("/pages/{own}")))
            .await
            .0,
        404
    );
    // full 的人（alice）可以
    let c3 = new_page(&s, &c, "alice", Some(&p), "alice 自己决定公开").await;
    let (st, v) = mv("alice", c3.clone(), None).await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(
        get(&c, Some("carol"), &s.api(&format!("/pages/{c3}")))
            .await
            .0,
        200
    );

    // 2) 回收站：bob 删子页，上级也进回收站后 bob 放回子页 → 放到最外层，但设置照旧（复制到自己身上）
    let (st, _) = json(as_user(c.delete(s.api(&format!("/pages/{c2}"))), "bob")).await;
    assert_eq!(st, 200);
    let (st, _) = json(as_user(c.delete(s.api(&format!("/pages/{p}"))), "alice")).await;
    assert_eq!(st, 200);
    let (st, v) = json(as_user(
        c.post(s.api(&format!("/trash/{c2}/restore"))),
        "bob",
    ))
    .await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["parent_id"], Value::Null);
    assert_eq!(
        get(&c, Some("carol"), &s.api(&format!("/pages/{c2}/content")))
            .await
            .0,
        404
    );
    assert_eq!(
        get(&c, Some("bob"), &s.api(&format!("/pages/{c2}/content")))
            .await
            .0,
        200
    );
    let (st, acc) = json(as_user(
        c.get(s.api(&format!("/pages/{c2}/access"))),
        "alice",
    ))
    .await;
    assert_eq!(st, 200, "{acc}");
    assert_eq!(acc["inherit"], false, "{acc}");
    assert_eq!(acc["general"], "none", "{acc}");
    assert_eq!(acc["my_role"], "full", "{acc}");
    let grants = acc["grants"].as_array().unwrap();
    assert!(
        grants
            .iter()
            .any(|g| g["id"] == bob.as_str() && g["role"] == "editor"),
        "{acc}"
    );
    // 审计：access.changed，reason 是 restore
    let rows = audit(&s, &c, "alice", "access.changed").await;
    assert!(
        rows.iter()
            .any(|r| r["target_id"] == c2.as_str() && r["detail"]["reason"] == "restore"),
        "{rows:?}"
    );
    s.stop().await;
}

// ---- 4. 删除、彻底删除不碰看不到的节点 ----

/// 审查者的 C：editor 删上级时连带删掉自己看不到的私密子页；彻底删也是；返回里还带着它的编号。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn delete_and_purge_spare_hidden_nodes() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    users(&s, &c, &["alice", "bob"]).await;
    let top = new_page(&s, &c, "alice", None, "顶层").await;
    let p = new_page(&s, &c, "alice", Some(&top), "公共项目").await;
    let child = new_page(&s, &c, "alice", Some(&p), "alice 的私密子页").await;
    put_md(&s, &c, "alice", &child, "只有 alice 能看\n").await;
    let grand = new_page(&s, &c, "alice", Some(&child), "私密子页下面").await;
    let open = new_page(&s, &c, "alice", Some(&p), "公开的子页").await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &child,
        json!({ "inherit": false, "general": "none" }),
    )
    .await;
    assert_eq!(st, 200);
    assert_eq!(
        get(&c, Some("bob"), &s.api(&format!("/pages/{child}")))
            .await
            .0,
        404
    );

    // 删：看不到的子树挪到被删节点原来的上级下面，其余进回收站；返回里没有看不到的编号
    let (st, v) = json(as_user(c.delete(s.api(&format!("/pages/{p}"))), "bob")).await;
    assert_eq!(st, 200, "{v}");
    let text = v.to_string();
    assert!(!text.contains(&child) && !text.contains(&grand), "{v}");
    assert!(text.contains(&p) && text.contains(&open), "{v}");
    let ch = s.core.storage.page(&child).await.unwrap().unwrap();
    assert!(ch.deleted_at.is_none(), "私密子页没进回收站");
    assert_eq!(ch.parent_id.as_deref(), Some(top.as_str()));
    let gr = s.core.storage.page(&grand).await.unwrap().unwrap();
    assert!(gr.deleted_at.is_none());
    assert_eq!(
        get(
            &c,
            Some("alice"),
            &s.api(&format!("/pages/{child}/content"))
        )
        .await
        .0,
        200
    );
    assert_eq!(
        get(&c, Some("bob"), &s.api(&format!("/pages/{child}")))
            .await
            .0,
        404
    );

    // 彻底删：上级没了也不碰私密子页
    let r = tokio::time::timeout(
        Duration::from_secs(10),
        as_user(c.delete(s.api(&format!("/trash/{p}"))), "bob").send(),
    )
    .await
    .expect("彻底删 10 秒内要返回")
    .unwrap();
    assert_eq!(r.status().as_u16(), 204);
    assert!(s.core.storage.page(&child).await.unwrap().is_some());

    // 管理员（alice）删的上级：私密子页一起进了回收站。bob 彻底删上级时跳过它，它在回收站里单独成一项
    let p2 = new_page(&s, &c, "alice", None, "项目二").await;
    let c2 = new_page(&s, &c, "alice", Some(&p2), "私密二").await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &c2,
        json!({ "inherit": false, "general": "none" }),
    )
    .await;
    assert_eq!(st, 200);
    let (st, v) = json(as_user(c.delete(s.api(&format!("/pages/{p2}"))), "alice")).await;
    assert_eq!(st, 200, "{v}");
    assert!(v.to_string().contains(&c2), "管理员看得到，一起删");
    // 先试放回：放回来的列表里不带看不到的编号
    let (st, v) = json(as_user(
        c.post(s.api(&format!("/trash/{p2}/restore"))),
        "bob",
    ))
    .await;
    assert_eq!(st, 200, "{v}");
    assert!(!v.to_string().contains(&c2), "{v}");
    let (st, _) = json(as_user(c.delete(s.api(&format!("/pages/{p2}"))), "alice")).await;
    assert_eq!(st, 200);
    let r = as_user(c.delete(s.api(&format!("/trash/{p2}"))), "bob")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 204);
    let kept = s
        .core
        .storage
        .page(&c2)
        .await
        .unwrap()
        .expect("私密子页还在");
    assert!(kept.deleted_at.is_some(), "还在回收站里");
    let trash = |user: &'static str| {
        let c = c.clone();
        let url = s.api(&format!("/workspaces/{}/trash", s.ws_id()));
        async move {
            let (st, v) = json(as_user(c.get(url), user)).await;
            assert_eq!(st, 200, "{v}");
            v["items"]
                .as_array()
                .unwrap()
                .iter()
                .map(|x| x["id"].as_str().unwrap().to_string())
                .collect::<Vec<_>>()
        }
    };
    assert!(trash("alice").await.contains(&c2), "单独成一项");
    assert!(!trash("bob").await.contains(&c2));
    let (st, v) = json(as_user(
        c.post(s.api(&format!("/trash/{c2}/restore"))),
        "alice",
    ))
    .await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(
        get(&c, Some("bob"), &s.api(&format!("/pages/{c2}")))
            .await
            .0,
        404
    );
    s.stop().await;
}

// ---- 5. 公开分享页上的提及 ----

/// 审查者的 E：公开分享页里的行内提及显示被提及页面的标题，不管它在不在分享里、是不是私密的。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn share_mention_hides_out_of_scope_titles() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    users(&s, &c, &["alice", "bob"]).await;
    let x = new_page(&s, &c, "alice", None, "绝密：收购甲公司").await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &x,
        json!({ "inherit": false, "general": "none" }),
    )
    .await;
    assert_eq!(st, 200);
    let other = new_page(&s, &c, "bob", None, "不在分享里的普通页").await;
    let q = new_page(&s, &c, "bob", None, "公开页").await;
    let inside = new_page(&s, &c, "bob", Some(&q), "分享里的子页").await;
    put_md(
        &s,
        &c,
        "bob",
        &q,
        &format!("见 <http://h/p/{x}> 和 <http://h/p/{other}> 和 <http://h/p/{inside}>\n\nhttp://h/p/{x}\n"),
    )
    .await;
    let token = share(&s, &c, "bob", &q, true).await;
    let (st, html) = get(&c, None, &format!("http://{}/s/{token}", s.addr)).await;
    assert_eq!(st, 200);
    let html = String::from_utf8_lossy(&html).to_string();
    assert!(!html.contains("绝密"), "私密页面的标题");
    assert!(!html.contains("不在分享里的普通页"), "分享范围外的标题");
    assert!(html.contains("分享里的子页"), "范围里的照常显示");
    // 英文
    let (_, en) = get_lang(&c, &format!("http://{}/s/{token}", s.addr), "en").await;
    assert!(!en.contains("绝密") && en.contains("Page"), "{en}");
    s.stop().await;
}

async fn get_lang(c: &reqwest::Client, url: &str, lang: &str) -> (u16, String) {
    let r = c
        .get(url)
        .header("accept-language", lang)
        .send()
        .await
        .unwrap();
    (r.status().as_u16(), r.text().await.unwrap())
}

// ---- 6. 没证实、但一起修了的 ----

/// 关联到看不到的库的列：撤销不能拿来改它；库的历史里它的值是遮掉的。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn undo_and_history_respect_hidden_relations() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    users(&s, &c, &["alice", "carol"]).await;
    let ws = s.ws_id();
    let mut dbs = Vec::new();
    for (title, props) in [
        ("绝密库", json!([{ "name": "名称", "type": "title" }])),
        ("任务", json!([{ "name": "名称", "type": "title" }])),
    ] {
        let (st, v) = json(
            as_user(
                c.post(s.api(&format!("/workspaces/{ws}/databases"))),
                "alice",
            )
            .json(&json!({ "title": title, "schema": { "props": props } })),
        )
        .await;
        assert_eq!(st, 201, "{v}");
        dbs.push(v["page"]["id"].as_str().unwrap().to_string());
    }
    let (projects, tasks) = (dbs[0].clone(), dbs[1].clone());
    let (st, v) = json(
        as_user(c.patch(s.api(&format!("/databases/{tasks}/schema"))), "alice").json(
            &json!({ "ops": [{ "op": "add", "name": "所属", "type": "relation", "db_id": projects }] }),
        ),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let (st, v) = json(
        as_user(
            c.post(s.api(&format!("/databases/{projects}/rows"))),
            "alice",
        )
        .json(
            &json!({ "rows": [{ "props": { "名称": "Alpha" } }, { "props": { "名称": "Zeta" } }] }),
        ),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    let prow: Vec<String> = v["ids"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x.as_str().unwrap().to_string())
        .collect();
    let (st, v) = json(
        as_user(c.post(s.api(&format!("/databases/{tasks}/rows"))), "alice")
            .json(&json!({ "rows": [{ "props": { "名称": "写报告", "所属": "Alpha" } }] })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    let task = v["ids"][0].as_str().unwrap().to_string();
    let (st, v) = json(
        as_user(c.patch(s.api(&format!("/databases/{tasks}/rows"))), "alice")
            .json(&json!({ "ops": [{ "row_id": task, "set": { "所属": [prow[1]] } }] })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let seq = v["seq"].as_i64().unwrap();
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &projects,
        json!({ "inherit": false, "general": "none" }),
    )
    .await;
    assert_eq!(st, 200);

    // 库的历史：carol 看到的这一格是遮掉的，不带关联行的编号
    let (st, h) = json(as_user(
        c.get(s.api(&format!("/databases/{tasks}/history"))),
        "carol",
    ))
    .await;
    assert_eq!(st, 200, "{h}");
    let text = h.to_string();
    assert!(!text.contains(&prow[0]) && !text.contains(&prow[1]), "{h}");
    assert!(text.contains("hidden"), "{h}");
    let (_, h) = json(as_user(
        c.get(s.api(&format!("/databases/{tasks}/history"))),
        "alice",
    ))
    .await;
    assert!(h.to_string().contains(&prow[1]), "alice 看得到：{h}");

    // 撤销：carol 不能撤这一格的改动（等于写看不到的列）
    let undo = |user: &'static str| {
        let c = c.clone();
        let url = s.api(&format!("/databases/{tasks}/history/undo"));
        async move { json(as_user(c.post(url), user).json(&json!({ "seq": seq }))).await }
    };
    let (st, v) = undo("carol").await;
    assert_eq!(st, 403, "{v}");
    let (st, v) = undo("alice").await;
    assert_eq!(st, 200, "{v}");
    s.stop().await;
}

/// 请求限流：认不出的 token / cookie 不能当桶键（换着随便写就能绕过）；认得出的照旧单独算。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn rate_limit_keys_only_verified_callers() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start_with(
        dir.path(),
        AuthConfig::Header {
            secret: SECRET.into(),
        },
        fast_hub(),
        oad_server::ServerConfig {
            rate_limit: 5,
            ..Default::default()
        },
    )
    .await;
    let c = http();
    // 先建一个 agent（拿到真的 token）；用掉的这几次也算在本机 IP 上
    let (st, _) = json(as_user(c.get(s.api("/me")), "alice")).await;
    assert_eq!(st, 200);
    let (st, a) = json(
        as_user(
            c.post(s.api(&format!("/workspaces/{}/agents", s.ws_id()))),
            "alice",
        )
        .json(&json!({ "name": "限流", "scope": "read" })),
    )
    .await;
    assert_eq!(st, 201, "{a}");
    let token = a["token"].as_str().unwrap().to_string();
    let mut last = 0;
    for i in 0..8 {
        let r = c
            .get(s.api("/auth/config"))
            .header("authorization", format!("Bearer fake-{i}"))
            .header("cookie", format!("oad_session=fake-{i}"))
            .send()
            .await
            .unwrap();
        last = r.status().as_u16();
    }
    assert_eq!(last, 429, "伪造的 token 每次都换，也按 IP 算");
    let (st, _) = json(c.get(s.api("/me")).bearer_auth(&token)).await;
    assert_eq!(st, 200, "认得出的 token 单独一个桶");
    s.stop().await;
}

/// 登录限流：一个 IP 换着邮箱试密码，也有上限。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn login_limit_per_ip_across_emails() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start_with(
        dir.path(),
        AuthConfig::Local,
        fast_hub(),
        oad_server::ServerConfig {
            login_max_failures: 3,
            login_ip_max_failures: 5,
            ..Default::default()
        },
    )
    .await;
    s.core
        .ensure_admin("admin@example.com", "admin-password")
        .await
        .unwrap();
    let c = http();
    let mut codes = Vec::new();
    for i in 0..7 {
        let (st, _) =
            json(c.post(s.api("/auth/login")).json(
                &json!({ "email": format!("u{i}@example.com"), "password": "wrong-password" }),
            ))
            .await;
        codes.push(st);
    }
    assert_eq!(codes[..5], [401; 5], "{codes:?}");
    assert_eq!(codes[5..], [429; 2], "{codes:?}");
    // 对的密码也先被挡住（不再验密码）
    let (st, _) = json(
        c.post(s.api("/auth/login"))
            .json(&json!({ "email": "admin@example.com", "password": "admin-password" })),
    )
    .await;
    assert_eq!(st, 429);
    s.stop().await;
}

/// 对外地址（导出时拼绝对地址）：对端不是信得过的代理时不信 `X-Forwarded-Host` / `X-Forwarded-Proto`。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn public_base_ignores_untrusted_forwarded_headers() {
    for trusted in [false, true] {
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = oad_server::ServerConfig::default();
        if trusted {
            cfg.trusted_proxies =
                oad_server::client_ip::TrustedProxies::parse("127.0.0.1").unwrap();
        }
        let s = Server::start_with(
            dir.path(),
            AuthConfig::Header {
                secret: SECRET.into(),
            },
            fast_hub(),
            cfg,
        )
        .await;
        let c = http();
        users(&s, &c, &["alice"]).await;
        let p = new_page(&s, &c, "alice", None, "导出").await;
        put_md(&s, &c, "alice", &p, "[本站](/p/abcdefabcdef)\n").await;
        let r = as_user(
            c.get(s.api(&format!("/pages/{p}/export?format=md"))),
            "alice",
        )
        .header("x-forwarded-host", "evil.example")
        .header("x-forwarded-proto", "https")
        .send()
        .await
        .unwrap();
        assert_eq!(r.status().as_u16(), 200);
        let md = r.text().await.unwrap();
        if trusted {
            assert!(md.contains("https://evil.example/p/abcdefabcdef"), "{md}");
        } else {
            assert!(!md.contains("evil.example"), "{md}");
            assert!(
                md.contains(&format!("http://{}/p/abcdefabcdef", s.addr)),
                "{md}"
            );
        }
        s.stop().await;
    }
}

/// 作品内容票据：权限收回以后，已经签发的票据马上打不开内容（不用等 12 小时）。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn content_ticket_rechecks_access() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    users(&s, &c, &["alice", "bob"]).await;
    let (st, a) = json(
        as_user(
            c.post(s.api(&format!("/workspaces/{}/artifacts", s.ws_id()))),
            "alice",
        )
        .json(&json!({ "files": [{ "path": "index.html",
            "content": "<!DOCTYPE html><html><head><title>t</title></head><body>秘密作品</body></html>" }] })),
    )
    .await;
    assert_eq!(st, 201, "{a}");
    let id = a["id"].as_str().unwrap().to_string();
    let (st, t) = json(as_user(
        c.get(s.api(&format!("/artifacts/{id}/ticket"))),
        "bob",
    ))
    .await;
    assert_eq!(st, 200, "{t}");
    let url = t["url"].as_str().unwrap().to_string();
    let (st, body) = get(&c, None, &url).await;
    assert_eq!(st, 200);
    assert!(String::from_utf8_lossy(&body).contains("秘密作品"));
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &id,
        json!({ "inherit": false, "general": "none" }),
    )
    .await;
    assert_eq!(st, 200);
    let (st, body) = get(&c, None, &url).await;
    assert_ne!(st, 200, "权限收回以后还打得开");
    assert!(!String::from_utf8_lossy(&body).contains("秘密作品"));
    s.stop().await;
}

// ---- 7. 彻底删除时有子页正被打开着 ----

/// 彻底删一个上级，子页正打开着（同步中心里有它）：`DELETE /trash/{id}` 以前一直不返回。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn purge_with_open_child_returns() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    users(&s, &c, &["alice"]).await;
    let p = new_page(&s, &c, "alice", None, "上级").await;
    let child = new_page(&s, &c, "alice", Some(&p), "子页").await;
    let grand = new_page(&s, &c, "alice", Some(&child), "孙页").await;
    put_md(&s, &c, "alice", &p, "上级的内容\n").await;
    put_md(&s, &c, "alice", &child, "内容\n").await;
    put_md(&s, &c, "alice", &grand, "孙页的内容\n").await;
    // 子页还有没存的改动（存盘窗口里）
    let r = as_user(c.post(s.api(&format!("/pages/{child}/blocks"))), "alice")
        .json(&json!({ "markdown": "刚写的" }))
        .send()
        .await
        .unwrap();
    assert!(r.status().is_success());
    let (st, _) = json(as_user(c.delete(s.api(&format!("/pages/{p}"))), "alice")).await;
    assert_eq!(st, 200);
    let r = tokio::time::timeout(
        Duration::from_secs(10),
        as_user(c.delete(s.api(&format!("/trash/{p}"))), "alice").send(),
    )
    .await
    .expect("彻底删 10 秒内要返回")
    .unwrap();
    assert_eq!(r.status().as_u16(), 204);
    for id in [&p, &child, &grand] {
        assert!(
            s.core.storage.page(id).await.unwrap().is_none(),
            "{id} 还在"
        );
    }
    // 别的请求照常
    let (st, _) = json(as_user(
        c.get(s.api(&format!("/workspaces/{}/pages", s.ws_id()))),
        "alice",
    ))
    .await;
    assert_eq!(st, 200);
    // 关机也不会卡住（stop 里 5 秒超时）
    s.stop().await;
}

// ================= 第二轮：复查查出的问题（M5 安全修复第二轮） =================
// 复查者的利用测试（/Volumes/…/sec-review/sec_review2.rs 的 N1–N9）改成了“做不到”的断言。

async fn put_md_status(s: &Server, c: &reqwest::Client, user: &str, id: &str, md: &str) -> u16 {
    as_user(c.put(s.api(&format!("/pages/{id}/content"))), user)
        .json(&json!({ "markdown": md }))
        .send()
        .await
        .unwrap()
        .status()
        .as_u16()
}

/// 节点的状态：(在不在, 在不在回收站, 上级, 有没有自己的设置)。
async fn node_state(s: &Server, id: &str) -> (bool, bool, Option<String>, bool) {
    match s.core.storage.page(id).await.unwrap() {
        None => (false, false, None, false),
        Some(p) => (
            true,
            p.deleted_at.is_some(),
            p.parent_id,
            s.core.storage.node_access(id).await.unwrap().is_some(),
        ),
    }
}

async fn new_db(
    s: &Server,
    c: &reqwest::Client,
    user: &str,
    parent: Option<&str>,
    title: &str,
    files: bool,
) -> String {
    let ws = s.ws_id();
    let mut body = json!({ "title": title, "parent_id": parent });
    if files {
        body["schema"] = json!({ "props": [{ "name": "名称", "type": "title" }, { "name": "附件", "type": "files" }] });
    }
    let (st, v) =
        json(as_user(c.post(s.api(&format!("/workspaces/{ws}/databases"))), user).json(&body))
            .await;
    assert_eq!(st, 201, "{v}");
    v["page"]["id"].as_str().unwrap().to_string()
}

async fn add_row(s: &Server, c: &reqwest::Client, user: &str, db: &str, props: Value) -> String {
    let (st, v) = json(
        as_user(c.post(s.api(&format!("/databases/{db}/rows"))), user)
            .json(&json!({ "rows": [{ "props": props }] })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    v["ids"][0].as_str().unwrap().to_string()
}

/// 删除接口回的 `deleted`。
fn deleted_ids(v: &Value) -> Vec<String> {
    v["deleted"]
        .as_array()
        .map(|a| a.iter().map(|x| x.as_str().unwrap().to_string()).collect())
        .unwrap_or_default()
}

async fn trash_ids(s: &Server, c: &reqwest::Client, user: &str) -> Vec<String> {
    let (st, v) = json(as_user(
        c.get(s.api(&format!("/workspaces/{}/trash", s.ws_id()))),
        user,
    ))
    .await;
    assert_eq!(st, 200, "{v}");
    v["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x["id"].as_str().unwrap().to_string())
        .collect()
}

// ---- 第二轮 1. 改树结构、访问设置的操作按工作区串行 ----

/// 复查的 N3：放回和删上级同时发。放回时看到上级还在、不复制设置；真放回时上级已经进了回收站，就放到了最外层，
/// 而且没有任何设置（继承受限上级的子页变成全工作区可见）。用测试钩子把放回停在“检查完、写库前”，稳定复现：
/// 现在删上级要等放回写完。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn restore_and_delete_parent_are_serialized() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ids = users(&s, &c, &["alice", "bob", "carol"]).await;
    let p = new_page(&s, &c, "alice", None, "董事会").await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &p,
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "user", "id": ids[1], "role": "editor" }] }),
    )
    .await;
    assert_eq!(st, 200);
    let ch = new_page(&s, &c, "alice", Some(&p), "裁员名单").await;
    let (st, _) = json(as_user(c.delete(s.api(&format!("/pages/{ch}"))), "bob")).await;
    assert_eq!(st, 200);

    let pause = s.core.pauses.arm(oad_core::testhook::at::RESTORE_WRITE);
    let restore = {
        let (c, url) = (c.clone(), s.api(&format!("/trash/{ch}/restore")));
        tokio::spawn(async move { json(as_user(c.post(url), "bob")).await })
    };
    tokio::time::timeout(Duration::from_secs(5), pause.reached())
        .await
        .expect("放回走到写库前");
    let delete = {
        let (c, url) = (c.clone(), s.api(&format!("/pages/{p}")));
        tokio::spawn(async move { json(as_user(c.delete(url), "bob")).await })
    };
    tokio::time::sleep(Duration::from_millis(300)).await;
    let early = delete.is_finished();
    pause.release();
    let (st, v) = restore.await.unwrap();
    assert_eq!(st, 200, "{v}");
    let (st, v) = delete.await.unwrap();
    assert_eq!(st, 200, "{v}");
    assert!(!early, "放回检查完、还没写的时候，删上级就做完了");
    let (live, trashed, parent, own) = node_state(&s, &ch).await;
    assert!(live);
    assert!(
        trashed || parent.is_some() || own,
        "子页被放到了最外层，而且没有设置"
    );
    assert_eq!(
        get(&c, Some("carol"), &s.api(&format!("/pages/{ch}")))
            .await
            .0,
        404
    );
    s.stop().await;
}

/// 同上，不用钩子：并发很多轮“放回 + 删上级”，一次都不能漏（复查时 400 轮漏了 48 次）。
#[tokio::test(flavor = "multi_thread", worker_threads = 8)]
async fn restore_and_delete_parent_race_never_leaks() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ids = users(&s, &c, &["alice", "bob", "carol"]).await;
    let p = new_page(&s, &c, "alice", None, "董事会").await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &p,
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "user", "id": ids[1], "role": "editor" }] }),
    )
    .await;
    assert_eq!(st, 200);
    let rounds = 300u32;
    let mut leaks = 0u32;
    let mut outcomes = std::collections::BTreeMap::<&str, u32>::new();
    for i in 0..rounds {
        if s.core
            .storage
            .page(&p)
            .await
            .unwrap()
            .unwrap()
            .deleted_at
            .is_some()
        {
            let (st, v) = json(as_user(
                c.post(s.api(&format!("/trash/{p}/restore"))),
                "alice",
            ))
            .await;
            assert_eq!(st, 200, "{v}");
        }
        let ch = new_page(&s, &c, "alice", Some(&p), &format!("子页 {i}")).await;
        let (st, _) = json(as_user(c.delete(s.api(&format!("/pages/{ch}"))), "bob")).await;
        assert_eq!(st, 200);
        // 两个请求错开 -4ms..+2ms（负的是先发删上级）
        let off: i64 = ((i as i64 * 211) % 6000) - 4000;
        let (lag, lead) = if off >= 0 {
            (Duration::from_micros(off as u64), Duration::ZERO)
        } else {
            (Duration::ZERO, Duration::from_micros((-off) as u64))
        };
        let a = {
            let (c, url) = (c.clone(), s.api(&format!("/trash/{ch}/restore")));
            tokio::spawn(async move {
                tokio::time::sleep(lead).await;
                as_user(c.post(url), "bob")
                    .send()
                    .await
                    .unwrap()
                    .status()
                    .as_u16()
            })
        };
        let b = {
            let (c, url) = (c.clone(), s.api(&format!("/pages/{p}")));
            tokio::spawn(async move {
                tokio::time::sleep(lag).await;
                as_user(c.delete(url), "bob")
                    .send()
                    .await
                    .unwrap()
                    .status()
                    .as_u16()
            })
        };
        let (ra, rb) = (a.await.unwrap(), b.await.unwrap());
        assert_eq!((ra, rb), (200, 200));
        let (_, trashed, parent, own) = node_state(&s, &ch).await;
        let k = match (trashed, parent.is_none(), own) {
            (true, _, _) => "子页还在回收站",
            (false, false, _) => "放回到上级下面",
            (false, true, true) => "放到最外层、带着复制来的设置",
            (false, true, false) => "放到最外层、没有设置",
        };
        *outcomes.entry(k).or_default() += 1;
        if k == "放到最外层、没有设置" {
            leaks += 1;
        }
    }
    println!("{rounds} 轮：{outcomes:?}");
    assert_eq!(leaks, 0, "漏了 {leaks} 次：{outcomes:?}");
    s.stop().await;
}

/// 复查里没证实的那一条：改访问设置检查完、还没写的时候，把一页移进去。
/// P 只给 bob（editor）和 dave（full）；D、C 都继承 P。dave 把 D 改成全工作区可见，检查完停住；这时 bob 把 C 移进 D：
/// D 那一刻还继承 P，访问根没变，不要求完全权限；等 dave 的设置写进去，C 就跟着全工作区可见了。
/// 现在移动要等设置写完，那时访问根已经变了，bob 只是 editor，403。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn set_access_and_move_are_serialized() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ids = users(&s, &c, &["alice", "bob", "carol", "dave"]).await;
    let (bob, dave) = (ids[1].clone(), ids[3].clone());
    let p = new_page(&s, &c, "alice", None, "董事会").await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &p,
        json!({ "inherit": false, "general": "none", "grants": [
            { "type": "user", "id": bob, "role": "editor" },
            { "type": "user", "id": dave, "role": "full" }
        ] }),
    )
    .await;
    assert_eq!(st, 200);
    let d = new_page(&s, &c, "alice", Some(&p), "要公开的纪要").await;
    let ch = new_page(&s, &c, "alice", Some(&p), "并购条款").await;

    let pause = s.core.pauses.arm(oad_core::testhook::at::ACCESS_WRITE);
    let set = {
        let (c, url) = (c.clone(), s.api(&format!("/pages/{d}/access")));
        tokio::spawn(async move {
            json(
                as_user(c.put(url), "dave")
                    .json(&json!({ "inherit": false, "general": "workspace" })),
            )
            .await
        })
    };
    tokio::time::timeout(Duration::from_secs(5), pause.reached())
        .await
        .expect("改设置走到写库前");
    let mv = {
        let (c, url) = (c.clone(), s.api(&format!("/pages/{ch}")));
        let d = d.clone();
        tokio::spawn(async move {
            json(as_user(c.patch(url), "bob").json(&json!({ "parent_id": d }))).await
        })
    };
    tokio::time::sleep(Duration::from_millis(300)).await;
    let early = mv.is_finished();
    pause.release();
    let (st, v) = set.await.unwrap();
    assert_eq!(st, 200, "{v}");
    let (st, v) = mv.await.unwrap();
    assert!(!early, "设置检查完、还没写的时候，移动就做完了（{st} {v}）");
    assert_eq!(st, 403, "{v}");
    assert_eq!(v["error"]["code"], "access_would_change", "{v}");
    assert_eq!(
        get(&c, Some("carol"), &s.api(&format!("/pages/{ch}")))
            .await
            .0,
        404
    );
    assert_eq!(
        get(&c, Some("carol"), &s.api(&format!("/pages/{d}")))
            .await
            .0,
        200
    );
    s.stop().await;
}

/// 树锁覆盖哪些操作：测试拿着工作区的树锁，HTTP 和 MCP 的建（页面、库、作品）、移动、删除、放回、彻底删除、
/// 改访问设置、组和组员、成员角色，都要等它放开才做完。
#[tokio::test(flavor = "multi_thread", worker_threads = 8)]
async fn tree_lock_covers_tree_and_access_ops() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    let ids = users(&s, &c, &["alice", "bob", "carol"]).await;
    let (bob, carol) = (ids[1].clone(), ids[2].clone());
    let (_, token, _) = make_agent(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/agents"))), "alice"),
        "助手",
        "admin",
        None,
    )
    .await;
    let m = std::sync::Arc::new(mcp_client(&s, &token).await.unwrap());
    let parent = new_page(&s, &c, "alice", None, "上级").await;
    let mv = new_page(&s, &c, "alice", None, "要移动的").await;
    let del = new_page(&s, &c, "alice", None, "要删的").await;
    let back = new_page(&s, &c, "alice", None, "要放回的").await;
    let purge = new_page(&s, &c, "alice", None, "要彻底删的").await;
    let acc = new_page(&s, &c, "alice", None, "要改设置的").await;
    let m_mv = new_page(&s, &c, "alice", None, "MCP 要移动的").await;
    let m_del = new_page(&s, &c, "alice", None, "MCP 要删的").await;
    let m_acc = new_page(&s, &c, "alice", None, "MCP 要改设置的").await;
    for x in [&back, &purge] {
        let (st, _) = json(as_user(c.delete(s.api(&format!("/pages/{x}"))), "alice")).await;
        assert_eq!(st, 200);
    }
    let (st, g) = json(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/groups"))), "alice")
            .json(&json!({ "name": "设计组" })),
    )
    .await;
    assert_eq!(st, 201, "{g}");
    let g = g["id"].as_str().unwrap().to_string();
    let (st, _) = json(as_user(
        c.put(s.api(&format!("/groups/{g}/members/{carol}"))),
        "alice",
    ))
    .await;
    assert_eq!(st, 200);
    let (st, g2) = json(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/groups"))), "alice")
            .json(&json!({ "name": "要删的组" })),
    )
    .await;
    assert_eq!(st, 201, "{g2}");
    let g2 = g2["id"].as_str().unwrap().to_string();

    let guard = s.core.tree_lock(&ws).await;
    type Op = tokio::task::JoinHandle<(u16, String)>;
    let mut ops: Vec<(&str, Op)> = Vec::new();
    let http_op = |r: reqwest::RequestBuilder| -> Op {
        let r = as_user(r, "alice");
        tokio::spawn(async move {
            let res = r.send().await.unwrap();
            let st = res.status().as_u16();
            (st, res.text().await.unwrap_or_default())
        })
    };
    let mcp_op = |tool: &'static str, args: Value| -> Op {
        let m = m.clone();
        tokio::spawn(async move {
            let (text, err) = call(&m, tool, args).await;
            (if err { 400 } else { 200 }, text)
        })
    };
    ops.push((
        "建页面",
        http_op(
            c.post(s.api(&format!("/workspaces/{ws}/pages")))
                .json(&json!({ "title": "新页面", "parent_id": parent })),
        ),
    ));
    ops.push((
        "建库",
        http_op(
            c.post(s.api(&format!("/workspaces/{ws}/databases")))
                .json(&json!({ "title": "新库", "parent_id": parent })),
        ),
    ));
    ops.push((
        "建作品",
        http_op(
            c.post(s.api(&format!("/workspaces/{ws}/artifacts")))
                .json(&json!({
                    "title": "新作品", "parent_id": parent,
                    "files": [{ "path": "index.html", "content": "<p>hi</p>" }]
                })),
        ),
    ));
    ops.push((
        "移动",
        http_op(
            c.patch(s.api(&format!("/pages/{mv}")))
                .json(&json!({ "parent_id": parent })),
        ),
    ));
    ops.push(("删除", http_op(c.delete(s.api(&format!("/pages/{del}"))))));
    ops.push((
        "放回",
        http_op(c.post(s.api(&format!("/trash/{back}/restore")))),
    ));
    ops.push((
        "彻底删除",
        http_op(c.delete(s.api(&format!("/trash/{purge}")))),
    ));
    ops.push((
        "改访问设置",
        http_op(
            c.put(s.api(&format!("/pages/{acc}/access")))
                .json(&json!({ "inherit": false, "general": "view" })),
        ),
    ));
    ops.push((
        "加组员",
        http_op(c.put(s.api(&format!("/groups/{g}/members/{bob}")))),
    ));
    ops.push((
        "移出组员",
        http_op(c.delete(s.api(&format!("/groups/{g}/members/{carol}")))),
    ));
    ops.push(("删组", http_op(c.delete(s.api(&format!("/groups/{g2}"))))));
    ops.push((
        "改成员角色",
        http_op(
            c.patch(s.api(&format!("/workspaces/{ws}/members/{carol}")))
                .json(&json!({ "role": "viewer" })),
        ),
    ));
    ops.push((
        "MCP 建页面",
        mcp_op(
            "create_page",
            json!({ "title": "MCP 新页面", "parent_id": parent }),
        ),
    ));
    ops.push((
        "MCP 移动",
        mcp_op(
            "update_page",
            json!({ "page_id": m_mv, "parent_id": parent }),
        ),
    ));
    ops.push((
        "MCP 删除",
        mcp_op("delete_page", json!({ "page_id": m_del })),
    ));
    ops.push((
        "MCP 改访问设置",
        mcp_op("set_access", json!({ "page_id": m_acc, "general": "view" })),
    ));
    tokio::time::sleep(Duration::from_millis(500)).await;
    let early: Vec<&str> = ops
        .iter()
        .filter(|(_, op)| op.is_finished())
        .map(|(n, _)| *n)
        .collect();
    drop(guard);
    for (name, op) in ops {
        let (st, text) = tokio::time::timeout(Duration::from_secs(10), op)
            .await
            .expect("放开树锁以后 10 秒内做完")
            .unwrap();
        assert!((200..300).contains(&st), "{name}：{st} {text}");
    }
    assert!(early.is_empty(), "拿着树锁的时候这些做完了：{early:?}");
    s.stop().await;
}

// ---- 第二轮 2. 删除、彻底删除只动调用者能编辑的部分 ----

/// 复查的 N1：子页自己的设置是“全工作区只能看”，bob 是上级的编辑者：删上级时它跟着进了回收站，彻底删时被删掉。
/// 现在不能编辑的子树（取最上面的节点）挪到原来的上级下面；只读的库连同它的行一样。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn editor_cannot_delete_or_purge_read_only_children() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    users(&s, &c, &["alice", "bob"]).await;
    let top = new_page(&s, &c, "alice", None, "顶层").await;
    let p = new_page(&s, &c, "alice", Some(&top), "团队 wiki").await;
    let h = new_page(&s, &c, "alice", Some(&p), "公司制度（只读）").await;
    put_md(&s, &c, "alice", &h, "制度正文\n").await;
    let h2 = new_page(&s, &c, "alice", Some(&h), "制度细则").await;
    let (st, v) = put_access(
        &s,
        &c,
        "alice",
        &h,
        json!({ "inherit": false, "general": "view" }),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let db = new_db(&s, &c, "alice", Some(&p), "只读的库", false).await;
    let row = add_row(&s, &c, "alice", &db, json!({})).await;
    let (st, v) = put_access(
        &s,
        &c,
        "alice",
        &db,
        json!({ "inherit": false, "general": "view" }),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let open = new_page(&s, &c, "alice", Some(&p), "普通子页").await;
    // bob 能看、不能改
    assert_eq!(
        get(&c, Some("bob"), &s.api(&format!("/pages/{h}/content")))
            .await
            .0,
        200
    );
    assert_eq!(put_md_status(&s, &c, "bob", &h, "改掉\n").await, 403);
    let (st, _) = json(as_user(c.delete(s.api(&format!("/pages/{h}"))), "bob")).await;
    assert_eq!(st, 403);

    // 删上级：只读的子树挪到原来的上级下面，没进回收站，返回里也没有
    let (st, v) = json(as_user(c.delete(s.api(&format!("/pages/{p}"))), "bob")).await;
    assert_eq!(st, 200, "{v}");
    let gone = deleted_ids(&v);
    assert!(gone.contains(&p) && gone.contains(&open), "{v}");
    for x in [&h, &h2, &db, &row] {
        assert!(!gone.contains(x), "{x} 在 deleted 里：{v}");
    }
    for (x, parent) in [
        (&h, top.as_str()),
        (&h2, h.as_str()),
        (&db, top.as_str()),
        (&row, db.as_str()),
    ] {
        let (live, trashed, pid, _) = node_state(&s, x).await;
        assert!(live && !trashed, "{x} 进了回收站");
        assert_eq!(pid.as_deref(), Some(parent), "{x} 的上级");
    }
    // 彻底删上级：只读的都还在
    let r = as_user(c.delete(s.api(&format!("/trash/{p}"))), "bob")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 204);
    for x in [&h, &h2, &db, &row] {
        let (live, trashed, _, _) = node_state(&s, x).await;
        assert!(live && !trashed, "{x} 被彻底删了");
    }
    assert_eq!(
        get(&c, Some("alice"), &s.api(&format!("/pages/{h}/content")))
            .await
            .0,
        200
    );

    // 管理员删的上级（只读的子页跟着进了回收站）：bob 彻底删时把它拆出来，在回收站里单独成一项
    let p2 = new_page(&s, &c, "alice", None, "项目二").await;
    let h3 = new_page(&s, &c, "alice", Some(&p2), "只读二").await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &h3,
        json!({ "inherit": false, "general": "view" }),
    )
    .await;
    assert_eq!(st, 200);
    let (st, v) = json(as_user(c.delete(s.api(&format!("/pages/{p2}"))), "alice")).await;
    assert_eq!(st, 200, "{v}");
    assert!(deleted_ids(&v).contains(&h3));
    let r = as_user(c.delete(s.api(&format!("/trash/{p2}"))), "bob")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 204);
    let (live, trashed, _, _) = node_state(&s, &h3).await;
    assert!(live && trashed, "只读的子页还在回收站里");
    assert!(trash_ids(&s, &c, "alice").await.contains(&h3), "单独成一项");
    s.stop().await;
}

// ---- 第二轮 3. 挂在库的行下面的页面 ----

/// 复查的 N2：行下面可以建页面。删除、彻底删除找“看不到 / 不能编辑的子树”时以前不穿过行，漏掉行下面的私密页面。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn delete_and_purge_reach_pages_under_rows() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    users(&s, &c, &["alice", "bob"]).await;
    let p = new_page(&s, &c, "alice", None, "项目").await;
    let db = new_db(&s, &c, "alice", Some(&p), "任务", false).await;
    let row = add_row(&s, &c, "alice", &db, json!({})).await;
    let h = new_page(&s, &c, "alice", Some(&row), "行下面的私密页").await;
    put_md(&s, &c, "alice", &h, "私密\n").await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &h,
        json!({ "inherit": false, "general": "none" }),
    )
    .await;
    assert_eq!(st, 200);
    let open = new_page(&s, &c, "alice", Some(&row), "行下面的普通页").await;
    assert_eq!(
        get(&c, Some("bob"), &s.api(&format!("/pages/{h}"))).await.0,
        404
    );
    let (st, v) = json(as_user(c.delete(s.api(&format!("/pages/{p}"))), "bob")).await;
    assert_eq!(st, 200, "{v}");
    assert!(!v.to_string().contains(&h), "{v}");
    let gone = deleted_ids(&v);
    assert!(
        gone.contains(&open) && gone.contains(&db) && gone.contains(&row),
        "{v}"
    );
    let (live, trashed, parent, _) = node_state(&s, &h).await;
    assert!(live && !trashed, "私密页进了回收站");
    assert_eq!(parent, None, "挪到了被删节点原来的上级下面（最外层）");
    let r = as_user(c.delete(s.api(&format!("/trash/{p}"))), "bob")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 204);
    let (live, trashed, _, _) = node_state(&s, &h).await;
    assert!(live && !trashed, "私密页被彻底删了");
    assert!(!node_state(&s, &open).await.0, "普通页跟着删了");
    assert_eq!(
        get(&c, Some("alice"), &s.api(&format!("/pages/{h}/content")))
            .await
            .0,
        200
    );
    s.stop().await;
}

// ---- 第二轮 4. 看不到的子页已经单独进了回收站 ----

/// 复查的 N9：alice 自己先删了私密子页（它单独是回收站里的一项），bob 删上级：以前要把它挪回来，报“页面 X 不存在”，
/// 错误里带着它的编号，上级也删不掉。现在跳过它（不挪、不报错）；彻底删上级时也不碰它。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn delete_parent_with_trashed_hidden_child() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    users(&s, &c, &["alice", "bob"]).await;
    let p = new_page(&s, &c, "alice", None, "公共项目").await;
    let h = new_page(&s, &c, "alice", Some(&p), "私密子页").await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &h,
        json!({ "inherit": false, "general": "none" }),
    )
    .await;
    assert_eq!(st, 200);
    let (st, _) = json(as_user(c.delete(s.api(&format!("/pages/{h}"))), "alice")).await;
    assert_eq!(st, 200);
    let (st, v) = json(as_user(c.delete(s.api(&format!("/pages/{p}"))), "bob")).await;
    assert_eq!(st, 200, "{v}");
    assert!(!v.to_string().contains(&h), "{v}");
    let (live, trashed, _, _) = node_state(&s, &h).await;
    assert!(live && trashed);
    let r = as_user(c.delete(s.api(&format!("/trash/{p}"))), "bob")
        .send()
        .await
        .unwrap();
    let st = r.status().as_u16();
    let body = r.text().await.unwrap();
    assert_eq!(st, 204, "{body}");
    let (live, trashed, _, _) = node_state(&s, &h).await;
    assert!(live && trashed, "私密子页还在回收站里");
    assert!(trash_ids(&s, &c, "alice").await.contains(&h));
    assert!(!trash_ids(&s, &c, "bob").await.contains(&h));
    let (st, v) = json(as_user(
        c.post(s.api(&format!("/trash/{h}/restore"))),
        "alice",
    ))
    .await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(
        get(&c, Some("bob"), &s.api(&format!("/pages/{h}"))).await.0,
        404
    );
    s.stop().await;
}

// ---- 第二轮 5. 删除时不发 resync ----

/// 事件流：连上以后读 `ms` 毫秒内到的事件。
struct Sse {
    stream: futures_util::stream::BoxStream<'static, reqwest::Result<Vec<u8>>>,
    buf: String,
}

async fn sse_open(s: &Server, c: &reqwest::Client, user: &str) -> Sse {
    use futures_util::StreamExt;
    let res = as_user(
        c.get(s.api(&format!("/workspaces/{}/events", s.ws_id()))),
        user,
    )
    .send()
    .await
    .unwrap();
    assert_eq!(res.status().as_u16(), 200);
    let mut stream = res.bytes_stream().map(|r| r.map(|b| b.to_vec())).boxed();
    // 第一块是注释“ok”：到了就是订阅上了
    let first = tokio::time::timeout(Duration::from_secs(3), stream.next())
        .await
        .expect("连上事件流")
        .unwrap()
        .unwrap();
    Sse {
        stream,
        buf: String::from_utf8_lossy(&first).to_string(),
    }
}

async fn sse_events(sse: &mut Sse, ms: u64) -> Vec<(String, Value)> {
    use futures_util::StreamExt;
    let _ = tokio::time::timeout(Duration::from_millis(ms), async {
        while let Some(Ok(b)) = sse.stream.next().await {
            sse.buf.push_str(&String::from_utf8_lossy(&b));
        }
    })
    .await;
    let text = std::mem::take(&mut sse.buf);
    let mut out = Vec::new();
    for block in text.split("\n\n") {
        let mut name = None;
        let mut data = String::new();
        for l in block.lines() {
            if let Some(n) = l.strip_prefix("event:") {
                name = Some(n.trim().to_string());
            } else if let Some(d) = l.strip_prefix("data:") {
                data.push_str(d.trim_start());
            }
        }
        if let Some(n) = name {
            out.push((n, serde_json::from_str(&data).unwrap_or(Value::Null)));
        }
    }
    out
}

/// 复查的 N4：删一个有看不到的子孙的节点时，所有 SSE 订阅者（包括删的人）都收到 resync，没有时不收：
/// 一个比特的“有没有看不到的子孙”。挪走的节点访问不变，现在只让索引换代，不发 resync；
/// 看得到它的人收到 page.moved（按节点过滤），侧栏跟着变。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn delete_moves_hidden_nodes_without_resync() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ids = users(&s, &c, &["alice", "bob", "carol"]).await;
    let carol = ids[2].clone();
    let with = new_page(&s, &c, "alice", None, "有私密子页").await;
    let h = new_page(&s, &c, "alice", Some(&with), "私密").await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &h,
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "user", "id": carol, "role": "viewer" }] }),
    )
    .await;
    assert_eq!(st, 200);
    new_page(&s, &c, "alice", Some(&with), "公开子页").await;
    let without = new_page(&s, &c, "alice", None, "没有私密子页").await;
    new_page(&s, &c, "alice", Some(&without), "公开子页").await;
    tokio::time::sleep(Duration::from_millis(300)).await;

    let mut b = sse_open(&s, &c, "bob").await;
    let mut cr = sse_open(&s, &c, "carol").await;
    let (st, _) = json(as_user(
        c.delete(s.api(&format!("/pages/{without}"))),
        "bob",
    ))
    .await;
    assert_eq!(st, 200);
    let a = sse_events(&mut b, 800).await;
    let (st, _) = json(as_user(c.delete(s.api(&format!("/pages/{with}"))), "bob")).await;
    assert_eq!(st, 200);
    let bb = sse_events(&mut b, 800).await;
    let names = |v: &[(String, Value)]| v.iter().map(|x| x.0.clone()).collect::<Vec<_>>();
    assert!(!names(&a).contains(&"resync".to_string()), "{a:?}");
    assert!(!names(&bb).contains(&"resync".to_string()), "{bb:?}");
    assert_eq!(names(&a), names(&bb), "删两种节点，bob 看到的一样");
    assert!(
        bb.iter().all(|(_, d)| !d.to_string().contains(&h)),
        "{bb:?}"
    );
    // carol 看得到私密页：收到它的 page.moved，挪到了最外层
    let ce = sse_events(&mut cr, 300).await;
    assert!(
        ce.iter()
            .any(|(n, d)| n == "page.moved" && d["id"] == h.as_str() && d["parent_id"].is_null()),
        "{ce:?}"
    );
    assert!(!names(&ce).contains(&"resync".to_string()), "{ce:?}");
    s.stop().await;
}

// ---- 第二轮 6. 带 ?page_id= 上传要能写 ----

/// 复查的 N5：带 `?page_id=` 上传只要能看这个节点：bob 只能看 alice 公开分享的页面，却能把自己的文件挂到它下面，
/// 经 alice 的分享链接匿名下载。现在要能写（和复制接口一样）：只能看 403，看不到 404。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn upload_with_page_id_needs_edit() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    users(&s, &c, &["alice", "bob"]).await;
    let x = new_page(&s, &c, "alice", None, "alice 的公开页").await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &x,
        json!({ "inherit": false, "general": "view" }),
    )
    .await;
    assert_eq!(st, 200);
    assert_eq!(put_md_status(&s, &c, "bob", &x, "bob 改\n").await, 403);
    let token = share(&s, &c, "alice", &x, false).await;
    let (st, v) = upload(
        &s,
        &c,
        "bob",
        Some(&x),
        "invoice.pdf",
        b"%PDF-1.4 bob's file".to_vec(),
    )
    .await;
    assert_eq!(st, 403, "{v}");
    // 看不到的：和不存在一样
    let y = new_page(&s, &c, "alice", None, "私密").await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &y,
        json!({ "inherit": false, "general": "none" }),
    )
    .await;
    assert_eq!(st, 200);
    let (st, v) = upload(&s, &c, "bob", Some(&y), "a.txt", b"a".to_vec()).await;
    assert_eq!(st, 404, "{v}");
    // 自己能写的照常
    let z = new_page(&s, &c, "bob", None, "bob 的页面").await;
    let (fid, _) = upload_ok(&s, &c, "bob", Some(&z), "b.txt", b"b".to_vec()).await;
    assert_eq!(home_of(&s, &fid).await.as_deref(), Some(z.as_str()));
    // alice 的分享里没有 bob 的文件
    let (_, body) = get(&c, None, &format!("http://{}/s/{token}", s.addr)).await;
    assert!(!String::from_utf8_lossy(&body).contains("invoice"));
    s.stop().await;
}

// ---- 第二轮 7. 升级时文件归属的回填 ----

/// 复查的 N6，加上约定里列的几种数据：模拟从 M5 之前的版本升级（文件都没有归属，库格子的引用也没记），
/// 回填只认上传者自己建过、编辑过的节点（行要上传者写过这一格或建了这一行），不在回收站里，取创建最早的。
/// 回填在 Rust 里做，排在补记库格子引用之后，做过一次就不再做。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn file_home_backfill_on_upgrade() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    users(&s, &c, &["alice", "bob", "carol"]).await;
    // carol 很早的一页（创建最早）
    let c_old = new_page(&s, &c, "carol", None, "carol 很早的一页").await;
    put_md(&s, &c, "carol", &c_old, "carol 的笔记\n").await;
    tokio::time::sleep(Duration::from_millis(5)).await;
    // 1) alice 上传、写进自己的页面
    let a1 = new_page(&s, &c, "alice", None, "alice 的页面").await;
    let (f1, u1) = upload_ok(&s, &c, "alice", None, "f1.txt", b"f1".to_vec()).await;
    put_md(&s, &c, "alice", &a1, &format!("[f1]({u1})\n")).await;
    // 2) alice 上传、写进 bob 的页面（alice 编辑过）
    let b = new_page(&s, &c, "bob", None, "bob 的页面").await;
    let (f2, u2) = upload_ok(&s, &c, "alice", None, "f2.txt", b"f2".to_vec()).await;
    put_md(&s, &c, "alice", &b, &format!("[f2]({u2})\n")).await;
    // 3) carol 把 alice 的文件地址写进自己更早的页面（升级前人人能读，索引器记下了引用）
    let a3 = new_page(&s, &c, "alice", None, "alice 的计划").await;
    let (f3, u3) = upload_ok(&s, &c, "alice", None, "f3.txt", b"f3".to_vec()).await;
    put_md(&s, &c, "alice", &a3, &format!("[f3]({u3})\n")).await;
    s.core
        .storage
        .add_file_refs(&c_old, vec![f3.clone()])
        .await
        .unwrap();
    // 4) 库格子里的附件：alice 自己的行；carol 的行里写了 alice 的文件
    let db = new_db(&s, &c, "alice", None, "alice 的库", true).await;
    let (f4, u4) = upload_ok(&s, &c, "alice", None, "f4.png", png(4)).await;
    let row = add_row(
        &s,
        &c,
        "alice",
        &db,
        json!({ "名称": "一行", "附件": [{ "url": u4, "name": "f4.png" }] }),
    )
    .await;
    let (f5, u5) = upload_ok(&s, &c, "alice", None, "f5.txt", b"f5".to_vec()).await;
    let cdb = new_db(&s, &c, "carol", None, "carol 的库", true).await;
    let crow = add_row(
        &s,
        &c,
        "carol",
        &cdb,
        json!({ "名称": "carol 的行", "附件": [{ "url": u5, "name": "f5.txt" }] }),
    )
    .await;
    // 5) 回收站里的页面：先写进 t（更早，后来删了），l 更晚、还在（升级前的引用）
    let t = new_page(&s, &c, "alice", None, "后来删了的").await;
    let (f6, u6) = upload_ok(&s, &c, "alice", None, "f6.txt", b"f6".to_vec()).await;
    put_md(&s, &c, "alice", &t, &format!("[f6]({u6})\n")).await;
    let l = new_page(&s, &c, "alice", None, "还在的").await;
    put_md(&s, &c, "alice", &l, "还在的正文\n").await;
    s.core
        .storage
        .add_file_refs(&l, vec![f6.clone()])
        .await
        .unwrap();
    // 只在回收站里的页面引用的
    let t2 = new_page(&s, &c, "alice", None, "只在回收站里").await;
    let (f8, u8) = upload_ok(&s, &c, "alice", None, "f8.txt", b"f8".to_vec()).await;
    put_md(&s, &c, "alice", &t2, &format!("[f8]({u8})\n")).await;
    // 6) 没人引用的
    let (f7, _) = upload_ok(&s, &c, "alice", None, "f7.txt", b"f7".to_vec()).await;
    // 机器忙的时候 Postgres 上索引要好几秒（平时约 1 秒），多等一会
    eventually_for("索引记下引用", Duration::from_secs(60), async || {
        let st = &s.core.storage;
        st.page_uses_file(&a1, &f1).await.unwrap()
            && st.page_uses_file(&b, &f2).await.unwrap()
            && st.page_uses_file(&a3, &f3).await.unwrap()
            && st.page_uses_file(&row, &f4).await.unwrap()
            && st.page_uses_file(&crow, &f5).await.unwrap()
            && st.page_uses_file(&t, &f6).await.unwrap()
            && st.page_uses_file(&t2, &f8).await.unwrap()
    })
    .await;
    for x in [&t, &t2] {
        let (st, _) = json(as_user(c.delete(s.api(&format!("/pages/{x}"))), "alice")).await;
        assert_eq!(st, 200);
    }
    s.stop().await;

    // 退回到 M5 之前的样子：文件没有归属；库格子的引用没记过（M5 才开始记）；两个一次性步骤都没做过；
    // alice 那一页正文里的引用也没记上（旧版本停机前还没来得及索引）
    let marks = "'access:row_file_refs', 'access:file_home'";
    match std::env::var("OAD_TEST_POSTGRES_URL")
        .ok()
        .filter(|v| !v.is_empty())
    {
        None => {
            let conn = rusqlite::Connection::open(dir.path().join("oad.db")).unwrap();
            conn.execute_batch(&format!(
                "UPDATE files SET home_id = NULL;
                 DELETE FROM settings WHERE key IN ({marks});
                 DELETE FROM file_refs WHERE page_id IN ('{row}', '{crow}', '{a1}');
                 PRAGMA user_version = 12;"
            ))
            .unwrap();
        }
        Some(url) => {
            let schema = std::fs::read_to_string(dir.path().join("pg_schema")).unwrap();
            let schema = schema.trim().to_string();
            let sql = format!(
                "UPDATE {schema}.files SET home_id = NULL;
                 DELETE FROM {schema}.settings WHERE key IN ({marks});
                 DELETE FROM {schema}.file_refs WHERE page_id IN ('{row}', '{crow}', '{a1}');
                 DELETE FROM {schema}.oad_migrations WHERE version >= 13;"
            );
            std::thread::spawn(move || {
                let mut c = postgres::Client::connect(&url, postgres::NoTls).unwrap();
                c.batch_execute(&sql).unwrap();
            })
            .join()
            .unwrap();
        }
    }
    let s = header_server(dir.path()).await;
    let home = |id: &String| {
        let (st, id) = (s.core.storage.clone(), id.clone());
        async move { st.file(&id).await.unwrap().unwrap().home_id }
    };
    assert_eq!(home(&f1).await.as_deref(), Some(a1.as_str()), "自己的页面");
    assert_eq!(
        home(&f2).await.as_deref(),
        Some(b.as_str()),
        "编辑过的别人的页面"
    );
    assert_eq!(
        home(&f3).await.as_deref(),
        Some(a3.as_str()),
        "不认 carol 写进去的引用"
    );
    assert_eq!(home(&f4).await.as_deref(), Some(row.as_str()), "库格子");
    assert_eq!(home(&f5).await, None, "alice 没写过 carol 的格子");
    assert_eq!(
        home(&f6).await.as_deref(),
        Some(l.as_str()),
        "跳过回收站里的"
    );
    assert_eq!(home(&f8).await, None, "只在回收站里");
    assert_eq!(home(&f7).await, None, "没人引用");
    // 回填以后按归属读：bob 能读 F2；alice 把计划设成私密以后 carol 读不到 F3（以前回填到 carol 的页面上，照样能读）
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &a3,
        json!({ "inherit": false, "general": "none" }),
    )
    .await;
    assert_eq!(st, 200);
    let (st, v) =
        json(as_user(c.post(s.api("/files/sign")), "carol").json(&json!({ "urls": [u3, u2] })))
            .await;
    assert_eq!(st, 200, "{v}");
    assert!(v["urls"][0].is_null(), "{v}");
    assert!(v["urls"][1].is_string(), "{v}");
    s.stop().await;

    // 再起一次：做过了不再做（手动清掉的归属不会被填回去）
    match std::env::var("OAD_TEST_POSTGRES_URL")
        .ok()
        .filter(|v| !v.is_empty())
    {
        None => {
            let conn = rusqlite::Connection::open(dir.path().join("oad.db")).unwrap();
            conn.execute(
                "UPDATE files SET home_id = NULL WHERE id = ?1",
                rusqlite::params![f1],
            )
            .unwrap();
        }
        Some(url) => {
            let schema = std::fs::read_to_string(dir.path().join("pg_schema")).unwrap();
            let sql = format!(
                "UPDATE {}.files SET home_id = NULL WHERE id = '{f1}'",
                schema.trim()
            );
            std::thread::spawn(move || {
                let mut c = postgres::Client::connect(&url, postgres::NoTls).unwrap();
                c.batch_execute(&sql).unwrap();
            })
            .join()
            .unwrap();
        }
    }
    let s = header_server(dir.path()).await;
    assert_eq!(
        s.core.storage.file(&f1).await.unwrap().unwrap().home_id,
        None
    );
    // 回填不到的，管理员确认以后手动归到节点（命令行 file unowned / file claim 用的就是这两个）
    let unowned: Vec<String> = s
        .core
        .storage
        .unowned_files()
        .await
        .unwrap()
        .into_iter()
        .map(|(f, _)| f.id)
        .collect();
    for f in [&f1, &f5, &f7, &f8] {
        assert!(unowned.contains(f), "{f} 没有归属：{unowned:?}");
    }
    assert!(!unowned.contains(&f2));
    let sign = async |who: &str, u: &str| {
        let (st, v) =
            json(as_user(c.post(s.api("/files/sign")), who).json(&json!({ "urls": [u] }))).await;
        assert_eq!(st, 200, "{v}");
        v["urls"][0].is_string()
    };
    assert!(
        !sign("carol", &u5).await,
        "没有归属：只有上传者和管理员能读"
    );
    let f = s.core.set_file_home(&f5, &crow).await.unwrap();
    assert_eq!(f.home_id.as_deref(), Some(crow.as_str()));
    assert!(sign("carol", &u5).await, "归到 carol 的行以后 carol 能读");
    // 不能归到回收站里的、别的工作区的、不存在的节点
    assert!(s.core.set_file_home(&f8, &t2).await.is_err());
    let w2 = s.core.storage.create_workspace("第二个").await.unwrap();
    let o = s
        .core
        .storage
        .create_page(oad_core::model::NewPage {
            workspace_id: w2.id.clone(),
            parent_id: None,
            place: oad_core::model::Placement::Last,
            title: "别处".into(),
            icon: None,
            created_by: None,
            initial_state: vec![],
            kind: "page".into(),
        })
        .await
        .unwrap();
    assert!(s.core.set_file_home(&f8, &o.id).await.is_err());
    assert!(s.core.set_file_home(&f8, "nope").await.is_err());
    assert!(s.core.set_file_home("nope", &a1).await.is_err());
    s.stop().await;
}

// ---- 第二轮 4. 顺手查出来的：报错里带出看不到的编号 ----

/// 评论串、评论所在的页面看不到时，报“评论串 / 评论不存在”，不带出页面、评论串的编号（以前报“页面 X 不存在”）。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn comment_errors_hide_page_and_thread_ids() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    users(&s, &c, &["alice", "bob"]).await;
    let p = new_page(&s, &c, "alice", None, "以后要收回的").await;
    put_md(&s, &c, "alice", &p, "正文\n").await;
    let (st, t) = json(
        as_user(c.post(s.api(&format!("/pages/{p}/comments"))), "bob")
            .json(&json!({ "body": "bob 的评论" })),
    )
    .await;
    assert_eq!(st, 201, "{t}");
    let thread = t["id"].as_str().unwrap().to_string();
    let comment = t["comments"][0]["id"].as_str().unwrap().to_string();
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &p,
        json!({ "inherit": false, "general": "none" }),
    )
    .await;
    assert_eq!(st, 200);
    for (what, req) in [
        (
            "回复",
            as_user(c.post(s.api(&format!("/threads/{thread}/comments"))), "bob")
                .json(&json!({ "body": "还在吗" })),
        ),
        (
            "解决",
            as_user(c.patch(s.api(&format!("/threads/{thread}"))), "bob")
                .json(&json!({ "resolved": true })),
        ),
        (
            "改评论",
            as_user(c.patch(s.api(&format!("/comments/{comment}"))), "bob")
                .json(&json!({ "body": "改一下" })),
        ),
        (
            "删评论",
            as_user(c.delete(s.api(&format!("/comments/{comment}"))), "bob"),
        ),
    ] {
        let (st, v) = json(req).await;
        assert_eq!(st, 404, "{what}：{v}");
        let text = v.to_string();
        assert!(!text.contains(&p), "{what} 带出了页面编号：{text}");
        if what.contains("评论") && !what.contains("回复") {
            assert!(!text.contains(&thread), "{what} 带出了评论串编号：{text}");
        }
    }
    s.stop().await;
}

// ---- 第二轮：复查里没查出问题、留作回归的 ----

/// 复查的 N7：跨工作区。把 ws1 的文件复制到 ws2 不行；往 ws2 的页面写 ws1 的文件地址不复制、不改写；
/// ws2 的成员读不到 ws1 的私密文件。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn cross_workspace_files_stay_put() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ids = users(&s, &c, &["alice", "bob"]).await;
    let w2 = s.core.storage.create_workspace("第二个").await.unwrap();
    for u in &ids {
        s.core
            .storage
            .set_member(&w2.id, u, oad_core::model::Role::Editor)
            .await
            .unwrap();
    }
    let p = new_page(&s, &c, "alice", None, "ws1 私密").await;
    let (fid, url) = upload_ok(&s, &c, "alice", Some(&p), "x.txt", b"ws1 secret".to_vec()).await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &p,
        json!({ "inherit": false, "general": "none" }),
    )
    .await;
    assert_eq!(st, 200);
    let (st, v) = json(
        as_user(
            c.post(s.api(&format!("/workspaces/{}/pages", w2.id))),
            "alice",
        )
        .json(&json!({ "title": "ws2 页" })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    let q = v["id"].as_str().unwrap().to_string();
    let (st, v) = json(
        as_user(c.post(s.api(&format!("/files/{fid}/copy"))), "alice")
            .json(&json!({ "page_id": q })),
    )
    .await;
    assert_eq!(st, 404, "{v}");
    put_md(&s, &c, "alice", &q, &format!("![]({url})\n")).await;
    let md = content_md(&s, &c, "alice", &q).await;
    assert_eq!(file_ids(&md), vec![fid.clone()], "{md}");
    assert_eq!(
        get(&c, Some("bob"), &s.api(&format!("/files/{fid}")))
            .await
            .0,
        404
    );
    s.stop().await;
}

/// 复查的 N8：读不了 F 的人把它写进库的文件格子、作品：不复制、不认领、读不到；作品的 `__oaa/files/<F>` 也打不开。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn unreadable_files_not_adopted_by_cells_or_artifacts() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    users(&s, &c, &["alice", "carol"]).await;
    let ws = s.ws_id();
    let p = new_page(&s, &c, "alice", None, "私密").await;
    let data = png(3);
    let (fid, url) = upload_ok(&s, &c, "alice", Some(&p), "pic.png", data.clone()).await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &p,
        json!({ "inherit": false, "general": "none" }),
    )
    .await;
    assert_eq!(st, 200);
    let db = new_db(&s, &c, "carol", None, "carol 的库", true).await;
    add_row(
        &s,
        &c,
        "carol",
        &db,
        json!({ "名称": "一行", "附件": [{ "url": url, "name": "pic.png" }] }),
    )
    .await;
    let (st, rows) = json(as_user(
        c.get(s.api(&format!("/databases/{db}/rows"))),
        "carol",
    ))
    .await;
    assert_eq!(st, 200, "{rows}");
    assert_eq!(file_ids(&rows.to_string()), vec![fid.clone()], "格子没改写");
    let (st, v) = json(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/artifacts"))), "carol").json(&json!({
            "title": "carol 的作品",
            "files": [{ "path": "index.html", "content": format!("<img src=\"__oaa/files/{fid}/pic.png\"><img src=\"{url}\">") }]
        })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    let art = v["id"].as_str().unwrap().to_string();
    let (st, t) = json(as_user(
        c.get(s.api(&format!("/artifacts/{art}/ticket"))),
        "carol",
    ))
    .await;
    assert_eq!(st, 200, "{t}");
    let base = t["url"].as_str().unwrap().to_string();
    let base = match base.rfind('/') {
        Some(i) => base[..=i].to_string(),
        None => base,
    };
    let (st, body) = get(&c, None, &format!("{base}__oaa/files/{fid}/pic.png")).await;
    assert_eq!(st, 404);
    assert_ne!(body, data);
    let (st, html) = get(&c, None, &format!("{base}index.html")).await;
    assert_eq!(st, 200);
    assert_eq!(
        file_ids(&String::from_utf8_lossy(&html)),
        vec![fid.clone()],
        "作品内容没改写"
    );
    assert_eq!(home_of(&s, &fid).await.as_deref(), Some(p.as_str()));
    assert_eq!(
        get(&c, Some("carol"), &s.api(&format!("/files/{fid}")))
            .await
            .0,
        404
    );
    s.stop().await;
}

// ================= 第三轮：再次复查查出的问题（M5 安全修复第三轮） =================
// 复查者的利用测试（/Volumes/…/sec-review/sec_review3.rs 的 X1–X3）改成了“做不到”的断言；另外是第三轮一起修的几处。

/// 加一行，返回 (行, 这次改动的 seq)。
async fn add_row_seq(s: &Server, c: &reqwest::Client, user: &str, db: &str) -> (String, i64) {
    let (st, v) = json(
        as_user(c.post(s.api(&format!("/databases/{db}/rows"))), user)
            .json(&json!({ "rows": [{ "props": {} }] })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    (
        v["ids"][0].as_str().unwrap().to_string(),
        v["seq"].as_i64().unwrap(),
    )
}

/// 在 parent 下面建一页、写点内容，设成只有建的人自己能看。
async fn private_page(
    s: &Server,
    c: &reqwest::Client,
    user: &str,
    parent: &str,
    title: &str,
) -> String {
    let id = new_page(s, c, user, Some(parent), title).await;
    put_md(s, c, user, &id, &format!("{title}的内容\n")).await;
    let (st, v) = put_access(
        s,
        c,
        user,
        &id,
        json!({ "inherit": false, "general": "none" }),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    id
}

/// 发请求，返回 (状态, 正文)。
async fn send(r: reqwest::RequestBuilder) -> (u16, String) {
    let res = r.send().await.unwrap();
    let st = res.status().as_u16();
    (st, res.text().await.unwrap_or_default())
}

/// 直接改库（造第三轮修之前留下的数据）：SQLite 是 dir/oad.db，Postgres 是 dir/pg_schema 记的 schema。
fn raw_sql(dir: &std::path::Path, sql: &str) {
    match std::env::var("OAD_TEST_POSTGRES_URL")
        .ok()
        .filter(|v| !v.is_empty())
    {
        None => {
            let conn = rusqlite::Connection::open(dir.join("oad.db")).unwrap();
            conn.busy_timeout(Duration::from_secs(10)).unwrap();
            conn.execute_batch(sql).unwrap();
        }
        Some(url) => {
            let schema = std::fs::read_to_string(dir.join("pg_schema")).unwrap();
            let sql = format!("SET search_path TO {}; {sql}", schema.trim());
            std::thread::spawn(move || {
                let mut c = postgres::Client::connect(&url, postgres::NoTls).unwrap();
                c.batch_execute(&sql).unwrap();
            })
            .join()
            .unwrap();
        }
    }
}

/// 照第三轮修之前“删行”接口的做法删一行：只有行自己进回收站，行下面的页面还挂在它下面。
fn legacy_trash_row(dir: &std::path::Path, row: &str) {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64;
    raw_sql(
        dir,
        &format!(
            "UPDATE db_rows SET deleted_at = {now} WHERE row_id = '{row}';
             UPDATE pages SET deleted_at = {now}, trash_root = '{row}' WHERE id = '{row}';"
        ),
    );
}

// ---- 第三轮 1. 删行的几条路都走删除的流程 ----

/// 复查的 X1：库的编辑者经“删行”接口（`DELETE /databases/{db}/rows`、`/rows/{row}`，网页表格删行走这里）删一行，
/// 行下面 carol 的私密页没挪出来、也没进回收站，还挂在回收站里的行下面；到期自动清回收站时连它一起彻底删掉。
/// 现在和删除（`DELETE /pages/{row}`）一样：不能编辑的子树挪到库的上级下面，行连同下面的其余页面一起进回收站。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn rows_api_delete_takes_pages_under_row() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    users(&s, &c, &["alice", "bob", "carol"]).await;
    let p = new_page(&s, &c, "alice", None, "项目").await;
    let db = new_db(&s, &c, "alice", Some(&p), "任务", false).await;
    let mut rows = Vec::new();
    for i in 0..2 {
        let row = add_row(&s, &c, "alice", &db, json!({})).await;
        let h = private_page(&s, &c, "carol", &row, &format!("carol 的私密页 {i}")).await;
        let o = new_page(&s, &c, "alice", Some(&row), &format!("行下面的普通页 {i}")).await;
        rows.push((row, h, o));
    }
    assert_eq!(
        get(&c, Some("bob"), &s.api(&format!("/pages/{}", rows[0].1)))
            .await
            .0,
        404
    );
    // 一行一行删、按编号一批删
    let (st, v) = json(as_user(
        c.delete(s.api(&format!("/databases/{db}/rows/{}", rows[0].0))),
        "bob",
    ))
    .await;
    assert_eq!(st, 200, "{v}");
    let (st, v) = json(
        as_user(c.delete(s.api(&format!("/databases/{db}/rows"))), "bob")
            .json(&json!({ "ids": [rows[1].0] })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    for (row, h, o) in &rows {
        assert!(node_state(&s, row).await.1, "行进了回收站");
        let (live, trashed, parent, own) = node_state(&s, h).await;
        assert!(live && !trashed && own, "私密页还在、没进回收站");
        assert_eq!(
            parent.as_deref(),
            Some(p.as_str()),
            "挪到了库的上级下面（以前还挂在回收站里的行下面）"
        );
        let (live, trashed, parent, _) = node_state(&s, o).await;
        assert!(live && trashed, "普通页跟着行进了回收站");
        assert_eq!(parent.as_deref(), Some(row.as_str()));
    }
    // 回收站里是行（普通页跟着行，不单列），没有私密页
    let t = trash_ids(&s, &c, "alice").await;
    assert!(t.contains(&rows[0].0) && t.contains(&rows[1].0), "{t:?}");
    assert!(!t.contains(&rows[0].2) && !t.contains(&rows[0].1), "{t:?}");
    // 放回一行：普通页跟着回来
    let (st, v) = json(as_user(
        c.post(s.api(&format!("/trash/{}/restore", rows[0].0))),
        "alice",
    ))
    .await;
    assert_eq!(st, 200, "{v}");
    let (live, trashed, parent, _) = node_state(&s, &rows[0].2).await;
    assert!(live && !trashed && parent.as_deref() == Some(rows[0].0.as_str()));
    // 到期自动清回收站：另一行和它下面的普通页彻底删了，私密页还在
    tokio::time::sleep(Duration::from_millis(5)).await;
    s.core.purge_expired(0).await.unwrap();
    assert!(!node_state(&s, &rows[1].0).await.0);
    assert!(!node_state(&s, &rows[1].2).await.0);
    for (_, h, _) in &rows {
        assert!(node_state(&s, h).await.0, "私密页被自动清理删掉了");
        assert_eq!(
            get(&c, Some("carol"), &s.api(&format!("/pages/{h}/content")))
                .await
                .0,
            200
        );
    }
    s.stop().await;
}

/// 复查的 X2：同上，库的编辑者“撤销加行”（`POST /databases/{db}/history/undo`）把行删掉，行下面的私密页同样没挪出来，
/// 自动清回收站时被彻底删掉。现在撤销加行也走删除的流程；撤销这次撤销（放回行）时，跟着行进回收站的页面一起回来。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn undo_add_row_takes_pages_under_row() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    users(&s, &c, &["alice", "bob", "carol"]).await;
    let db = new_db(&s, &c, "alice", None, "任务", false).await;
    let undo = async |seq: i64| -> i64 {
        let (st, v) = json(
            as_user(
                c.post(s.api(&format!("/databases/{db}/history/undo"))),
                "bob",
            )
            .json(&json!({ "seq": seq })),
        )
        .await;
        assert_eq!(st, 200, "{v}");
        v["seq"].as_i64().unwrap()
    };
    let (ra, sa) = add_row_seq(&s, &c, "bob", &db).await;
    let (rb, sb) = add_row_seq(&s, &c, "bob", &db).await;
    let ha = private_page(&s, &c, "carol", &ra, "carol 的私密页 a").await;
    let oa = new_page(&s, &c, "alice", Some(&ra), "行下面的普通页 a").await;
    let hb = private_page(&s, &c, "carol", &rb, "carol 的私密页 b").await;
    let ob = new_page(&s, &c, "alice", Some(&rb), "行下面的普通页 b").await;
    undo(sa).await;
    let redo_b = undo(sb).await;
    for (row, h, o) in [(&ra, &ha, &oa), (&rb, &hb, &ob)] {
        assert!(node_state(&s, row).await.1, "行进了回收站");
        let (live, trashed, parent, own) = node_state(&s, h).await;
        assert!(live && !trashed && own, "私密页还在、没进回收站");
        assert_eq!(
            parent, None,
            "库在最外层：挪到最外层（以前还挂在回收站里的行下面）"
        );
        let (live, trashed, parent, _) = node_state(&s, o).await;
        assert!(live && trashed, "普通页跟着行进了回收站");
        assert_eq!(parent.as_deref(), Some(row.as_str()));
    }
    // 撤销“撤销加行”：行放回来，跟着进回收站的普通页一起回来；私密页留在挪到的地方
    undo(redo_b).await;
    let (live, trashed, _, _) = node_state(&s, &rb).await;
    assert!(live && !trashed);
    let (live, trashed, parent, _) = node_state(&s, &ob).await;
    assert!(live && !trashed && parent.as_deref() == Some(rb.as_str()));
    assert_eq!(node_state(&s, &hb).await.2, None);
    // 自动清回收站：ra 和它下面的普通页没了，私密页还在
    tokio::time::sleep(Duration::from_millis(5)).await;
    s.core.purge_expired(0).await.unwrap();
    assert!(!node_state(&s, &ra).await.0);
    assert!(!node_state(&s, &oa).await.0);
    assert!(node_state(&s, &ha).await.0, "私密页被自动清理删掉了");
    assert_eq!(
        get(&c, Some("carol"), &s.api(&format!("/pages/{ha}/content")))
            .await
            .0,
        200
    );
    s.stop().await;
}

/// 第三轮修之前留下的数据：行在回收站里、下面的页面还挂着。到期自动清回收站（`purge_expired`）、手动彻底删
/// （`DELETE /trash/{id}`）以前连它们一起彻底删掉；现在彻底删只删回收站里的：没在回收站里的节点挪到最外层，
/// 谁能看到不变（自己没有设置的，先把原来的有效设置复制到它身上）。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn purge_spares_live_pages_under_trashed_row() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ids = users(&s, &c, &["alice", "bob", "carol"]).await;
    let db = new_db(&s, &c, "alice", None, "任务", false).await;
    let row = add_row(&s, &c, "alice", &db, json!({})).await;
    let o = new_page(&s, &c, "alice", Some(&row), "行下面的普通页").await;
    put_md(&s, &c, "alice", &o, "普通页的内容\n").await;
    let h = private_page(&s, &c, "carol", &row, "carol 的私密页").await;
    let row2 = add_row(&s, &c, "alice", &db, json!({})).await;
    let o2 = new_page(&s, &c, "alice", Some(&row2), "第二行下面的普通页").await;
    // 库只给 bob：行下面的普通页继承它，carol 看不到
    let (st, v) = put_access(
        &s,
        &c,
        "alice",
        &db,
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "user", "id": ids[1], "role": "editor" }] }),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let see = async |user: &str, id: &str| {
        get(&c, Some(user), &s.api(&format!("/pages/{id}/content")))
            .await
            .0
    };
    assert_eq!(see("carol", &o).await, 404);
    assert_eq!(see("bob", &o).await, 200);
    legacy_trash_row(dir.path(), &row);
    legacy_trash_row(dir.path(), &row2);
    // 手动彻底删一行
    let (st, body) = send(as_user(c.delete(s.api(&format!("/trash/{row2}"))), "bob")).await;
    assert_eq!(st, 204, "{body}");
    assert!(!node_state(&s, &row2).await.0);
    let (live, trashed, parent, own) = node_state(&s, &o2).await;
    assert!(live && !trashed, "没在回收站里的页面被彻底删了");
    assert_eq!(parent, None);
    assert!(own, "复制了原来的有效设置");
    assert_eq!(
        see("carol", &o2).await,
        404,
        "挪到最外层没有变成全工作区可见"
    );
    assert_eq!(see("bob", &o2).await, 200);
    // 到期自动清
    tokio::time::sleep(Duration::from_millis(5)).await;
    s.core.purge_expired(0).await.unwrap();
    assert!(!node_state(&s, &row).await.0);
    let (live, trashed, parent, own) = node_state(&s, &o).await;
    assert!(live && !trashed, "没在回收站里的页面被自动清理删掉了");
    assert_eq!(parent, None);
    assert!(own, "复制了原来的有效设置");
    assert_eq!(
        see("carol", &o).await,
        404,
        "挪到最外层没有变成全工作区可见"
    );
    assert_eq!(see("bob", &o).await, 200);
    let (live, trashed, parent, _) = node_state(&s, &h).await;
    assert!(live && !trashed && parent.is_none());
    assert_eq!(see("carol", &h).await, 200);
    s.stop().await;
}

// ---- 第三轮 2. 挪出来的子树原来的上级不能用了 ----

/// 复查的 X3：挂在回收站里的行下面的页面 X（bob 能编辑）里有 carol 的私密子页：bob 删 X 总是 409“页面树刚被改过，请重试”，
/// 没有私密子页的 X2 删得掉——409 和 200 的区别告诉 bob“X 下面有我看不到的东西”，X 也永远删不掉。
/// 现在删行时 X、X2 跟着行进了回收站，两个都是 404；第三轮修之前删的行留下的这种数据（照旧的做法造出来），
/// 挪出来的子树原来的上级不能用了就放到最外层，两个都是 200。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn trashed_row_child_delete_is_not_an_oracle() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    users(&s, &c, &["alice", "bob", "carol"]).await;
    let db = new_db(&s, &c, "alice", None, "任务", false).await;
    let setup = async || {
        let row = add_row(&s, &c, "alice", &db, json!({})).await;
        let x = new_page(&s, &c, "alice", Some(&row), "X").await;
        let x2 = new_page(&s, &c, "alice", Some(&row), "X2").await;
        let h = private_page(&s, &c, "carol", &x, "carol 的私密页").await;
        (row, x, x2, h)
    };
    // 1) 经删行接口删：X、X2 跟着行进了回收站
    let (row, x, x2, h) = setup().await;
    let (st, v) = json(as_user(
        c.delete(s.api(&format!("/databases/{db}/rows/{row}"))),
        "bob",
    ))
    .await;
    assert_eq!(st, 200, "{v}");
    let a = send(as_user(c.delete(s.api(&format!("/pages/{x}"))), "bob")).await;
    let b = send(as_user(c.delete(s.api(&format!("/pages/{x2}"))), "bob")).await;
    assert_eq!(a.0, b.0, "有没有私密子页回的不一样：{a:?} {b:?}");
    assert_ne!(a.0, 409, "{a:?}");
    assert!(!a.1.contains(&h), "{a:?}");
    let (live, trashed, parent, _) = node_state(&s, &h).await;
    assert!(live && !trashed && parent.is_none());
    // 2) 第三轮修之前留下的数据：行在回收站里，下面的页面还在
    let (row, y, y2, h2) = setup().await;
    legacy_trash_row(dir.path(), &row);
    let a = send(as_user(c.delete(s.api(&format!("/pages/{y}"))), "bob")).await;
    let b = send(as_user(c.delete(s.api(&format!("/pages/{y2}"))), "bob")).await;
    assert_eq!(a.0, 200, "{a:?}");
    assert_eq!(b.0, 200, "{b:?}");
    assert!(!a.1.contains(&h2), "{a:?}");
    assert!(node_state(&s, &y).await.1, "Y 进了回收站");
    let (live, trashed, parent, own) = node_state(&s, &h2).await;
    assert!(live && !trashed && own);
    assert_eq!(parent, None, "原来的上级在回收站里：放到最外层");
    s.stop().await;
}

// ---- 第三轮 3. 删行时挪出来的子树放到库的上级下面 ----

/// 复查的第 3 项：删一行（`DELETE /pages/{row}`）时挪出来的子树放在库下面——不是行的页面挂在库下面，表格和侧栏都不显示。
/// 现在放到库的上级下面（库在最外层就放到最外层）；看得到它的人收到 page.moved，侧栏里它在新的上级下面。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn deleting_row_moves_protected_pages_beside_database() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    users(&s, &c, &["alice", "bob", "carol"]).await;
    let p = new_page(&s, &c, "alice", None, "项目").await;
    let d1 = new_db(&s, &c, "alice", Some(&p), "任务", false).await;
    let r1 = add_row(&s, &c, "alice", &d1, json!({})).await;
    let h1 = private_page(&s, &c, "carol", &r1, "carol 的私密页 1").await;
    let d2 = new_db(&s, &c, "alice", None, "清单", false).await;
    let r2 = add_row(&s, &c, "alice", &d2, json!({})).await;
    let h2 = private_page(&s, &c, "carol", &r2, "carol 的私密页 2").await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let mut cr = sse_open(&s, &c, "carol").await;
    for r in [&r1, &r2] {
        let (st, v) = json(as_user(c.delete(s.api(&format!("/pages/{r}"))), "bob")).await;
        assert_eq!(st, 200, "{v}");
        let text = v.to_string();
        assert!(!text.contains(&h1) && !text.contains(&h2), "{v}");
    }
    let (live, trashed, parent, own) = node_state(&s, &h1).await;
    assert!(live && !trashed && own);
    assert_eq!(parent.as_deref(), Some(p.as_str()), "库的上级（以前是库）");
    let (live, trashed, parent, own) = node_state(&s, &h2).await;
    assert!(live && !trashed && own);
    assert_eq!(parent, None, "库在最外层");
    let ev = sse_events(&mut cr, 800).await;
    let moved = |id: &str| {
        ev.iter()
            .find(|(n, d)| n == "page.moved" && d["id"] == id)
            .map(|(_, d)| d["parent_id"].clone())
    };
    assert_eq!(moved(&h1), Some(json!(p)), "{ev:?}");
    assert_eq!(moved(&h2), Some(Value::Null), "{ev:?}");
    // carol 的侧栏：在新的上级下面，不是 orphan
    let (st, list) = json(as_user(
        c.get(s.api(&format!("/workspaces/{}/pages", s.ws_id()))),
        "carol",
    ))
    .await;
    assert_eq!(st, 200, "{list}");
    let list = list["pages"].as_array().unwrap();
    let item = |id: &str| list.iter().find(|x| x["id"] == id).cloned();
    let x1 = item(&h1).expect("carol 的列表里有私密页 1");
    assert_eq!(x1["parent_id"], p.as_str());
    assert_ne!(x1["orphan"], true);
    let x2 = item(&h2).expect("carol 的列表里有私密页 2");
    assert!(x2["parent_id"].is_null());
    assert_ne!(x2["orphan"], true);
    s.stop().await;
}
// ---- 第三轮 4. 彻底删除时放开树锁再删文件存储里的内容 ----

/// 第三轮第 4 项：彻底删除时从文件存储里删内容（每份 7 次请求：原文件和 6 个缩略图）以前持着树锁做，
/// 内容多时整个工作区的建、移、删、改访问设置都要等。现在库里删完、关掉打开着的页面就放开树锁，内容在后台删。
/// 后台删每一份之前再查一次：这时又有人传了同样的内容（共用同一份），就不删。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn purge_deletes_blobs_outside_tree_lock() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    users(&s, &c, &["alice"]).await;
    let a = new_page(&s, &c, "alice", None, "要彻底删的").await;
    let kept = b"third round: uploaded again while purging".to_vec();
    let gone = b"third round: nobody uses this any more".to_vec();
    let (fk, uk) = upload_ok(&s, &c, "alice", Some(&a), "kept.txt", kept.clone()).await;
    let (fg, ug) = upload_ok(&s, &c, "alice", Some(&a), "gone.txt", gone.clone()).await;
    put_md(&s, &c, "alice", &a, &format!("[k]({uk}) [g]({ug})\n")).await;
    eventually_for("索引记下引用", Duration::from_secs(60), async || {
        let st = &s.core.storage;
        st.page_uses_file(&a, &fk).await.unwrap() && st.page_uses_file(&a, &fg).await.unwrap()
    })
    .await;
    let hash = async |f: &str| s.core.storage.file(f).await.unwrap().unwrap().blob.hash;
    let (hk, hg) = (hash(&fk).await, hash(&fg).await);
    let has = async |h: &str| s.core.media.blobs.get(h).await.unwrap().is_some();
    assert!(has(&hk).await && has(&hg).await);
    let (st, _) = json(as_user(c.delete(s.api(&format!("/pages/{a}"))), "alice")).await;
    assert_eq!(st, 200);
    let pause = s.core.pauses.arm(oad_core::testhook::at::BLOB_DELETE);
    let purge = {
        let r = as_user(c.delete(s.api(&format!("/trash/{a}"))), "alice");
        tokio::spawn(send(r))
    };
    tokio::time::timeout(Duration::from_secs(5), pause.reached())
        .await
        .expect("走到删内容那一步");
    // 停在删内容之前：建页面不用等（以前这时还拿着树锁）
    let (st, v) = tokio::time::timeout(
        Duration::from_secs(2),
        json(
            as_user(
                c.post(s.api(&format!("/workspaces/{}/pages", s.ws_id()))),
                "alice",
            )
            .json(&json!({ "title": "删内容的时候建的" })),
        ),
    )
    .await
    .expect("删内容的时候树锁已经放开了");
    assert_eq!(st, 201, "{v}");
    // 彻底删的请求已经回来了（内容在后台删）
    let (st, body) = tokio::time::timeout(Duration::from_secs(2), purge)
        .await
        .expect("彻底删的请求不等删完内容")
        .unwrap();
    assert_eq!(st, 204, "{body}");
    // 这时又传了一份同样的内容：共用同一份
    let (f2, _) = upload_ok(&s, &c, "alice", None, "again.txt", kept.clone()).await;
    assert_eq!(hash(&f2).await, hk);
    pause.release();
    eventually("没人用的内容删掉", async || !has(&hg).await).await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(has(&hk).await, "又有人用的内容不删");
    let (st, body) = get(&c, Some("alice"), &s.api(&format!("/files/{f2}"))).await;
    assert_eq!(st, 200);
    assert_eq!(body, kept);
    s.stop().await;
}
// ---- 第三轮 5. 拿树锁之前先查是不是成员 ----

/// 第三轮第 5 项：改访问设置、删除、放回、彻底删除以前先拿节点所在工作区的树锁、再查权限：随便拿到一个页面编号，
/// 就能在别的工作区的锁上排队。现在拿锁之前先查是不是这个工作区的成员；不是成员和页面不存在一样是 404，完整的检查在锁里。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn tree_lock_waits_only_for_members() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    users(&s, &c, &["alice", "bob"]).await;
    let w2 = s.core.storage.create_workspace("别人的").await.unwrap();
    let q = s
        .core
        .storage
        .create_page(oad_core::model::NewPage {
            workspace_id: w2.id.clone(),
            parent_id: None,
            place: oad_core::model::Placement::Last,
            title: "别人的页面".into(),
            icon: None,
            created_by: None,
            initial_state: vec![],
            kind: "page".into(),
        })
        .await
        .unwrap();
    let guard = s.core.tree_lock(&w2.id).await;
    let req = |what: &str, id: &str| -> reqwest::RequestBuilder {
        let r = match what {
            "改访问设置" => c
                .put(s.api(&format!("/pages/{id}/access")))
                .json(&json!({ "inherit": false, "general": "view" })),
            "删除" => c.delete(s.api(&format!("/pages/{id}"))),
            "放回" => c.post(s.api(&format!("/trash/{id}/restore"))),
            _ => c.delete(s.api(&format!("/trash/{id}"))),
        };
        as_user(r, "bob")
    };
    for what in ["改访问设置", "删除", "放回", "彻底删除"] {
        let mut seen = Vec::new();
        for id in [q.id.as_str(), "nope00000000"] {
            let (st, body) = tokio::time::timeout(Duration::from_secs(2), send(req(what, id)))
                .await
                .unwrap_or_else(|_| panic!("{what}：不是成员也在别的工作区的树锁上排队"));
            seen.push((st, body.replace(id, "<id>")));
        }
        assert_eq!(seen[0].0, 404, "{what}：{seen:?}");
        assert_eq!(seen[0], seen[1], "{what}：不是成员和不存在回的不一样");
    }
    drop(guard);
    s.stop().await;
}
