# 由 codegen 生成，不要手改：python sdks/python/codegen/generate.py（来源 docs/openapi.json、sdks/operations.json）
# pyright: reportPrivateUsage=false
"""资源类：client.pages.versions.list(...) 这样的方法（名字见 sdks/operations.json）。"""
from __future__ import annotations

from functools import cached_property
from typing import Any, Dict, List, Mapping, Optional, Sequence, Union

from .._base_client import AsyncAPIClient, Body, Headers, Query, SyncAPIClient, TimeoutTypes
from .._files import BodyTypes, FileTypes, csv_body as _csv_body, file_part as _file_part, raw_body as _raw_body
from .._pagination import AsyncPaginator, CursorPage
from .._sse import AsyncEventStream, EventStream
from .._types import NOT_GIVEN, NotGiven
from .._utils import quote_path as _p
from .models import (
    AccessView,
    Acked,
    AddRow,
    AddedRows,
    Agent,
    AgentNotes,
    AgentNotification,
    AgentView,
    Anchor,
    ArtifactFileList,
    ArtifactList,
    ArtifactView,
    AssetView,
    AuditList,
    AuditRow,
    AuthConfigBody,
    AuthorRef,
    BlockContent,
    BlockIds,
    CellOp,
    CommentView,
    Content,
    CreatedAgent,
    DbHistory,
    DbHistoryItem,
    DbInfo,
    DbUndone,
    DbView,
    Deleted,
    DocNode,
    ExportFormat,
    FileInput,
    GrantInput,
    Group,
    GroupDetail,
    Inbox,
    InboxNotification,
    InviteInfo,
    InviteView,
    Me,
    MemberList,
    MemberRole,
    NewSecret,
    NewToken,
    Notify,
    Page,
    Patched,
    Pressed,
    PublishMode,
    PutViews,
    QueryResult,
    ReadCount,
    Resolved,
    Restored,
    RestoredPage,
    RowList,
    RowView,
    RowsDelta,
    SamplePatch,
    SchemaChanged,
    SchemaUndone,
    SearchResult,
    Seq,
    ShareView,
    SignedFileUrls,
    StateEntry,
    SuggestAction,
    TextEdit,
    ThreadView,
    Ticket,
    TrashItem,
    TrashList,
    TypeDetail,
    TypeRemoved,
    TypeSummary,
    TypesInstall,
    UnfurlCard,
    Uploaded,
    VersionContent,
    VersionDiff,
    VersionList,
    VersionMeta,
    VersionView,
    Workspace,
    WsSettingsBody,
)

__all__ = ["SyncResources", "AsyncResources"]


class AgentNotificationsResource:
    """`client.agent.notifications`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        *,
        after: Union[int, NotGiven] = NOT_GIVEN,
        cursor: Union[str, NotGiven] = NOT_GIVEN,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        wait: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> CursorPage[AgentNotification]:
        """Agent 取通知（长轮询）：没有新的就等 wait 秒。不给 after / cursor 就是还没处理（ack）的。只有 Agent 能调。

        `GET /api/v1/agent/notifications`
        """
        return self._client._call_page(
            "GET",
            "/agent/notifications",
            query={"after": after, "cursor": cursor, "limit": limit, "wait": wait},
            model=AgentNotes,
            items="notifications",
            item=AgentNotification,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def ack(
        self,
        *,
        ids: Union[Sequence[int], NotGiven] = NOT_GIVEN,
        upto: Union[int, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Acked:
        """`POST /api/v1/agent/notifications/ack`"""
        return self._client._call(
            "POST",
            "/agent/notifications/ack",
            body={"ids": ids, "upto": upto},
            extra_body=extra_body,
            cast=Acked,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def stream(
        self,
        *,
        after: Union[int, NotGiven] = NOT_GIVEN,
        cursor: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> EventStream:
        """SSE：先补发游标之后的（`?after=` / `?cursor=` 或 `Last-Event-ID` 头；都没有就是没处理的），再实时推。每条是 `event: notification`，`id` 是通知编号，`data` 是 AgentNotification。每 25 秒一个注释行保活。只有 Agent 能调。

        `GET /api/v1/agent/notifications/stream`
        """
        return self._client._stream(
            "/agent/notifications/stream",
            query={"after": after, "cursor": cursor},
            kind="agent",
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AgentResource:
    """`client.agent`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    @cached_property
    def notifications(self) -> AgentNotificationsResource:
        return AgentNotificationsResource(self._client)


