//! 公开链接里作品读工作区的库（databases 能力，只读）：`GET /s/{token}/_/databases/{db}?page=` 和
//! `POST /s/{token}/_/databases/{db}/query?page=`。
//! - 三条都满足才读得到：作品在分享里、作品声明了这个库、库也在同一个分享里；不满足一律 404（和库不存在一样）；
//! - 不比公开的表格多给：关联到分享范围外的库的列不给值；人、创建人、编辑人（和用到它们的公式、汇总）不给值，
//!   按它们筛选、排序 400；文件只给名字；行上没有谁建的、谁改的；
//! - 不能写；按 IP 限流；一次最多 500 行。
//!
//! 设了 OAD_TEST_POSTGRES_URL 时跑在 Postgres 上。
mod common;
use common::*;
use oad_core::AuthConfig;
use serde_json::{Value, json};

const SECRET: &str = "header-secret";

fn as_user(r: reqwest::RequestBuilder, id: &str) -> reqwest::RequestBuilder {
    r.header("X-OAD-Secret", SECRET)
        .header("X-OAD-User-Id", id)
        .header("X-OAD-User-Name", id)
}

/// 建好的东西：
/// - 项目区（页面）下面：订单库、客户库、工资库（自己设了访问权限）、大表（520 行）、看板（作品）、
///   没声明订单的作品；
/// - 根上：绝密库（订单的「所属」关联到它）、外部库、根上的作品（也声明了订单）。
struct Fx {
    parent: String,
    orders: String,
    customers: String,
    salary: String,
    big: String,
    outside: String,
    dash: String,
    plain: String,
    root_art: String,
    me: String,
    order_rows: Vec<String>,
    customer_rows: Vec<String>,
}

