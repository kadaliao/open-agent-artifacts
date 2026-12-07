//! 把一个目录发布成作品（给 CI 用，docs/m5-contract.md §7）。四种语言行为一样：
//!
//! - 跳过 `.` 开头的文件和目录（还有符号链接）；路径用 `/`，按路径排；
//! - 按扩展名分：html、css、js、json、svg、md……按 UTF-8 文本发（`content`），别的按 base64 发（`content_base64`）；
//!   扩展名像文本、内容不是 UTF-8 的也按二进制发；
//! - 单个文件超过 `max_file_size`（默认 100 MB）时不发请求，返回 [`Error::FileTooLarge`]；
//! - 不给 `artifact_id` 就新建；给了就带 `base_version` 发新版本，中间有人发过新版本时是 409 `version_conflict`，
//!   `e.api().and_then(|a| a.detail::<i64>("live_version"))` 是最新版本号。
use crate::client::Client;
use crate::error::{Error, Result};
use crate::types::{ArtifactView, CreateArtifactBody, FileInput, PublishArtifactBody, PublishMode};
use base64::Engine;
use std::path::Path;

/// [`Client::publish_dir`] 按 UTF-8 文本发的扩展名（不带点，小写）；别的按 base64 发。
pub const TEXT_EXTENSIONS: &[&str] = &[
    "html",
    "htm",
    "css",
    "js",
    "mjs",
    "cjs",
    "jsx",
    "ts",
    "tsx",
    "json",
    "map",
    "webmanifest",
    "txt",
    "md",
    "csv",
    "tsv",
    "svg",
    "xml",
    "yaml",
    "yml",
    "toml",
];

/// 单个文件默认最多多大（字节）：100 MB，和服务器的 `OAA_MAX_UPLOAD_MB` 默认值一样。
pub const DEFAULT_MAX_FILE_SIZE: u64 = 100 * 1024 * 1024;

/// [`Client::publish_dir`] 的选项，都可以不给。
#[derive(Clone, Debug, Default)]
pub struct PublishDirOptions {
    artifact_id: Option<String>,
    base_version: Option<i64>,
    workspace: Option<String>,
    r#type: Option<String>,
    title: Option<String>,
    parent_id: Option<String>,
    label: Option<String>,
    capabilities: Option<serde_json::Value>,
    mode: Option<PublishMode>,
    max_file_size: Option<u64>,
}

impl PublishDirOptions {
    /// 都不给：在默认工作区新建
    pub fn new() -> Self {
        Self::default()
    }

    /// 发新版本：作品 id 和它现在的 `live_version`
    pub fn update(artifact_id: impl Into<String>, base_version: i64) -> Self {
        Self {
            artifact_id: Some(artifact_id.into()),
            base_version: Some(base_version),
            ..Self::default()
        }
    }

    /// 新建时放在哪个工作区（不给是 `default_workspace`）
    pub fn workspace(mut self, v: impl Into<String>) -> Self {
        self.workspace = Some(v.into());
        self
    }

    /// 新建时从哪个类型建
    pub fn r#type(mut self, v: impl Into<String>) -> Self {
        self.r#type = Some(v.into());
        self
    }

    /// 新建时的标题（不给时服务器取 index.html 的 `<title>`）
    pub fn title(mut self, v: impl Into<String>) -> Self {
        self.title = Some(v.into());
        self
    }

    /// 新建时放在哪个页面下
    pub fn parent_id(mut self, v: impl Into<String>) -> Self {
        self.parent_id = Some(v.into());
        self
    }

    /// 这个版本的标签（比如提交号）
    pub fn label(mut self, v: impl Into<String>) -> Self {
        self.label = Some(v.into());
        self
    }

    /// 声明的能力，比如 `json!({ "state": {} })`
    pub fn capabilities(mut self, v: serde_json::Value) -> Self {
        self.capabilities = Some(v);
        self
    }

    /// 发新版本的方式：默认 `Replace`（目录就是作品的全部）；`Patch` 只加、只换文件
    pub fn mode(mut self, v: PublishMode) -> Self {
        self.mode = Some(v);
        self
    }

    /// 单个文件最多多大（字节），默认 [`DEFAULT_MAX_FILE_SIZE`]
    pub fn max_file_size(mut self, v: u64) -> Self {
        self.max_file_size = Some(v);
        self
    }
}

