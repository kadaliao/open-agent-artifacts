//! Postgres 存储：表结构升级和几样核心操作。要设 OAD_TEST_POSTGRES_URL 才跑（没设就跳过），
//! 每个测试用自己的 schema，跑完删掉。
use oad_core::model::*;
use oad_core::storage::InstanceLock;
use oad_core::storage::cluster::Election;
use oad_core::storage::pg::Postgres;
use oad_core::{AuthConfig, Core, Error, HubConfig, Storage};
use std::sync::Arc;
use std::time::{Duration, Instant};

fn url() -> Option<String> {
    std::env::var("OAD_TEST_POSTGRES_URL")
        .ok()
        .filter(|v| !v.is_empty())
}

/// 一个临时 schema：drop 时删掉。
struct Schema {
    url: String,
    name: String,
}

impl Schema {
    fn new(url: &str) -> Schema {
        let n: u64 = rand_u64();
        Schema {
            url: url.into(),
            name: format!("oad_core_t_{n:016x}"),
        }
    }

    async fn sql(&self, sql: String) -> Vec<postgres::Row> {
        let url = self.url.clone();
        tokio::task::spawn_blocking(move || {
            let mut c = postgres::Client::connect(&url, postgres::NoTls).unwrap();
            c.query(&sql, &[]).unwrap()
        })
        .await
        .unwrap()
    }

    async fn open(&self) -> Arc<Postgres> {
        Arc::new(
            Postgres::connect_with(&self.url, Some(&self.name), 4)
                .await
                .unwrap(),
        )
    }
}

impl Drop for Schema {
    fn drop(&mut self) {
        let (url, name) = (self.url.clone(), self.name.clone());
        // 不在 tokio 线程上用同步驱动
        std::thread::spawn(move || {
            if let Ok(mut c) = postgres::Client::connect(&url, postgres::NoTls) {
                let _ = c.batch_execute(&format!("DROP SCHEMA IF EXISTS {name} CASCADE"));
            }
        })
        .join()
        .unwrap();
    }
}

fn rand_u64() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u128(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos(),
    );
    h.finish()
}

fn new_page(ws: &str, parent: Option<&str>, title: &str) -> NewPage {
    NewPage {
        workspace_id: ws.into(),
        parent_id: parent.map(str::to_string),
        place: Placement::Last,
        title: title.into(),
        icon: None,
        created_by: None,
        initial_state: vec![1, 2, 3],
        kind: "page".into(),
    }
}