async fn fixture(s: &Server, c: &reqwest::Client, user: Option<&str>) -> Fx {
    let req = |r: reqwest::RequestBuilder| match user {
        Some(u) => as_user(r, u),
        None => r,
    };
    let ws = s.ws_id();
    let (st, me) = json(req(c.get(s.api("/me")))).await;
    assert_eq!(st, 200, "{me}");
    let me = format!("user:{}", me["user"]["id"].as_str().unwrap());
    let (st, p) = json(
        req(c.post(s.api(&format!("/workspaces/{ws}/pages")))).json(&json!({ "title": "项目区" })),
    )
    .await;
    assert_eq!(st, 201, "{p}");
    let parent = p["id"].as_str().unwrap().to_string();
    let mk = |title: &'static str, parent: Option<String>, props: Value| {
        let r = req(c.post(s.api(&format!("/workspaces/{ws}/databases"))))
            .json(&json!({ "title": title, "parent_id": parent, "schema": { "props": props } }));
        async move {
            let (st, v) = json(r).await;
            assert_eq!(st, 201, "{v}");
            v["page"]["id"].as_str().unwrap().to_string()
        }
    };
    let secret = mk(
        "绝密库",
        None,
        json!([{ "name": "名称", "type": "title" }, { "name": "预算", "type": "number" }]),
    )
    .await;
    let outside = mk("外部库", None, json!([{ "name": "名称", "type": "title" }])).await;
    let customers = mk(
        "客户",
        Some(parent.clone()),
        json!([{ "name": "名称", "type": "title" }, { "name": "对接人", "type": "person" }]),
    )
    .await;
    let salary = mk(
        "工资",
        Some(parent.clone()),
        json!([{ "name": "名称", "type": "title" }]),
    )
    .await;
    let big = mk(
        "大表",
        Some(parent.clone()),
        json!([{ "name": "名称", "type": "title" }]),
    )
    .await;
    let orders = mk(
        "订单",
        Some(parent.clone()),
        json!([
            { "name": "名称", "type": "title" },
            { "name": "金额", "type": "number", "format": "cny" },
            { "name": "状态", "type": "select", "options": ["待付", "已付"] },
            { "name": "负责人", "type": "person" },
            { "name": "附件", "type": "files" },
            { "name": "创建人", "type": "created_by" }
        ]),
    )
    .await;
    let (st, v) = json(
        req(c.patch(s.api(&format!("/databases/{orders}/schema")))).json(&json!({ "ops": [
            { "op": "add", "name": "所属", "type": "relation", "db_id": secret },
            { "op": "add", "name": "预算合计", "type": "rollup", "relation": "所属", "prop": "预算", "fn": "sum" },
            { "op": "add", "name": "客户", "type": "relation", "db_id": customers },
            { "op": "add", "name": "对接人们", "type": "rollup", "relation": "客户", "prop": "对接人", "fn": "show_original" },
            { "op": "add", "name": "谁负责", "type": "formula", "formula": "prop(\"负责人\")" },
            { "op": "add", "name": "双倍", "type": "formula", "formula": "prop(\"金额\") * 2" }
        ] })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let rows = |db: &str, rows: Value| {
        let r = req(c.post(s.api(&format!("/databases/{db}/rows")))).json(&json!({ "rows": rows }));
        async move {
            let (st, v) = json(r).await;
            assert_eq!(st, 201, "{v}");
            v["ids"]
                .as_array()
                .unwrap()
                .iter()
                .map(|x| x.as_str().unwrap().to_string())
                .collect::<Vec<_>>()
        }
    };
    rows(
        &secret,
        json!([{ "props": { "名称": "Alpha", "预算": 100 } }]),
    )
    .await;
    let customer_rows = rows(
        &customers,
        json!([{ "props": { "名称": "甲公司", "对接人": [me.clone()] } }]),
    )
    .await;
    let order_rows = rows(
        &orders,
        json!([
            { "props": { "名称": "一号单", "金额": 30, "状态": "已付", "负责人": [me.clone()], "所属": "Alpha", "客户": "甲公司",
                         "附件": [{ "name": "合同.pdf", "url": "https://files.example/secret-token/合同.pdf" }] } },
            { "props": { "名称": "二号单", "金额": 70, "状态": "待付" } },
            { "props": { "名称": "三号单", "金额": 5, "状态": "已付" } }
        ]),
    )
    .await;
    let many: Vec<Value> = (0..520)
        .map(|i| json!({ "props": { "名称": format!("第{i}行") } }))
        .collect();
    rows(&big, json!(many)).await;
    // 工资库自己设了访问权限：带子页面分享上级也不跟着公开
    let (st, v) = json(
        req(c.put(s.api(&format!("/pages/{salary}/access"))))
            .json(&json!({ "inherit": false, "general": "none", "grants": [] })),
    )
    .await;
    assert_eq!(st, 200, "{v}");

    let art = |title: &'static str, parent: Option<String>, caps: Value| {
        let r = req(c.post(s.api(&format!("/workspaces/{ws}/artifacts")))).json(&json!({
            "title": title,
            "parent_id": parent,
            "files": [{ "path": "index.html", "content": format!("<!DOCTYPE html><html><head><title>{title}</title></head><body>{title}</body></html>") }],
            "capabilities": caps
        }));
        async move {
            let (st, v) = json(r).await;
            assert_eq!(st, 201, "{v}");
            v["id"].as_str().unwrap().to_string()
        }
    };
    let dash = art(
        "看板",
        Some(parent.clone()),
        json!({ "databases": { "ids": [orders, outside, salary, big] }, "downloads": {} }),
    )
    .await;
    let plain = art(
        "没声明",
        Some(parent.clone()),
        json!({ "databases": { "ids": [outside] } }),
    )
    .await;
    let root_art = art("根上的", None, json!({ "databases": { "ids": [orders] } })).await;
    Fx {
        parent,
        orders,
        customers,
        salary,
        big,
        outside,
        dash,
        plain,
        root_art,
        me,
        order_rows,
        customer_rows,
    }
}

async fn share(
    s: &Server,
    c: &reqwest::Client,
    user: Option<&str>,
    page: &str,
    body: Value,
) -> String {
    let r = c.post(s.api(&format!("/pages/{page}/share"))).json(&body);
    let r = match user {
        Some(u) => as_user(r, u),
        None => r,
    };
    let (st, v) = json(r).await;
    assert_eq!(st, 200, "{v}");
    v["token"].as_str().unwrap().to_string()
}

