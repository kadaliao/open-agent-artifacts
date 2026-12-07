//! 按工作区的管理员设置（docs/m5-contract.md §5）：`GET` / `PATCH /workspaces/{ws}/settings`。所有者、管理员能看、能改。
//! 规则和存法见 [`oad_core::wsettings`]。
use crate::AppState;
use crate::api::{ApiResult, Auth, Body};
use crate::openapi::ErrorBody;
use axum::extract::{Path, State};
use axum::routing::get;
use axum::{Json, Router};
use oad_core::wsettings::{SamplePatch, SampleView, SettingsPatch, TypesInstall, WsSettingsView};
use serde::Serialize;
use utoipa::{OpenApi, ToSchema};

pub fn routes() -> Router<AppState> {
    Router::new().route(
        "/workspaces/{ws}/settings",
        get(get_ws_settings).patch(patch_ws_settings),
    )
}

/// 工作区的设置。
#[derive(Serialize, ToSchema)]
pub(crate) struct WsSettingsBody {
    /// 作品页面能加载脚本、样式、字体的来源；null = 用服务器的默认（`content_csp_default`）
    content_csp_sources: Option<Vec<String>>,
    /// 服务器的默认（`OAA_CONTENT_CSP_SOURCES`）
    content_csp_default: Vec<String>,
    /// `sample` 能力用的模型：实际生效的配置（没设的项用服务器的 `OAA_LLM_*`）；key 读不出来，只给 `api_key_set`
    sample: SampleView,
    /// 谁能装、卸类型
    types_install: TypesInstall,
}

fn body(s: &AppState, v: WsSettingsView) -> WsSettingsBody {
    WsSettingsBody {
        content_csp_sources: v.content_csp_sources,
        content_csp_default: s.config.content_csp_sources.clone(),
        sample: v.sample,
        types_install: v.types_install,
    }
}

#[utoipa::path(get, operation_id = "get_ws_settings", path = "/workspaces/{ws}/settings", tag = "settings",
    description = "工作区的设置（所有者、管理员）：内容 CSP 白名单、sample 用的模型、谁能装类型。",
    params(("ws" = String, Path, description = "工作区")),
    responses((status = 200, body = WsSettingsBody), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub(crate) async fn get_ws_settings(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(ws): Path<String>,
) -> ApiResult<Json<WsSettingsBody>> {
    let v = s.core.workspace_settings(&ws, &p).await?;
    Ok(Json(body(&s, v)))
}

#[utoipa::path(patch, operation_id = "patch_ws_settings", path = "/workspaces/{ws}/settings", tag = "settings",
    description = "改工作区的设置（所有者、管理员），只改给了的项。\n\n\
- `content_csp_sources`：每一项只能是 `https://主机[:端口]`、`https://*.主机`，或者 `http://localhost[:端口]`、`http://127.0.0.1[:端口]`，\
最多 50 项；null 回到服务器的默认，`[]` 是都不许。改了马上生效。\n\
- `sample`：只改给了的项，给 null 或空字符串是清掉这一项（回到服务器的配置）；`sample: null` 全部清掉。`api_key` 只能写不能读，\
明文存在库里（数据库的备份里也有）。换了 `base_url` 时不会用服务器的 key；工作区填的地址只能是公网地址。`rate` 是数字或 `\"30/min\"`。\n\
- `types_install`：`admins`（默认）或 `editors`。\n\n\
每次改都记一条审计 `settings.changed`（只记改了哪些项）。",
    params(("ws" = String, Path, description = "工作区")), request_body = SettingsPatch,
    responses((status = 200, body = WsSettingsBody), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub(crate) async fn patch_ws_settings(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(ws): Path<String>,
    Body(b): Body<SettingsPatch>,
) -> ApiResult<Json<WsSettingsBody>> {
    let v = s.core.update_workspace_settings(&ws, &p, b).await?;
    Ok(Json(body(&s, v)))
}

/// 这个模块的接口（合进 [`crate::openapi`]）。
#[derive(OpenApi)]
#[openapi(
    paths(get_ws_settings, patch_ws_settings),
    components(schemas(WsSettingsBody, SampleView, SettingsPatch, SamplePatch, TypesInstall))
)]
pub(crate) struct Doc;
