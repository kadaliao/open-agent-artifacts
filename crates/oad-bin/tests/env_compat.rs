//! 环境变量改名的兼容（docs/m6-contract.md §2）：起真的二进制，配置只用旧名字 `OAD_*`、只用新名字 `OAA_*`、
//! 两个都设且值不同（用新的，警告里只有名字没有值），三种都要能登录、读到对的数据目录。
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

const BIN: &str = env!("CARGO_BIN_EXE_open-agent-artifacts");
const EMAIL: &str = "admin@example.com";

fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

/// 很小的 HTTP 客户端（不想为测试多拉依赖）：返回状态码和正文。
fn http(port: u16, method: &str, path: &str, body: &str) -> Option<(u16, String)> {
    let mut s = TcpStream::connect(("127.0.0.1", port)).ok()?;
    s.set_read_timeout(Some(Duration::from_secs(10))).ok()?;
    write!(
        s,
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\n\
         Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
    .ok()?;
    let mut out = String::new();
    s.read_to_string(&mut out).ok()?;
    let code = out.split(' ').nth(1)?.parse().ok()?;
    let body = out.split_once("\r\n\r\n").map(|(_, b)| b.to_string())?;
    Some((code, body))
}

struct Server {
    child: Child,
    port: u16,
}

impl Server {
    /// 起服务器：只带给的这些环境变量（不让跑测试的环境里的 OAA_* / OAD_* 串进来），等它能接请求。
    fn start(vars: &[(&str, String)]) -> Server {
        let port = vars
            .iter()
            .find(|(k, _)| k.ends_with("_PORT"))
            .map(|(_, v)| v.parse().unwrap())
            .unwrap();
        let child = Command::new(BIN)
            .arg("serve")
            .env_clear()
            .envs(vars.iter().map(|(k, v)| (*k, v.as_str())))
            .env("RUST_LOG", "warn")
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let mut s = Server { child, port };
        let t = Instant::now();
        while http(port, "GET", "/api/v1/auth/config", "").is_none() {
            if let Ok(Some(st)) = s.child.try_wait() {
                panic!("服务器退出了：{st}");
            }
            assert!(t.elapsed() < Duration::from_secs(30), "30 秒没起来");
            std::thread::sleep(Duration::from_millis(100));
        }
        s
    }

    fn login(&self, password: &str) -> u16 {
        let body = format!(r#"{{"email":"{EMAIL}","password":"{password}"}}"#);
        http(self.port, "POST", "/api/v1/auth/login", &body)
            .unwrap()
            .0
    }

    /// 停掉，返回它打的日志（stdout + stderr）。
    fn stop(self) -> String {
        let mut child = self.child;
        let _ = child.kill();
        let out = child.wait_with_output().unwrap();
        String::from_utf8_lossy(&out.stdout).to_string() + &String::from_utf8_lossy(&out.stderr)
    }
}

fn tmp(name: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("oad-env-compat-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    d
}

fn has_db(dir: &Path) -> bool {
    dir.join("oad.db").exists()
}

/// 嵌入用的入口（Node、Python 绑定走的 `Env::with`）：新旧名字、各种写法都认；旧名字让着别的写法
#[test]
fn embedded_names() {
    use oad_bin::Env;
    let kv = |v: &[(&str, &str)]| {
        let mut e = Env::with(v.iter().map(|(k, v)| (k.to_string(), v.to_string())));
        e.process_env = false;
        e
    };
    // 只给旧名字：照常用
    assert_eq!(
        kv(&[("OAD_DATA_DIR", "/old")])
            .get("OAA_DATA_DIR")
            .as_deref(),
        Some("/old")
    );
    // 只给新名字
    assert_eq!(
        kv(&[("OAA_DATA_DIR", "/new")]).get("DATA_DIR").as_deref(),
        Some("/new")
    );
    // 两个都给、值不一样：用新的，不管先后
    for v in [
        [("OAD_DATA_DIR", "/old"), ("OAA_DATA_DIR", "/new")],
        [("OAA_DATA_DIR", "/new"), ("OAD_DATA_DIR", "/old")],
        [("OAD_DATA_DIR", "/old"), ("dataDir", "/new")],
        [("data_dir", "/new"), ("OAD_DATA_DIR", "/old")],
    ] {
        assert_eq!(kv(&v).get("dataDir").as_deref(), Some("/new"), "{v:?}");
    }
    // 都不是旧名字：后给的算
    assert_eq!(
        kv(&[("port", "0"), ("PORT", "9")])
            .get("OAA_PORT")
            .as_deref(),
        Some("9")
    );
}

#[test]
fn only_old_names() {
    let dir = tmp("old");
    let s = Server::start(&[
        ("OAD_PORT", free_port().to_string()),
        ("OAD_DATA_DIR", dir.display().to_string()),
        ("OAD_AUTH", "local".into()),
        ("OAD_ADMIN_EMAIL", EMAIL.into()),
        ("OAD_ADMIN_PASSWORD", "old-names-pw-1".into()),
    ]);
    assert_eq!(s.login("old-names-pw-1"), 200);
    let log = s.stop();
    assert!(has_db(&dir), "数据目录没用上");
    // 只设旧名字不警告
    assert!(!log.contains("都设了"), "{log}");
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn only_new_names() {
    let dir = tmp("new");
    let s = Server::start(&[
        ("OAA_PORT", free_port().to_string()),
        ("OAA_DATA_DIR", dir.display().to_string()),
        ("OAA_AUTH", "local".into()),
        ("OAA_ADMIN_EMAIL", EMAIL.into()),
        ("OAA_ADMIN_PASSWORD", "new-names-pw-1".into()),
    ]);
    assert_eq!(s.login("new-names-pw-1"), 200);
    let log = s.stop();
    assert!(has_db(&dir), "数据目录没用上");
    assert!(!log.contains("都设了"), "{log}");
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn both_set_new_wins_and_warning_has_no_values() {
    let (new_dir, old_dir) = (tmp("both-new"), tmp("both-old"));
    let (new_pw, old_pw) = ("new-secret-pw-7", "old-secret-pw-3");
    let s = Server::start(&[
        ("OAA_PORT", free_port().to_string()),
        ("OAD_PORT", "1".into()),
        ("OAA_DATA_DIR", new_dir.display().to_string()),
        ("OAD_DATA_DIR", old_dir.display().to_string()),
        ("OAD_AUTH", "local".into()),
        ("OAA_ADMIN_EMAIL", EMAIL.into()),
        ("OAA_ADMIN_PASSWORD", new_pw.into()),
        ("OAD_ADMIN_PASSWORD", old_pw.into()),
    ]);
    assert_eq!(s.login(new_pw), 200);
    assert_eq!(s.login(old_pw), 401);
    let log = s.stop();
    assert!(has_db(&new_dir) && !has_db(&old_dir), "该用 OAA_DATA_DIR");
    for name in ["DATA_DIR", "ADMIN_PASSWORD", "PORT"] {
        let line = format!("OAA_{name} 和 OAD_{name} 都设了，用 OAA_{name}");
        assert!(log.contains(&line), "少了警告：{line}\n{log}");
    }
    // 警告里不带值（密码之类的会进日志）
    assert!(!log.contains(old_pw) && !log.contains(new_pw), "{log}");
    let _ = std::fs::remove_dir_all(new_dir);
    let _ = std::fs::remove_dir_all(old_dir);
}