macro_rules! need_pg {
    () => {
        match url() {
            Some(u) => u,
            None => {
                eprintln!("没设 OAD_TEST_POSTGRES_URL，跳过");
                return;
            }
        }
    };
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn migrate_users_pages() {
    let url = need_pg!();
    let sc = Schema::new(&url);
    // 关掉再连一次：表结构不重复建（同一个 schema 只能有一个打开着：单进程锁）
    drop(sc.open().await);
    let s = sc.open().await;
    let v = sc
        .sql(format!(
            "SELECT max(version) FROM {}.oad_migrations",
            sc.name
        ))
        .await;
    assert_eq!(v[0].get::<_, i64>(0), 13);

    // 邮箱不分大小写
    let u = s
        .create_user(NewUser {
            name: "A".into(),
            email: Some("Ann@Example.com".into()),
            password_hash: Some("h".into()),
            external_id: None,
            kind: PrincipalKind::User,
        })
        .await
        .unwrap();
    let (found, hash) = s.user_by_email("ann@example.COM").await.unwrap().unwrap();
    assert_eq!(
        (found.id.as_str(), hash.as_deref()),
        (u.id.as_str(), Some("h"))
    );
    let dup = s
        .create_user(NewUser {
            name: "B".into(),
            email: Some("ANN@example.com".into()),
            password_hash: None,
            external_id: None,
            kind: PrincipalKind::User,
        })
        .await;
    assert!(matches!(dup, Err(Error::Conflict(_))), "{dup:?}");
    assert_eq!(s.count_users().await.unwrap(), 1);

    // 页面树：位置按字节排序，移动、删除、恢复
    let ws = s.create_workspace("w").await.unwrap();
    s.set_member(&ws.id, &u.id, Role::Owner).await.unwrap();
    assert_eq!(
        s.member_role(&ws.id, &u.id).await.unwrap(),
        Some(Role::Owner)
    );
    let a = s.create_page(new_page(&ws.id, None, "a")).await.unwrap();
    let b = s.create_page(new_page(&ws.id, None, "b")).await.unwrap();
    let c = s
        .create_page(new_page(&ws.id, Some(&a.id), "c"))
        .await
        .unwrap();
    let pages = s.pages(&ws.id).await.unwrap();
    assert_eq!(pages.len(), 3);
    assert!(pages[0].parent_id.is_none() && pages[1].parent_id.is_none());
    assert_eq!(
        (pages[0].title.as_str(), pages[1].title.as_str()),
        ("a", "b")
    );
    let moved = s.move_page(&b.id, None, Placement::First).await.unwrap();
    assert!(moved.position < a.position);
    assert!(
        s.move_page(&a.id, Some(c.id.clone()), Placement::Last)
            .await
            .is_err(),
        "不能移到自己的子页下面"
    );
    let gone = s.delete_page(&a.id).await.unwrap();
    assert_eq!(gone.len(), 2);
    assert_eq!(s.trash(&ws.id).await.unwrap().len(), 1);
    assert_eq!(s.ancestors(&c.id).await.unwrap(), vec![a.id.clone()]);
    let back = s.restore_page(&a.id).await.unwrap();
    assert_eq!(back.len(), 2);

    // 正文：快照 + 增量，压缩
    s.append_update(&c.id, vec![9, 9]).await.unwrap();
    s.append_update(&c.id, vec![8]).await.unwrap();
    let log = s.load_doc(&c.id).await.unwrap();
    assert_eq!(log.snapshot, Some(vec![1, 2, 3]));
    assert_eq!(log.updates, vec![vec![9, 9], vec![8]]);
    s.compact(&c.id, vec![7]).await.unwrap();
    let log = s.load_doc(&c.id).await.unwrap();
    assert_eq!((log.snapshot, log.updates.len()), (Some(vec![7]), 0));

    // 分享：布尔列
    let sh = s.put_share(&c.id, true, false, &u.id).await.unwrap();
    assert!(sh.include_children && !sh.indexable);
    let sh2 = s.put_share(&c.id, false, true, &u.id).await.unwrap();
    assert_eq!(sh2.token, sh.token);
    assert!(!sh2.include_children && sh2.indexable);

    // 彻底删除
    s.delete_page(&a.id).await.unwrap();
    let (ids, _) = s.purge_page(&a.id).await.unwrap();
    assert_eq!(ids.len(), 2);
    assert!(s.page(&c.id).await.unwrap().is_none());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_writes_and_notes() {
    let url = need_pg!();
    let sc = Schema::new(&url);
    let s = sc.open().await;
    let ws = s.create_workspace("w").await.unwrap();
    // 同一个父页面下同时建：写事务排队，位置不会撞
    let mut hs = Vec::new();
    for i in 0..24 {
        let (s, ws) = (s.clone(), ws.id.clone());
        hs.push(tokio::spawn(async move {
            s.create_page(new_page(&ws, None, &format!("p{i}")))
                .await
                .unwrap()
        }));
    }
    for h in hs {
        h.await.unwrap();
    }
    let pages = s.pages(&ws.id).await.unwrap();
    let mut pos: Vec<_> = pages.iter().map(|p| p.position.clone()).collect();
    pos.dedup();
    assert_eq!(pos.len(), 24);

    // Agent 和通知：自增编号、游标
    let ag = s
        .create_agent(NewAgent {
            workspace_id: ws.id.clone(),
            name: "bot".into(),
            about: String::new(),
            scope: Scope::Write,
            webhook: None,
            webhook_secret: "x".into(),
            created_by: None,
            token_hash: "t".into(),
        })
        .await
        .unwrap();
    assert_eq!(s.agent_by_token("t").await.unwrap().unwrap().id, ag.id);
    let rows: Vec<NewNotification> = (0..3)
        .map(|i| NewNotification {
            workspace_id: ws.id.clone(),
            owner_id: ag.id.clone(),
            kind: "mention".into(),
            data: serde_json::json!({ "i": i }),
            next_attempt_at: None,
        })
        .collect();
    let added = s.add_agent_notifications(rows).await.unwrap();
    assert!(added[0].id < added[1].id && added[1].id < added[2].id);
    let scope = NoteScope::Agent(ag.id.clone());
    assert_eq!(
        s.agent_notifications(scope.clone(), None, 10)
            .await
            .unwrap()
            .len(),
        3
    );
    let after = s
        .agent_notifications(scope.clone(), Some(added[0].id), 10)
        .await
        .unwrap();
    assert_eq!(after.len(), 2);
    assert_eq!(after[0].data["i"], 1);
    assert_eq!(
        s.ack_agent_notifications(scope.clone(), vec![], Some(added[1].id), 1)
            .await
            .unwrap(),
        2
    );
    assert_eq!(s.agent_stats(&ws.id).await.unwrap()[0].1, 1);
    assert_eq!(s.next_webhook_at().await.unwrap(), None);
    let dup = s
        .create_agent(NewAgent {
            workspace_id: ws.id.clone(),
            name: "bot".into(),
            about: String::new(),
            scope: Scope::Read,
            webhook: None,
            webhook_secret: "x".into(),
            created_by: None,
            token_hash: "t2".into(),
        })
        .await;
    assert!(matches!(dup, Err(Error::Conflict(_))));
    // 出错的写事务整个回滚：users 里没有多出一行
    assert_eq!(s.members(&ws.id).await.unwrap().len(), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn databases() {
    let url = need_pg!();
    let sc = Schema::new(&url);
    let s = sc.open().await;
    let ws = s.create_workspace("w").await.unwrap();
    let mut np = new_page(&ws.id, None, "db");
    np.kind = "database".into();
    let db = s
        .create_database(
            np,
            serde_json::json!({ "props": [{ "key": "t", "type": "title" }] }),
            serde_json::json!([]),
        )
        .await
        .unwrap();
    let row = |t: &str| NewRow {
        props: serde_json::Map::from_iter([("t".to_string(), serde_json::Value::from(t))]),
        after: None,
        title: t.into(),
        initial_state: vec![],
    };
    let (ids, seq) = s
        .add_db_rows(&db.id, vec![row("r1"), row("r2"), row("r3")], "me")
        .await
        .unwrap();
    assert_eq!(seq, 1);
    let mut set = serde_json::Map::new();
    set.insert("t".into(), "新标题".into());
    set.insert("n".into(), 5.into());
    let (seq2, ch) = s
        .patch_db_rows(
            &db.id,
            "t",
            vec![CellOp {
                row_id: ids[1].clone(),
                set,
                after: Some(None),
            }],
            "me",
        )
        .await
        .unwrap();
    assert_eq!(seq2, 2);
    assert_eq!(ch.len(), 3, "{ch:?}");
    assert_eq!(s.page(&ids[1]).await.unwrap().unwrap().title, "新标题");
    let (cur, rows, deleted) = s.db_rows(&db.id, None).await.unwrap();
    assert_eq!(cur, 2);
    assert_eq!(rows[0].id, ids[1], "挪到了最前面");
    assert!(deleted.is_empty());
    let (_, changed, _) = s.db_rows(&db.id, Some(1)).await.unwrap();
    assert_eq!(changed.len(), 1);
    let ops = s.db_ops(&db.id, None, None, 50, None).await.unwrap();
    assert_eq!(ops.len(), 6);
    let undo = s.undo_db_ops(&db.id, 2, "t", "me").await.unwrap();
    assert_eq!(undo.seq, 3);
    assert_eq!(undo.titles, vec![(ids[1].clone(), "r2".to_string())]);
    let (seq4, gone) = s
        .delete_db_rows(&db.id, vec![ids[0].clone()], "me")
        .await
        .unwrap();
    assert_eq!(
        gone.iter().map(|p| p.id.clone()).collect::<Vec<_>>(),
        vec![ids[0].clone()]
    );
    let (_, _, deleted) = s.db_rows(&db.id, Some(seq4 - 1)).await.unwrap();
    assert_eq!(deleted, vec![ids[0].clone()]);
    let v = s
        .add_version(
            &db.id,
            NewVersion {
                snapshot: vec![1, 0, 255],
                state_vector: vec![0],
                label: Some("手动".into()),
                kind: "manual".into(),
                authors: vec![],
                created_by: None,
            },
        )
        .await
        .unwrap();
    let (meta, snap) = s.version(&db.id, v).await.unwrap().unwrap();
    assert_eq!(
        (meta.label.as_deref(), snap),
        (Some("手动"), vec![1, 0, 255])
    );
    assert_eq!(s.versions(&db.id, 10, None).await.unwrap().len(), 1);
    assert!(s.versions(&db.id, 10, Some(v)).await.unwrap().is_empty());
}

/// sslmode=require：服务器不支持 TLS 时报错（不悄悄退回不加密）。
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn require_tls_is_enforced() {
    let Ok(url) = std::env::var("OAD_TEST_POSTGRES_URL") else {
        return;
    };
    let sep = if url.contains('?') { '&' } else { '?' };
    let r = oad_core::storage::pg::Postgres::connect(&format!("{url}{sep}sslmode=require")).await;
    assert!(r.is_err(), "测试用的库没开 TLS，应该连不上");
}

fn blob(hash: &str, size: i64) -> BlobInfo {
    BlobInfo {
        hash: hash.into(),
        size,
        mime: "text/html; charset=utf-8".into(),
        width: None,
        height: None,
        blurhash: None,
        duration_ms: None,
    }
}

fn art_version(files: &[(&str, &str)], by: &str) -> NewArtifactVersion {
    NewArtifactVersion {
        files: files
            .iter()
            .map(|(p, h)| ArtifactFile {
                path: (*p).into(),
                size: 10,
                mime: "text/html; charset=utf-8".into(),
                hash: (*h).into(),
            })
            .collect(),
        blobs: files.iter().map(|(_, h)| blob(h, 10)).collect(),
        label: None,
        created_by: Some(by.into()),
        capabilities: None,
        ..Default::default()
    }
}

fn put(key: &str, value: &str, if_rev: Option<i64>, max_keys: i64) -> StateWrite {
    StateWrite {
        key: key.into(),
        value: value.into(),
        if_rev,
        by: None,
        owner: None,
        max_keys,
        max_bytes: 1 << 20,
    }
}

/// 作品：版本、冲突、能力、共享状态（修订号、上限、前缀）、彻底删除时 blob 的引用计数。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn artifacts() {
    let url = need_pg!();
    let sc = Schema::new(&url);
    let s = sc.open().await;
    let u = s
        .create_user(NewUser {
            name: "A".into(),
            email: None,
            password_hash: None,
            external_id: None,
            kind: PrincipalKind::User,
        })
        .await
        .unwrap();
    let ws = s.create_workspace("w").await.unwrap();
    let mut np = new_page(&ws.id, None, "作品");
    np.kind = "artifact".into();
    let (page, row, v1) = s
        .create_artifact(np, art_version(&[("index.html", "h1")], &u.id))
        .await
        .unwrap();
    assert_eq!(
        (page.kind.as_str(), row.live_version, v1.seq),
        ("artifact", 1, 1)
    );
    assert_eq!(row.capabilities, serde_json::json!({}));

    // 新版本：base 对得上才写
    let (row, v2) = s
        .add_artifact_version(
            &page.id,
            Some(1),
            art_version(&[("index.html", "h2"), ("a.js", "h3")], &u.id),
        )
        .await
        .unwrap();
    assert_eq!((row.live_version, v2.seq, v2.files.len()), (2, 2, 2));
    let err = s
        .add_artifact_version(
            &page.id,
            Some(1),
            art_version(&[("index.html", "h4")], &u.id),
        )
        .await
        .unwrap_err();
    assert_eq!(err.code(), "version_conflict");
    let vs = s.artifact_versions(&page.id).await.unwrap();
    assert_eq!(vs.iter().map(|v| v.seq).collect::<Vec<_>>(), vec![2, 1]);
    assert_eq!(
        s.artifact_version(&page.id, 1)
            .await
            .unwrap()
            .unwrap()
            .files[0]
            .hash,
        "h1"
    );
    let row = s
        .set_artifact_capabilities(&page.id, r#"{"state":{}}"#)
        .await
        .unwrap();
    assert_eq!(row.capabilities, serde_json::json!({ "state": {} }));

    // 共享状态
    let k = |o: StateOutcome| match o {
        StateOutcome::Done(r) => (true, r),
        StateOutcome::Conflict(r) => (false, r),
        StateOutcome::NotOwner(r) => panic!("没给 owner 却是 NotOwner：{r:?}"),
    };
    let (ok, r) = k(s
        .state_put(&page.id, put("votes/a", "1", Some(0), 3))
        .await
        .unwrap());
    assert!(ok && r.unwrap().rev == 1);
    let (ok, cur) = k(s
        .state_put(&page.id, put("votes/a", "2", Some(0), 3))
        .await
        .unwrap());
    assert!(!ok && cur.unwrap().value == "1");
    let (ok, r) = k(s
        .state_put(&page.id, put("votes/a", "2", Some(1), 3))
        .await
        .unwrap());
    assert!(ok && r.unwrap().rev == 2);
    s.state_put(&page.id, put("votes/b", "3", None, 3))
        .await
        .unwrap();
    s.state_put(&page.id, put("other", "4", None, 3))
        .await
        .unwrap();
    let err = s
        .state_put(&page.id, put("more", "5", None, 3))
        .await
        .unwrap_err();
    assert_eq!(err.code(), "too_large");
    let list = s.state_list(&page.id, "votes/").await.unwrap();
    assert_eq!(
        list.iter().map(|r| r.key.as_str()).collect::<Vec<_>>(),
        vec!["votes/a", "votes/b"]
    );
    assert_eq!(s.state_list(&page.id, "").await.unwrap().len(), 3);
    let (ok, _) = k(s
        .state_delete(&page.id, "votes/b", Some(9), None)
        .await
        .unwrap());
    assert!(!ok);
    let (ok, gone) = k(s
        .state_delete(&page.id, "votes/b", Some(1), None)
        .await
        .unwrap());
    assert!(ok && gone.is_some());
    assert!(s.state_get(&page.id, "votes/b").await.unwrap().is_none());
    // 删掉一个之后又能写新键
    s.state_put(&page.id, put("more", "5", None, 3))
        .await
        .unwrap();
    // 建的人：新建时记下，改的时候不变；给了 owner 时别人建的键不能改、删，自己的可以
    let by = |w: StateWrite, who: &str, owner: Option<&str>| StateWrite {
        by: Some(who.into()),
        owner: owner.map(str::to_string),
        ..w
    };
    s.state_delete(&page.id, "other", None, None).await.unwrap();
    let w = by(put("votes/u", "1", None, 3), "u1", Some("u1"));
    let (ok, r) = k(s.state_put(&page.id, w).await.unwrap());
    let r = r.unwrap();
    assert!(ok && r.created_by.as_deref() == Some("u1") && r.updated_by.as_deref() == Some("u1"));
    let w = by(put("votes/u", "2", None, 3), "u2", Some("u2"));
    match s.state_put(&page.id, w).await.unwrap() {
        StateOutcome::NotOwner(cur) => assert_eq!(cur.value, "1"),
        o => panic!("{o:?}"),
    }
    // owner 先于 if_rev 检查
    let w = by(put("votes/u", "2", Some(7), 3), "u2", Some("u2"));
    assert!(matches!(
        s.state_put(&page.id, w).await.unwrap(),
        StateOutcome::NotOwner(_)
    ));
    assert!(matches!(
        s.state_delete(&page.id, "votes/u", None, Some("u2"))
            .await
            .unwrap(),
        StateOutcome::NotOwner(_)
    ));
    let w = by(put("votes/u", "3", None, 3), "u2", None);
    let (ok, r) = k(s.state_put(&page.id, w).await.unwrap());
    let r = r.unwrap();
    assert!(ok && r.created_by.as_deref() == Some("u1") && r.updated_by.as_deref() == Some("u2"));
    let got = s.state_get(&page.id, "votes/u").await.unwrap().unwrap();
    assert_eq!(
        (got.created_by.as_deref(), got.updated_by.as_deref()),
        (Some("u1"), Some("u2"))
    );
    let (ok, _) = k(s
        .state_delete(&page.id, "votes/u", None, Some("u1"))
        .await
        .unwrap());
    assert!(ok);
    // 删掉以后别人可以重新建，成了新的主人
    let w = by(put("votes/u", "4", Some(0), 3), "u2", Some("u2"));
    let (ok, r) = k(s.state_put(&page.id, w).await.unwrap());
    assert!(ok && r.unwrap().created_by.as_deref() == Some("u2"));

    // 另一个作品也用 h2；普通文件用 h1
    let mut np = new_page(&ws.id, None, "另一个");
    np.kind = "artifact".into();
    let (other, _, _) = s
        .create_artifact(np, art_version(&[("index.html", "h2")], &u.id))
        .await
        .unwrap();
    s.create_file(FileRow {
        id: "f1".into(),
        workspace_id: ws.id.clone(),
        name: "x.html".into(),
        created_by: None,
        created_at: 0,
        blob: blob("h1", 10),
        home_id: None,
    })
    .await
    .unwrap();
    let doc = s.create_page(new_page(&ws.id, None, "页")).await.unwrap();
    s.add_file_refs(&doc.id, vec!["f1".into()]).await.unwrap();

    // 彻底删除：h3 没人用了，删；h2 另一个作品在用、h1 文件在用，留着
    s.delete_page(&page.id).await.unwrap();
    let (_, blobs) = s.purge_page(&page.id).await.unwrap();
    assert_eq!(blobs, vec!["h3".to_string()]);
    assert!(s.artifact(&page.id).await.unwrap().is_none());
    assert!(s.state_list(&page.id, "").await.unwrap().is_empty());
    assert!(s.blob("h2").await.unwrap().is_some());
    s.delete_page(&other.id).await.unwrap();
    let (_, blobs) = s.purge_page(&other.id).await.unwrap();
    assert_eq!(blobs, vec!["h2".to_string()]);
}

fn rec(collection: &str, id: &str, data: &str, if_rev: Option<i64>, by: &str) -> RecordWrite {
    RecordWrite {
        collection: collection.into(),
        id: id.into(),
        data: data.into(),
        if_rev,
        by: Some(by.into()),
        limits: RecordLimits {
            max_rows: 3,
            max_bytes: 200,
            max_collections: 2,
        },
    }
}

/// 作品的 db：修订号、冲突、计数（行数、字节数、集合数）、按时间翻页、按建的人筛、删除。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn artifact_rows() {
    let url = need_pg!();
    let sc = Schema::new(&url);
    let s = sc.open().await;
    let ws = s.create_workspace("w").await.unwrap();
    let mut np = new_page(&ws.id, None, "报名表");
    np.kind = "artifact".into();
    let (page, _, _) = s
        .create_artifact(np, art_version(&[("index.html", "h1")], "u1"))
        .await
        .unwrap();
    let id = page.id.as_str();
    let done = |o: RecordOutcome| match o {
        RecordOutcome::Done(r) => r.unwrap(),
        RecordOutcome::Conflict(_) => panic!("不该冲突"),
    };
    let a = done(
        s.put_artifact_record(id, rec("signups", "a", r#"{"n":1}"#, Some(0), "u1"))
            .await
            .unwrap(),
    );
    assert_eq!((a.rev, a.created_by.as_deref()), (1, Some("u1")));
    // 已经有了：冲突，带现在的
    match s
        .put_artifact_record(id, rec("signups", "a", r#"{"n":9}"#, Some(0), "u2"))
        .await
        .unwrap()
    {
        RecordOutcome::Conflict(Some(cur)) => assert_eq!(cur.data, r#"{"n":1}"#),
        o => panic!("{o:?}"),
    }
    // 别人改：rev +1，建的人不变
    let a2 = done(
        s.put_artifact_record(id, rec("signups", "a", r#"{"n":2}"#, Some(1), "u2"))
            .await
            .unwrap(),
    );
    assert_eq!(
        (a2.rev, a2.created_by.as_deref(), a2.updated_by.as_deref()),
        (2, Some("u1"), Some("u2"))
    );
    done(
        s.put_artifact_record(id, rec("signups", "b", r#"{"n":3}"#, None, "u2"))
            .await
            .unwrap(),
    );
    done(
        s.put_artifact_record(id, rec("config", "c", r#"{}"#, None, "u1"))
            .await
            .unwrap(),
    );
    // 第三个集合、第四行：409 limit_reached
    let e = s
        .put_artifact_record(id, rec("third", "x", r#"{}"#, None, "u1"))
        .await
        .unwrap_err();
    assert_eq!(e.code(), "limit_reached");
    let e = s
        .put_artifact_record(id, rec("signups", "d", r#"{}"#, None, "u1"))
        .await
        .unwrap_err();
    assert_eq!(e.code(), "limit_reached");
    // 合计字节数：413 too_large
    let big = format!(r#"{{"s":"{}"}}"#, "x".repeat(200));
    let e = s
        .put_artifact_record(id, rec("signups", "a", &big, None, "u1"))
        .await
        .unwrap_err();
    assert_eq!(e.code(), "too_large");

    // 按建的先后、翻页、只看某人建的
    let scan = |by: Option<&str>, desc: bool, after: Option<(i64, String)>| RecordScan {
        collection: "signups".into(),
        by: by.map(Into::into),
        by_updated: false,
        desc,
        after,
        limit: 1,
    };
    let ids = |rows: &[RecordRow]| rows.iter().map(|r| r.id.clone()).collect::<Vec<_>>();
    let p1 = s
        .artifact_records(id, scan(None, false, None))
        .await
        .unwrap();
    assert_eq!(ids(&p1), ["a"]);
    let p2 = s
        .artifact_records(
            id,
            scan(None, false, Some((p1[0].created_at, p1[0].id.clone()))),
        )
        .await
        .unwrap();
    assert_eq!(ids(&p2), ["b"]);
    let mine = s
        .artifact_records(
            id,
            RecordScan {
                limit: 10,
                ..scan(Some("u2"), false, None)
            },
        )
        .await
        .unwrap();
    assert_eq!(ids(&mine), ["b"]);
    let desc = s
        .artifact_records(
            id,
            RecordScan {
                limit: 10,
                ..scan(None, true, None)
            },
        )
        .await
        .unwrap();
    assert_eq!(desc.len(), 2);
    assert!(desc[0].created_at >= desc[1].created_at);

    // 删：rev 对不上不删；删了计数让出来
    match s
        .delete_artifact_record(id, "signups", "b", Some(5))
        .await
        .unwrap()
    {
        RecordOutcome::Conflict(Some(cur)) => assert_eq!(cur.rev, 1),
        o => panic!("{o:?}"),
    }
    let gone = done(
        s.delete_artifact_record(id, "signups", "b", None)
            .await
            .unwrap(),
    );
    assert_eq!(gone.id, "b");
    assert!(
        s.artifact_record(id, "signups", "b")
            .await
            .unwrap()
            .is_none()
    );
    done(
        s.put_artifact_record(id, rec("signups", "d", r#"{}"#, None, "u1"))
            .await
            .unwrap(),
    );
    // 作品彻底删掉时行跟着没了
    s.delete_page(id).await.unwrap();
    s.purge_page(id).await.unwrap();
    assert!(
        s.artifact_record(id, "signups", "a")
            .await
            .unwrap()
            .is_none()
    );
}

/// 单进程锁（Postgres；SQLite 的在 instance_lock.rs）：同一个 schema 第二个连不上（等一会儿后报错，说清楚库和 schema，
/// 不带地址和密码）；两个 int4 的键和写事务的一个 bigint 的键不在一个空间里；别的 schema 不受影响；一次性命令（`Shared`）
/// 不等；关掉以后马上能再连；拿着锁的连接断了就不再写，读照常。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn instance_lock() {
    let url = need_pg!();
    let sc = Schema::new(&url);
    let name = sc.name.clone();
    let short = InstanceLock::Wait(Duration::from_millis(600));
    let connect = |lock| {
        let (url, name) = (url.clone(), name.clone());
        async move { Postgres::connect_full(&url, Some(&name), 4, lock).await }
    };
    let s = connect(short).await.unwrap();

    // 第二个：重试一会儿（这里 0.6 秒，服务器默认 30 秒）还拿不到，报错
    let t = Instant::now();
    let e = connect(short)
        .await
        .err()
        .expect("同一个 schema 第二个应该连不上");
    assert!(
        t.elapsed() >= Duration::from_millis(600),
        "{:?}",
        t.elapsed()
    );
    assert!(
        matches!(
            &e,
            Error::Coded {
                code: "instance_locked",
                ..
            }
        ),
        "{e:?}"
    );
    let db: String = sc.sql("SELECT current_database()::text".into()).await[0].get(0);
    let msg = e.to_string();
    assert!(
        msg.contains("另一个服务器进程正在用这个数据库")
            && msg.contains(&format!("库 {db}，schema {name}"))
            && msg.contains("一个数据库只支持一个服务器进程"),
        "{msg}"
    );
    assert!(
        !msg.contains("postgres://") && !msg.contains('@'),
        "不带地址：{msg}"
    );
    let en = oad_core::i18n::translate(&[oad_core::i18n::CORE], oad_core::i18n::Lang::En, &msg);
    assert_eq!(
        en,
        format!(
            "Another server process is already using this database (database {db}, schema {name}). Only one server process per database is supported: stop the other process first"
        )
    );

    // 键的空间：拿着单进程锁时，别的连接拿得到写事务那把（一个 bigint：hashtext(schema)），拿不到同样两个 int4 的
    let r = sc
        .sql(format!(
            "SELECT pg_try_advisory_lock(hashtext('{name}')::bigint), \
             pg_try_advisory_lock(hashtext('oad-instance'), hashtext('{name}'))"
        ))
        .await;
    assert_eq!(
        (r[0].get::<_, bool>(0), r[0].get::<_, bool>(1)),
        (true, false)
    );
    // 拿着锁时照常写（每个写事务都拿那把 bigint 的）
    let ws = s.create_workspace("w").await.unwrap();

    // 别的 schema 不受影响
    let other = Schema::new(&url);
    let t = Instant::now();
    let s2 = Postgres::connect_full(&url, Some(&other.name), 4, short)
        .await
        .unwrap();
    assert!(t.elapsed() < Duration::from_secs(3), "{:?}", t.elapsed());
    s2.create_workspace("w2").await.unwrap();

    // Shared：被占着不等，照样打开，读写服务器每次都从库里取的数据
    let t = Instant::now();
    let cli = connect(InstanceLock::Shared).await.unwrap();
    assert!(t.elapsed() < Duration::from_secs(3), "{:?}", t.elapsed());
    let u = cli.create_user(new_user("c")).await.unwrap();
    cli.set_member(&ws.id, &u.id, Role::Editor).await.unwrap();
    assert_eq!(s.members(&ws.id).await.unwrap().len(), 1);
    drop(cli);

    // 关掉以后马上能再连（drop 时等锁放掉）
    drop(s);
    let s = connect(short).await.unwrap();

    // 拿着锁的连接断了：几秒内发现，不再写（报 instance_lock_lost），读照常
    sc.sql(format!(
        "SELECT pg_terminate_backend(pid)::text FROM pg_locks WHERE locktype = 'advisory' AND objsubid = 2 \
         AND classid = (hashtext('oad-instance')::bigint & 4294967295)::oid \
         AND objid = (hashtext('{name}')::bigint & 4294967295)::oid"
    ))
    .await;
    let end = Instant::now() + Duration::from_secs(20);
    while !s.instance_lock_lost() {
        assert!(Instant::now() < end, "20 秒内没发现锁丢了");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let e = s.create_workspace("x").await.expect_err("锁丢了不该再写");
    assert!(
        matches!(
            &e,
            Error::Coded {
                code: "instance_lock_lost",
                ..
            }
        ),
        "{e:?}"
    );
    assert!(e.to_string().contains(&format!("schema {name}")), "{e}");
    assert_eq!(s.workspaces().await.unwrap().len(), 1, "读照常");
    // 锁已经不在了：别的进程能拿到（这个进程不会再写）
    let s3 = connect(short).await.unwrap();
    drop(s3);
    drop(s);
    drop(s2);
}

/// 集群选主：同一时刻只有一个主节点，另一个看得到它的地址；放掉以后另一个接替、任期加一。上一任的写入（增量、压缩）
/// 都被拒绝，`Core` 把改动当没发生过：写的人收到错误，连着的断开，库里还是接替的节点写的。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn cluster_fences_the_old_leader() {
    let url = need_pg!();
    let sc = Schema::new(&url);
    sc.sql(format!("CREATE SCHEMA {}", sc.name)).await;
    let sep = if url.contains('?') { '&' } else { '?' };
    let url = format!("{url}{sep}options=-c%20search_path%3D{}", sc.name);
    let wait = Duration::from_secs(20);
    let a = Election::start(&url, "a:1").unwrap();
    let mut va = a.watch();
    let v = tokio::time::timeout(wait, va.wait_for(|v| v.mine))
        .await
        .unwrap()
        .unwrap()
        .clone();
    let term = v.leader.unwrap().term;
    let b = Election::start(&url, "b:1").unwrap();
    let mut vb = b.watch();
    let v = tokio::time::timeout(wait, vb.wait_for(|v| v.leader.is_some()))
        .await
        .unwrap()
        .unwrap()
        .clone();
    assert!(!v.mine && v.leader.unwrap().addr == "a:1");
    assert!(a.fence().is_some() && b.fence().is_none());

    let connect = |fence| {
        let url = url.clone();
        async move {
            let lock = InstanceLock::default();
            Arc::new(
                Postgres::connect_fenced(&url, None, 4, lock, fence)
                    .await
                    .unwrap(),
            )
        }
    };
    let old = connect(a.fence()).await;
    let hub = HubConfig {
        durable: true,
        ..HubConfig::default()
    };
    let core = Core::open(old.clone(), AuthConfig::None, hub)
        .await
        .unwrap();
    let headers = http::HeaderMap::new();
    let who = core
        .auth
        .authenticate(&oad_core::AuthRequest {
            headers: &headers,
            query_token: None,
        })
        .await
        .unwrap()
        .unwrap();
    let ws = core.default_workspace.id.clone();
    let page = core
        .create_page(&ws, &who, None, None, Some("p".into()), None)
        .await
        .unwrap()
        .id;
    let md = |s: &str| oad_markdown::parse(s).content;
    core.insert_blocks(&page, None, &who, md("上一任写的"))
        .await
        .unwrap();
    let mut conn = core.hub.join(&page, false, who.clone()).await.unwrap();

    // a 的锁没了（像它卡住了一样，它自己还不知道）：b 接替
    sc.sql(format!(
        "SELECT pg_terminate_backend(pid)::text FROM pg_locks WHERE locktype = 'advisory' AND objsubid = 2 \
         AND classid = (hashtext('oad-cluster')::bigint & 4294967295)::oid \
         AND objid = (hashtext('{}')::bigint & 4294967295)::oid",
        sc.name
    ))
    .await;
    let v = tokio::time::timeout(wait, vb.wait_for(|v| v.mine))
        .await
        .unwrap()
        .unwrap()
        .clone();
    assert_eq!(v.leader.unwrap().term, term + 1);
    let log = old.load_doc(&page).await.unwrap();
    let e = core
        .insert_blocks(&page, None, &who, md("迟到的"))
        .await
        .unwrap_err();
    assert_eq!(e.code(), "not_saved", "{e}");
    let closed = async { while conn.rx.recv().await.is_some() {} };
    tokio::time::timeout(wait, closed)
        .await
        .expect("连接要断开");
    for e in [
        old.append_update(&page, vec![1]).await.unwrap_err(),
        old.compact(&page, vec![1]).await.unwrap_err(),
    ] {
        assert_eq!(e.code(), "instance_lock_lost", "{e}");
    }
    assert!(old.instance_lock_lost());
    tokio::time::timeout(wait, a.lost()).await.unwrap();
    let after = old.load_doc(&page).await.unwrap();
    assert_eq!((after.snapshot, after.updates), (log.snapshot, log.updates));
    drop(conn);
    core.shutdown().await;
    drop((core, old, a));

    // 接替的：读到上一任确认过的，照常写
    let new = connect(b.fence()).await;
    let core = Core::open(new, AuthConfig::None, HubConfig::default())
        .await
        .unwrap();
    core.insert_blocks(&page, None, &who, md("这一任写的"))
        .await
        .unwrap();
    let t = core.content(&page, &who).await.unwrap().0.plain_text();
    assert!(
        t.contains("上一任写的") && t.contains("这一任写的") && !t.contains("迟到的"),
        "{t}"
    );
    core.shutdown().await;
}

fn new_user(name: &str) -> NewUser {
    NewUser {
        name: name.into(),
        email: Some(format!("{name}@example.com")),
        password_hash: None,
        external_id: None,
        kind: PrincipalKind::User,
    }
}