fn base(s: &Server, token: &str) -> String {
    format!("http://{}/s/{token}/_/databases", s.addr)
}

async fn info(s: &Server, token: &str, art: Option<&str>, db: &str) -> (u16, Value) {
    let mut r = http().get(format!("{}/{db}", base(s, token)));
    if let Some(a) = art {
        r = r.query(&[("page", a)]);
    }
    json(r).await
}

async fn query(s: &Server, token: &str, art: Option<&str>, db: &str, body: Value) -> (u16, Value) {
    let mut r = http()
        .post(format!("{}/{db}/query", base(s, token)))
        .json(&body);
    if let Some(a) = art {
        r = r.query(&[("page", a)]);
    }
    json(r).await
}

/// 公开作品页里给宿主桥的配置（`window.OAA_SHARE=…`）。
async fn share_cfg(s: &Server, token: &str, page: Option<&str>) -> Value {
    let url = match page {
        Some(p) => format!("http://{}/s/{token}/{p}", s.addr),
        None => format!("http://{}/s/{token}", s.addr),
    };
    let r = http().get(url).send().await.unwrap();
    assert_eq!(r.status().as_u16(), 200);
    let page = r.text().await.unwrap();
    let cfg = page.split("window.OAA_SHARE=").nth(1).expect("不是作品页");
    serde_json::from_str(&cfg[..cfg.find(";(function").unwrap()]).unwrap()
}

/// 和库不存在一样的 404。
fn assert_gone(st: u16, v: &Value, db: &str) {
    assert_eq!(st, 404, "{v}");
    assert_eq!(v["error"]["code"], "not_found", "{v}");
    assert_eq!(v["error"]["message"], format!("数据库 {db} 不存在"), "{v}");
}

