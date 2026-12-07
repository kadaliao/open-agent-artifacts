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

/// 迁移 013 回填已有的文件：有引用的取创建最早的那个引用节点，没有引用的留空；能重跑。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn migration_013_backfills_file_home() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    users(&s, &c, &["alice", "carol"]).await;
    let first = new_page(&s, &c, "alice", None, "先建的").await;
    tokio::time::sleep(Duration::from_millis(5)).await;
    let second = new_page(&s, &c, "carol", None, "后建的").await;
    let (used, url) = upload_ok(&s, &c, "alice", None, "u.txt", b"u".to_vec()).await;
    let (unused, _) = upload_ok(&s, &c, "alice", None, "n.txt", b"n".to_vec()).await;
    // 后建的页面先写（carol 写，不认领），先建的后写（也由 carol 写）：两页都引用它
    put_md(&s, &c, "carol", &second, &format!("[u]({url})\n")).await;
    put_md(&s, &c, "carol", &first, &format!("[u]({url})\n")).await;
    eventually("两页都记下引用", async || {
        s.core.storage.page_uses_file(&first, &used).await.unwrap()
            && s.core.storage.page_uses_file(&second, &used).await.unwrap()
    })
    .await;
    s.stop().await;

    // 退回到迁移 012 之后的样子（列留着，值清空：再跑一遍 013 不能报错）
    match std::env::var("OAD_TEST_POSTGRES_URL")
        .ok()
        .filter(|v| !v.is_empty())
    {
        None => {
            let db = rusqlite::Connection::open(dir.path().join("oad.db")).unwrap();
            db.execute_batch("UPDATE files SET home_id = NULL; PRAGMA user_version = 12;")
                .unwrap();
        }
        Some(url) => {
            let schema = std::fs::read_to_string(dir.path().join("pg_schema")).unwrap();
            let schema = schema.trim().to_string();
            let sql = format!(
                "UPDATE {schema}.files SET home_id = NULL;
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
    let home = |id: String| {
        let st = s.core.storage.clone();
        async move { st.file(&id).await.unwrap().unwrap().home_id }
    };
    assert_eq!(home(used.clone()).await.as_deref(), Some(first.as_str()));
    assert_eq!(home(unused.clone()).await, None);
    // carol 能看到“先建的”（工作区默认），能读；没有引用的只有上传者和管理员能读
    // （测试服务器的文件内容不跨重启，用签名接口看能不能读）
    let (st, v) = json(
        as_user(c.post(s.api("/files/sign")), "carol").json(&json!({ "urls": [used, unused] })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    assert!(v["urls"][0].is_string(), "{v}");
    assert!(v["urls"][1].is_null(), "{v}");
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
