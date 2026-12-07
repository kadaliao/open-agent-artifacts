//! open-agent-artifacts：一个二进制，网页打在里面。
use clap::{Parser, Subcommand, ValueEnum};
use oad_bin::Env;
use oad_core::storage::InstanceLock;
use oad_core::{Role, Storage};
use std::io::BufRead;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Instant;
use tracing::{error, info};

#[derive(Parser)]
#[command(
    name = "open-agent-artifacts",
    version,
    about = "Open Agent Artifacts 服务器"
)]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// 启动服务器
    Serve(ServeArgs),
    /// 管理内置账号
    User {
        #[command(subcommand)]
        cmd: UserCmd,
    },
    /// 给 Claude Code 当 channel（stdio MCP）：有人在评论里叫这个 Agent 时，把通知推进正在跑的会话
    Channel(ChannelArgs),
    /// 上传文件的归属：列出没有归属的文件、把文件归到一个节点（从 M5 之前的版本升级以后用）
    File {
        #[command(subcommand)]
        cmd: FileCmd,
    },
}

#[derive(Subcommand)]
enum FileCmd {
    /// 列出没有归属的文件（只有上传者和管理员能读）：编号、文件名、上传者、引用它的节点
    Unowned {
        #[arg(long, env = "OAA_DATA_DIR", default_value = "./data")]
        data_dir: PathBuf,
    },
    /// 把文件归到一个节点（页面、库、行、作品）：之后能看到这个节点的人就能读这个文件
    Claim {
        /// 文件编号（地址 /api/v1/files/<编号>/<文件名> 里的那段）
        file: String,
        /// 节点编号（页面地址 /p/<编号> 里的那段）
        node: String,
        #[arg(long, env = "OAA_DATA_DIR", default_value = "./data")]
        data_dir: PathBuf,
    },
}

#[derive(Parser)]
struct ChannelArgs {
    /// 服务器地址，比如 http://127.0.0.1:8848（写 MCP 地址 …/mcp 也行）
    #[arg(long, env = "OAA_URL", default_value = "http://127.0.0.1:8848")]
    url: String,
    /// Agent 的 token（oad_...）；最好用环境变量给，别写在命令行里
    #[arg(long, env = "OAA_TOKEN", hide_env_values = true)]
    token: String,
}

#[derive(Clone, Copy, ValueEnum)]
enum AuthArg {
    Local,
    Header,
    None,
    Jwt,
}

#[derive(Parser)]
struct ServeArgs {
    #[arg(long, env = "OAA_PORT", default_value_t = 8848)]
    port: u16,
    /// 监听地址；对外提供服务时设成 0.0.0.0
    #[arg(long, env = "OAA_HOST", default_value = "127.0.0.1")]
    host: String,
    /// 数据目录：数据库 oad.db（SQLite）、上传的文件、搜索索引。
    /// 设了 OAA_DATABASE_URL=postgres://… 时数据库改用 Postgres，文件和索引仍放这里
    #[arg(long, env = "OAA_DATA_DIR", default_value = "./data")]
    data_dir: PathBuf,
    /// 登录方式；header 模式的密钥从环境变量 OAA_HEADER_SECRET 读；jwt 模式读 OAA_JWT_SECRET（HS256）或 OAA_JWT_JWKS_URL，
    /// 可选 OAA_JWT_ISSUER、OAA_JWT_AUDIENCE、OAA_JWT_LEEWAY（秒，默认 60）
    #[arg(long, env = "OAA_AUTH", value_enum, default_value = "local")]
    auth: AuthArg,
    /// 从这个目录读网页（开发用），不给就用打进二进制的
    #[arg(long, env = "OAA_WEB_DIR")]
    web_dir: Option<PathBuf>,
    /// 会话 cookie 加 Secure（走 HTTPS 时打开）
    #[arg(long, env = "OAA_COOKIE_SECURE")]
    cookie_secure: bool,
    /// 对外的地址，如 https://docs.example.com（它的 Host 和 Origin 都允许）
    #[arg(long, env = "OAA_PUBLIC_URL")]
    public_url: Option<String>,
    /// 额外允许的 Host，逗号分隔；`*` 表示不检查
    #[arg(long, env = "OAA_ALLOWED_HOSTS", value_delimiter = ',')]
    allowed_hosts: Vec<String>,
    /// 允许跨源嵌入的 Origin，逗号分隔，如 https://app.example.com
    #[arg(long, env = "OAA_ALLOWED_ORIGINS", value_delimiter = ',')]
    allowed_origins: Vec<String>,
}