fn row<'a>(q: &'a Value, id: &str) -> &'a Value {
    q["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == id)
        .unwrap_or_else(|| panic!("没有 {id}：{q}"))
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn reads_shared_database_with_masking() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    let c = http();
    let f = fixture(&s, &c, None).await;
    let token = share(&s, &c, None, &f.parent, json!({ "include_children": true })).await;

    // 作品页的配置：只列声明了、又在分享里的库（外部库、自己设了权限的工资库不列），按声明的顺序；还有 downloads
    let cfg = share_cfg(&s, &token, Some(&f.dash)).await;
    assert_eq!(
        cfg["databases"],
        json!({ "ids": [f.orders, f.big], "write": false }),
        "{cfg}"
    );
    let caps: Vec<&str> = cfg["capabilities"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert!(
        caps.contains(&"databases") && caps.contains(&"downloads"),
        "{cfg}"
    );
    // 声明的库一个都不在分享里：不给 databases
    let cfg = share_cfg(&s, &token, Some(&f.plain)).await;
    assert!(cfg["databases"].is_null(), "{cfg}");
    assert!(
        !cfg["capabilities"]
            .as_array()
            .unwrap()
            .contains(&json!("databases")),
        "{cfg}"
    );

    // 表结构：key、名字、类型、选项、显示格式；不给公式的写法、关联到哪个库
    let (st, v) = info(&s, &token, Some(&f.dash), &f.orders).await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["page"], json!({ "id": f.orders, "title": "订单" }));
    let props = v["schema"]["props"].as_array().unwrap();
    let amount = props.iter().find(|p| p["name"] == "金额").unwrap();
    assert_eq!(amount["type"], "number");
    assert_eq!(amount["format"], "cny");
    let status = props.iter().find(|p| p["name"] == "状态").unwrap();
    assert_eq!(
        status["options"]
            .as_array()
            .unwrap()
            .iter()
            .map(|o| o["name"].as_str().unwrap())
            .collect::<Vec<_>>(),
        ["待付", "已付"]
    );
    let text = v.to_string();
    assert!(
        !text.contains(&f.customers) && !text.contains("prop(\\\"金额\\\")"),
        "{v}"
    );
    assert!(
        !text.contains("formula\":") && !text.contains("db_id"),
        "{v}"
    );
    let key = |name: &str| {
        props
            .iter()
            .find(|p| p["name"] == name)
            .unwrap_or_else(|| panic!("没有 {name}"))["key"]
            .as_str()
            .unwrap()
            .to_string()
    };

    // 查询：能看的照常给；“是谁”的列、关联到分享范围外的库的列不给值，列在 hidden 里
    let (st, q) = query(&s, &token, Some(&f.dash), &f.orders, json!({})).await;
    assert_eq!(st, 200, "{q}");
    assert_eq!(q["total"], 3);
    let one = row(&q, &f.order_rows[0]);
    assert_eq!(one["props"][key("名称")], "一号单");
    assert_eq!(one["props"][key("金额")], 30);
    assert_eq!(one["computed"][key("双倍")], 60);
    assert_eq!(
        one["props"][key("客户")],
        json!([f.customer_rows[0]]),
        "分享范围里的关联照给"
    );
    assert_eq!(
        one["props"][key("附件")],
        json!([{ "name": "合同.pdf" }]),
        "文件只给名字"
    );
    let mut hidden: Vec<String> = ["负责人", "创建人", "谁负责", "对接人们", "所属", "预算合计"]
        .iter()
        .map(|n| key(n))
        .collect();
    hidden.sort();
    assert_eq!(q["hidden"], json!(hidden));
    for r in q["rows"].as_array().unwrap() {
        for k in &hidden {
            assert!(
                r["props"].get(k).is_none() && r["computed"].get(k).is_none(),
                "{k}: {r}"
            );
        }
        let obj = r.as_object().unwrap();
        assert_eq!(
            obj.keys().collect::<Vec<_>>(),
            ["computed", "id", "props"],
            "{r}"
        );
    }
    let all = q.to_string();
    assert!(!all.contains(&f.me), "不给看是谁：{q}");
    assert!(
        !all.contains("secret-token") && !all.contains("Alpha"),
        "{q}"
    );

    // 筛选、排序、视图、翻页
    let (st, q) = query(
        &s,
        &token,
        Some(&f.dash),
        &f.orders,
        json!({ "filter": { "op": "and", "items": [{ "prop": "状态", "cond": "eq", "value": "已付" }] },
                "sorts": [{ "prop": "金额", "dir": "desc" }], "limit": 1 }),
    )
    .await;
    assert_eq!(st, 200, "{q}");
    assert_eq!(q["total"], 2);
    assert_eq!(q["rows"].as_array().unwrap().len(), 1);
    assert_eq!(q["rows"][0]["id"], f.order_rows[0]);
    let (_, q) = query(
        &s,
        &token,
        Some(&f.dash),
        &f.orders,
        json!({ "sorts": [{ "prop": "金额", "dir": "asc" }], "limit": 1, "offset": 1 }),
    )
    .await;
    assert_eq!(q["rows"][0]["id"], f.order_rows[0]);

    // 关联到分享范围外的库：筛选当它是空的，试探不出来
    for cond in [
        json!({ "prop": "所属", "cond": "contains", "value": "Alpha" }),
        json!({ "prop": "预算合计", "cond": "gt", "value": 50 }),
    ] {
        let (st, q) = query(
            &s,
            &token,
            Some(&f.dash),
            &f.orders,
            json!({ "filter": { "op": "and", "items": [cond] } }),
        )
        .await;
        assert_eq!(st, 200, "{q}");
        assert_eq!(q["total"], 0, "{q}");
    }

    // 按“是谁”的列筛选、排序：400（不然能一个个名字试）
    for body in [
        json!({ "filter": { "op": "and", "items": [{ "prop": "负责人", "cond": "contains", "value": "x" }] } }),
        json!({ "filter": { "op": "or", "items": [{ "op": "and", "items": [{ "prop": key("创建人"), "cond": "not_empty" }] }] } }),
        json!({ "filter": { "op": "and", "items": [{ "prop": "谁负责", "cond": "contains", "value": "x" }] } }),
        json!({ "filter": { "op": "and", "items": [{ "prop": "对接人们", "cond": "not_empty" }] } }),
        json!({ "sorts": [{ "prop": "负责人", "dir": "asc" }] }),
        json!({ "sorts": { "prop": "创建人" } }),
    ] {
        let (st, e) = query(&s, &token, Some(&f.dash), &f.orders, body.clone()).await;
        assert_eq!(st, 400, "{body} → {e}");
        assert!(
            e["error"]["message"]
                .as_str()
                .unwrap()
                .contains("不给看是谁"),
            "{e}"
        );
    }
    let (st, e) = json(
        http()
            .post(format!("{}/{}/query", base(&s, &token), f.orders))
            .query(&[("page", f.dash.as_str())])
            .header("Accept-Language", "en")
            .json(&json!({ "sorts": [{ "prop": "负责人" }] })),
    )
    .await;
    assert_eq!(st, 400);
    assert_eq!(
        e["error"]["message"],
        "Public links can't filter or sort by \"负责人\": they don't show who people are"
    );

    // 正文不对：400；空正文当作 {}
    let (st, e) = json(
        http()
            .post(format!("{}/{}/query", base(&s, &token), f.orders))
            .query(&[("page", f.dash.as_str())])
            .header("content-type", "application/json")
            .body("{\"limit\": \"lots\"}"),
    )
    .await;
    assert_eq!(st, 400, "{e}");
    let (st, q) = json(
        http()
            .post(format!("{}/{}/query", base(&s, &token), f.orders))
            .query(&[("page", f.dash.as_str())]),
    )
    .await;
    assert_eq!(st, 200, "{q}");
    assert_eq!(q["total"], 3);

    // 按视图查：视图的筛选、排序照用；视图按“是谁”的列筛选、排序也是 400，请求里盖掉了就行
    let view = |body: Value| {
        let r = c
            .post(s.api(&format!("/databases/{}/views", f.orders)))
            .json(&body);
        async move {
            let (st, v) = json(r).await;
            assert_eq!(st, 201, "{v}");
            v["id"].as_str().unwrap().to_string()
        }
    };
    let paid = view(json!({ "name": "已付", "type": "table",
        "filter": { "op": "and", "items": [{ "prop": key("状态"), "cond": "eq", "value": "已付" }] },
        "sorts": [{ "prop": key("金额"), "dir": "asc" }] }))
    .await;
    let mine = view(json!({ "name": "我负责的", "type": "table",
        "filter": { "op": "and", "items": [{ "prop": key("负责人"), "cond": "not_empty" }] } }))
    .await;
    let (st, q) = query(
        &s,
        &token,
        Some(&f.dash),
        &f.orders,
        json!({ "view_id": paid }),
    )
    .await;
    assert_eq!(st, 200, "{q}");
    assert_eq!(q["total"], 2);
    assert_eq!(q["rows"][1]["id"], f.order_rows[0]);
    let (st, e) = query(
        &s,
        &token,
        Some(&f.dash),
        &f.orders,
        json!({ "view_id": mine }),
    )
    .await;
    assert_eq!(st, 400, "{e}");
    let (st, q) = query(
        &s,
        &token,
        Some(&f.dash),
        &f.orders,
        json!({ "view_id": mine, "filter": { "op": "and", "items": [] } }),
    )
    .await;
    assert_eq!(st, 200, "{q}");
    assert_eq!(q["total"], 3);
    let (st, v) = info(&s, &token, Some(&f.dash), &f.orders).await;
    assert_eq!(st, 200);
    assert_eq!(v["views"].as_array().unwrap().len(), 3, "{v}");
    assert!(
        v["views"]
            .as_array()
            .unwrap()
            .iter()
            .all(|x| x.as_object().unwrap().len() == 3),
        "{v}"
    );

    // 一次最多 500 行
    for (limit, n) in [(json!(10_000), 500), (json!(0), 1), (Value::Null, 100)] {
        let (st, q) = query(&s, &token, Some(&f.dash), &f.big, json!({ "limit": limit })).await;
        assert_eq!(st, 200, "{q}");
        assert_eq!(q["total"], 520);
        assert_eq!(q["rows"].as_array().unwrap().len(), n, "limit {limit}");
    }
    s.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn refuses_everything_else_with_404() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    let c = http();
    let f = fixture(&s, &c, None).await;
    let token = share(&s, &c, None, &f.parent, json!({ "include_children": true })).await;
    let ok = |st: u16, v: &Value| assert_eq!(st, 200, "{v}");
    let (st, v) = query(&s, &token, Some(&f.dash), &f.orders, json!({})).await;
    ok(st, &v);

    // 库不在分享里（根上的外部库；带子页面分享但自己设了权限的工资库）、作品没声明（客户库）、
    // 库不存在、不是库（项目区页面、作品自己）：都和库不存在一样
    for db in [
        f.outside.as_str(),
        f.salary.as_str(),
        f.customers.as_str(),
        "no-such-db",
        f.parent.as_str(),
        f.dash.as_str(),
    ] {
        let (st, v) = info(&s, &token, Some(&f.dash), db).await;
        assert_gone(st, &v, db);
        let (st, v) = query(&s, &token, Some(&f.dash), db, json!({})).await;
        assert_gone(st, &v, db);
        // 正文不对也先回 404，不透露库在不在
        let (st, v) = query(&s, &token, Some(&f.dash), db, json!({ "limit": "x" })).await;
        assert_gone(st, &v, db);
    }
    // 别的作品没声明订单库
    let (st, v) = query(&s, &token, Some(&f.plain), &f.orders, json!({})).await;
    assert_gone(st, &v, &f.orders);
    // page 不是作品：分享的页面本身、库本身（库在分享里，但读库的得是作品）
    let (st, v) = query(&s, &token, None, &f.orders, json!({})).await;
    assert_gone(st, &v, &f.orders);
    let (st, v) = query(&s, &token, Some(&f.orders), &f.orders, json!({})).await;
    assert_gone(st, &v, &f.orders);
    // 作品不在分享里（根上的作品也声明了订单库）
    let (st, v) = query(&s, &token, Some(&f.root_art), &f.orders, json!({})).await;
    assert_eq!(st, 404, "{v}");
    let (st, v) = info(&s, &token, Some(&f.root_art), &f.orders).await;
    assert_eq!(st, 404, "{v}");
    assert!(!v.to_string().contains("订单"), "{v}");
    // 写不了：没有写的接口
    let r = http()
        .post(format!("{}/{}", base(&s, &token), f.orders))
        .query(&[("page", f.dash.as_str())])
        .json(&json!({ "props": { "名称": "x" } }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 405);
    for m in [
        reqwest::Method::PATCH,
        reqwest::Method::PUT,
        reqwest::Method::DELETE,
    ] {
        let r = http()
            .request(
                m.clone(),
                format!("{}/{}/query", base(&s, &token), f.orders),
            )
            .query(&[("page", f.dash.as_str())])
            .send()
            .await
            .unwrap();
        assert_eq!(r.status().as_u16(), 405, "{m}");
    }
    // 没有这个接口（落到网页上，不是接口的回答），也没写进去
    let r = http()
        .post(format!("{}/{}/rows", base(&s, &token), f.orders))
        .query(&[("page", f.dash.as_str())])
        .json(&json!({ "rows": [{ "props": { "名称": "x" } }] }))
        .send()
        .await
        .unwrap();
    let ct = r
        .headers()
        .get("content-type")
        .map(|v| v.to_str().unwrap().to_string());
    assert!(!ct.unwrap_or_default().starts_with("application/json"));
    let (_, v) = query(&s, &token, Some(&f.dash), &f.orders, json!({})).await;
    assert_eq!(v["total"], 3, "没写进去：{v}");

    // 只分享看板本身：库不跟着公开
    let solo = share(&s, &c, None, &f.dash, json!({})).await;
    let cfg = share_cfg(&s, &solo, None).await;
    assert!(cfg["databases"].is_null(), "{cfg}");
    assert!(
        !cfg["capabilities"]
            .as_array()
            .unwrap()
            .contains(&json!("databases")),
        "{cfg}"
    );
    let (st, v) = query(&s, &solo, None, &f.orders, json!({})).await;
    assert_gone(st, &v, &f.orders);
    let (st, v) = query(&s, &solo, Some(&f.dash), &f.orders, json!({})).await;
    assert_gone(st, &v, &f.orders);
    // 只分享订单库：作品不在分享里
    let db_only = share(&s, &c, None, &f.orders, json!({})).await;
    let (st, v) = query(&s, &db_only, Some(&f.dash), &f.orders, json!({})).await;
    assert_eq!(st, 404, "{v}");
    // 不带子页面分享项目区：作品、库都不在分享里
    let flat_parent = {
        let ws = s.ws_id();
        let (_, p) = json(
            c.post(s.api(&format!("/workspaces/{ws}/pages")))
                .json(&json!({ "title": "另一个区" })),
        )
        .await;
        p["id"].as_str().unwrap().to_string()
    };
    let flat = share(&s, &c, None, &flat_parent, json!({})).await;
    let (st, v) = query(&s, &flat, Some(&f.dash), &f.orders, json!({})).await;
    assert_eq!(st, 404, "{v}");

    // 作品后来不再声明这个库：马上读不到
    let (st, v) = json(
        c.put(s.api(&format!("/artifacts/{}/capabilities", f.dash)))
            .json(&json!({ "capabilities": { "databases": { "ids": [f.big] } } })),
    )
    .await;
    ok(st, &v);
    let (st, v) = query(&s, &token, Some(&f.dash), &f.orders, json!({})).await;
    assert_gone(st, &v, &f.orders);
    let (st, v) = query(&s, &token, Some(&f.dash), &f.big, json!({})).await;
    ok(st, &v);

    // 撤销分享：一律 404
    let (st, _) = json(c.delete(s.api(&format!("/pages/{}/share", f.parent)))).await;
    assert!(st == 200 || st == 204, "{st}");
    let (st, v) = query(&s, &token, Some(&f.dash), &f.big, json!({})).await;
    assert_eq!(st, 404, "{v}");
    let (st, v) = info(&s, &token, Some(&f.dash), &f.big).await;
    assert_eq!(st, 404, "{v}");
    s.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn public_database_reads_are_rate_limited_per_ip() {
    let dir = tempfile::tempdir().unwrap();
    let cfg = oad_server::ServerConfig {
        rate_limit: 40,
        ..Default::default()
    };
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
    // 建东西按 alice 算，访客按 IP 算，互不影响
    let f = fixture(&s, &c, Some("alice")).await;
    let token = share(
        &s,
        &c,
        Some("alice"),
        &f.parent,
        json!({ "include_children": true }),
    )
    .await;
    let mut limited = None;
    for i in 0..41 {
        let r = http()
            .post(format!("{}/{}/query", base(&s, &token), f.orders))
            .query(&[("page", f.dash.as_str())])
            .json(&json!({ "limit": 1 }))
            .send()
            .await
            .unwrap();
        assert_eq!(r.headers()["ratelimit-limit"], "40");
        if r.status().as_u16() == 429 {
            assert!(r.headers().contains_key("retry-after"));
            limited = Some(i);
            break;
        }
        assert_eq!(r.status().as_u16(), 200);
    }
    assert_eq!(limited, Some(40), "第 41 次才限流");
    // 表结构也算在里面
    let (st, _) = info(&s, &token, Some(&f.dash), &f.orders).await;
    assert_eq!(st, 429);
    // 登录的人照常用接口（按人算）
    let (st, _) = json(as_user(c.get(s.api("/me")), "alice")).await;
    assert_eq!(st, 200);
    s.stop().await;
}
