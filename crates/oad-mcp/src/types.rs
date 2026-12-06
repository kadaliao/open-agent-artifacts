//! 作品类型的工具（docs/m3-contract.md §6）：list_types、describe_type、create_from_type。
//! 和别的工具一样挂在 [`OadMcp`] 上，用自己的路由（`type_router`），在 [`OadMcp::new`] 里合进去。
use crate::i18n::{list_sep, tr};
use crate::{OadMcp, artifact, caller, fail, ok, opt_id};
use oad_core::Error as CoreError;
use oad_core::artifacts::{FileInput, NewArtifact, declared_names};
use oad_core::i18n::Lang;
use oad_core::types::{TypeDetail, TypeSummary};
use rmcp::handler::server::tool::Extension;
use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::CallToolResult;
use rmcp::{ErrorData, schemars, tool, tool_router};
use serde::Deserialize;

#[derive(Deserialize, schemars::JsonSchema)]
pub struct DescribeTypeArgs {
    /// 类型的 id（list_types 给的，如 kanban）。
    #[serde(rename = "type")]
    pub type_: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub struct CreateFromTypeArgs {
    /// 类型的 id（list_types 给的）。doc 建文档；database 不在这里建（用 db_create）。
    #[serde(rename = "type")]
    pub type_: String,
    /// 标题；不给用类型的名字。
    pub title: Option<String>,
    /// 内容文件：[{ path, content }]，盖掉模板里的同名文件；路径要在类型的 content.root 下（describe_type 给的）。doc 类型给 content.md（Markdown 正文）。
    #[serde(default)]
    pub files: Vec<crate::FileArg>,
    /// 放在哪个页面下面；不给就在最外层。
    pub parent_id: Option<String>,
    /// 作品自己的能力声明（写法同 declare_capabilities），和类型的能力合在一起；不能多出类型声明了的能力。比如看板列出要读的库：{"databases": {"ids": ["<库的 page_id>"]}}。
    pub capabilities: Option<serde_json::Value>,
}

fn name_of(lang: Lang, s: &TypeSummary) -> String {
    s.name.get(lang).to_string()
}

fn summary_line(lang: Lang, s: &TypeSummary) -> String {
    let desc = s.description.get(lang);
    let what = if s.native {
        tr!(lang, "原生")
    } else {
        format!("v{}", s.version.clone().unwrap_or_default())
    };
    let mut line = format!("- {}（`{}`，{what}）", name_of(lang, s), s.id);
    if lang == Lang::En {
        line = format!("- {} (`{}`, {what})", name_of(lang, s), s.id);
    }
    if !desc.is_empty() {
        line.push_str(if lang == Lang::En { ": " } else { "：" });
        line.push_str(desc);
    }
    line.push('\n');
    line
}

fn render_list(lang: Lang, list: &[TypeSummary]) -> String {
    let mut s = tr!(lang, "工作区能用的类型（{n} 个）：\n", n = list.len());
    for t in list {
        s.push_str(&summary_line(lang, t));
    }
    s.push('\n');
    s.push_str(&tr!(
        lang,
        "用某个类型前先 describe_type(type) 看它的写作说明和内容格式，再 create_from_type 建。doc 是文档，database 是数据库（用 db_create 等工具）。"
    ));
    s
}

fn render_detail(lang: Lang, d: &TypeDetail) -> String {
    let t = &d.summary;
    let mut s = format!("# {}（{}）\n", name_of(lang, t), t.id);
    if lang == Lang::En {
        s = format!("# {} ({})\n", name_of(lang, t), t.id);
    }
    let desc = t.description.get(lang);
    if !desc.is_empty() {
        s.push_str(desc);
        s.push('\n');
    }
    let Some(m) = &d.meta else {
        // 原生类型：只有说明
        s.push('\n');
        s.push_str(&d.skill);
        return s;
    };
    s.push_str(&tr!(
        lang,
        "版本：{version}（装着的：{all}）\n",
        version = m.version,
        all = t.versions.join(list_sep(lang))
    ));
    s.push_str(&tr!(
        lang,
        "内容：作品自己的文件放在 {root} 下，主内容文件是 {index}。页面（{entry} 等）是类型的，不能改。\n",
        root = m.content.root,
        index = m.content.index,
        entry = m.entry
    ));
    let caps = declared_names(&m.capabilities);
    if !caps.is_empty() {
        s.push_str(&tr!(
            lang,
            "页面用的能力（建出来的作品自动带上）：{caps}\n",
            caps = caps.join(list_sep(lang))
        ));
    }
    let tpl: Vec<&str> = d
        .files
        .iter()
        .filter_map(|f| f.path.strip_prefix(m.content.template.as_str()))
        .collect();
    if tpl.is_empty() {
        s.push_str(&tr!(
            lang,
            "模板：没有（建作品时要给主内容文件 {index}）\n",
            index = m.content.index
        ));
    } else {
        s.push_str(&tr!(
            lang,
            "模板里的文件（建作品时复制进去，files 里同名的盖掉）：{files}\n",
            files = tpl.join(list_sep(lang))
        ));
    }
    if let Some(schema) = &d.schema {
        s.push_str(&tr!(
            lang,
            "主内容文件要符合这个 JSON Schema（发布时服务器校验）：\n"
        ));
        s.push_str("```json\n");
        s.push_str(&serde_json::to_string_pretty(schema).unwrap_or_default());
        s.push_str("\n```\n");
    }
    s.push_str(&tr!(
        lang,
        "建：create_from_type(type: \"{id}\", title, files: [{ path: \"{index}\", content: … }])；改：read_artifact、edit_artifact、publish_artifact（只能动 {root} 下的文件）。\n",
        id = t.id,
        index = m.content.index,
        root = m.content.root
    ));
    s.push_str("\n---\n\n");
    s.push_str(&d.skill);
    s
}

#[tool_router(router = type_router, vis = "pub(crate)")]
impl OadMcp {
    #[tool(
        description = "工作区能用的作品类型：每个类型的 id、名字、一句话说明、版本，是不是原生（doc 文档、database 数据库）。类型提供做好的页面，你只写内容。要做清单、看板、投票这类常见的东西时先看这里。"
    )]
    async fn list_types(
        &self,
        Extension(parts): Extension<http::request::Parts>,
    ) -> Result<CallToolResult, ErrorData> {
        let (who, lang) = who!(self, parts);
        let ws = tri!(lang, self.workspace(&who).await);
        let list = tri!(lang, self.core.list_types(&ws, &who).await);
        ok(render_list(lang, &list))
    }

    #[tool(
        description = "一个作品类型的详情：写作说明（SKILL.md）、内容文件放在哪（content.root、主内容文件 content.index）、内容的 JSON Schema（有的话）、模板里的文件、页面用的能力。用类型建作品前先读。"
    )]
    async fn describe_type(
        &self,
        Extension(parts): Extension<http::request::Parts>,
        Parameters(a): Parameters<DescribeTypeArgs>,
    ) -> Result<CallToolResult, ErrorData> {
        let (who, lang) = who!(self, parts);
        let ws = tri!(lang, self.workspace(&who).await);
        let d = tri!(
            lang,
            self.core.type_detail(&ws, &who, a.type_.trim(), None).await
        );
        ok(render_detail(lang, &d))
    }

    #[tool(
        description = "从类型建作品：files 盖掉模板里的同名文件，路径都要在类型的 content.root 下；主内容文件不符合类型的 schema 时不建，错误里列出哪里不对。返回和 publish_artifact 一样（artifact_id、版本号、网页地址、文件清单）。type 是 doc 时建文档（files 里给 content.md）；database 请用 db_create。先用 describe_type 看说明。"
    )]
    async fn create_from_type(
        &self,
        Extension(parts): Extension<http::request::Parts>,
        Parameters(a): Parameters<CreateFromTypeArgs>,
    ) -> Result<CallToolResult, ErrorData> {
        let (who, lang) = who!(self, parts);
        let ws = tri!(lang, self.workspace(&who).await);
        let t = a.type_.trim();
        let title = a.title.filter(|t| !t.trim().is_empty());
        match t {
            "database" => {
                return ok(tr!(
                    lang,
                    "数据库不用 create_from_type 建：用 db_create 建库（给列），db_add 加行，db_schema 改列，db_query 查。"
                ));
            }
            "doc" => {
                if a.capabilities.is_some() {
                    return fail(
                        lang,
                        CoreError::BadRequest("文档没有能力声明，不要给 capabilities".into()),
                    );
                }
                let md = a
                    .files
                    .iter()
                    .find(|f| f.path.trim() == "content.md")
                    .and_then(|f| f.content.clone());
                if let Some(f) = a.files.iter().find(|f| f.path.trim() != "content.md") {
                    return fail(
                        lang,
                        CoreError::BadRequest(format!(
                            "文档只认 content.md（Markdown 正文），不认 {}",
                            f.path
                        )),
                    );
                }
                let page = tri!(
                    lang,
                    self.core
                        .create_page(&ws, &who, opt_id(a.parent_id), None, title, None)
                        .await
                );
                if let Some(md) = md.filter(|m| !m.trim().is_empty()) {
                    tri!(
                        lang,
                        self.core
                            .set_content(&page.id, &who, oad_markdown::parse(&md), None)
                            .await
                    );
                }
                let base = self.new_base(&page.id, &who).await;
                return ok(tr!(
                    lang,
                    "已建页面《{title}》\npage_id: {id}\n网页：{url}\nbase: {base}",
                    title = page.title,
                    id = page.id,
                    url = self.core.notes.page_url(&page.id),
                    base = base
                ));
            }
            _ => {}
        }
        let files: Vec<FileInput> = a
            .files
            .into_iter()
            .map(|f| FileInput {
                path: f.path,
                content: f.content,
                content_base64: f.content_base64,
            })
            .collect();
        let v = tri!(
            lang,
            self.core
                .create_artifact(
                    &ws,
                    &who,
                    NewArtifact {
                        title,
                        parent_id: opt_id(a.parent_id),
                        files,
                        type_id: Some(t.to_string()),
                        capabilities: a.capabilities,
                        ..Default::default()
                    },
                )
                .await
        );
        ok(artifact::render_published(lang, &v, true))
    }
}
