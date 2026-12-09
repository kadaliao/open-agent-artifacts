//! 公开页面的页面树（带子页面的分享）和库的视图：视图标签、看板、日历、画廊、列表、往下翻、正文里按视图嵌入。
mod common;
use common::*;
use oad_core::AuthConfig;
use serde_json::{Value, json};

async fn get(s: &Server, path: &str, lang: &str) -> (u16, String) {
    let r = http()
        .get(format!("http://{}{path}", s.addr))
        .header("Accept-Language", lang)
        .send()
        .await
        .unwrap();
    (r.status().as_u16(), r.text().await.unwrap())
}

async fn share(s: &Server, c: &reqwest::Client, page: &str, children: bool) -> String {
    let (st, v) = json(
        c.post(s.api(&format!("/pages/{page}/share")))
            .json(&json!({ "include_children": children })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    v["token"].as_str().unwrap().to_string()
}

async fn page(s: &Server, c: &reqwest::Client, title: &str, parent: Option<&str>) -> String {
    let (st, v) = json(
        c.post(s.api(&format!("/workspaces/{}/pages", s.ws_id())))
            .json(&json!({ "title": title, "parent_id": parent })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    v["id"].as_str().unwrap().to_string()
}

async fn database(
    s: &Server,
    c: &reqwest::Client,
    title: &str,
    parent: Option<&str>,
    props: Value,
) -> (String, Vec<Value>) {
    let (st, v) = json(
        c.post(s.api(&format!("/workspaces/{}/databases", s.ws_id())))
            .json(&json!({ "title": title, "parent_id": parent, "schema": { "props": props } })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    let props = v["schema"]["props"].as_array().unwrap().clone();
    (v["page"]["id"].as_str().unwrap().to_string(), props)
}

async fn rows(s: &Server, c: &reqwest::Client, db: &str, rows: Value) -> Vec<String> {
    let (st, v) = json(
        c.post(s.api(&format!("/databases/{db}/rows")))
            .json(&json!({ "rows": rows })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    v["ids"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x.as_str().unwrap().to_string())
        .collect()
}

async fn view(s: &Server, c: &reqwest::Client, db: &str, body: Value) -> String {
    let (st, v) = json(c.post(s.api(&format!("/databases/{db}/views"))).json(&body)).await;
    assert_eq!(st, 201, "{v}");
    v["id"].as_str().unwrap().to_string()
}

fn png() -> Vec<u8> {
    let img = image::RgbImage::from_pixel(64, 36, image::Rgb([20, 120, 200]));
    let mut out = std::io::Cursor::new(Vec::new());
    img.write_to(&mut out, image::ImageFormat::Png).unwrap();
    out.into_inner()
}

/// `<details ...><summary><a href="{href}"`：这个节点是展开的吗（没有子页面的节点返回 None）。
fn opened(html: &str, href: &str) -> Option<bool> {
    let at = html.find(&format!("<summary><a href=\"{href}\""))?;
    let before = &html[..at];
    let tag = &before[before.rfind("<details")?..];
    Some(tag.starts_with("<details open>"))
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn page_tree() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    let c = http();
    let ws = s.ws_id();
    // 根 → 甲（→ 甲一）、乙（自己设了访问权限 → 乙一）、库（有行）、作品
    let root = page(&s, &c, "根", None).await;
    let a = page(&s, &c, "甲", Some(&root)).await;
    let a1 = page(&s, &c, "甲一", Some(&a)).await;
    let b = page(&s, &c, "乙", Some(&root)).await;
    let b1 = page(&s, &c, "乙一", Some(&b)).await;
    let (st, v) = json(
        c.put(s.api(&format!("/pages/{b}/access")))
            .json(&json!({ "inherit": false, "general": "none", "grants": [] })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let (db, _) = database(
        &s,
        &c,
        "库",
        Some(&root),
        json!([{ "name": "名称", "type": "title" }]),
    )
    .await;
    let row = rows(&s, &c, &db, json!([{ "props": { "名称": "某一行" } }])).await[0].clone();
    let (st, v) = json(c.post(s.api(&format!("/workspaces/{ws}/artifacts"))).json(&json!({
        "title": "作品", "parent_id": root,
        "files": [{ "path": "index.html", "content": "<!DOCTYPE html><html><body>hi</body></html>" }]
    })))
    .await;
    assert_eq!(st, 201, "{v}");
    let art = v["id"].as_str().unwrap().to_string();
    let other = page(&s, &c, "别的", None).await;

    let token = share(&s, &c, &root, true).await;
    let href = |id: &str| format!("/s/{token}/{id}");
    let (st, html) = get(&s, &format!("/s/{token}"), "zh").await;
    assert_eq!(st, 200, "{html}");
    assert!(html.contains("<body class=\"has-tree\">") && html.contains("<nav class=\"tree\""));
    for id in [&a, &a1, &db, &art] {
        assert!(
            html.contains(&format!("href=\"{}\"", href(id))),
            "树上有 {id}"
        );
    }
    for id in [&b, &b1, &row, &other] {
        assert!(!html.contains(id.as_str()), "树上不该有 {id}");
    }
    assert!(!html.contains("某一行"), "库里的行不列");
    // 当前这页高亮；看根的时候甲收着
    assert!(html.contains(&format!(
        "<a href=\"/s/{token}\" class=\"on\" aria-current=\"page\">"
    )));
    assert_eq!(opened(&html, &format!("/s/{token}")), Some(true));
    assert_eq!(opened(&html, &href(&a)), Some(false));
    assert_eq!(opened(&html, &href(&a1)), None, "甲一没有子页面");
    assert_eq!(opened(&html, &href(&db)), None, "库下面的行不算子页面");
    // 看甲一：上级展开，甲一高亮
    let (_, html) = get(&s, &href(&a1), "zh").await;
    assert_eq!(opened(&html, &href(&a)), Some(true));
    assert!(html.contains(&format!(
        "<a href=\"{}\" class=\"on\" aria-current=\"page\">",
        href(&a1)
    )));
    assert!(html.contains("<span>目录</span>"));
    let (_, html) = get(&s, &href(&a1), "en").await;
    assert!(html.contains("<span>Pages</span>"));
    // 作品页：标题栏里同一棵树
    let (st, html) = get(&s, &href(&art), "zh").await;
    assert_eq!(st, 200, "{html}");
    let bar = html
        .split("<header class=\"bar\">")
        .nth(1)
        .unwrap()
        .split("</header>")
        .next()
        .unwrap();
    assert!(bar.contains("<nav class=\"tree\"") && bar.contains(&href(&a1)));
    assert!(bar.contains(&format!("<a href=\"{}\" class=\"on\"", href(&art))));

    // 不带子页面的分享、没有子页面的页面：不画树
    let t2 = share(&s, &c, &a, false).await;
    let (_, html) = get(&s, &format!("/s/{t2}"), "zh").await;
    assert!(!html.contains("<nav class=\"tree\"") && !html.contains("<body class=\"has-tree\">"));
    let t3 = share(&s, &c, &a1, true).await;
    let (_, html) = get(&s, &format!("/s/{t3}"), "zh").await;
    assert!(!html.contains("<nav class=\"tree\""));
    // 以子页面为根的分享：只列它下面的
    let t4 = share(&s, &c, &a, true).await;
    let _ = t2;
    let (_, html) = get(&s, &format!("/s/{t4}"), "zh").await;
    assert!(
        html.contains(&format!("/s/{t4}/{a1}")) && !html.contains(&root) && !html.contains(&db)
    );
    s.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn database_views() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    let c = http();
    let ws = s.ws_id();
    let (db, props) = database(
        &s,
        &c,
        "内容日历",
        None,
        json!([
            { "name": "名称", "type": "title" },
            { "name": "状态", "type": "status", "options": [
                { "name": "进行中", "color": "blue" }, { "name": "完成", "color": "green" }
            ] },
            { "name": "日期", "type": "date" },
            { "name": "价格", "type": "number" },
            { "name": "封面", "type": "files" },
            { "name": "备注", "type": "text" }
        ]),
    )
    .await;
    let key = |name: &str| {
        props.iter().find(|p| p["name"] == name).unwrap()["key"]
            .as_str()
            .unwrap()
            .to_string()
    };
    let ids = rows(
        &s,
        &c,
        &db,
        json!([
            { "props": { "名称": "行一", "状态": "进行中", "日期": "2026-12-03", "价格": 10, "备注": "悄悄话" } },
            { "props": { "名称": "行二", "状态": "完成", "日期": { "start": "2026-12-03", "end": "2026-12-05" }, "价格": 20 } },
            { "props": { "名称": "行三", "日期": "2027-01-20" } },
            { "props": { "名称": "行四", "状态": "进行中", "日期": "2026-12-03" } },
            { "props": { "名称": "行五", "状态": "进行中", "日期": "2026-12-03" } },
            { "props": { "名称": "行六", "状态": "进行中", "日期": "2026-12-03" } }
        ]),
    )
    .await;
    // 行一的封面：传到行一名下的图片
    let form = reqwest::multipart::Form::new().part(
        "file",
        reqwest::multipart::Part::bytes(png()).file_name("封面.png"),
    );
    let (st, up) = json(
        c.post(s.api(&format!("/workspaces/{ws}/files?page_id={}", ids[0])))
            .multipart(form),
    )
    .await;
    assert_eq!(st, 201, "{up}");
    let (st, v) = json(c.patch(s.api(&format!("/databases/{db}/rows"))).json(&json!({
        "ops": [{ "row_id": ids[0], "set": { key("封面"): [{ "name": "封面.png", "url": up["url"] }] } }]
    })))
    .await;
    assert_eq!(st, 200, "{v}");
    let board = view(
        &s,
        &c,
        &db,
        json!({ "name": "按状态", "type": "board", "group_by": key("状态") }),
    )
    .await;
    let cal = view(
        &s,
        &c,
        &db,
        json!({ "name": "排期", "type": "calendar", "calendar_by": key("日期") }),
    )
    .await;
    let gallery = view(
        &s,
        &c,
        &db,
        json!({ "name": "", "type": "gallery", "cover": key("封面") }),
    )
    .await;
    let list = view(
        &s,
        &c,
        &db,
        json!({ "name": "清单", "type": "list", "hidden": [key("备注")] }),
    )
    .await;

    let token = share(&s, &c, &db, false).await;
    let at = |q: &str| format!("/s/{token}{q}");
    // 默认第一个视图（表格）；视图标签，没起名字的用类型名
    let (st, html) = get(&s, &at(""), "zh").await;
    assert_eq!(st, 200, "{html}");
    let tabs = html
        .split("<nav class=\"views\">")
        .nth(1)
        .unwrap()
        .split("</nav>")
        .next()
        .unwrap();
    assert_eq!(tabs.matches("<a ").count(), 5, "{tabs}");
    assert!(tabs.contains(&format!("href=\"/s/{token}?view={board}\"")));
    for name in ["表格", "按状态", "排期", "清单"] {
        assert!(tabs.contains(&format!("<span>{name}</span>")), "{tabs}");
    }
    assert_eq!(tabs.matches("class=\"on\"").count(), 1);
    assert!(html.contains("<body class=\"wide\">"), "库页面用宽版");
    assert!(html.contains("<table class=\"db\"") && html.contains("<th>名称</th>"));
    // 不认识的视图：还是第一个
    let (st, html) = get(&s, &at("?view=nope"), "zh").await;
    assert!(st == 200 && html.contains("<table class=\"db\""));

    // 看板：按状态分列，带颜色和条数；卡片上不重复状态，数字带属性名
    let (st, html) = get(&s, &at(&format!("?view={board}")), "zh").await;
    assert_eq!(st, 200, "{html}");
    assert!(html.contains("class=\"dbv board\""));
    assert!(
        html.contains("<i class=\"dot c-blue\"></i><span>进行中</span><small>4</small>"),
        "{html}"
    );
    assert!(html.contains("<span>完成</span><small>1</small>"));
    assert!(html.contains("<i class=\"dot c-default\"></i><span>无状态</span><small>1</small>"));
    assert!(html.contains(&format!(
        "<a class=\"dcard\" href=\"/s/{token}/{}\"><b>行一</b>",
        ids[0]
    )));
    assert!(html.contains("<span class=\"pp\"><i>价格</i><span>10</span></span>"));
    let col = html
        .split("<span>进行中</span>")
        .nth(1)
        .unwrap()
        .split("</section>")
        .next()
        .unwrap();
    assert!(!col.contains(">进行中<"), "卡片上不再写分组的值");
    assert!(html.contains("6 行"));

    // 日历：给了月份就画那个月；跨天的每天都有；一天最多三条
    let (st, html) = get(&s, &at(&format!("?view={cal}&month=2026-12")), "zh").await;
    assert_eq!(st, 200, "{html}");
    assert!(html.contains("<b>2026 年 12 月</b>"));
    assert_eq!(html.matches(">行二</a>").count(), 3, "12-03、04、05");
    assert!(html.contains("还有 2 条"));
    assert!(
        !html.contains(">行三<"),
        "1 月 20 日不在十二月的月历上（只画到 1 月 10 日）"
    );
    assert!(
        html.contains(&format!("?view={cal}&amp;month=2026-11")) && html.contains("month=2027-01")
    );
    let (_, html) = get(&s, &at(&format!("?view={board}")), "en").await;
    assert!(html.contains("<span>No 状态</span>") && html.contains("6 rows"));
    let (_, html) = get(&s, &at(&format!("?view={cal}&month=2027-01")), "en").await;
    assert!(
        html.contains("<b>January 2027</b>")
            && html.contains(">Mon<")
            && html.contains(">行三</a>")
    );
    // 不给月份、乱给月份：照样画一个月
    let (st, html) = get(&s, &at(&format!("?view={cal}&month=2026-13")), "zh").await;
    assert!(st == 200 && html.contains("class=\"dbv cal\""));

    // 画廊：在分享里的图片做封面，别的行留空白封面
    let (st, html) = get(&s, &at(&format!("?view={gallery}")), "zh").await;
    assert_eq!(st, 200, "{html}");
    assert!(html.contains("class=\"dbv gallery\""));
    assert!(
        html.contains(&format!(
            "<span class=\"cover\"><img src=\"/s/{token}/_/files/"
        )),
        "{html}"
    );
    assert_eq!(html.matches("<span class=\"cover\"></span>").count(), 5);
    assert!(!html.contains("封面.png"), "卡片上不再写封面的文件名");
    let img = html
        .split("<span class=\"cover\"><img src=\"")
        .nth(1)
        .unwrap()
        .split('"')
        .next()
        .unwrap();
    let r = http()
        .get(format!("http://{}{}", s.addr, img.replace("&amp;", "&")))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 200);

    // 列表：隐藏的属性不出现
    let (st, html) = get(&s, &at(&format!("?view={list}")), "zh").await;
    assert_eq!(st, 200, "{html}");
    assert!(html.contains("class=\"dbv dblist\"") && html.contains("<b>行一</b>"));
    assert!(!html.contains("悄悄话"));

    // 正文里嵌两次同一个库（看板、列表）：各画各的，不带视图标签
    let parent = page(&s, &c, "周报", None).await;
    let (st, v) = json(
        c.patch(s.api(&format!("/pages/{db}")))
            .json(&json!({ "parent_id": parent })),
    )
    .await;
    assert!(st == 200 || st == 204, "{v}");
    let r = c
        .put(s.api(&format!("/pages/{parent}/content")))
        .json(&json!({ "markdown": format!(
            "看板：\n\nhttp://localhost/p/{db}?view={board}\n\n列表：\n\nhttp://localhost/p/{db}?view={list}"
        ) }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 204);
    let t2 = share(&s, &c, &parent, true).await;
    let (st, html) = get(&s, &format!("/s/{t2}"), "zh").await;
    assert_eq!(st, 200, "{html}");
    assert!(
        html.contains("class=\"dbv board\"") && html.contains("class=\"dbv dblist\""),
        "{html}"
    );
    assert!(!html.contains("<nav class=\"views\">"));
    s.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn list_and_gallery_load_more() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    let c = http();
    let (db, _) = database(
        &s,
        &c,
        "大表",
        None,
        json!([{ "name": "名称", "type": "title" }]),
    )
    .await;
    let many: Vec<Value> = (0..250)
        .map(|i| json!({ "props": { "名称": format!("第{i}行") } }))
        .collect();
    rows(&s, &c, &db, json!(many)).await;
    let list = view(&s, &c, &db, json!({ "name": "清单", "type": "list" })).await;
    let gallery = view(&s, &c, &db, json!({ "name": "卡片", "type": "gallery" })).await;
    let token = share(&s, &c, &db, false).await;
    for (v, item) in [(&list, "<li>"), (&gallery, "class=\"dcard gcard\"")] {
        let (st, html) = get(&s, &format!("/s/{token}?view={v}"), "zh").await;
        assert_eq!(st, 200, "{html}");
        assert_eq!(html.matches(item).count(), 200);
        let more = html
            .split("data-more=\"")
            .nth(1)
            .unwrap()
            .split('"')
            .next()
            .unwrap()
            .replace("&amp;", "&");
        assert!(more.contains(&format!("view={v}")));
        let (st, m) = get(&s, &more, "zh").await;
        assert_eq!(st, 200, "{m}");
        let m: Value = serde_json::from_str(&m).unwrap();
        assert_eq!(m["html"].as_str().unwrap().matches(item).count(), 50);
        assert!(m["next"].is_null());
    }
    s.stop().await;
}