/// 读出目录里要发的文件（规则见 [`Client::publish_dir`]），按路径排。读文件是同步的。
pub fn read_artifact_dir(dir: impl AsRef<Path>, max_file_size: u64) -> Result<Vec<FileInput>> {
    fn walk(abs: &Path, rel: &str, max: u64, out: &mut Vec<FileInput>) -> Result<()> {
        // 按名字排着走：几个文件都超大时报哪个不随文件系统变（Go、JS 的遍历本来就是这个顺序）
        let mut entries = std::fs::read_dir(abs)?.collect::<std::io::Result<Vec<_>>>()?;
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let path = if rel.is_empty() {
                name.clone()
            } else {
                format!("{rel}/{name}")
            };
            let ft = entry.file_type()?;
            if ft.is_symlink() {
                continue;
            }
            if ft.is_dir() {
                walk(&entry.path(), &path, max, out)?;
            } else if ft.is_file() {
                let size = entry.metadata()?.len();
                if size > max {
                    return Err(Error::FileTooLarge {
                        path,
                        size,
                        limit: max,
                    });
                }
                let data = std::fs::read(entry.path())?;
                let ext = name
                    .rsplit_once('.')
                    .map(|(_, e)| e.to_ascii_lowercase())
                    .unwrap_or_default();
                let text = if TEXT_EXTENSIONS.contains(&ext.as_str()) {
                    String::from_utf8(data).map_err(|e| e.into_bytes())
                } else {
                    Err(data)
                };
                out.push(match text {
                    Ok(t) => FileInput {
                        path,
                        content: t.into(),
                        ..Default::default()
                    },
                    Err(bin) => FileInput {
                        path,
                        content_base64: base64::engine::general_purpose::STANDARD
                            .encode(bin)
                            .into(),
                        ..Default::default()
                    },
                });
            }
        }
        Ok(())
    }
    let mut out = Vec::new();
    walk(dir.as_ref(), "", max_file_size, &mut out)?;
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

impl Client {
    /// 把目录 `dir` 发布成作品：不给 `artifact_id` 新建，给了带 `base_version` 发新版本。返回发布后的作品。
    ///
    /// ```no_run
    /// # use open_agent_artifacts as oad;
    /// # async fn run(client: oad::Client) -> oad::Result<()> {
    /// use oad::PublishDirOptions;
    /// let art = client.publish_dir("dist", PublishDirOptions::new().title("周报")).await?;
    /// let art = client
    ///     .publish_dir("dist", PublishDirOptions::update(&art.id, art.live_version).label("abc123"))
    ///     .await?;
    /// # let _ = art;
    /// # Ok(())
    /// # }
    /// ```
    pub async fn publish_dir(
        &self,
        dir: impl AsRef<Path>,
        opts: PublishDirOptions,
    ) -> Result<ArtifactView> {
        let dir = dir.as_ref();
        let files = read_artifact_dir(dir, opts.max_file_size.unwrap_or(DEFAULT_MAX_FILE_SIZE))?;
        if files.is_empty() {
            return Err(Error::Config(format!(
                "{} 里没有要发布的文件（. 开头的不算）",
                dir.display()
            )));
        }
        let caps = opts
            .capabilities
            .map_or(crate::Nullable::Omit, crate::Nullable::Value);
        let label = opts
            .label
            .map_or(crate::Nullable::Omit, crate::Nullable::Value);
        let Some(id) = opts.artifact_id else {
            let ws = match opts.workspace {
                Some(ws) => ws,
                None => self.default_workspace().await?,
            };
            let opt = |v: Option<String>| v.map_or(crate::Nullable::Omit, crate::Nullable::Value);
            let body = CreateArtifactBody {
                files: Some(files),
                r#type: opt(opts.r#type),
                title: opt(opts.title),
                parent_id: opt(opts.parent_id),
                label,
                capabilities: caps,
                ..Default::default()
            };
            return self.artifacts().create(ws, body).await;
        };
        let base_version = opts.base_version.ok_or_else(|| {
            Error::Config("publish_dir 发新版本要给 base_version（作品现在的 live_version）".into())
        })?;
        let body = PublishArtifactBody {
            base_version,
            files: Some(files),
            label,
            capabilities: caps,
            mode: Some(opts.mode.unwrap_or(PublishMode::Replace)),
            ..Default::default()
        };
        self.artifacts().publish(&id, body).await?;
        self.artifacts().get(&id).await
    }
}