#[derive(Subcommand)]
enum UserCmd {
    /// 加一个用户（密码从环境变量 OAA_USER_PASSWORD 读，没有就从标准输入读一行）
    Add {
        #[arg(long)]
        email: String,
        #[arg(long, default_value = "")]
        name: String,
        /// 在默认工作区的角色
        #[arg(long, value_enum)]
        role: Option<RoleArg>,
        #[arg(long, env = "OAA_DATA_DIR", default_value = "./data")]
        data_dir: PathBuf,
    },
}

#[derive(Clone, Copy, ValueEnum)]
enum RoleArg {
    Owner,
    Editor,
    Viewer,
}

impl From<RoleArg> for Role {
    fn from(r: RoleArg) -> Role {
        match r {
            RoleArg::Owner => Role::Owner,
            RoleArg::Editor => Role::Editor,
            RoleArg::Viewer => Role::Viewer,
        }
    }
}

impl ServeArgs {
    fn auth_name(&self) -> &'static str {
        match self.auth {
            AuthArg::Local => "local",
            AuthArg::Header => "header",
            AuthArg::None => "none",
            AuthArg::Jwt => "jwt",
        }
    }

    /// 命令行参数（clap 已经把环境变量合进来了）→ 配置。
    fn env(&self) -> Env {
        let mut env = Env::from_process();
        env.set("OAA_PORT", self.port.to_string());
        env.set("OAA_HOST", self.host.clone());
        env.set("OAA_DATA_DIR", self.data_dir.to_string_lossy());
        env.set("OAA_AUTH", self.auth_name());
        if let Some(w) = &self.web_dir {
            env.set("OAA_WEB_DIR", w.to_string_lossy());
        }
        if self.cookie_secure {
            env.set("OAA_COOKIE_SECURE", "1");
        }
        if let Some(u) = &self.public_url {
            env.set("OAA_PUBLIC_URL", u.clone());
        }
        if !self.allowed_hosts.is_empty() {
            env.set("OAA_ALLOWED_HOSTS", self.allowed_hosts.join(","));
        }
        if !self.allowed_origins.is_empty() {
            env.set("OAA_ALLOWED_ORIGINS", self.allowed_origins.join(","));
        }
        env
    }
}

async fn serve(a: ServeArgs, started: Instant) -> Result<(), String> {
    let mut running = oad_bin::start(&a.env()).await?;
    info!("启动用了 {:.1}ms", started.elapsed().as_secs_f64() * 1000.0);
    let lost = running.lock_lost();
    tokio::select! {
        r = running.stopped() => {
            // 没收到信号服务就停了：出错
            return r;
        }
        _ = lost => {
            // 单进程锁丢了（和 Postgres 的连接断了）：已经不再写，存不了打开的页面，直接退出让守护进程重启
            return Err("和数据库的连接断了，单进程锁丢了：退出，重启以后会重新拿锁".into());
        }
        _ = shutdown_signal() => {}
    }
    info!("正在关闭，保存打开的页面");
    running.shutdown().await?;
    info!("已关闭");
    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = tokio::signal::ctrl_c();
    #[cfg(unix)]
    {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("注册 SIGTERM 失败");
        tokio::select! {
            _ = ctrl_c => {}
            _ = term.recv() => {}
        }
    }
    #[cfg(not(unix))]
    let _ = ctrl_c.await;
}

async fn user_add(
    email: String,
    name: String,
    role: Option<RoleArg>,
    data_dir: PathBuf,
) -> Result<(), String> {
    let password = match Env::from_process().get("OAA_USER_PASSWORD") {
        Some(p) => p,
        None => {
            eprintln!("输入密码（至少 8 位），回车结束：");
            let mut line = String::new();
            std::io::stdin()
                .lock()
                .read_line(&mut line)
                .map_err(|e| e.to_string())?;
            line.trim_end_matches(['\r', '\n']).to_string()
        }
    };
    let storage = open_store(&data_dir).await?;
    let ws = oad_core::default_workspace(&*storage)
        .await
        .map_err(|e| e.to_string())?;
    let (user, role) = oad_core::add_user(
        &*storage,
        &ws.id,
        &email,
        &name,
        &password,
        role.map(Role::from),
    )
    .await
    .map_err(|e| e.to_string())?;
    storage
        .add_audit(vec![oad_core::user_added(&ws.id, &user, role).into_row()])
        .await
        .map_err(|e| e.to_string())?;
    println!("已添加用户 {}（{}）", user.name, user.id);
    // 服务器要用同一个数据目录才登录得上：写清楚建在了哪里
    if oad_bin::uses_postgres(&Env::from_process()) {
        println!("账号在 OAA_DATABASE_URL 指的数据库里，服务器启动时要用同一个");
    } else {
        println!(
            "建在这个数据目录里，服务器启动时 --data-dir 要用它：{}",
            oad_bin::shown_dir(&data_dir)
        );
    }
    Ok(())
}