class AgentsResource:
    """`client.agents`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        ws: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> List[AgentView]:
        """`GET /api/v1/workspaces/{ws}/agents`"""
        return self._client._call(
            "GET",
            f"/workspaces/{_p(ws)}/agents",
            unwrap="agents",
            cast=List[AgentView],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def create(
        self,
        ws: str,
        *,
        name: str,
        scope: str,
        about: Union[str, None, NotGiven] = NOT_GIVEN,
        webhook: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> CreatedAgent:
        """`POST /api/v1/workspaces/{ws}/agents`"""
        return self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/agents",
            body={"about": about, "name": name, "scope": scope, "webhook": webhook},
            extra_body=extra_body,
            cast=CreatedAgent,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def update(
        self,
        id: str,
        *,
        about: Union[str, None, NotGiven] = NOT_GIVEN,
        locale: Union[str, None, NotGiven] = NOT_GIVEN,
        name: Union[str, None, NotGiven] = NOT_GIVEN,
        scope: Union[str, None, NotGiven] = NOT_GIVEN,
        webhook: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Agent:
        """`PATCH /api/v1/agents/{id}`"""
        return self._client._call(
            "PATCH",
            f"/agents/{_p(id)}",
            body={"about": about, "locale": locale, "name": name, "scope": scope, "webhook": webhook},
            extra_body=extra_body,
            cast=Agent,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def revoke(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Agent:
        """撤销：token 马上失效，返回撤销后的 Agent（带 revoked_at）。

        `DELETE /api/v1/agents/{id}`
        """
        return self._client._call(
            "DELETE",
            f"/agents/{_p(id)}",
            cast=Agent,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def rotate_token(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> NewToken:
        """`POST /api/v1/agents/{id}/token`"""
        return self._client._call(
            "POST",
            f"/agents/{_p(id)}/token",
            cast=NewToken,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def rotate_webhook_secret(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> NewSecret:
        """`POST /api/v1/agents/{id}/webhook-secret`"""
        return self._client._call(
            "POST",
            f"/agents/{_p(id)}/webhook-secret",
            cast=NewSecret,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class ArtifactsAssetsResource:
    """`client.artifacts.assets`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def upload(
        self,
        id: str,
        content: BodyTypes,
        content_type: Optional[str] = None,
        *,
        name: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> AssetView:
        """上传资源：请求体是文件。返回的 url 是页面里可用的相对地址 `__oaa/files/{id}/{name}`。作品没声明 assets 时网页会话得到 403 `capability_not_declared`。

        `POST /api/v1/artifacts/{id}/assets`
        """
        _data, _ctype, _fname = _raw_body(content, content_type)
        return self._client._call(
            "POST",
            f"/artifacts/{_p(id)}/assets",
            query={"name": name if not isinstance(name, NotGiven) or _fname is None else _fname},
            content=_data,
            headers={"content-type": _ctype},
            cast=AssetView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class ArtifactsFilesResource:
    """`client.artifacts.files`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        id: str,
        *,
        version: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> ArtifactFileList:
        """文件清单。

        `GET /api/v1/artifacts/{id}/files`
        """
        return self._client._call(
            "GET",
            f"/artifacts/{_p(id)}/files",
            query={"version": version},
            cast=ArtifactFileList,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def get(
        self,
        id: str,
        path: str,
        *,
        version: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> bytes:
        """文件的原始字节。一律带 `Content-Disposition: attachment`、`X-Content-Type-Options: nosniff`、`Content-Security-Policy: sandbox`；HTML、脚本、XML 按 `text/plain; charset=utf-8` 给。支持 Range、ETag。

        `GET /api/v1/artifacts/{id}/files/{path}`
        """
        return self._client._call(
            "GET",
            f"/artifacts/{_p(id)}/files/{_p(path)}",
            query={"version": version},
            cast=bytes,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class ArtifactsRowsResource:
    """`client.artifacts.rows`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        id: str,
        collection: str,
        *,
        where: Union[str, NotGiven] = NOT_GIVEN,
        order: Union[str, NotGiven] = NOT_GIVEN,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        cursor: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> CursorPage[RowView]:
        """读一页行。网页会话：集合要在 `db` 声明里（否则 403 `capability_not_declared`，`error.capability` 是 `db:<集合>`），按 read 规则：all 都能读；own 只看到自己建的（对作品有编辑权限的人看到全部）；editors、none 读不了是 403 forbidden。agent 不受规则限制。

        `GET /api/v1/artifacts/{id}/db/{collection}`
        """
        return self._client._call_page(
            "GET",
            f"/artifacts/{_p(id)}/db/{_p(collection)}",
            query={"where": where, "order": order, "limit": limit, "cursor": cursor},
            model=RowList,
            items="rows",
            item=RowView,
            next_field="cursor",
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def get(
        self,
        id: str,
        collection: str,
        row: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> RowView:
        """一行。

        `GET /api/v1/artifacts/{id}/db/{collection}/{row}`
        """
        return self._client._call(
            "GET",
            f"/artifacts/{_p(id)}/db/{_p(collection)}/{_p(row)}",
            cast=RowView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def insert(
        self,
        artifact_id: str,
        collection: str,
        *,
        data: Mapping[str, Any],
        id: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> RowView:
        """新建一行（rev = 1，created_by 是调用者）。给的 id 已经有了：409 `row_exists`，`error.current` 是现有那一行（读不到时 null）。一行超过 64 KB、作品合计超过 `OAA_DB_MAX_MB`：413 too_large；集合数（50）、行数（10 万）到上限：409 `limit_reached`。

        `POST /api/v1/artifacts/{id}/db/{collection}`
        """
        return self._client._call(
            "POST",
            f"/artifacts/{_p(artifact_id)}/db/{_p(collection)}",
            body={"data": data, "id": id},
            extra_body=extra_body,
            cast=RowView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def update(
        self,
        id: str,
        collection: str,
        row: str,
        *,
        data: Mapping[str, Any],
        if_rev: Union[int, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> RowView:
        """浅合并：data 里的字段盖上去，值为 null 的删掉。if_rev 对不上：409 `rev_conflict`，`error.current` 是现在那一行（读不到时 null）。write 规则是 own 时只能改自己建的（否则 403 forbidden）。

        `PATCH /api/v1/artifacts/{id}/db/{collection}/{row}`
        """
        return self._client._call(
            "PATCH",
            f"/artifacts/{_p(id)}/db/{_p(collection)}/{_p(row)}",
            body={"data": data, "if_rev": if_rev},
            extra_body=extra_body,
            cast=RowView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def replace(
        self,
        id: str,
        collection: str,
        row: str,
        *,
        data: Mapping[str, Any],
        if_rev: Union[int, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> RowView:
        """整行替换；行不存在就建（if_rev 给 0 表示必须是新建）。冲突、规则、限额同 PATCH 和 POST。

        `PUT /api/v1/artifacts/{id}/db/{collection}/{row}`
        """
        return self._client._call(
            "PUT",
            f"/artifacts/{_p(id)}/db/{_p(collection)}/{_p(row)}",
            body={"data": data, "if_rev": if_rev},
            extra_body=extra_body,
            cast=RowView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def delete(
        self,
        id: str,
        collection: str,
        row: str,
        *,
        if_rev: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """删一行（本来就没有也算成功）。if_rev 对不上：409 `rev_conflict`。

        `DELETE /api/v1/artifacts/{id}/db/{collection}/{row}`
        """
        return self._client._call(
            "DELETE",
            f"/artifacts/{_p(id)}/db/{_p(collection)}/{_p(row)}",
            query={"if_rev": if_rev},
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class ArtifactsStateResource:
    """`client.artifacts.state`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        id: str,
        *,
        prefix: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> List[StateEntry]:
        """共享状态。作品没声明 state 时，网页会话得到 403 `capability_not_declared`（agent 不受限）。

        `GET /api/v1/artifacts/{id}/state`
        """
        return self._client._call(
            "GET",
            f"/artifacts/{_p(id)}/state",
            query={"prefix": prefix},
            unwrap="entries",
            cast=List[StateEntry],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def get(
        self,
        id: str,
        key: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Optional[StateEntry]:
        """一个键。

        `GET /api/v1/artifacts/{id}/state/{key}`
        """
        return self._client._call_or_none(
            "GET",
            f"/artifacts/{_p(id)}/state/{_p(key)}",
            cast=StateEntry,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def set(
        self,
        id: str,
        key: str,
        *,
        value: Any,
        if_rev: Union[int, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> StateEntry:
        """写一个键（rev 加一；新建时记下建的人 created_by）。if_rev 对不上：409，`error.code = rev_conflict`，`error.current` 是现在的条目（不存在是 null）。网页会话按声明里 state 的写入规则（`write`、`rules`：editors / own / all，默认 editors），违反了 403 `forbidden`（`error.message` 说明是哪条规则）；agent 不受规则限制。值太大、键太多、合计太大：413 too_large。

        `PUT /api/v1/artifacts/{id}/state/{key}`
        """
        return self._client._call(
            "PUT",
            f"/artifacts/{_p(id)}/state/{_p(key)}",
            body={"if_rev": if_rev, "value": value},
            extra_body=extra_body,
            cast=StateEntry,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def delete(
        self,
        id: str,
        key: str,
        *,
        if_rev: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """删一个键（本来就没有也算成功）。写入规则和写一样：违反了 403 `forbidden`；if_rev 对不上 409 `rev_conflict`。

        `DELETE /api/v1/artifacts/{id}/state/{key}`
        """
        return self._client._call(
            "DELETE",
            f"/artifacts/{_p(id)}/state/{_p(key)}",
            query={"if_rev": if_rev},
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class ArtifactsVersionsResource:
    """`client.artifacts.versions`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> List[VersionView]:
        """版本列表。

        `GET /api/v1/artifacts/{id}/versions`
        """
        return self._client._call(
            "GET",
            f"/artifacts/{_p(id)}/versions",
            unwrap="versions",
            cast=List[VersionView],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def get(
        self,
        id: str,
        seq: int,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> VersionView:
        """某一版（带文件清单）。

        `GET /api/v1/artifacts/{id}/versions/{seq}`
        """
        return self._client._call(
            "GET",
            f"/artifacts/{_p(id)}/versions/{_p(seq)}",
            cast=VersionView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def restore(
        self,
        id: str,
        seq: int,
        *,
        base_version: Union[int, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> VersionView:
        """恢复某一版：生成新版本，文件和那一版一样。

        `POST /api/v1/artifacts/{id}/versions/{seq}/restore`
        """
        return self._client._call(
            "POST",
            f"/artifacts/{_p(id)}/versions/{_p(seq)}/restore",
            body={"base_version": base_version},
            extra_body=extra_body,
            cast=VersionView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class ArtifactsResource:
    """`client.artifacts`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    @cached_property
    def assets(self) -> ArtifactsAssetsResource:
        return ArtifactsAssetsResource(self._client)

    @cached_property
    def files(self) -> ArtifactsFilesResource:
        return ArtifactsFilesResource(self._client)

    @cached_property
    def rows(self) -> ArtifactsRowsResource:
        return ArtifactsRowsResource(self._client)

    @cached_property
    def state(self) -> ArtifactsStateResource:
        return ArtifactsStateResource(self._client)

    @cached_property
    def versions(self) -> ArtifactsVersionsResource:
        return ArtifactsVersionsResource(self._client)

    def list(
        self,
        ws: str,
        *,
        sort: Union[str, NotGiven] = NOT_GIVEN,
        type: Union[str, NotGiven] = NOT_GIVEN,
        q: Union[str, NotGiven] = NOT_GIVEN,
        cursor: Union[str, NotGiven] = NOT_GIVEN,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> CursorPage[ArtifactView]:
        """工作区里的作品（不含回收站里的），最近更新的在前；能看工作区就能列。每项和 get_artifact 一样（最新版带文件清单），`creator` 是创建者（带名字）。`cursor` 不是 null 时还有下一页，原样传回来接着取。

        `GET /api/v1/workspaces/{ws}/artifacts`
        """
        return self._client._call_page(
            "GET",
            f"/workspaces/{_p(ws)}/artifacts",
            query={"sort": sort, "type": type, "q": q, "cursor": cursor, "limit": limit},
            model=ArtifactList,
            items="artifacts",
            item=ArtifactView,
            next_field="cursor",
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def create(
        self,
        ws: str,
        *,
        capabilities: Union[Mapping[str, Any], None, NotGiven] = NOT_GIVEN,
        files: Union[Sequence[Union[FileInput, Dict[str, Any]]], NotGiven] = NOT_GIVEN,
        icon: Union[str, None, NotGiven] = NOT_GIVEN,
        label: Union[str, None, NotGiven] = NOT_GIVEN,
        parent_id: Union[str, None, NotGiven] = NOT_GIVEN,
        title: Union[str, None, NotGiven] = NOT_GIVEN,
        type: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> ArtifactView:
        """建作品（第 1 版）。files 里每个文件 content（文本）和 content_base64（二进制）恰好给一个；要有 index.html。路径不能以 / 开头或结尾，不能有空段、. 或 ..，不能以 __oaa/ 开头。给了 type 是从类型建：文件是类型的模板（template/）盖上给的 files，路径都要在类型的 content.root 下（不然 400 `path_reserved_by_type`），要有主内容文件 content.index、符合类型的 schema（不然 400 `invalid_content`，`error.errors`）；capabilities 是作品自己的声明，不能多出类型的（400 `invalid_capabilities`，`error.capability`）。

        `POST /api/v1/workspaces/{ws}/artifacts`
        """
        return self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/artifacts",
            body={"capabilities": capabilities, "files": files, "icon": icon, "label": label, "parent_id": parent_id, "title": title, "type": type},
            extra_body=extra_body,
            cast=ArtifactView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def import_(
        self,
        ws: str,
        content: BodyTypes,
        content_type: Optional[str] = None,
        *,
        title: Union[str, NotGiven] = NOT_GIVEN,
        parent_id: Union[str, NotGiven] = NOT_GIVEN,
        type: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> ArtifactView:
        """导入作品：请求体是 zip（`application/zip`）或单个 HTML（`text/html`，存成 index.html）。zip 里如果所有文件都在同一个顶层目录下，去掉这一层；要有 index.html。给了 type 是导入成类型作品：zip 里的文件都要在类型的 content.root 下（没有一个在的话整体放进 content.root），单个文件存成主内容文件，再盖在类型的模板上。

        `POST /api/v1/workspaces/{ws}/artifacts/import`
        """
        _data, _ctype, _fname = _raw_body(content, content_type)
        return self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/artifacts/import",
            query={"title": title, "parent_id": parent_id, "type": type},
            content=_data,
            headers={"content-type": _ctype},
            cast=ArtifactView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def get(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> ArtifactView:
        """作品（最新版带文件清单）。

        `GET /api/v1/artifacts/{id}`
        """
        return self._client._call(
            "GET",
            f"/artifacts/{_p(id)}",
            cast=ArtifactView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def publish(
        self,
        id: str,
        *,
        base_version: int,
        capabilities: Union[Mapping[str, Any], None, NotGiven] = NOT_GIVEN,
        files: Union[Sequence[Union[FileInput, Dict[str, Any]]], NotGiven] = NOT_GIVEN,
        label: Union[str, None, NotGiven] = NOT_GIVEN,
        mode: Union[PublishMode, NotGiven] = NOT_GIVEN,
        remove: Union[Sequence[str], NotGiven] = NOT_GIVEN,
        type_major: Union[int, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> VersionView:
        """发新版本。base_version 不是最新版时整次不生效：409，`error.code = version_conflict`，`error.live_version` 是最新版本号。类型作品只能动类型的 content.root 下的文件（不然 400 `path_reserved_by_type`）；写了主内容文件要符合类型的 schema（400 `invalid_content`）；类型不可用（被卸载、没有这个大版本）时 409 `type_unavailable`，可以用 type_major 换到装着的大版本。

        `POST /api/v1/artifacts/{id}/versions`
        """
        return self._client._call(
            "POST",
            f"/artifacts/{_p(id)}/versions",
            body={"base_version": base_version, "capabilities": capabilities, "files": files, "label": label, "mode": mode, "remove": remove, "type_major": type_major},
            extra_body=extra_body,
            cast=VersionView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def edit(
        self,
        id: str,
        *,
        base_version: int,
        edits: Sequence[Union[TextEdit, Dict[str, Any]]],
        label: Union[str, None, NotGiven] = NOT_GIVEN,
        path: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> VersionView:
        """按顺序替换，每段 old_text 必须在当时的文件里恰好出现一次，有一处不满足就整次不生效：422，`error.code = edit_not_applied`，`error.index`（第几段，从 0 数）、`error.reason`（not_found / ambiguous）。base_version 不是最新版：409 `version_conflict`。

        `POST /api/v1/artifacts/{id}/edit`
        """
        return self._client._call(
            "POST",
            f"/artifacts/{_p(id)}/edit",
            body={"base_version": base_version, "edits": edits, "label": label, "path": path},
            extra_body=extra_body,
            cast=VersionView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def declare_capabilities(
        self,
        id: str,
        *,
        capabilities: Mapping[str, Any],
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> ArtifactView:
        """换掉能力声明。

        `PUT /api/v1/artifacts/{id}/capabilities`
        """
        return self._client._call(
            "PUT",
            f"/artifacts/{_p(id)}/capabilities",
            body={"capabilities": capabilities},
            extra_body=extra_body,
            cast=ArtifactView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def ticket(
        self,
        id: str,
        *,
        version: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Ticket:
        """内容票据。`url` 是 `{内容域名}/c/{票据}/index.html`（iframe 的 src，sandbox 见 docs/m1-contract.md §4），`channel` 给宿主桥认运行时。票据只对这个作品的这一版有效。

        `GET /api/v1/artifacts/{id}/ticket`
        """
        return self._client._call(
            "GET",
            f"/artifacts/{_p(id)}/ticket",
            query={"version": version},
            cast=Ticket,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def archive(
        self,
        id: str,
        *,
        version: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> bytes:
        """某一版打成 zip（附件）。

        `GET /api/v1/artifacts/{id}/archive.zip`
        """
        return self._client._call(
            "GET",
            f"/artifacts/{_p(id)}/archive.zip",
            query={"version": version},
            cast=bytes,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AuthResource:
    """`client.auth`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def config(
        self,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> AuthConfigBody:
        """`GET /api/v1/auth/config`"""
        return self._client._call(
            "GET",
            "/auth/config",
            cast=AuthConfigBody,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def login(
        self,
        *,
        email: str,
        password: str,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Me:
        """`POST /api/v1/auth/login`"""
        return self._client._call(
            "POST",
            "/auth/login",
            body={"email": email, "password": password},
            extra_body=extra_body,
            cast=Me,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def demo(
        self,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Me:
        """演示登录（`OAA_DEMO_USER`，本地登录模式）：不用密码，以配的演示账号登录，Set-Cookie 带会话（1 天）。这个账号只能看：改东西的接口都回 403 `demo_read_only`（退出登录、库的查询、文件签名、把通知标成已读除外），自己的资料、密码也不能改。没配演示账号时 404；账号在哪个工作区不只是 viewer 时 403（不让进）；每个 IP 每小时最多 20 次，超了 429 + Retry-After。

        `POST /api/v1/auth/demo`
        """
        return self._client._call(
            "POST",
            "/auth/demo",
            cast=Me,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def logout(
        self,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """`POST /api/v1/auth/logout`"""
        return self._client._call(
            "POST",
            "/auth/logout",
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def signup(
        self,
        *,
        email: str,
        password: str,
        invite: Union[str, None, NotGiven] = NOT_GIVEN,
        name: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Me:
        """注册（本地登录模式）。OAA_SIGNUP：invite（默认，要凭邀请）、open、off。

        `POST /api/v1/auth/signup`
        """
        return self._client._call(
            "POST",
            "/auth/signup",
            body={"email": email, "invite": invite, "name": name, "password": password},
            extra_body=extra_body,
            cast=Me,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class CommentsResource:
    """`client.comments`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def update(
        self,
        id: str,
        *,
        body: str,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> CommentView:
        """只有作者能改。

        `PATCH /api/v1/comments/{id}`
        """
        return self._client._call(
            "PATCH",
            f"/comments/{_p(id)}",
            body={"body": body},
            extra_body=extra_body,
            cast=CommentView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def delete(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """`DELETE /api/v1/comments/{id}`"""
        return self._client._call(
            "DELETE",
            f"/comments/{_p(id)}",
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class DatabasesHistoryResource:
    """`client.databases.history`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        id: str,
        *,
        row: Union[str, NotGiven] = NOT_GIVEN,
        prop: Union[str, NotGiven] = NOT_GIVEN,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        cursor: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> CursorPage[DbHistoryItem]:
        """`GET /api/v1/databases/{id}/history`"""
        return self._client._call_page(
            "GET",
            f"/databases/{_p(id)}/history",
            query={"row": row, "prop": prop, "limit": limit, "cursor": cursor},
            model=DbHistory,
            items="items",
            item=DbHistoryItem,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def undo(
        self,
        id: str,
        *,
        seq: int,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> DbUndone:
        """`POST /api/v1/databases/{id}/history/undo`"""
        return self._client._call(
            "POST",
            f"/databases/{_p(id)}/history/undo",
            body={"seq": seq},
            extra_body=extra_body,
            cast=DbUndone,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class DatabasesRowsResource:
    """`client.databases.rows`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        id: str,
        *,
        since: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> RowsDelta:
        """行（全量或增量）。按 Accept-Encoding 压缩：br 优先，其次 gzip（1 万行的全量压缩后 < 1MB）。

        `GET /api/v1/databases/{id}/rows`
        """
        return self._client._call(
            "GET",
            f"/databases/{_p(id)}/rows",
            query={"since": since},
            cast=RowsDelta,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def add(
        self,
        id: str,
        *,
        rows: Sequence[Union[AddRow, Dict[str, Any]]],
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> AddedRows:
        """`POST /api/v1/databases/{id}/rows`"""
        return self._client._call(
            "POST",
            f"/databases/{_p(id)}/rows",
            body={"rows": rows},
            extra_body=extra_body,
            cast=AddedRows,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def update(
        self,
        id: str,
        *,
        ops: Sequence[Union[CellOp, Dict[str, Any]]],
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Patched:
        """`PATCH /api/v1/databases/{id}/rows`"""
        return self._client._call(
            "PATCH",
            f"/databases/{_p(id)}/rows",
            body={"ops": ops},
            extra_body=extra_body,
            cast=Patched,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def delete(
        self,
        id: str,
        *,
        ids: Sequence[str],
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Seq:
        """`DELETE /api/v1/databases/{id}/rows`"""
        return self._client._call(
            "DELETE",
            f"/databases/{_p(id)}/rows",
            body={"ids": ids},
            extra_body=extra_body,
            cast=Seq,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def delete_one(
        self,
        id: str,
        row: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Seq:
        """`DELETE /api/v1/databases/{id}/rows/{row}`"""
        return self._client._call(
            "DELETE",
            f"/databases/{_p(id)}/rows/{_p(row)}",
            cast=Seq,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class DatabasesSchemaResource:
    """`client.databases.schema`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def update(
        self,
        id: str,
        *,
        ops: Sequence[Mapping[str, Any]],
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> SchemaChanged:
        """`PATCH /api/v1/databases/{id}/schema`"""
        return self._client._call(
            "PATCH",
            f"/databases/{_p(id)}/schema",
            body={"ops": ops},
            extra_body=extra_body,
            cast=SchemaChanged,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def undo(
        self,
        id: str,
        *,
        seq: int,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> SchemaUndone:
        """`POST /api/v1/databases/{id}/schema/undo`"""
        return self._client._call(
            "POST",
            f"/databases/{_p(id)}/schema/undo",
            body={"seq": seq},
            extra_body=extra_body,
            cast=SchemaUndone,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class DatabasesViewsResource:
    """`client.databases.views`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def create(
        self,
        id: str,
        *,
        body: Mapping[str, Any],
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> DbView:
        """加一个视图（不给 type 是表格），返回它（带上新的 id）。

        `POST /api/v1/databases/{id}/views`
        """
        return self._client._call(
            "POST",
            f"/databases/{_p(id)}/views",
            body=body,
            cast=DbView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def replace(
        self,
        id: str,
        *,
        body: PutViews,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> List[DbView]:
        """整个换掉：`[...]` 或 `{ views: [...] }`。

        `PUT /api/v1/databases/{id}/views`
        """
        return self._client._call(
            "PUT",
            f"/databases/{_p(id)}/views",
            body=body,
            unwrap="views",
            cast=List[DbView],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def update(
        self,
        id: str,
        view: str,
        *,
        body: Mapping[str, Any],
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> DbView:
        """改一个视图的几项：给了的字段覆盖，null 去掉。返回改好的视图。

        `PATCH /api/v1/databases/{id}/views/{view}`
        """
        return self._client._call(
            "PATCH",
            f"/databases/{_p(id)}/views/{_p(view)}",
            body=body,
            cast=DbView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def delete(
        self,
        id: str,
        view: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """删一个视图（最后一个不能删）。

        `DELETE /api/v1/databases/{id}/views/{view}`
        """
        return self._client._call(
            "DELETE",
            f"/databases/{_p(id)}/views/{_p(view)}",
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class DatabasesResource:
    """`client.databases`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    @cached_property
    def history(self) -> DatabasesHistoryResource:
        return DatabasesHistoryResource(self._client)

    @cached_property
    def rows(self) -> DatabasesRowsResource:
        return DatabasesRowsResource(self._client)

    @cached_property
    def schema(self) -> DatabasesSchemaResource:
        return DatabasesSchemaResource(self._client)

    @cached_property
    def views(self) -> DatabasesViewsResource:
        return DatabasesViewsResource(self._client)

    def create(
        self,
        ws: str,
        *,
        after: Union[str, None, NotGiven] = NOT_GIVEN,
        parent_id: Union[str, None, NotGiven] = NOT_GIVEN,
        schema: Union[Mapping[str, Any], None, NotGiven] = NOT_GIVEN,
        title: Union[str, None, NotGiven] = NOT_GIVEN,
        views: Union[Sequence[Mapping[str, Any]], None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> DbInfo:
        """`POST /api/v1/workspaces/{ws}/databases`"""
        return self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/databases",
            body={"after": after, "parent_id": parent_id, "schema": schema, "title": title, "views": views},
            extra_body=extra_body,
            cast=DbInfo,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def import_csv(
        self,
        ws: str,
        csv: Union[str, bytes],
        *,
        title: Union[str, NotGiven] = NOT_GIVEN,
        parent_id: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> DbInfo:
        """导入 CSV：multipart 的 `file`（和可选的 `title`、`parent_id`），或者原始正文（`?title=`）。

        `POST /api/v1/workspaces/{ws}/databases/import`
        """
        return self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/databases/import",
            query={"title": title, "parent_id": parent_id},
            content=_csv_body(csv),
            headers={"content-type": "text/csv; charset=utf-8"},
            cast=DbInfo,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def get(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> DbInfo:
        """库的页面、表结构、视图、现在的 seq。

        `GET /api/v1/databases/{id}`
        """
        return self._client._call(
            "GET",
            f"/databases/{_p(id)}",
            cast=DbInfo,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def query(
        self,
        id: str,
        *,
        filter: Union[Mapping[str, Any], None, NotGiven] = NOT_GIVEN,
        group_by: Union[str, None, NotGiven] = NOT_GIVEN,
        limit: Union[int, None, NotGiven] = NOT_GIVEN,
        offset: Union[int, None, NotGiven] = NOT_GIVEN,
        search: Union[str, None, NotGiven] = NOT_GIVEN,
        sorts: Union[Sequence[Mapping[str, Any]], None, NotGiven] = NOT_GIVEN,
        totals: Union[Mapping[str, Any], None, NotGiven] = NOT_GIVEN,
        view_id: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> QueryResult:
        """服务器算的查询：给了 view_id 就从那个视图出发，别的字段覆盖它。

        `POST /api/v1/databases/{id}/query`
        """
        return self._client._call(
            "POST",
            f"/databases/{_p(id)}/query",
            body={"filter": filter, "group_by": group_by, "limit": limit, "offset": offset, "search": search, "sorts": sorts, "totals": totals, "view_id": view_id},
            extra_body=extra_body,
            cast=QueryResult,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def export_csv(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> bytes:
        """导出 CSV（UTF-8，按第一个视图的列）。

        `GET /api/v1/databases/{id}/export.csv`
        """
        return self._client._call(
            "GET",
            f"/databases/{_p(id)}/export.csv",
            cast=bytes,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def press_button(
        self,
        id: str,
        row: str,
        key: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Pressed:
        """按一行上的按钮：按设置改属性，有 `comment` 的在这一行上发一条评论（可以叫 Agent）。

        `POST /api/v1/databases/{id}/button/{row}/{key}`
        """
        return self._client._call(
            "POST",
            f"/databases/{_p(id)}/button/{_p(row)}/{_p(key)}",
            cast=Pressed,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class FilesResource:
    """`client.files`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def upload(
        self,
        ws: str,
        file: FileTypes,
        filename: Optional[str] = None,
        content_type: Optional[str] = None,
        *,
        page_id: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Uploaded:
        """上传文件：`multipart/form-data` 的 `file` 字段，或者原始正文 + `X-Filename` 头（文件名按网址规则编码）。大小上限见 OAA_MAX_UPLOAD_MB。图片会算宽高和 blurhash，音视频算时长。

        `POST /api/v1/workspaces/{ws}/files`
        """
        return self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/files",
            query={"page_id": page_id},
            files=_file_part(file, filename, content_type),
            cast=Uploaded,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def download(
        self,
        id: str,
        *,
        w: Union[int, NotGiven] = NOT_GIVEN,
        exp: Union[int, NotGiven] = NOT_GIVEN,
        sig: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> bytes:
        """同 `/files/{id}/{name}`，不带文件名。

        `GET /api/v1/files/{id}`
        """
        return self._client._call(
            "GET",
            f"/files/{_p(id)}",
            query={"w": w, "exp": exp, "sig": sig},
            cast=bytes,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def download_named(
        self,
        id: str,
        name: str,
        *,
        w: Union[int, NotGiven] = NOT_GIVEN,
        exp: Union[int, NotGiven] = NOT_GIVEN,
        sig: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> bytes:
        """下载上传的文件：原来的类型；带 ETag、长缓存、Range。`?w=` 给图片的缩略图（WebP）。SVG、HTML 之类带 `Content-Security-Policy: sandbox`，SVG 当附件下载。不是这个工作区的成员当不存在（404）。带了有效的签名（`?exp=&sig=`，见 `POST /files/sign`）就不用登录；签名过期了或者不对回 403（登录了、看得到的照样给）。

        `GET /api/v1/files/{id}/{name}`
        """
        return self._client._call(
            "GET",
            f"/files/{_p(id)}/{_p(name)}",
            query={"w": w, "exp": exp, "sig": sig},
            cast=bytes,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def media(
        self,
        hash: str,
        *,
        w: Union[int, NotGiven] = NOT_GIVEN,
        exp: Union[int, NotGiven] = NOT_GIVEN,
        sig: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> bytes:
        """转存的外部图片（链接卡片的封面、头像之类），按内容的 hash。登录了就能看，带了有效的签名（`?exp=&sig=`）也行。`?w=` 给缩略图（WebP），支持 Range。

        `GET /api/v1/media/{hash}`
        """
        return self._client._call(
            "GET",
            f"/media/{_p(hash)}",
            query={"w": w, "exp": exp, "sig": sig},
            cast=bytes,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def sign(
        self,
        *,
        urls: Sequence[str],
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> SignedFileUrls:
        """给文件、转存的图片签名，拿到不用登录就能打开的地址（`<img>`、链接带不了 `Authorization`：跨域 iframe、Web Component、宿主自己渲染的 HTML 用）。签名不包含 `w` 和文件名，拿到以后可以自己加 `w=`。只签调用者看得到的；拿到地址的人在有效期内不登录也能打开，别外传。

        `POST /api/v1/files/sign`
        """
        return self._client._call(
            "POST",
            "/files/sign",
            body={"urls": urls},
            extra_body=extra_body,
            cast=SignedFileUrls,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def copy(
        self,
        id: str,
        *,
        page_id: str,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Uploaded:
        """把一个上传文件复制到某个节点（编辑器粘贴、拖进来别处的图片和文件时调）：新文件和原来的共用同一份内容，归属是这个节点（能看到这个节点的人能读）。要能读原来的文件、能写这个节点。原来的归属已经是它就原样返回；没有归属、是自己传的就直接归过去。同一个节点里已经有内容和名字都一样的文件时返回那一个。读不了的文件、看不到的节点是 404，能看不能写是 403。

        `POST /api/v1/files/{id}/copy`
        """
        return self._client._call(
            "POST",
            f"/files/{_p(id)}/copy",
            body={"page_id": page_id},
            extra_body=extra_body,
            cast=Uploaded,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class GroupsMembersResource:
    """`client.groups.members`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def add(
        self,
        id: str,
        user_id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Group:
        """加进组（管理员）。要是这个工作区的成员（人或 agent）；已经在组里也是 200。

        `PUT /api/v1/groups/{id}/members/{user_id}`
        """
        return self._client._call(
            "PUT",
            f"/groups/{_p(id)}/members/{_p(user_id)}",
            cast=Group,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def remove(
        self,
        id: str,
        user_id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Group:
        """移出组（管理员）。不在组里 404。

        `DELETE /api/v1/groups/{id}/members/{user_id}`
        """
        return self._client._call(
            "DELETE",
            f"/groups/{_p(id)}/members/{_p(user_id)}",
            cast=Group,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class GroupsResource:
    """`client.groups`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    @cached_property
    def members(self) -> GroupsMembersResource:
        return GroupsMembersResource(self._client)

    def list(
        self,
        ws: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> List[Group]:
        """`GET /api/v1/workspaces/{ws}/groups`"""
        return self._client._call(
            "GET",
            f"/workspaces/{_p(ws)}/groups",
            unwrap="groups",
            cast=List[Group],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def create(
        self,
        ws: str,
        *,
        name: str,
        about: Union[str, None, NotGiven] = NOT_GIVEN,
        external: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Group:
        """建组（管理员）。名字重复 409 `name_taken`。

        `POST /api/v1/workspaces/{ws}/groups`
        """
        return self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/groups",
            body={"about": about, "external": external, "name": name},
            extra_body=extra_body,
            cast=Group,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def get(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> GroupDetail:
        """组和组员（工作区成员都能看）：members 是组员列表。

        `GET /api/v1/groups/{id}`
        """
        return self._client._call(
            "GET",
            f"/groups/{_p(id)}",
            cast=GroupDetail,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def update(
        self,
        id: str,
        *,
        about: Union[str, None, NotGiven] = NOT_GIVEN,
        external: Union[str, None, NotGiven] = NOT_GIVEN,
        name: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Group:
        """改组名、说明、OIDC 组名（管理员）。名字重复 409 `name_taken`。

        `PATCH /api/v1/groups/{id}`
        """
        return self._client._call(
            "PATCH",
            f"/groups/{_p(id)}",
            body={"about": about, "external": external, "name": name},
            extra_body=extra_body,
            cast=Group,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def delete(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """删组（管理员），授权单子里给这个组的一起删。

        `DELETE /api/v1/groups/{id}`
        """
        return self._client._call(
            "DELETE",
            f"/groups/{_p(id)}",
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class InvitesResource:
    """`client.invites`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def get(
        self,
        token: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> InviteInfo:
        """打开邀请链接时看的：哪个工作区、什么角色、谁邀请的。不用登录。

        `GET /api/v1/invites/{token}`
        """
        return self._client._call(
            "GET",
            f"/invites/{_p(token)}",
            cast=InviteInfo,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def accept(
        self,
        token: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Me:
        """接受邀请，加入工作区（已经在里面的不降角色）。返回加入后的 /me。

        `POST /api/v1/invites/{token}/accept`
        """
        return self._client._call(
            "POST",
            f"/invites/{_p(token)}/accept",
            cast=Me,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def list(
        self,
        ws: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> List[InviteView]:
        """`GET /api/v1/workspaces/{ws}/invites`"""
        return self._client._call(
            "GET",
            f"/workspaces/{_p(ws)}/invites",
            unwrap="invites",
            cast=List[InviteView],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def create(
        self,
        ws: str,
        *,
        role: str,
        expires_in: Union[int, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> InviteView:
        """`POST /api/v1/workspaces/{ws}/invites`"""
        return self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/invites",
            body={"expires_in": expires_in, "role": role},
            extra_body=extra_body,
            cast=InviteView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def revoke(
        self,
        ws: str,
        token: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """`DELETE /api/v1/workspaces/{ws}/invites/{token}`"""
        return self._client._call(
            "DELETE",
            f"/workspaces/{_p(ws)}/invites/{_p(token)}",
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class LinksResource:
    """`client.links`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def unfurl(
        self,
        *,
        url: str,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> UnfurlCard:
        """解析一个网址成卡片：上传的文件直接从库里给，本站的库给视图列表，别的网址去抓（有缓存，图片转存到 /media）。

        `GET /api/v1/unfurl`
        """
        return self._client._call(
            "GET",
            "/unfurl",
            query={"url": url},
            cast=UnfurlCard,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class MeNotificationsResource:
    """`client.me.notifications`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        *,
        after: Union[int, NotGiven] = NOT_GIVEN,
        cursor: Union[str, NotGiven] = NOT_GIVEN,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> CursorPage[InboxNotification]:
        """`GET /api/v1/me/notifications`"""
        return self._client._call_page(
            "GET",
            "/me/notifications",
            query={"after": after, "cursor": cursor, "limit": limit},
            model=Inbox,
            items="notifications",
            item=InboxNotification,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def mark_read(
        self,
        *,
        all: Union[bool, NotGiven] = NOT_GIVEN,
        ids: Union[Sequence[int], None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> ReadCount:
        """`POST /api/v1/me/notifications/read`"""
        return self._client._call(
            "POST",
            "/me/notifications/read",
            body={"all": all, "ids": ids},
            extra_body=extra_body,
            cast=ReadCount,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class MeResource:
    """`client.me`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    @cached_property
    def notifications(self) -> MeNotificationsResource:
        return MeNotificationsResource(self._client)

    def get(
        self,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Me:
        """`GET /api/v1/me`"""
        return self._client._call(
            "GET",
            "/me",
            cast=Me,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def update(
        self,
        *,
        avatar: Union[str, None, NotGiven] = NOT_GIVEN,
        locale: Union[str, None, NotGiven] = NOT_GIVEN,
        name: Union[str, None, NotGiven] = NOT_GIVEN,
        timezone: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Me:
        """`PATCH /api/v1/me`"""
        return self._client._call(
            "PATCH",
            "/me",
            body={"avatar": avatar, "locale": locale, "name": name, "timezone": timezone},
            extra_body=extra_body,
            cast=Me,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def change_password(
        self,
        *,
        current: str,
        new: str,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """改密码（本地登录）。别的会话都退出，这次请求用的会话保留。

        `POST /api/v1/me/password`
        """
        return self._client._call(
            "POST",
            "/me/password",
            body={"current": current, "new": new},
            extra_body=extra_body,
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class PagesAccessResource:
    """`client.pages.access`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def get(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> AccessView:
        """`GET /api/v1/pages/{id}/access`"""
        return self._client._call(
            "GET",
            f"/pages/{_p(id)}/access",
            cast=AccessView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def set(
        self,
        id: str,
        *,
        inherit: bool,
        general: Union[str, None, NotGiven] = NOT_GIVEN,
        grants: Union[Sequence[Union[GrantInput, Dict[str, Any]]], None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> AccessView:
        """改访问设置：要有这个节点的完全权限（full）。改完后自己不再是 full 时拒绝（`400 would_lock_out`，管理员不受限制）；
        从继承改成自己设置时，单子自动加上自己（full）。行不能单独设。

        `PUT /api/v1/pages/{id}/access`
        """
        return self._client._call(
            "PUT",
            f"/pages/{_p(id)}/access",
            body={"general": general, "grants": grants, "inherit": inherit},
            extra_body=extra_body,
            cast=AccessView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class PagesBlocksResource:
    """`client.pages.blocks`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def insert(
        self,
        id: str,
        *,
        markdown: str,
        after: Union[str, None, NotGiven] = NOT_GIVEN,
        base: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> BlockIds:
        """`POST /api/v1/pages/{id}/blocks`"""
        return self._client._call(
            "POST",
            f"/pages/{_p(id)}/blocks",
            body={"after": after, "base": base, "markdown": markdown},
            extra_body=extra_body,
            cast=BlockIds,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def get(
        self,
        id: str,
        block_id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> BlockContent:
        """`GET /api/v1/pages/{id}/blocks/{block_id}`"""
        return self._client._call(
            "GET",
            f"/pages/{_p(id)}/blocks/{_p(block_id)}",
            cast=BlockContent,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def replace(
        self,
        id: str,
        block_id: str,
        *,
        markdown: str,
        after: Union[str, None, NotGiven] = NOT_GIVEN,
        base: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> BlockIds:
        """`PUT /api/v1/pages/{id}/blocks/{block_id}`"""
        return self._client._call(
            "PUT",
            f"/pages/{_p(id)}/blocks/{_p(block_id)}",
            body={"after": after, "base": base, "markdown": markdown},
            extra_body=extra_body,
            cast=BlockIds,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def delete(
        self,
        id: str,
        block_id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """`DELETE /api/v1/pages/{id}/blocks/{block_id}`"""
        return self._client._call(
            "DELETE",
            f"/pages/{_p(id)}/blocks/{_p(block_id)}",
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class PagesContentResource:
    """`client.pages.content`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def get(
        self,
        id: str,
        *,
        format: Union[str, NotGiven] = NOT_GIVEN,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Content:
        """`GET /api/v1/pages/{id}/content`"""
        return self._client._call(
            "GET",
            f"/pages/{_p(id)}/content",
            query={"format": format, "limit": limit},
            cast=Content,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def replace(
        self,
        id: str,
        *,
        base: Union[str, None, NotGiven] = NOT_GIVEN,
        doc: Union[Union[DocNode, Dict[str, Any]], None, NotGiven] = NOT_GIVEN,
        markdown: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """`PUT /api/v1/pages/{id}/content`"""
        return self._client._call(
            "PUT",
            f"/pages/{_p(id)}/content",
            body={"base": base, "doc": doc, "markdown": markdown},
            extra_body=extra_body,
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class PagesShareResource:
    """`client.pages.share`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def get(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Optional[ShareView]:
        """`GET /api/v1/pages/{id}/share`"""
        return self._client._call_or_none(
            "GET",
            f"/pages/{_p(id)}/share",
            cast=ShareView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def enable(
        self,
        id: str,
        *,
        include_children: Union[bool, NotGiven] = NOT_GIVEN,
        indexable: Union[bool, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> ShareView:
        """打开分享或改设置（已经分享了的，链接不变）。

        `POST /api/v1/pages/{id}/share`
        """
        return self._client._call(
            "POST",
            f"/pages/{_p(id)}/share",
            body={"include_children": include_children, "indexable": indexable},
            extra_body=extra_body,
            cast=ShareView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def disable(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """关掉分享，链接马上失效。

        `DELETE /api/v1/pages/{id}/share`
        """
        return self._client._call(
            "DELETE",
            f"/pages/{_p(id)}/share",
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class PagesSuggestionsResource:
    """`client.pages.suggestions`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Any:
        """页面里的建议（一次改动一组），按在文档里第一次出现的位置排。

        `GET /api/v1/pages/{id}/suggestions`
        """
        return self._client._call(
            "GET",
            f"/pages/{_p(id)}/suggestions",
            cast=object,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def accept(
        self,
        id: str,
        sid: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Resolved:
        """接受一组建议：插入的字留下、删除的字和块去掉。是一次正常的编辑（网页上实时看到，进历史）；
        发 SSE `page.suggestions`，建议是 agent 提的就给它发一条 `suggestion` 通知。要能编辑这一页。

        `POST /api/v1/pages/{id}/suggestions/{sid}/accept`
        """
        return self._client._call(
            "POST",
            f"/pages/{_p(id)}/suggestions/{_p(sid)}/accept",
            cast=Resolved,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def reject(
        self,
        id: str,
        sid: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Resolved:
        """拒绝一组建议：插入的字和块去掉、删除的字留下。其他同接受。

        `POST /api/v1/pages/{id}/suggestions/{sid}/reject`
        """
        return self._client._call(
            "POST",
            f"/pages/{_p(id)}/suggestions/{_p(sid)}/reject",
            cast=Resolved,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def resolve(
        self,
        id: str,
        *,
        action: SuggestAction,
        author: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Resolved:
        """全部（或某个人、某个 agent 提的全部）建议一起接受或拒绝，一次编辑。返回处理了哪些编号。

        `POST /api/v1/pages/{id}/suggestions/resolve`
        """
        return self._client._call(
            "POST",
            f"/pages/{_p(id)}/suggestions/resolve",
            body={"action": action, "author": author},
            extra_body=extra_body,
            cast=Resolved,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class PagesVersionsResource:
    """`client.pages.versions`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        id: str,
        *,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        cursor: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> CursorPage[VersionMeta]:
        """`GET /api/v1/pages/{id}/versions`"""
        return self._client._call_page(
            "GET",
            f"/pages/{_p(id)}/versions",
            query={"limit": limit, "cursor": cursor},
            model=VersionList,
            items="versions",
            item=VersionMeta,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def create(
        self,
        id: str,
        *,
        label: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> VersionMeta:
        """`POST /api/v1/pages/{id}/versions`"""
        return self._client._call(
            "POST",
            f"/pages/{_p(id)}/versions",
            body={"label": label},
            extra_body=extra_body,
            cast=VersionMeta,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def get(
        self,
        id: str,
        v: int,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> VersionContent:
        """`GET /api/v1/pages/{id}/versions/{v}`"""
        return self._client._call(
            "GET",
            f"/pages/{_p(id)}/versions/{_p(v)}",
            cast=VersionContent,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def diff(
        self,
        id: str,
        v: int,
        *,
        to: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> VersionDiff:
        """`GET /api/v1/pages/{id}/versions/{v}/diff`"""
        return self._client._call(
            "GET",
            f"/pages/{_p(id)}/versions/{_p(v)}/diff",
            query={"to": to},
            cast=VersionDiff,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def restore(
        self,
        id: str,
        v: int,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Restored:
        """`POST /api/v1/pages/{id}/versions/{v}/restore`"""
        return self._client._call(
            "POST",
            f"/pages/{_p(id)}/versions/{_p(v)}/restore",
            cast=Restored,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class PagesResource:
    """`client.pages`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    @cached_property
    def access(self) -> PagesAccessResource:
        return PagesAccessResource(self._client)

    @cached_property
    def blocks(self) -> PagesBlocksResource:
        return PagesBlocksResource(self._client)

    @cached_property
    def content(self) -> PagesContentResource:
        return PagesContentResource(self._client)

    @cached_property
    def share(self) -> PagesShareResource:
        return PagesShareResource(self._client)

    @cached_property
    def suggestions(self) -> PagesSuggestionsResource:
        return PagesSuggestionsResource(self._client)

    @cached_property
    def versions(self) -> PagesVersionsResource:
        return PagesVersionsResource(self._client)

    def list(
        self,
        ws: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> List[Page]:
        """`GET /api/v1/workspaces/{ws}/pages`"""
        return self._client._call(
            "GET",
            f"/workspaces/{_p(ws)}/pages",
            unwrap="pages",
            cast=List[Page],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def create(
        self,
        ws: str,
        *,
        after: Union[str, None, NotGiven] = NOT_GIVEN,
        icon: Union[str, None, NotGiven] = NOT_GIVEN,
        parent_id: Union[str, None, NotGiven] = NOT_GIVEN,
        title: Union[str, None, NotGiven] = NOT_GIVEN,
        markdown: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Page:
        """`POST /api/v1/workspaces/{ws}/pages`"""
        page = self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/pages",
            body={"after": after, "icon": icon, "parent_id": parent_id, "title": title},
            extra_body=extra_body,
            cast=Page,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )
        if not isinstance(markdown, NotGiven):
            # 两步：先建页面，再写正文
            self._client._call(
                "PUT",
                f"/pages/{_p(page.id)}/content",
                body={"markdown": markdown},
                cast=type(None),
                extra_headers=extra_headers,
                extra_query=extra_query,
                timeout=timeout,
            )
        return page

    def get(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Page:
        """`GET /api/v1/pages/{id}`"""
        return self._client._call(
            "GET",
            f"/pages/{_p(id)}",
            cast=Page,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def update(
        self,
        id: str,
        *,
        after: Union[str, None, NotGiven] = NOT_GIVEN,
        icon: Union[str, None, NotGiven] = NOT_GIVEN,
        parent_id: Union[str, None, NotGiven] = NOT_GIVEN,
        title: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Page:
        """`PATCH /api/v1/pages/{id}`"""
        return self._client._call(
            "PATCH",
            f"/pages/{_p(id)}",
            body={"after": after, "icon": icon, "parent_id": parent_id, "title": title},
            extra_body=extra_body,
            cast=Page,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def delete(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Deleted:
        """`DELETE /api/v1/pages/{id}`"""
        return self._client._call(
            "DELETE",
            f"/pages/{_p(id)}",
            cast=Deleted,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def authors(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Dict[str, AuthorRef]:
        """`GET /api/v1/pages/{id}/authors`"""
        return self._client._call(
            "GET",
            f"/pages/{_p(id)}/authors",
            unwrap="clients",
            cast=Dict[str, AuthorRef],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def export(
        self,
        id: str,
        *,
        format: Union[ExportFormat, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> bytes:
        """导出一页（附件下载，文件名用标题）。看到的是原文：修订建议按全部拒绝，占位块跳过；本站的相对地址（图片、文件、页面）
        拼成绝对地址。`docx` 是服务器生成的 Word：图片从存储里取（取不到的写成链接），内嵌的数据库视图导出成表格（最多 1000 行）。

        `GET /api/v1/pages/{id}/export`
        """
        return self._client._call(
            "GET",
            f"/pages/{_p(id)}/export",
            query={"format": format},
            cast=bytes,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def import_(
        self,
        ws: str,
        content: BodyTypes,
        content_type: Optional[str] = None,
        *,
        parent_id: Union[str, NotGiven] = NOT_GIVEN,
        title: Union[str, NotGiven] = NOT_GIVEN,
        filename: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Page:
        """导入 Markdown 或 Word，建出一个新文档，返回页面（同新建页面）。请求体是文件本身（按 Content-Type 认格式，
        认不出按 `filename` 的扩展名），也可以是 multipart 的 `file` 字段。Word 里的图片存成这一页的附件。
        最大 20 MB（超了 413 `too_large`）；读不了 400 `invalid_document`。

        `POST /api/v1/workspaces/{ws}/import`
        """
        _data, _ctype, _fname = _raw_body(content, content_type)
        return self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/import",
            query={"parent_id": parent_id, "title": title, "filename": filename if not isinstance(filename, NotGiven) or _fname is None else _fname},
            content=_data,
            headers={"content-type": _ctype},
            cast=Page,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class ThreadsResource:
    """`client.threads`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        id: str,
        *,
        resolved: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> List[ThreadView]:
        """`GET /api/v1/pages/{id}/comments`"""
        return self._client._call(
            "GET",
            f"/pages/{_p(id)}/comments",
            query={"resolved": resolved},
            unwrap="threads",
            cast=List[ThreadView],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def create(
        self,
        id: str,
        *,
        body: str,
        anchor: Union[Union[Anchor, Dict[str, Any]], None, NotGiven] = NOT_GIVEN,
        notify: Union[Notify, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> ThreadView:
        """`POST /api/v1/pages/{id}/comments`"""
        return self._client._call(
            "POST",
            f"/pages/{_p(id)}/comments",
            body={"anchor": anchor, "body": body, "notify": notify},
            extra_body=extra_body,
            cast=ThreadView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def update(
        self,
        id: str,
        *,
        resolved: bool,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> ThreadView:
        """`PATCH /api/v1/threads/{id}`"""
        return self._client._call(
            "PATCH",
            f"/threads/{_p(id)}",
            body={"resolved": resolved},
            extra_body=extra_body,
            cast=ThreadView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def reply(
        self,
        id: str,
        *,
        body: str,
        notify: Union[Notify, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> CommentView:
        """`POST /api/v1/threads/{id}/comments`"""
        return self._client._call(
            "POST",
            f"/threads/{_p(id)}/comments",
            body={"body": body, "notify": notify},
            extra_body=extra_body,
            cast=CommentView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class TrashResource:
    """`client.trash`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        ws: str,
        *,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        cursor: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> CursorPage[TrashItem]:
        """`GET /api/v1/workspaces/{ws}/trash`"""
        return self._client._call_page(
            "GET",
            f"/workspaces/{_p(ws)}/trash",
            query={"limit": limit, "cursor": cursor},
            model=TrashList,
            items="items",
            item=TrashItem,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def restore(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> RestoredPage:
        """`POST /api/v1/trash/{id}/restore`"""
        return self._client._call(
            "POST",
            f"/trash/{_p(id)}/restore",
            cast=RestoredPage,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def purge(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """`DELETE /api/v1/trash/{id}`"""
        return self._client._call(
            "DELETE",
            f"/trash/{_p(id)}",
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class TypesResource:
    """`client.types`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        ws: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> List[TypeSummary]:
        """类型列表：内置、工作区装的、原生的。

        `GET /api/v1/workspaces/{ws}/types`
        """
        return self._client._call(
            "GET",
            f"/workspaces/{_p(ws)}/types",
            unwrap="types",
            cast=List[TypeSummary],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def get(
        self,
        ws: str,
        id: str,
        *,
        version: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> TypeDetail:
        """类型的详情。原生类型（doc、database）没有 meta、文件，skill 是一段说明。

        `GET /api/v1/workspaces/{ws}/types/{id}`
        """
        return self._client._call(
            "GET",
            f"/workspaces/{_p(ws)}/types/{_p(id)}",
            query={"version": version},
            cast=TypeDetail,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def file(
        self,
        ws: str,
        id: str,
        path: str,
        *,
        version: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> bytes:
        """类型的文件的原始字节。一律带 `Content-Disposition: attachment`、`X-Content-Type-Options: nosniff`、`Content-Security-Policy: sandbox`；HTML、脚本、XML 按 `text/plain; charset=utf-8` 给。支持 ETag。

        `GET /api/v1/workspaces/{ws}/types/{id}/files/{path}`
        """
        return self._client._call(
            "GET",
            f"/workspaces/{_p(ws)}/types/{_p(id)}/files/{_p(path)}",
            query={"version": version},
            cast=bytes,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def install(
        self,
        ws: str,
        *,
        url: str,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> TypeSummary:
        """装一个类型（工作区管理员才行）。请求体是 zip（`application/zip`），或 JSON `{ "url": "https://…/x.zip" }`（不连内网地址，大小上限同作品）。zip 里所有文件都在同一个顶层目录下时去掉这一层。类型不合规 400 `invalid_type`（message 说明是哪一项），运行时版本不认识 400 `unsupported_runtime`；同一 id、同一版本已装，或者和内置类型重名，409 `type_exists`。

        `POST /api/v1/workspaces/{ws}/types`
        """
        return self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/types",
            body={"url": url},
            extra_body=extra_body,
            cast=TypeSummary,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def uninstall(
        self,
        ws: str,
        id: str,
        *,
        version: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> TypeRemoved:
        """卸载：给了 version 只卸这一版，否则所有版本。还有作品（不算回收站里的）在用要卸掉的大版本（同一大版本没有别的版本留下）时 409 `type_in_use`，`error.count` 是作品数。内置、原生类型不能卸（400）。卸掉以后不再被引用的文件会被回收。

        `DELETE /api/v1/workspaces/{ws}/types/{id}`
        """
        return self._client._call(
            "DELETE",
            f"/workspaces/{_p(ws)}/types/{_p(id)}",
            query={"version": version},
            cast=TypeRemoved,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class WorkspacesAuditResource:
    """`client.workspaces.audit`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        ws: str,
        *,
        before: Union[str, NotGiven] = NOT_GIVEN,
        cursor: Union[str, NotGiven] = NOT_GIVEN,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        action: Union[str, NotGiven] = NOT_GIVEN,
        actor: Union[str, NotGiven] = NOT_GIVEN,
        target: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> CursorPage[AuditRow]:
        """审计日志（工作区的所有者、管理员）：谁在什么时候做了什么，新的在前。动作见 docs/m5-contract.md §4。

        `GET /api/v1/workspaces/{ws}/audit`
        """
        return self._client._call_page(
            "GET",
            f"/workspaces/{_p(ws)}/audit",
            query={"before": before, "cursor": cursor, "limit": limit, "action": action, "actor": actor, "target": target},
            model=AuditList,
            items="items",
            item=AuditRow,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def export_csv(
        self,
        ws: str,
        *,
        before: Union[str, NotGiven] = NOT_GIVEN,
        cursor: Union[str, NotGiven] = NOT_GIVEN,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        action: Union[str, NotGiven] = NOT_GIVEN,
        actor: Union[str, NotGiven] = NOT_GIVEN,
        target: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> bytes:
        """审计日志导出成 CSV（UTF-8 带 BOM），参数和列表一样，按编号倒序一批批流式输出。列：id、at（UTC 时间）、actor_id、actor_name、actor_kind、action、target_type、target_id、target_name、detail（JSON）、ip、user_agent。`=`、`+`、`-`、`@` 开头的格子前面加 `'`。

        `GET /api/v1/workspaces/{ws}/audit.csv`
        """
        return self._client._call(
            "GET",
            f"/workspaces/{_p(ws)}/audit.csv",
            query={"before": before, "cursor": cursor, "limit": limit, "action": action, "actor": actor, "target": target},
            cast=bytes,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class WorkspacesMembersResource:
    """`client.workspaces.members`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        ws: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> MemberList:
        """`GET /api/v1/workspaces/{ws}/members`"""
        return self._client._call(
            "GET",
            f"/workspaces/{_p(ws)}/members",
            cast=MemberList,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def set_role(
        self,
        ws: str,
        user: str,
        *,
        role: str,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> MemberRole:
        """`PATCH /api/v1/workspaces/{ws}/members/{user}`"""
        return self._client._call(
            "PATCH",
            f"/workspaces/{_p(ws)}/members/{_p(user)}",
            body={"role": role},
            extra_body=extra_body,
            cast=MemberRole,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def remove(
        self,
        ws: str,
        user: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """`DELETE /api/v1/workspaces/{ws}/members/{user}`"""
        return self._client._call(
            "DELETE",
            f"/workspaces/{_p(ws)}/members/{_p(user)}",
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class WorkspacesSettingsResource:
    """`client.workspaces.settings`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    def get(
        self,
        ws: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> WsSettingsBody:
        """工作区的设置（所有者、管理员）：内容 CSP 白名单、sample 用的模型、谁能装类型。

        `GET /api/v1/workspaces/{ws}/settings`
        """
        return self._client._call(
            "GET",
            f"/workspaces/{_p(ws)}/settings",
            cast=WsSettingsBody,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def update(
        self,
        ws: str,
        *,
        content_csp_sources: Union[Sequence[str], None, NotGiven] = NOT_GIVEN,
        sample: Union[Union[SamplePatch, Dict[str, Any]], None, NotGiven] = NOT_GIVEN,
        types_install: Union[TypesInstall, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> WsSettingsBody:
        """改工作区的设置（所有者、管理员），只改给了的项。

        - `content_csp_sources`：每一项只能是 `https://主机[:端口]`、`https://*.主机`，或者 `http://localhost[:端口]`、`http://127.0.0.1[:端口]`，最多 50 项；null 回到服务器的默认，`[]` 是都不许。改了马上生效。
        - `sample`：只改给了的项，给 null 或空字符串是清掉这一项（回到服务器的配置）；`sample: null` 全部清掉。`api_key` 只能写不能读，明文存在库里（数据库的备份里也有）。换了 `base_url` 时不会用服务器的 key；工作区填的地址只能是公网地址。`rate` 是数字或 `"30/min"`。
        - `types_install`：`admins`（默认）或 `editors`。

        每次改都记一条审计 `settings.changed`（只记改了哪些项）。

        `PATCH /api/v1/workspaces/{ws}/settings`
        """
        return self._client._call(
            "PATCH",
            f"/workspaces/{_p(ws)}/settings",
            body={"content_csp_sources": content_csp_sources, "sample": sample, "types_install": types_install},
            extra_body=extra_body,
            cast=WsSettingsBody,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class WorkspacesResource:
    """`client.workspaces`"""

    def __init__(self, client: SyncAPIClient) -> None:
        self._client = client

    @cached_property
    def audit(self) -> WorkspacesAuditResource:
        return WorkspacesAuditResource(self._client)

    @cached_property
    def members(self) -> WorkspacesMembersResource:
        return WorkspacesMembersResource(self._client)

    @cached_property
    def settings(self) -> WorkspacesSettingsResource:
        return WorkspacesSettingsResource(self._client)

    def update(
        self,
        ws: str,
        *,
        icon: Union[str, None, NotGiven] = NOT_GIVEN,
        name: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Workspace:
        """改工作区的名字、图标（admin 以上）。

        `PATCH /api/v1/workspaces/{ws}`
        """
        return self._client._call(
            "PATCH",
            f"/workspaces/{_p(ws)}",
            body={"icon": icon, "name": name},
            extra_body=extra_body,
            cast=Workspace,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def events(
        self,
        ws: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> EventStream:
        """SSE：工作区的实时事件，事件名和数据见 webhooks（page.created、db.changed……）。慢了会收到 resync。

        `GET /api/v1/workspaces/{ws}/events`
        """
        return self._client._stream(
            f"/workspaces/{_p(ws)}/events",
            kind="workspace",
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class SyncResources(SyncAPIClient):
    """客户端上的资源和方法（生成的）；Client / AsyncClient 继承它。"""

    @cached_property
    def agent(self) -> AgentResource:
        return AgentResource(self)

    @cached_property
    def agents(self) -> AgentsResource:
        return AgentsResource(self)

    @cached_property
    def artifacts(self) -> ArtifactsResource:
        return ArtifactsResource(self)

    @cached_property
    def auth(self) -> AuthResource:
        return AuthResource(self)

    @cached_property
    def comments(self) -> CommentsResource:
        return CommentsResource(self)

    @cached_property
    def databases(self) -> DatabasesResource:
        return DatabasesResource(self)

    @cached_property
    def files(self) -> FilesResource:
        return FilesResource(self)

    @cached_property
    def groups(self) -> GroupsResource:
        return GroupsResource(self)

    @cached_property
    def invites(self) -> InvitesResource:
        return InvitesResource(self)

    @cached_property
    def links(self) -> LinksResource:
        return LinksResource(self)

    @cached_property
    def me(self) -> MeResource:
        return MeResource(self)

    @cached_property
    def pages(self) -> PagesResource:
        return PagesResource(self)

    @cached_property
    def threads(self) -> ThreadsResource:
        return ThreadsResource(self)

    @cached_property
    def trash(self) -> TrashResource:
        return TrashResource(self)

    @cached_property
    def types(self) -> TypesResource:
        return TypesResource(self)

    @cached_property
    def workspaces(self) -> WorkspacesResource:
        return WorkspacesResource(self)

    def search(
        self,
        ws: str,
        *,
        q: str,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        kind: Union[str, NotGiven] = NOT_GIVEN,
        per: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> List[SearchResult]:
        """`GET /api/v1/workspaces/{ws}/search`"""
        return self._call(
            "GET",
            f"/workspaces/{_p(ws)}/search",
            query={"q": q, "limit": limit, "kind": kind, "per": per},
            unwrap="results",
            cast=List[SearchResult],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncAgentNotificationsResource:
    """`client.agent.notifications`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        *,
        after: Union[int, NotGiven] = NOT_GIVEN,
        cursor: Union[str, NotGiven] = NOT_GIVEN,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        wait: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> AsyncPaginator[AgentNotification]:
        """Agent 取通知（长轮询）：没有新的就等 wait 秒。不给 after / cursor 就是还没处理（ack）的。只有 Agent 能调。

        `GET /api/v1/agent/notifications`
        """
        return self._client._call_page(
            "GET",
            "/agent/notifications",
            query={"after": after, "cursor": cursor, "limit": limit, "wait": wait},
            model=AgentNotes,
            items="notifications",
            item=AgentNotification,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def ack(
        self,
        *,
        ids: Union[Sequence[int], NotGiven] = NOT_GIVEN,
        upto: Union[int, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Acked:
        """`POST /api/v1/agent/notifications/ack`"""
        return await self._client._call(
            "POST",
            "/agent/notifications/ack",
            body={"ids": ids, "upto": upto},
            extra_body=extra_body,
            cast=Acked,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def stream(
        self,
        *,
        after: Union[int, NotGiven] = NOT_GIVEN,
        cursor: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> AsyncEventStream:
        """SSE：先补发游标之后的（`?after=` / `?cursor=` 或 `Last-Event-ID` 头；都没有就是没处理的），再实时推。每条是 `event: notification`，`id` 是通知编号，`data` 是 AgentNotification。每 25 秒一个注释行保活。只有 Agent 能调。

        `GET /api/v1/agent/notifications/stream`
        """
        return self._client._stream(
            "/agent/notifications/stream",
            query={"after": after, "cursor": cursor},
            kind="agent",
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncAgentResource:
    """`client.agent`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    @cached_property
    def notifications(self) -> AsyncAgentNotificationsResource:
        return AsyncAgentNotificationsResource(self._client)


class AsyncAgentsResource:
    """`client.agents`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def list(
        self,
        ws: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> List[AgentView]:
        """`GET /api/v1/workspaces/{ws}/agents`"""
        return await self._client._call(
            "GET",
            f"/workspaces/{_p(ws)}/agents",
            unwrap="agents",
            cast=List[AgentView],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def create(
        self,
        ws: str,
        *,
        name: str,
        scope: str,
        about: Union[str, None, NotGiven] = NOT_GIVEN,
        webhook: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> CreatedAgent:
        """`POST /api/v1/workspaces/{ws}/agents`"""
        return await self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/agents",
            body={"about": about, "name": name, "scope": scope, "webhook": webhook},
            extra_body=extra_body,
            cast=CreatedAgent,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def update(
        self,
        id: str,
        *,
        about: Union[str, None, NotGiven] = NOT_GIVEN,
        locale: Union[str, None, NotGiven] = NOT_GIVEN,
        name: Union[str, None, NotGiven] = NOT_GIVEN,
        scope: Union[str, None, NotGiven] = NOT_GIVEN,
        webhook: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Agent:
        """`PATCH /api/v1/agents/{id}`"""
        return await self._client._call(
            "PATCH",
            f"/agents/{_p(id)}",
            body={"about": about, "locale": locale, "name": name, "scope": scope, "webhook": webhook},
            extra_body=extra_body,
            cast=Agent,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def revoke(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Agent:
        """撤销：token 马上失效，返回撤销后的 Agent（带 revoked_at）。

        `DELETE /api/v1/agents/{id}`
        """
        return await self._client._call(
            "DELETE",
            f"/agents/{_p(id)}",
            cast=Agent,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def rotate_token(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> NewToken:
        """`POST /api/v1/agents/{id}/token`"""
        return await self._client._call(
            "POST",
            f"/agents/{_p(id)}/token",
            cast=NewToken,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def rotate_webhook_secret(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> NewSecret:
        """`POST /api/v1/agents/{id}/webhook-secret`"""
        return await self._client._call(
            "POST",
            f"/agents/{_p(id)}/webhook-secret",
            cast=NewSecret,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncArtifactsAssetsResource:
    """`client.artifacts.assets`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def upload(
        self,
        id: str,
        content: BodyTypes,
        content_type: Optional[str] = None,
        *,
        name: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> AssetView:
        """上传资源：请求体是文件。返回的 url 是页面里可用的相对地址 `__oaa/files/{id}/{name}`。作品没声明 assets 时网页会话得到 403 `capability_not_declared`。

        `POST /api/v1/artifacts/{id}/assets`
        """
        _data, _ctype, _fname = _raw_body(content, content_type)
        return await self._client._call(
            "POST",
            f"/artifacts/{_p(id)}/assets",
            query={"name": name if not isinstance(name, NotGiven) or _fname is None else _fname},
            content=_data,
            headers={"content-type": _ctype},
            cast=AssetView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncArtifactsFilesResource:
    """`client.artifacts.files`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def list(
        self,
        id: str,
        *,
        version: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> ArtifactFileList:
        """文件清单。

        `GET /api/v1/artifacts/{id}/files`
        """
        return await self._client._call(
            "GET",
            f"/artifacts/{_p(id)}/files",
            query={"version": version},
            cast=ArtifactFileList,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def get(
        self,
        id: str,
        path: str,
        *,
        version: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> bytes:
        """文件的原始字节。一律带 `Content-Disposition: attachment`、`X-Content-Type-Options: nosniff`、`Content-Security-Policy: sandbox`；HTML、脚本、XML 按 `text/plain; charset=utf-8` 给。支持 Range、ETag。

        `GET /api/v1/artifacts/{id}/files/{path}`
        """
        return await self._client._call(
            "GET",
            f"/artifacts/{_p(id)}/files/{_p(path)}",
            query={"version": version},
            cast=bytes,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncArtifactsRowsResource:
    """`client.artifacts.rows`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        id: str,
        collection: str,
        *,
        where: Union[str, NotGiven] = NOT_GIVEN,
        order: Union[str, NotGiven] = NOT_GIVEN,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        cursor: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> AsyncPaginator[RowView]:
        """读一页行。网页会话：集合要在 `db` 声明里（否则 403 `capability_not_declared`，`error.capability` 是 `db:<集合>`），按 read 规则：all 都能读；own 只看到自己建的（对作品有编辑权限的人看到全部）；editors、none 读不了是 403 forbidden。agent 不受规则限制。

        `GET /api/v1/artifacts/{id}/db/{collection}`
        """
        return self._client._call_page(
            "GET",
            f"/artifacts/{_p(id)}/db/{_p(collection)}",
            query={"where": where, "order": order, "limit": limit, "cursor": cursor},
            model=RowList,
            items="rows",
            item=RowView,
            next_field="cursor",
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def get(
        self,
        id: str,
        collection: str,
        row: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> RowView:
        """一行。

        `GET /api/v1/artifacts/{id}/db/{collection}/{row}`
        """
        return await self._client._call(
            "GET",
            f"/artifacts/{_p(id)}/db/{_p(collection)}/{_p(row)}",
            cast=RowView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def insert(
        self,
        artifact_id: str,
        collection: str,
        *,
        data: Mapping[str, Any],
        id: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> RowView:
        """新建一行（rev = 1，created_by 是调用者）。给的 id 已经有了：409 `row_exists`，`error.current` 是现有那一行（读不到时 null）。一行超过 64 KB、作品合计超过 `OAA_DB_MAX_MB`：413 too_large；集合数（50）、行数（10 万）到上限：409 `limit_reached`。

        `POST /api/v1/artifacts/{id}/db/{collection}`
        """
        return await self._client._call(
            "POST",
            f"/artifacts/{_p(artifact_id)}/db/{_p(collection)}",
            body={"data": data, "id": id},
            extra_body=extra_body,
            cast=RowView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def update(
        self,
        id: str,
        collection: str,
        row: str,
        *,
        data: Mapping[str, Any],
        if_rev: Union[int, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> RowView:
        """浅合并：data 里的字段盖上去，值为 null 的删掉。if_rev 对不上：409 `rev_conflict`，`error.current` 是现在那一行（读不到时 null）。write 规则是 own 时只能改自己建的（否则 403 forbidden）。

        `PATCH /api/v1/artifacts/{id}/db/{collection}/{row}`
        """
        return await self._client._call(
            "PATCH",
            f"/artifacts/{_p(id)}/db/{_p(collection)}/{_p(row)}",
            body={"data": data, "if_rev": if_rev},
            extra_body=extra_body,
            cast=RowView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def replace(
        self,
        id: str,
        collection: str,
        row: str,
        *,
        data: Mapping[str, Any],
        if_rev: Union[int, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> RowView:
        """整行替换；行不存在就建（if_rev 给 0 表示必须是新建）。冲突、规则、限额同 PATCH 和 POST。

        `PUT /api/v1/artifacts/{id}/db/{collection}/{row}`
        """
        return await self._client._call(
            "PUT",
            f"/artifacts/{_p(id)}/db/{_p(collection)}/{_p(row)}",
            body={"data": data, "if_rev": if_rev},
            extra_body=extra_body,
            cast=RowView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def delete(
        self,
        id: str,
        collection: str,
        row: str,
        *,
        if_rev: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """删一行（本来就没有也算成功）。if_rev 对不上：409 `rev_conflict`。

        `DELETE /api/v1/artifacts/{id}/db/{collection}/{row}`
        """
        return await self._client._call(
            "DELETE",
            f"/artifacts/{_p(id)}/db/{_p(collection)}/{_p(row)}",
            query={"if_rev": if_rev},
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncArtifactsStateResource:
    """`client.artifacts.state`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def list(
        self,
        id: str,
        *,
        prefix: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> List[StateEntry]:
        """共享状态。作品没声明 state 时，网页会话得到 403 `capability_not_declared`（agent 不受限）。

        `GET /api/v1/artifacts/{id}/state`
        """
        return await self._client._call(
            "GET",
            f"/artifacts/{_p(id)}/state",
            query={"prefix": prefix},
            unwrap="entries",
            cast=List[StateEntry],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def get(
        self,
        id: str,
        key: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Optional[StateEntry]:
        """一个键。

        `GET /api/v1/artifacts/{id}/state/{key}`
        """
        return await self._client._call_or_none(
            "GET",
            f"/artifacts/{_p(id)}/state/{_p(key)}",
            cast=StateEntry,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def set(
        self,
        id: str,
        key: str,
        *,
        value: Any,
        if_rev: Union[int, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> StateEntry:
        """写一个键（rev 加一；新建时记下建的人 created_by）。if_rev 对不上：409，`error.code = rev_conflict`，`error.current` 是现在的条目（不存在是 null）。网页会话按声明里 state 的写入规则（`write`、`rules`：editors / own / all，默认 editors），违反了 403 `forbidden`（`error.message` 说明是哪条规则）；agent 不受规则限制。值太大、键太多、合计太大：413 too_large。

        `PUT /api/v1/artifacts/{id}/state/{key}`
        """
        return await self._client._call(
            "PUT",
            f"/artifacts/{_p(id)}/state/{_p(key)}",
            body={"if_rev": if_rev, "value": value},
            extra_body=extra_body,
            cast=StateEntry,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def delete(
        self,
        id: str,
        key: str,
        *,
        if_rev: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """删一个键（本来就没有也算成功）。写入规则和写一样：违反了 403 `forbidden`；if_rev 对不上 409 `rev_conflict`。

        `DELETE /api/v1/artifacts/{id}/state/{key}`
        """
        return await self._client._call(
            "DELETE",
            f"/artifacts/{_p(id)}/state/{_p(key)}",
            query={"if_rev": if_rev},
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncArtifactsVersionsResource:
    """`client.artifacts.versions`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def list(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> List[VersionView]:
        """版本列表。

        `GET /api/v1/artifacts/{id}/versions`
        """
        return await self._client._call(
            "GET",
            f"/artifacts/{_p(id)}/versions",
            unwrap="versions",
            cast=List[VersionView],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def get(
        self,
        id: str,
        seq: int,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> VersionView:
        """某一版（带文件清单）。

        `GET /api/v1/artifacts/{id}/versions/{seq}`
        """
        return await self._client._call(
            "GET",
            f"/artifacts/{_p(id)}/versions/{_p(seq)}",
            cast=VersionView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def restore(
        self,
        id: str,
        seq: int,
        *,
        base_version: Union[int, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> VersionView:
        """恢复某一版：生成新版本，文件和那一版一样。

        `POST /api/v1/artifacts/{id}/versions/{seq}/restore`
        """
        return await self._client._call(
            "POST",
            f"/artifacts/{_p(id)}/versions/{_p(seq)}/restore",
            body={"base_version": base_version},
            extra_body=extra_body,
            cast=VersionView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncArtifactsResource:
    """`client.artifacts`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    @cached_property
    def assets(self) -> AsyncArtifactsAssetsResource:
        return AsyncArtifactsAssetsResource(self._client)

    @cached_property
    def files(self) -> AsyncArtifactsFilesResource:
        return AsyncArtifactsFilesResource(self._client)

    @cached_property
    def rows(self) -> AsyncArtifactsRowsResource:
        return AsyncArtifactsRowsResource(self._client)

    @cached_property
    def state(self) -> AsyncArtifactsStateResource:
        return AsyncArtifactsStateResource(self._client)

    @cached_property
    def versions(self) -> AsyncArtifactsVersionsResource:
        return AsyncArtifactsVersionsResource(self._client)

    def list(
        self,
        ws: str,
        *,
        sort: Union[str, NotGiven] = NOT_GIVEN,
        type: Union[str, NotGiven] = NOT_GIVEN,
        q: Union[str, NotGiven] = NOT_GIVEN,
        cursor: Union[str, NotGiven] = NOT_GIVEN,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> AsyncPaginator[ArtifactView]:
        """工作区里的作品（不含回收站里的），最近更新的在前；能看工作区就能列。每项和 get_artifact 一样（最新版带文件清单），`creator` 是创建者（带名字）。`cursor` 不是 null 时还有下一页，原样传回来接着取。

        `GET /api/v1/workspaces/{ws}/artifacts`
        """
        return self._client._call_page(
            "GET",
            f"/workspaces/{_p(ws)}/artifacts",
            query={"sort": sort, "type": type, "q": q, "cursor": cursor, "limit": limit},
            model=ArtifactList,
            items="artifacts",
            item=ArtifactView,
            next_field="cursor",
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def create(
        self,
        ws: str,
        *,
        capabilities: Union[Mapping[str, Any], None, NotGiven] = NOT_GIVEN,
        files: Union[Sequence[Union[FileInput, Dict[str, Any]]], NotGiven] = NOT_GIVEN,
        icon: Union[str, None, NotGiven] = NOT_GIVEN,
        label: Union[str, None, NotGiven] = NOT_GIVEN,
        parent_id: Union[str, None, NotGiven] = NOT_GIVEN,
        title: Union[str, None, NotGiven] = NOT_GIVEN,
        type: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> ArtifactView:
        """建作品（第 1 版）。files 里每个文件 content（文本）和 content_base64（二进制）恰好给一个；要有 index.html。路径不能以 / 开头或结尾，不能有空段、. 或 ..，不能以 __oaa/ 开头。给了 type 是从类型建：文件是类型的模板（template/）盖上给的 files，路径都要在类型的 content.root 下（不然 400 `path_reserved_by_type`），要有主内容文件 content.index、符合类型的 schema（不然 400 `invalid_content`，`error.errors`）；capabilities 是作品自己的声明，不能多出类型的（400 `invalid_capabilities`，`error.capability`）。

        `POST /api/v1/workspaces/{ws}/artifacts`
        """
        return await self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/artifacts",
            body={"capabilities": capabilities, "files": files, "icon": icon, "label": label, "parent_id": parent_id, "title": title, "type": type},
            extra_body=extra_body,
            cast=ArtifactView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def import_(
        self,
        ws: str,
        content: BodyTypes,
        content_type: Optional[str] = None,
        *,
        title: Union[str, NotGiven] = NOT_GIVEN,
        parent_id: Union[str, NotGiven] = NOT_GIVEN,
        type: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> ArtifactView:
        """导入作品：请求体是 zip（`application/zip`）或单个 HTML（`text/html`，存成 index.html）。zip 里如果所有文件都在同一个顶层目录下，去掉这一层；要有 index.html。给了 type 是导入成类型作品：zip 里的文件都要在类型的 content.root 下（没有一个在的话整体放进 content.root），单个文件存成主内容文件，再盖在类型的模板上。

        `POST /api/v1/workspaces/{ws}/artifacts/import`
        """
        _data, _ctype, _fname = _raw_body(content, content_type)
        return await self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/artifacts/import",
            query={"title": title, "parent_id": parent_id, "type": type},
            content=_data,
            headers={"content-type": _ctype},
            cast=ArtifactView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def get(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> ArtifactView:
        """作品（最新版带文件清单）。

        `GET /api/v1/artifacts/{id}`
        """
        return await self._client._call(
            "GET",
            f"/artifacts/{_p(id)}",
            cast=ArtifactView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def publish(
        self,
        id: str,
        *,
        base_version: int,
        capabilities: Union[Mapping[str, Any], None, NotGiven] = NOT_GIVEN,
        files: Union[Sequence[Union[FileInput, Dict[str, Any]]], NotGiven] = NOT_GIVEN,
        label: Union[str, None, NotGiven] = NOT_GIVEN,
        mode: Union[PublishMode, NotGiven] = NOT_GIVEN,
        remove: Union[Sequence[str], NotGiven] = NOT_GIVEN,
        type_major: Union[int, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> VersionView:
        """发新版本。base_version 不是最新版时整次不生效：409，`error.code = version_conflict`，`error.live_version` 是最新版本号。类型作品只能动类型的 content.root 下的文件（不然 400 `path_reserved_by_type`）；写了主内容文件要符合类型的 schema（400 `invalid_content`）；类型不可用（被卸载、没有这个大版本）时 409 `type_unavailable`，可以用 type_major 换到装着的大版本。

        `POST /api/v1/artifacts/{id}/versions`
        """
        return await self._client._call(
            "POST",
            f"/artifacts/{_p(id)}/versions",
            body={"base_version": base_version, "capabilities": capabilities, "files": files, "label": label, "mode": mode, "remove": remove, "type_major": type_major},
            extra_body=extra_body,
            cast=VersionView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def edit(
        self,
        id: str,
        *,
        base_version: int,
        edits: Sequence[Union[TextEdit, Dict[str, Any]]],
        label: Union[str, None, NotGiven] = NOT_GIVEN,
        path: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> VersionView:
        """按顺序替换，每段 old_text 必须在当时的文件里恰好出现一次，有一处不满足就整次不生效：422，`error.code = edit_not_applied`，`error.index`（第几段，从 0 数）、`error.reason`（not_found / ambiguous）。base_version 不是最新版：409 `version_conflict`。

        `POST /api/v1/artifacts/{id}/edit`
        """
        return await self._client._call(
            "POST",
            f"/artifacts/{_p(id)}/edit",
            body={"base_version": base_version, "edits": edits, "label": label, "path": path},
            extra_body=extra_body,
            cast=VersionView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def declare_capabilities(
        self,
        id: str,
        *,
        capabilities: Mapping[str, Any],
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> ArtifactView:
        """换掉能力声明。

        `PUT /api/v1/artifacts/{id}/capabilities`
        """
        return await self._client._call(
            "PUT",
            f"/artifacts/{_p(id)}/capabilities",
            body={"capabilities": capabilities},
            extra_body=extra_body,
            cast=ArtifactView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def ticket(
        self,
        id: str,
        *,
        version: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Ticket:
        """内容票据。`url` 是 `{内容域名}/c/{票据}/index.html`（iframe 的 src，sandbox 见 docs/m1-contract.md §4），`channel` 给宿主桥认运行时。票据只对这个作品的这一版有效。

        `GET /api/v1/artifacts/{id}/ticket`
        """
        return await self._client._call(
            "GET",
            f"/artifacts/{_p(id)}/ticket",
            query={"version": version},
            cast=Ticket,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def archive(
        self,
        id: str,
        *,
        version: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> bytes:
        """某一版打成 zip（附件）。

        `GET /api/v1/artifacts/{id}/archive.zip`
        """
        return await self._client._call(
            "GET",
            f"/artifacts/{_p(id)}/archive.zip",
            query={"version": version},
            cast=bytes,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncAuthResource:
    """`client.auth`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def config(
        self,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> AuthConfigBody:
        """`GET /api/v1/auth/config`"""
        return await self._client._call(
            "GET",
            "/auth/config",
            cast=AuthConfigBody,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def login(
        self,
        *,
        email: str,
        password: str,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Me:
        """`POST /api/v1/auth/login`"""
        return await self._client._call(
            "POST",
            "/auth/login",
            body={"email": email, "password": password},
            extra_body=extra_body,
            cast=Me,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def demo(
        self,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Me:
        """演示登录（`OAA_DEMO_USER`，本地登录模式）：不用密码，以配的演示账号登录，Set-Cookie 带会话（1 天）。这个账号只能看：改东西的接口都回 403 `demo_read_only`（退出登录、库的查询、文件签名、把通知标成已读除外），自己的资料、密码也不能改。没配演示账号时 404；账号在哪个工作区不只是 viewer 时 403（不让进）；每个 IP 每小时最多 20 次，超了 429 + Retry-After。

        `POST /api/v1/auth/demo`
        """
        return await self._client._call(
            "POST",
            "/auth/demo",
            cast=Me,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def logout(
        self,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """`POST /api/v1/auth/logout`"""
        return await self._client._call(
            "POST",
            "/auth/logout",
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def signup(
        self,
        *,
        email: str,
        password: str,
        invite: Union[str, None, NotGiven] = NOT_GIVEN,
        name: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Me:
        """注册（本地登录模式）。OAA_SIGNUP：invite（默认，要凭邀请）、open、off。

        `POST /api/v1/auth/signup`
        """
        return await self._client._call(
            "POST",
            "/auth/signup",
            body={"email": email, "invite": invite, "name": name, "password": password},
            extra_body=extra_body,
            cast=Me,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncCommentsResource:
    """`client.comments`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def update(
        self,
        id: str,
        *,
        body: str,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> CommentView:
        """只有作者能改。

        `PATCH /api/v1/comments/{id}`
        """
        return await self._client._call(
            "PATCH",
            f"/comments/{_p(id)}",
            body={"body": body},
            extra_body=extra_body,
            cast=CommentView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def delete(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """`DELETE /api/v1/comments/{id}`"""
        return await self._client._call(
            "DELETE",
            f"/comments/{_p(id)}",
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncDatabasesHistoryResource:
    """`client.databases.history`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        id: str,
        *,
        row: Union[str, NotGiven] = NOT_GIVEN,
        prop: Union[str, NotGiven] = NOT_GIVEN,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        cursor: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> AsyncPaginator[DbHistoryItem]:
        """`GET /api/v1/databases/{id}/history`"""
        return self._client._call_page(
            "GET",
            f"/databases/{_p(id)}/history",
            query={"row": row, "prop": prop, "limit": limit, "cursor": cursor},
            model=DbHistory,
            items="items",
            item=DbHistoryItem,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def undo(
        self,
        id: str,
        *,
        seq: int,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> DbUndone:
        """`POST /api/v1/databases/{id}/history/undo`"""
        return await self._client._call(
            "POST",
            f"/databases/{_p(id)}/history/undo",
            body={"seq": seq},
            extra_body=extra_body,
            cast=DbUndone,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncDatabasesRowsResource:
    """`client.databases.rows`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def list(
        self,
        id: str,
        *,
        since: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> RowsDelta:
        """行（全量或增量）。按 Accept-Encoding 压缩：br 优先，其次 gzip（1 万行的全量压缩后 < 1MB）。

        `GET /api/v1/databases/{id}/rows`
        """
        return await self._client._call(
            "GET",
            f"/databases/{_p(id)}/rows",
            query={"since": since},
            cast=RowsDelta,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def add(
        self,
        id: str,
        *,
        rows: Sequence[Union[AddRow, Dict[str, Any]]],
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> AddedRows:
        """`POST /api/v1/databases/{id}/rows`"""
        return await self._client._call(
            "POST",
            f"/databases/{_p(id)}/rows",
            body={"rows": rows},
            extra_body=extra_body,
            cast=AddedRows,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def update(
        self,
        id: str,
        *,
        ops: Sequence[Union[CellOp, Dict[str, Any]]],
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Patched:
        """`PATCH /api/v1/databases/{id}/rows`"""
        return await self._client._call(
            "PATCH",
            f"/databases/{_p(id)}/rows",
            body={"ops": ops},
            extra_body=extra_body,
            cast=Patched,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def delete(
        self,
        id: str,
        *,
        ids: Sequence[str],
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Seq:
        """`DELETE /api/v1/databases/{id}/rows`"""
        return await self._client._call(
            "DELETE",
            f"/databases/{_p(id)}/rows",
            body={"ids": ids},
            extra_body=extra_body,
            cast=Seq,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def delete_one(
        self,
        id: str,
        row: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Seq:
        """`DELETE /api/v1/databases/{id}/rows/{row}`"""
        return await self._client._call(
            "DELETE",
            f"/databases/{_p(id)}/rows/{_p(row)}",
            cast=Seq,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncDatabasesSchemaResource:
    """`client.databases.schema`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def update(
        self,
        id: str,
        *,
        ops: Sequence[Mapping[str, Any]],
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> SchemaChanged:
        """`PATCH /api/v1/databases/{id}/schema`"""
        return await self._client._call(
            "PATCH",
            f"/databases/{_p(id)}/schema",
            body={"ops": ops},
            extra_body=extra_body,
            cast=SchemaChanged,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def undo(
        self,
        id: str,
        *,
        seq: int,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> SchemaUndone:
        """`POST /api/v1/databases/{id}/schema/undo`"""
        return await self._client._call(
            "POST",
            f"/databases/{_p(id)}/schema/undo",
            body={"seq": seq},
            extra_body=extra_body,
            cast=SchemaUndone,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncDatabasesViewsResource:
    """`client.databases.views`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def create(
        self,
        id: str,
        *,
        body: Mapping[str, Any],
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> DbView:
        """加一个视图（不给 type 是表格），返回它（带上新的 id）。

        `POST /api/v1/databases/{id}/views`
        """
        return await self._client._call(
            "POST",
            f"/databases/{_p(id)}/views",
            body=body,
            cast=DbView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def replace(
        self,
        id: str,
        *,
        body: PutViews,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> List[DbView]:
        """整个换掉：`[...]` 或 `{ views: [...] }`。

        `PUT /api/v1/databases/{id}/views`
        """
        return await self._client._call(
            "PUT",
            f"/databases/{_p(id)}/views",
            body=body,
            unwrap="views",
            cast=List[DbView],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def update(
        self,
        id: str,
        view: str,
        *,
        body: Mapping[str, Any],
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> DbView:
        """改一个视图的几项：给了的字段覆盖，null 去掉。返回改好的视图。

        `PATCH /api/v1/databases/{id}/views/{view}`
        """
        return await self._client._call(
            "PATCH",
            f"/databases/{_p(id)}/views/{_p(view)}",
            body=body,
            cast=DbView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def delete(
        self,
        id: str,
        view: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """删一个视图（最后一个不能删）。

        `DELETE /api/v1/databases/{id}/views/{view}`
        """
        return await self._client._call(
            "DELETE",
            f"/databases/{_p(id)}/views/{_p(view)}",
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncDatabasesResource:
    """`client.databases`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    @cached_property
    def history(self) -> AsyncDatabasesHistoryResource:
        return AsyncDatabasesHistoryResource(self._client)

    @cached_property
    def rows(self) -> AsyncDatabasesRowsResource:
        return AsyncDatabasesRowsResource(self._client)

    @cached_property
    def schema(self) -> AsyncDatabasesSchemaResource:
        return AsyncDatabasesSchemaResource(self._client)

    @cached_property
    def views(self) -> AsyncDatabasesViewsResource:
        return AsyncDatabasesViewsResource(self._client)

    async def create(
        self,
        ws: str,
        *,
        after: Union[str, None, NotGiven] = NOT_GIVEN,
        parent_id: Union[str, None, NotGiven] = NOT_GIVEN,
        schema: Union[Mapping[str, Any], None, NotGiven] = NOT_GIVEN,
        title: Union[str, None, NotGiven] = NOT_GIVEN,
        views: Union[Sequence[Mapping[str, Any]], None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> DbInfo:
        """`POST /api/v1/workspaces/{ws}/databases`"""
        return await self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/databases",
            body={"after": after, "parent_id": parent_id, "schema": schema, "title": title, "views": views},
            extra_body=extra_body,
            cast=DbInfo,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def import_csv(
        self,
        ws: str,
        csv: Union[str, bytes],
        *,
        title: Union[str, NotGiven] = NOT_GIVEN,
        parent_id: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> DbInfo:
        """导入 CSV：multipart 的 `file`（和可选的 `title`、`parent_id`），或者原始正文（`?title=`）。

        `POST /api/v1/workspaces/{ws}/databases/import`
        """
        return await self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/databases/import",
            query={"title": title, "parent_id": parent_id},
            content=_csv_body(csv),
            headers={"content-type": "text/csv; charset=utf-8"},
            cast=DbInfo,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def get(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> DbInfo:
        """库的页面、表结构、视图、现在的 seq。

        `GET /api/v1/databases/{id}`
        """
        return await self._client._call(
            "GET",
            f"/databases/{_p(id)}",
            cast=DbInfo,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def query(
        self,
        id: str,
        *,
        filter: Union[Mapping[str, Any], None, NotGiven] = NOT_GIVEN,
        group_by: Union[str, None, NotGiven] = NOT_GIVEN,
        limit: Union[int, None, NotGiven] = NOT_GIVEN,
        offset: Union[int, None, NotGiven] = NOT_GIVEN,
        search: Union[str, None, NotGiven] = NOT_GIVEN,
        sorts: Union[Sequence[Mapping[str, Any]], None, NotGiven] = NOT_GIVEN,
        totals: Union[Mapping[str, Any], None, NotGiven] = NOT_GIVEN,
        view_id: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> QueryResult:
        """服务器算的查询：给了 view_id 就从那个视图出发，别的字段覆盖它。

        `POST /api/v1/databases/{id}/query`
        """
        return await self._client._call(
            "POST",
            f"/databases/{_p(id)}/query",
            body={"filter": filter, "group_by": group_by, "limit": limit, "offset": offset, "search": search, "sorts": sorts, "totals": totals, "view_id": view_id},
            extra_body=extra_body,
            cast=QueryResult,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def export_csv(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> bytes:
        """导出 CSV（UTF-8，按第一个视图的列）。

        `GET /api/v1/databases/{id}/export.csv`
        """
        return await self._client._call(
            "GET",
            f"/databases/{_p(id)}/export.csv",
            cast=bytes,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def press_button(
        self,
        id: str,
        row: str,
        key: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Pressed:
        """按一行上的按钮：按设置改属性，有 `comment` 的在这一行上发一条评论（可以叫 Agent）。

        `POST /api/v1/databases/{id}/button/{row}/{key}`
        """
        return await self._client._call(
            "POST",
            f"/databases/{_p(id)}/button/{_p(row)}/{_p(key)}",
            cast=Pressed,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncFilesResource:
    """`client.files`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def upload(
        self,
        ws: str,
        file: FileTypes,
        filename: Optional[str] = None,
        content_type: Optional[str] = None,
        *,
        page_id: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Uploaded:
        """上传文件：`multipart/form-data` 的 `file` 字段，或者原始正文 + `X-Filename` 头（文件名按网址规则编码）。大小上限见 OAA_MAX_UPLOAD_MB。图片会算宽高和 blurhash，音视频算时长。

        `POST /api/v1/workspaces/{ws}/files`
        """
        return await self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/files",
            query={"page_id": page_id},
            files=_file_part(file, filename, content_type),
            cast=Uploaded,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def download(
        self,
        id: str,
        *,
        w: Union[int, NotGiven] = NOT_GIVEN,
        exp: Union[int, NotGiven] = NOT_GIVEN,
        sig: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> bytes:
        """同 `/files/{id}/{name}`，不带文件名。

        `GET /api/v1/files/{id}`
        """
        return await self._client._call(
            "GET",
            f"/files/{_p(id)}",
            query={"w": w, "exp": exp, "sig": sig},
            cast=bytes,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def download_named(
        self,
        id: str,
        name: str,
        *,
        w: Union[int, NotGiven] = NOT_GIVEN,
        exp: Union[int, NotGiven] = NOT_GIVEN,
        sig: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> bytes:
        """下载上传的文件：原来的类型；带 ETag、长缓存、Range。`?w=` 给图片的缩略图（WebP）。SVG、HTML 之类带 `Content-Security-Policy: sandbox`，SVG 当附件下载。不是这个工作区的成员当不存在（404）。带了有效的签名（`?exp=&sig=`，见 `POST /files/sign`）就不用登录；签名过期了或者不对回 403（登录了、看得到的照样给）。

        `GET /api/v1/files/{id}/{name}`
        """
        return await self._client._call(
            "GET",
            f"/files/{_p(id)}/{_p(name)}",
            query={"w": w, "exp": exp, "sig": sig},
            cast=bytes,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def media(
        self,
        hash: str,
        *,
        w: Union[int, NotGiven] = NOT_GIVEN,
        exp: Union[int, NotGiven] = NOT_GIVEN,
        sig: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> bytes:
        """转存的外部图片（链接卡片的封面、头像之类），按内容的 hash。登录了就能看，带了有效的签名（`?exp=&sig=`）也行。`?w=` 给缩略图（WebP），支持 Range。

        `GET /api/v1/media/{hash}`
        """
        return await self._client._call(
            "GET",
            f"/media/{_p(hash)}",
            query={"w": w, "exp": exp, "sig": sig},
            cast=bytes,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def sign(
        self,
        *,
        urls: Sequence[str],
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> SignedFileUrls:
        """给文件、转存的图片签名，拿到不用登录就能打开的地址（`<img>`、链接带不了 `Authorization`：跨域 iframe、Web Component、宿主自己渲染的 HTML 用）。签名不包含 `w` 和文件名，拿到以后可以自己加 `w=`。只签调用者看得到的；拿到地址的人在有效期内不登录也能打开，别外传。

        `POST /api/v1/files/sign`
        """
        return await self._client._call(
            "POST",
            "/files/sign",
            body={"urls": urls},
            extra_body=extra_body,
            cast=SignedFileUrls,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def copy(
        self,
        id: str,
        *,
        page_id: str,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Uploaded:
        """把一个上传文件复制到某个节点（编辑器粘贴、拖进来别处的图片和文件时调）：新文件和原来的共用同一份内容，归属是这个节点（能看到这个节点的人能读）。要能读原来的文件、能写这个节点。原来的归属已经是它就原样返回；没有归属、是自己传的就直接归过去。同一个节点里已经有内容和名字都一样的文件时返回那一个。读不了的文件、看不到的节点是 404，能看不能写是 403。

        `POST /api/v1/files/{id}/copy`
        """
        return await self._client._call(
            "POST",
            f"/files/{_p(id)}/copy",
            body={"page_id": page_id},
            extra_body=extra_body,
            cast=Uploaded,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncGroupsMembersResource:
    """`client.groups.members`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def add(
        self,
        id: str,
        user_id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Group:
        """加进组（管理员）。要是这个工作区的成员（人或 agent）；已经在组里也是 200。

        `PUT /api/v1/groups/{id}/members/{user_id}`
        """
        return await self._client._call(
            "PUT",
            f"/groups/{_p(id)}/members/{_p(user_id)}",
            cast=Group,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def remove(
        self,
        id: str,
        user_id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Group:
        """移出组（管理员）。不在组里 404。

        `DELETE /api/v1/groups/{id}/members/{user_id}`
        """
        return await self._client._call(
            "DELETE",
            f"/groups/{_p(id)}/members/{_p(user_id)}",
            cast=Group,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncGroupsResource:
    """`client.groups`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    @cached_property
    def members(self) -> AsyncGroupsMembersResource:
        return AsyncGroupsMembersResource(self._client)

    async def list(
        self,
        ws: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> List[Group]:
        """`GET /api/v1/workspaces/{ws}/groups`"""
        return await self._client._call(
            "GET",
            f"/workspaces/{_p(ws)}/groups",
            unwrap="groups",
            cast=List[Group],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def create(
        self,
        ws: str,
        *,
        name: str,
        about: Union[str, None, NotGiven] = NOT_GIVEN,
        external: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Group:
        """建组（管理员）。名字重复 409 `name_taken`。

        `POST /api/v1/workspaces/{ws}/groups`
        """
        return await self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/groups",
            body={"about": about, "external": external, "name": name},
            extra_body=extra_body,
            cast=Group,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def get(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> GroupDetail:
        """组和组员（工作区成员都能看）：members 是组员列表。

        `GET /api/v1/groups/{id}`
        """
        return await self._client._call(
            "GET",
            f"/groups/{_p(id)}",
            cast=GroupDetail,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def update(
        self,
        id: str,
        *,
        about: Union[str, None, NotGiven] = NOT_GIVEN,
        external: Union[str, None, NotGiven] = NOT_GIVEN,
        name: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Group:
        """改组名、说明、OIDC 组名（管理员）。名字重复 409 `name_taken`。

        `PATCH /api/v1/groups/{id}`
        """
        return await self._client._call(
            "PATCH",
            f"/groups/{_p(id)}",
            body={"about": about, "external": external, "name": name},
            extra_body=extra_body,
            cast=Group,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def delete(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """删组（管理员），授权单子里给这个组的一起删。

        `DELETE /api/v1/groups/{id}`
        """
        return await self._client._call(
            "DELETE",
            f"/groups/{_p(id)}",
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncInvitesResource:
    """`client.invites`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def get(
        self,
        token: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> InviteInfo:
        """打开邀请链接时看的：哪个工作区、什么角色、谁邀请的。不用登录。

        `GET /api/v1/invites/{token}`
        """
        return await self._client._call(
            "GET",
            f"/invites/{_p(token)}",
            cast=InviteInfo,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def accept(
        self,
        token: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Me:
        """接受邀请，加入工作区（已经在里面的不降角色）。返回加入后的 /me。

        `POST /api/v1/invites/{token}/accept`
        """
        return await self._client._call(
            "POST",
            f"/invites/{_p(token)}/accept",
            cast=Me,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def list(
        self,
        ws: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> List[InviteView]:
        """`GET /api/v1/workspaces/{ws}/invites`"""
        return await self._client._call(
            "GET",
            f"/workspaces/{_p(ws)}/invites",
            unwrap="invites",
            cast=List[InviteView],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def create(
        self,
        ws: str,
        *,
        role: str,
        expires_in: Union[int, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> InviteView:
        """`POST /api/v1/workspaces/{ws}/invites`"""
        return await self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/invites",
            body={"expires_in": expires_in, "role": role},
            extra_body=extra_body,
            cast=InviteView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def revoke(
        self,
        ws: str,
        token: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """`DELETE /api/v1/workspaces/{ws}/invites/{token}`"""
        return await self._client._call(
            "DELETE",
            f"/workspaces/{_p(ws)}/invites/{_p(token)}",
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncLinksResource:
    """`client.links`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def unfurl(
        self,
        *,
        url: str,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> UnfurlCard:
        """解析一个网址成卡片：上传的文件直接从库里给，本站的库给视图列表，别的网址去抓（有缓存，图片转存到 /media）。

        `GET /api/v1/unfurl`
        """
        return await self._client._call(
            "GET",
            "/unfurl",
            query={"url": url},
            cast=UnfurlCard,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncMeNotificationsResource:
    """`client.me.notifications`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        *,
        after: Union[int, NotGiven] = NOT_GIVEN,
        cursor: Union[str, NotGiven] = NOT_GIVEN,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> AsyncPaginator[InboxNotification]:
        """`GET /api/v1/me/notifications`"""
        return self._client._call_page(
            "GET",
            "/me/notifications",
            query={"after": after, "cursor": cursor, "limit": limit},
            model=Inbox,
            items="notifications",
            item=InboxNotification,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def mark_read(
        self,
        *,
        all: Union[bool, NotGiven] = NOT_GIVEN,
        ids: Union[Sequence[int], None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> ReadCount:
        """`POST /api/v1/me/notifications/read`"""
        return await self._client._call(
            "POST",
            "/me/notifications/read",
            body={"all": all, "ids": ids},
            extra_body=extra_body,
            cast=ReadCount,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncMeResource:
    """`client.me`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    @cached_property
    def notifications(self) -> AsyncMeNotificationsResource:
        return AsyncMeNotificationsResource(self._client)

    async def get(
        self,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Me:
        """`GET /api/v1/me`"""
        return await self._client._call(
            "GET",
            "/me",
            cast=Me,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def update(
        self,
        *,
        avatar: Union[str, None, NotGiven] = NOT_GIVEN,
        locale: Union[str, None, NotGiven] = NOT_GIVEN,
        name: Union[str, None, NotGiven] = NOT_GIVEN,
        timezone: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Me:
        """`PATCH /api/v1/me`"""
        return await self._client._call(
            "PATCH",
            "/me",
            body={"avatar": avatar, "locale": locale, "name": name, "timezone": timezone},
            extra_body=extra_body,
            cast=Me,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def change_password(
        self,
        *,
        current: str,
        new: str,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """改密码（本地登录）。别的会话都退出，这次请求用的会话保留。

        `POST /api/v1/me/password`
        """
        return await self._client._call(
            "POST",
            "/me/password",
            body={"current": current, "new": new},
            extra_body=extra_body,
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncPagesAccessResource:
    """`client.pages.access`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def get(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> AccessView:
        """`GET /api/v1/pages/{id}/access`"""
        return await self._client._call(
            "GET",
            f"/pages/{_p(id)}/access",
            cast=AccessView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def set(
        self,
        id: str,
        *,
        inherit: bool,
        general: Union[str, None, NotGiven] = NOT_GIVEN,
        grants: Union[Sequence[Union[GrantInput, Dict[str, Any]]], None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> AccessView:
        """改访问设置：要有这个节点的完全权限（full）。改完后自己不再是 full 时拒绝（`400 would_lock_out`，管理员不受限制）；
        从继承改成自己设置时，单子自动加上自己（full）。行不能单独设。

        `PUT /api/v1/pages/{id}/access`
        """
        return await self._client._call(
            "PUT",
            f"/pages/{_p(id)}/access",
            body={"general": general, "grants": grants, "inherit": inherit},
            extra_body=extra_body,
            cast=AccessView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncPagesBlocksResource:
    """`client.pages.blocks`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def insert(
        self,
        id: str,
        *,
        markdown: str,
        after: Union[str, None, NotGiven] = NOT_GIVEN,
        base: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> BlockIds:
        """`POST /api/v1/pages/{id}/blocks`"""
        return await self._client._call(
            "POST",
            f"/pages/{_p(id)}/blocks",
            body={"after": after, "base": base, "markdown": markdown},
            extra_body=extra_body,
            cast=BlockIds,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def get(
        self,
        id: str,
        block_id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> BlockContent:
        """`GET /api/v1/pages/{id}/blocks/{block_id}`"""
        return await self._client._call(
            "GET",
            f"/pages/{_p(id)}/blocks/{_p(block_id)}",
            cast=BlockContent,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def replace(
        self,
        id: str,
        block_id: str,
        *,
        markdown: str,
        after: Union[str, None, NotGiven] = NOT_GIVEN,
        base: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> BlockIds:
        """`PUT /api/v1/pages/{id}/blocks/{block_id}`"""
        return await self._client._call(
            "PUT",
            f"/pages/{_p(id)}/blocks/{_p(block_id)}",
            body={"after": after, "base": base, "markdown": markdown},
            extra_body=extra_body,
            cast=BlockIds,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def delete(
        self,
        id: str,
        block_id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """`DELETE /api/v1/pages/{id}/blocks/{block_id}`"""
        return await self._client._call(
            "DELETE",
            f"/pages/{_p(id)}/blocks/{_p(block_id)}",
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncPagesContentResource:
    """`client.pages.content`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def get(
        self,
        id: str,
        *,
        format: Union[str, NotGiven] = NOT_GIVEN,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Content:
        """`GET /api/v1/pages/{id}/content`"""
        return await self._client._call(
            "GET",
            f"/pages/{_p(id)}/content",
            query={"format": format, "limit": limit},
            cast=Content,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def replace(
        self,
        id: str,
        *,
        base: Union[str, None, NotGiven] = NOT_GIVEN,
        doc: Union[Union[DocNode, Dict[str, Any]], None, NotGiven] = NOT_GIVEN,
        markdown: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """`PUT /api/v1/pages/{id}/content`"""
        return await self._client._call(
            "PUT",
            f"/pages/{_p(id)}/content",
            body={"base": base, "doc": doc, "markdown": markdown},
            extra_body=extra_body,
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncPagesShareResource:
    """`client.pages.share`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def get(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Optional[ShareView]:
        """`GET /api/v1/pages/{id}/share`"""
        return await self._client._call_or_none(
            "GET",
            f"/pages/{_p(id)}/share",
            cast=ShareView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def enable(
        self,
        id: str,
        *,
        include_children: Union[bool, NotGiven] = NOT_GIVEN,
        indexable: Union[bool, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> ShareView:
        """打开分享或改设置（已经分享了的，链接不变）。

        `POST /api/v1/pages/{id}/share`
        """
        return await self._client._call(
            "POST",
            f"/pages/{_p(id)}/share",
            body={"include_children": include_children, "indexable": indexable},
            extra_body=extra_body,
            cast=ShareView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def disable(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """关掉分享，链接马上失效。

        `DELETE /api/v1/pages/{id}/share`
        """
        return await self._client._call(
            "DELETE",
            f"/pages/{_p(id)}/share",
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncPagesSuggestionsResource:
    """`client.pages.suggestions`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def list(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Any:
        """页面里的建议（一次改动一组），按在文档里第一次出现的位置排。

        `GET /api/v1/pages/{id}/suggestions`
        """
        return await self._client._call(
            "GET",
            f"/pages/{_p(id)}/suggestions",
            cast=object,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def accept(
        self,
        id: str,
        sid: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Resolved:
        """接受一组建议：插入的字留下、删除的字和块去掉。是一次正常的编辑（网页上实时看到，进历史）；
        发 SSE `page.suggestions`，建议是 agent 提的就给它发一条 `suggestion` 通知。要能编辑这一页。

        `POST /api/v1/pages/{id}/suggestions/{sid}/accept`
        """
        return await self._client._call(
            "POST",
            f"/pages/{_p(id)}/suggestions/{_p(sid)}/accept",
            cast=Resolved,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def reject(
        self,
        id: str,
        sid: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Resolved:
        """拒绝一组建议：插入的字和块去掉、删除的字留下。其他同接受。

        `POST /api/v1/pages/{id}/suggestions/{sid}/reject`
        """
        return await self._client._call(
            "POST",
            f"/pages/{_p(id)}/suggestions/{_p(sid)}/reject",
            cast=Resolved,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def resolve(
        self,
        id: str,
        *,
        action: SuggestAction,
        author: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Resolved:
        """全部（或某个人、某个 agent 提的全部）建议一起接受或拒绝，一次编辑。返回处理了哪些编号。

        `POST /api/v1/pages/{id}/suggestions/resolve`
        """
        return await self._client._call(
            "POST",
            f"/pages/{_p(id)}/suggestions/resolve",
            body={"action": action, "author": author},
            extra_body=extra_body,
            cast=Resolved,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncPagesVersionsResource:
    """`client.pages.versions`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        id: str,
        *,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        cursor: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> AsyncPaginator[VersionMeta]:
        """`GET /api/v1/pages/{id}/versions`"""
        return self._client._call_page(
            "GET",
            f"/pages/{_p(id)}/versions",
            query={"limit": limit, "cursor": cursor},
            model=VersionList,
            items="versions",
            item=VersionMeta,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def create(
        self,
        id: str,
        *,
        label: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> VersionMeta:
        """`POST /api/v1/pages/{id}/versions`"""
        return await self._client._call(
            "POST",
            f"/pages/{_p(id)}/versions",
            body={"label": label},
            extra_body=extra_body,
            cast=VersionMeta,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def get(
        self,
        id: str,
        v: int,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> VersionContent:
        """`GET /api/v1/pages/{id}/versions/{v}`"""
        return await self._client._call(
            "GET",
            f"/pages/{_p(id)}/versions/{_p(v)}",
            cast=VersionContent,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def diff(
        self,
        id: str,
        v: int,
        *,
        to: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> VersionDiff:
        """`GET /api/v1/pages/{id}/versions/{v}/diff`"""
        return await self._client._call(
            "GET",
            f"/pages/{_p(id)}/versions/{_p(v)}/diff",
            query={"to": to},
            cast=VersionDiff,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def restore(
        self,
        id: str,
        v: int,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Restored:
        """`POST /api/v1/pages/{id}/versions/{v}/restore`"""
        return await self._client._call(
            "POST",
            f"/pages/{_p(id)}/versions/{_p(v)}/restore",
            cast=Restored,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncPagesResource:
    """`client.pages`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    @cached_property
    def access(self) -> AsyncPagesAccessResource:
        return AsyncPagesAccessResource(self._client)

    @cached_property
    def blocks(self) -> AsyncPagesBlocksResource:
        return AsyncPagesBlocksResource(self._client)

    @cached_property
    def content(self) -> AsyncPagesContentResource:
        return AsyncPagesContentResource(self._client)

    @cached_property
    def share(self) -> AsyncPagesShareResource:
        return AsyncPagesShareResource(self._client)

    @cached_property
    def suggestions(self) -> AsyncPagesSuggestionsResource:
        return AsyncPagesSuggestionsResource(self._client)

    @cached_property
    def versions(self) -> AsyncPagesVersionsResource:
        return AsyncPagesVersionsResource(self._client)

    async def list(
        self,
        ws: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> List[Page]:
        """`GET /api/v1/workspaces/{ws}/pages`"""
        return await self._client._call(
            "GET",
            f"/workspaces/{_p(ws)}/pages",
            unwrap="pages",
            cast=List[Page],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def create(
        self,
        ws: str,
        *,
        after: Union[str, None, NotGiven] = NOT_GIVEN,
        icon: Union[str, None, NotGiven] = NOT_GIVEN,
        parent_id: Union[str, None, NotGiven] = NOT_GIVEN,
        title: Union[str, None, NotGiven] = NOT_GIVEN,
        markdown: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Page:
        """`POST /api/v1/workspaces/{ws}/pages`"""
        page = await self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/pages",
            body={"after": after, "icon": icon, "parent_id": parent_id, "title": title},
            extra_body=extra_body,
            cast=Page,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )
        if not isinstance(markdown, NotGiven):
            # 两步：先建页面，再写正文
            await self._client._call(
                "PUT",
                f"/pages/{_p(page.id)}/content",
                body={"markdown": markdown},
                cast=type(None),
                extra_headers=extra_headers,
                extra_query=extra_query,
                timeout=timeout,
            )
        return page

    async def get(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Page:
        """`GET /api/v1/pages/{id}`"""
        return await self._client._call(
            "GET",
            f"/pages/{_p(id)}",
            cast=Page,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def update(
        self,
        id: str,
        *,
        after: Union[str, None, NotGiven] = NOT_GIVEN,
        icon: Union[str, None, NotGiven] = NOT_GIVEN,
        parent_id: Union[str, None, NotGiven] = NOT_GIVEN,
        title: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Page:
        """`PATCH /api/v1/pages/{id}`"""
        return await self._client._call(
            "PATCH",
            f"/pages/{_p(id)}",
            body={"after": after, "icon": icon, "parent_id": parent_id, "title": title},
            extra_body=extra_body,
            cast=Page,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def delete(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Deleted:
        """`DELETE /api/v1/pages/{id}`"""
        return await self._client._call(
            "DELETE",
            f"/pages/{_p(id)}",
            cast=Deleted,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def authors(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Dict[str, AuthorRef]:
        """`GET /api/v1/pages/{id}/authors`"""
        return await self._client._call(
            "GET",
            f"/pages/{_p(id)}/authors",
            unwrap="clients",
            cast=Dict[str, AuthorRef],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def export(
        self,
        id: str,
        *,
        format: Union[ExportFormat, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> bytes:
        """导出一页（附件下载，文件名用标题）。看到的是原文：修订建议按全部拒绝，占位块跳过；本站的相对地址（图片、文件、页面）
        拼成绝对地址。`docx` 是服务器生成的 Word：图片从存储里取（取不到的写成链接），内嵌的数据库视图导出成表格（最多 1000 行）。

        `GET /api/v1/pages/{id}/export`
        """
        return await self._client._call(
            "GET",
            f"/pages/{_p(id)}/export",
            query={"format": format},
            cast=bytes,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def import_(
        self,
        ws: str,
        content: BodyTypes,
        content_type: Optional[str] = None,
        *,
        parent_id: Union[str, NotGiven] = NOT_GIVEN,
        title: Union[str, NotGiven] = NOT_GIVEN,
        filename: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Page:
        """导入 Markdown 或 Word，建出一个新文档，返回页面（同新建页面）。请求体是文件本身（按 Content-Type 认格式，
        认不出按 `filename` 的扩展名），也可以是 multipart 的 `file` 字段。Word 里的图片存成这一页的附件。
        最大 20 MB（超了 413 `too_large`）；读不了 400 `invalid_document`。

        `POST /api/v1/workspaces/{ws}/import`
        """
        _data, _ctype, _fname = _raw_body(content, content_type)
        return await self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/import",
            query={"parent_id": parent_id, "title": title, "filename": filename if not isinstance(filename, NotGiven) or _fname is None else _fname},
            content=_data,
            headers={"content-type": _ctype},
            cast=Page,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncThreadsResource:
    """`client.threads`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def list(
        self,
        id: str,
        *,
        resolved: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> List[ThreadView]:
        """`GET /api/v1/pages/{id}/comments`"""
        return await self._client._call(
            "GET",
            f"/pages/{_p(id)}/comments",
            query={"resolved": resolved},
            unwrap="threads",
            cast=List[ThreadView],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def create(
        self,
        id: str,
        *,
        body: str,
        anchor: Union[Union[Anchor, Dict[str, Any]], None, NotGiven] = NOT_GIVEN,
        notify: Union[Notify, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> ThreadView:
        """`POST /api/v1/pages/{id}/comments`"""
        return await self._client._call(
            "POST",
            f"/pages/{_p(id)}/comments",
            body={"anchor": anchor, "body": body, "notify": notify},
            extra_body=extra_body,
            cast=ThreadView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def update(
        self,
        id: str,
        *,
        resolved: bool,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> ThreadView:
        """`PATCH /api/v1/threads/{id}`"""
        return await self._client._call(
            "PATCH",
            f"/threads/{_p(id)}",
            body={"resolved": resolved},
            extra_body=extra_body,
            cast=ThreadView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def reply(
        self,
        id: str,
        *,
        body: str,
        notify: Union[Notify, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> CommentView:
        """`POST /api/v1/threads/{id}/comments`"""
        return await self._client._call(
            "POST",
            f"/threads/{_p(id)}/comments",
            body={"body": body, "notify": notify},
            extra_body=extra_body,
            cast=CommentView,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncTrashResource:
    """`client.trash`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        ws: str,
        *,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        cursor: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> AsyncPaginator[TrashItem]:
        """`GET /api/v1/workspaces/{ws}/trash`"""
        return self._client._call_page(
            "GET",
            f"/workspaces/{_p(ws)}/trash",
            query={"limit": limit, "cursor": cursor},
            model=TrashList,
            items="items",
            item=TrashItem,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def restore(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> RestoredPage:
        """`POST /api/v1/trash/{id}/restore`"""
        return await self._client._call(
            "POST",
            f"/trash/{_p(id)}/restore",
            cast=RestoredPage,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def purge(
        self,
        id: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """`DELETE /api/v1/trash/{id}`"""
        return await self._client._call(
            "DELETE",
            f"/trash/{_p(id)}",
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncTypesResource:
    """`client.types`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def list(
        self,
        ws: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> List[TypeSummary]:
        """类型列表：内置、工作区装的、原生的。

        `GET /api/v1/workspaces/{ws}/types`
        """
        return await self._client._call(
            "GET",
            f"/workspaces/{_p(ws)}/types",
            unwrap="types",
            cast=List[TypeSummary],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def get(
        self,
        ws: str,
        id: str,
        *,
        version: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> TypeDetail:
        """类型的详情。原生类型（doc、database）没有 meta、文件，skill 是一段说明。

        `GET /api/v1/workspaces/{ws}/types/{id}`
        """
        return await self._client._call(
            "GET",
            f"/workspaces/{_p(ws)}/types/{_p(id)}",
            query={"version": version},
            cast=TypeDetail,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def file(
        self,
        ws: str,
        id: str,
        path: str,
        *,
        version: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> bytes:
        """类型的文件的原始字节。一律带 `Content-Disposition: attachment`、`X-Content-Type-Options: nosniff`、`Content-Security-Policy: sandbox`；HTML、脚本、XML 按 `text/plain; charset=utf-8` 给。支持 ETag。

        `GET /api/v1/workspaces/{ws}/types/{id}/files/{path}`
        """
        return await self._client._call(
            "GET",
            f"/workspaces/{_p(ws)}/types/{_p(id)}/files/{_p(path)}",
            query={"version": version},
            cast=bytes,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def install(
        self,
        ws: str,
        *,
        url: str,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> TypeSummary:
        """装一个类型（工作区管理员才行）。请求体是 zip（`application/zip`），或 JSON `{ "url": "https://…/x.zip" }`（不连内网地址，大小上限同作品）。zip 里所有文件都在同一个顶层目录下时去掉这一层。类型不合规 400 `invalid_type`（message 说明是哪一项），运行时版本不认识 400 `unsupported_runtime`；同一 id、同一版本已装，或者和内置类型重名，409 `type_exists`。

        `POST /api/v1/workspaces/{ws}/types`
        """
        return await self._client._call(
            "POST",
            f"/workspaces/{_p(ws)}/types",
            body={"url": url},
            extra_body=extra_body,
            cast=TypeSummary,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def uninstall(
        self,
        ws: str,
        id: str,
        *,
        version: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> TypeRemoved:
        """卸载：给了 version 只卸这一版，否则所有版本。还有作品（不算回收站里的）在用要卸掉的大版本（同一大版本没有别的版本留下）时 409 `type_in_use`，`error.count` 是作品数。内置、原生类型不能卸（400）。卸掉以后不再被引用的文件会被回收。

        `DELETE /api/v1/workspaces/{ws}/types/{id}`
        """
        return await self._client._call(
            "DELETE",
            f"/workspaces/{_p(ws)}/types/{_p(id)}",
            query={"version": version},
            cast=TypeRemoved,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncWorkspacesAuditResource:
    """`client.workspaces.audit`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    def list(
        self,
        ws: str,
        *,
        before: Union[str, NotGiven] = NOT_GIVEN,
        cursor: Union[str, NotGiven] = NOT_GIVEN,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        action: Union[str, NotGiven] = NOT_GIVEN,
        actor: Union[str, NotGiven] = NOT_GIVEN,
        target: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> AsyncPaginator[AuditRow]:
        """审计日志（工作区的所有者、管理员）：谁在什么时候做了什么，新的在前。动作见 docs/m5-contract.md §4。

        `GET /api/v1/workspaces/{ws}/audit`
        """
        return self._client._call_page(
            "GET",
            f"/workspaces/{_p(ws)}/audit",
            query={"before": before, "cursor": cursor, "limit": limit, "action": action, "actor": actor, "target": target},
            model=AuditList,
            items="items",
            item=AuditRow,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def export_csv(
        self,
        ws: str,
        *,
        before: Union[str, NotGiven] = NOT_GIVEN,
        cursor: Union[str, NotGiven] = NOT_GIVEN,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        action: Union[str, NotGiven] = NOT_GIVEN,
        actor: Union[str, NotGiven] = NOT_GIVEN,
        target: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> bytes:
        """审计日志导出成 CSV（UTF-8 带 BOM），参数和列表一样，按编号倒序一批批流式输出。列：id、at（UTC 时间）、actor_id、actor_name、actor_kind、action、target_type、target_id、target_name、detail（JSON）、ip、user_agent。`=`、`+`、`-`、`@` 开头的格子前面加 `'`。

        `GET /api/v1/workspaces/{ws}/audit.csv`
        """
        return await self._client._call(
            "GET",
            f"/workspaces/{_p(ws)}/audit.csv",
            query={"before": before, "cursor": cursor, "limit": limit, "action": action, "actor": actor, "target": target},
            cast=bytes,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncWorkspacesMembersResource:
    """`client.workspaces.members`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def list(
        self,
        ws: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> MemberList:
        """`GET /api/v1/workspaces/{ws}/members`"""
        return await self._client._call(
            "GET",
            f"/workspaces/{_p(ws)}/members",
            cast=MemberList,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def set_role(
        self,
        ws: str,
        user: str,
        *,
        role: str,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> MemberRole:
        """`PATCH /api/v1/workspaces/{ws}/members/{user}`"""
        return await self._client._call(
            "PATCH",
            f"/workspaces/{_p(ws)}/members/{_p(user)}",
            body={"role": role},
            extra_body=extra_body,
            cast=MemberRole,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def remove(
        self,
        ws: str,
        user: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> None:
        """`DELETE /api/v1/workspaces/{ws}/members/{user}`"""
        return await self._client._call(
            "DELETE",
            f"/workspaces/{_p(ws)}/members/{_p(user)}",
            cast=type(None),
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncWorkspacesSettingsResource:
    """`client.workspaces.settings`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    async def get(
        self,
        ws: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> WsSettingsBody:
        """工作区的设置（所有者、管理员）：内容 CSP 白名单、sample 用的模型、谁能装类型。

        `GET /api/v1/workspaces/{ws}/settings`
        """
        return await self._client._call(
            "GET",
            f"/workspaces/{_p(ws)}/settings",
            cast=WsSettingsBody,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    async def update(
        self,
        ws: str,
        *,
        content_csp_sources: Union[Sequence[str], None, NotGiven] = NOT_GIVEN,
        sample: Union[Union[SamplePatch, Dict[str, Any]], None, NotGiven] = NOT_GIVEN,
        types_install: Union[TypesInstall, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> WsSettingsBody:
        """改工作区的设置（所有者、管理员），只改给了的项。

        - `content_csp_sources`：每一项只能是 `https://主机[:端口]`、`https://*.主机`，或者 `http://localhost[:端口]`、`http://127.0.0.1[:端口]`，最多 50 项；null 回到服务器的默认，`[]` 是都不许。改了马上生效。
        - `sample`：只改给了的项，给 null 或空字符串是清掉这一项（回到服务器的配置）；`sample: null` 全部清掉。`api_key` 只能写不能读，明文存在库里（数据库的备份里也有）。换了 `base_url` 时不会用服务器的 key；工作区填的地址只能是公网地址。`rate` 是数字或 `"30/min"`。
        - `types_install`：`admins`（默认）或 `editors`。

        每次改都记一条审计 `settings.changed`（只记改了哪些项）。

        `PATCH /api/v1/workspaces/{ws}/settings`
        """
        return await self._client._call(
            "PATCH",
            f"/workspaces/{_p(ws)}/settings",
            body={"content_csp_sources": content_csp_sources, "sample": sample, "types_install": types_install},
            extra_body=extra_body,
            cast=WsSettingsBody,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncWorkspacesResource:
    """`client.workspaces`"""

    def __init__(self, client: AsyncAPIClient) -> None:
        self._client = client

    @cached_property
    def audit(self) -> AsyncWorkspacesAuditResource:
        return AsyncWorkspacesAuditResource(self._client)

    @cached_property
    def members(self) -> AsyncWorkspacesMembersResource:
        return AsyncWorkspacesMembersResource(self._client)

    @cached_property
    def settings(self) -> AsyncWorkspacesSettingsResource:
        return AsyncWorkspacesSettingsResource(self._client)

    async def update(
        self,
        ws: str,
        *,
        icon: Union[str, None, NotGiven] = NOT_GIVEN,
        name: Union[str, None, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        extra_body: Optional[Body] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> Workspace:
        """改工作区的名字、图标（admin 以上）。

        `PATCH /api/v1/workspaces/{ws}`
        """
        return await self._client._call(
            "PATCH",
            f"/workspaces/{_p(ws)}",
            body={"icon": icon, "name": name},
            extra_body=extra_body,
            cast=Workspace,
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )

    def events(
        self,
        ws: str,
        *,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> AsyncEventStream:
        """SSE：工作区的实时事件，事件名和数据见 webhooks（page.created、db.changed……）。慢了会收到 resync。

        `GET /api/v1/workspaces/{ws}/events`
        """
        return self._client._stream(
            f"/workspaces/{_p(ws)}/events",
            kind="workspace",
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )


class AsyncResources(AsyncAPIClient):
    """客户端上的资源和方法（生成的）；Client / AsyncClient 继承它。"""

    @cached_property
    def agent(self) -> AsyncAgentResource:
        return AsyncAgentResource(self)

    @cached_property
    def agents(self) -> AsyncAgentsResource:
        return AsyncAgentsResource(self)

    @cached_property
    def artifacts(self) -> AsyncArtifactsResource:
        return AsyncArtifactsResource(self)

    @cached_property
    def auth(self) -> AsyncAuthResource:
        return AsyncAuthResource(self)

    @cached_property
    def comments(self) -> AsyncCommentsResource:
        return AsyncCommentsResource(self)

    @cached_property
    def databases(self) -> AsyncDatabasesResource:
        return AsyncDatabasesResource(self)

    @cached_property
    def files(self) -> AsyncFilesResource:
        return AsyncFilesResource(self)

    @cached_property
    def groups(self) -> AsyncGroupsResource:
        return AsyncGroupsResource(self)

    @cached_property
    def invites(self) -> AsyncInvitesResource:
        return AsyncInvitesResource(self)

    @cached_property
    def links(self) -> AsyncLinksResource:
        return AsyncLinksResource(self)

    @cached_property
    def me(self) -> AsyncMeResource:
        return AsyncMeResource(self)

    @cached_property
    def pages(self) -> AsyncPagesResource:
        return AsyncPagesResource(self)

    @cached_property
    def threads(self) -> AsyncThreadsResource:
        return AsyncThreadsResource(self)

    @cached_property
    def trash(self) -> AsyncTrashResource:
        return AsyncTrashResource(self)

    @cached_property
    def types(self) -> AsyncTypesResource:
        return AsyncTypesResource(self)

    @cached_property
    def workspaces(self) -> AsyncWorkspacesResource:
        return AsyncWorkspacesResource(self)

    async def search(
        self,
        ws: str,
        *,
        q: str,
        limit: Union[int, NotGiven] = NOT_GIVEN,
        kind: Union[str, NotGiven] = NOT_GIVEN,
        per: Union[str, NotGiven] = NOT_GIVEN,
        extra_headers: Optional[Headers] = None,
        extra_query: Optional[Query] = None,
        timeout: Union[TimeoutTypes, NotGiven] = NOT_GIVEN,
    ) -> List[SearchResult]:
        """`GET /api/v1/workspaces/{ws}/search`"""
        return await self._call(
            "GET",
            f"/workspaces/{_p(ws)}/search",
            query={"q": q, "limit": limit, "kind": kind, "per": per},
            unwrap="results",
            cast=List[SearchResult],
            extra_headers=extra_headers,
            extra_query=extra_query,
            timeout=timeout,
        )