/// 命令行的一次性命令打开数据目录（或 OAA_DATABASE_URL）里的库：只开存储，不开 `Core`（不起同步中心、搜索、
/// 投 webhook、清回收站这些后台的东西）。单进程锁只试一次、不等（[`InstanceLock::Shared`]）：服务器在跑时也能用，
/// 因为这几条命令只读写服务器每次都从库里取的数据（用户、工作区成员、文件的归属），不碰页面树和文件内容；
/// 这时不升级表结构，程序和服务器的版本不一样就报错。没有服务器在跑时拿着锁，命令跑完就放。
async fn open_store(data_dir: &std::path::Path) -> Result<Arc<dyn Storage>, String> {
    oad_bin::open_storage(&Env::from_process(), data_dir, None, InstanceLock::Shared).await
}

/// 同上，先做完升级的一次性步骤（回填文件的归属；服务器启动时做过就什么也不做）。
async fn open_files(data_dir: &std::path::Path) -> Result<Arc<dyn Storage>, String> {
    let storage = open_store(data_dir).await?;
    oad_core::access::upgrade_file_access(&*storage)
        .await
        .map_err(|e| e.to_string())?;
    Ok(storage)
}

async fn file_cmd(cmd: FileCmd) -> Result<(), String> {
    match cmd {
        FileCmd::Unowned { data_dir } => {
            let storage = open_files(&data_dir).await?;
            let files = storage.unowned_files().await.map_err(|e| e.to_string())?;
            if files.is_empty() {
                println!("所有文件都有归属");
                return Ok(());
            }
            println!("编号\t文件名\t上传者\t引用它的节点");
            for (f, refs) in &files {
                let by = match &f.created_by {
                    Some(u) => match storage.user(u).await.map_err(|e| e.to_string())? {
                        Some(x) => format!("{}（{u}）", x.name),
                        None => u.clone(),
                    },
                    None => "-".into(),
                };
                let refs = if refs.is_empty() {
                    "-".to_string()
                } else {
                    refs.join(",")
                };
                println!("{}\t{}\t{by}\t{refs}", f.id, f.name);
            }
            println!(
                "共 {} 个。确认该属于哪一页以后：open-agent-artifacts file claim <文件编号> <节点编号>",
                files.len()
            );
            Ok(())
        }
        FileCmd::Claim {
            file,
            node,
            data_dir,
        } => {
            let storage = open_files(&data_dir).await?;
            let f = oad_core::access::set_file_home(&*storage, file.trim(), node.trim())
                .await
                .map_err(|e| e.to_string())?;
            println!(
                "文件 {}（{}）归到了 {}：能看到这个节点的人就能读它",
                f.id,
                f.name,
                f.home_id.unwrap_or_default()
            );
            Ok(())
        }
    }
}

fn main() -> ExitCode {
    let started = Instant::now();
    // clap 的 env 只认新名字 OAA_*：只设了旧名字 OAD_* 的，先抄一份过去（新名字有值的不动）
    // SAFETY: 这时还没有别的线程（运行时在下面才建）
    unsafe { oad_core::env::copy_old_names() };
    let cli = Cli::parse();
    // channel 的 stdout 是 MCP 协议，日志只能写 stderr
    if matches!(cli.cmd, Cmd::Channel(_)) {
        oad_bin::init_logging_stderr();
    } else {
        oad_bin::init_logging();
    }
    let rt = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(rt) => rt,
        Err(e) => {
            error!("启动运行时失败：{e}");
            return ExitCode::FAILURE;
        }
    };
    let r = rt.block_on(async {
        match cli.cmd {
            Cmd::Serve(a) => serve(a, started).await,
            Cmd::User {
                cmd:
                    UserCmd::Add {
                        email,
                        name,
                        role,
                        data_dir,
                    },
            } => user_add(email, name, role, data_dir).await,
            Cmd::Channel(a) => {
                oad_bin::channel::run(oad_bin::channel::Opts {
                    url: a.url,
                    token: a.token,
                })
                .await
            }
            Cmd::File { cmd } => file_cmd(cmd).await,
        }
    });
    match r {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            error!("{e}");
            ExitCode::FAILURE
        }
    }
}
