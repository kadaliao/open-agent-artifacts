// 由 scripts/gen-types.mjs 从 docs/openapi.json 生成，不要手改（pnpm --filter @open-agent-artifacts/client gen:types）
export interface paths {
    "/agent/notifications": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 长轮询：`?after=<id>&wait=<秒，最多 60>&limit=<最多 100>`。
         * @description Agent 取通知（长轮询）：没有新的就等 wait 秒。不给 after / cursor 就是还没处理（ack）的。只有 Agent 能调。
         */
        get: operations["poll_notes"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/agent/notifications/ack": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** POST /agent/notifications/ack */
        post: operations["ack_notes"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/agent/notifications/stream": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * SSE：先补发游标之后的（`?after=` 或 `Last-Event-ID`；都没有就是没处理的），再实时推。每 25 秒一个注释行保活。
         * @description SSE：先补发游标之后的（`?after=` / `?cursor=` 或 `Last-Event-ID` 头；都没有就是没处理的），再实时推。每条是 `event: notification`，`id` 是通知编号，`data` 是 AgentNotification。每 25 秒一个注释行保活。只有 Agent 能调。
         */
        get: operations["stream_notes"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/agents/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * 撤销：token 马上失效，返回撤销后的 Agent（带 revoked_at）。
         * @description 撤销：token 马上失效，返回撤销后的 Agent（带 revoked_at）。
         */
        delete: operations["revoke_agent"];
        options?: never;
        head?: never;
        /** PATCH /agents/{id} */
        patch: operations["update_agent"];
        trace?: never;
    };
    "/agents/{id}/token": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** POST /agents/{id}/token */
        post: operations["rotate_token"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/agents/{id}/webhook-secret": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** POST /agents/{id}/webhook-secret */
        post: operations["rotate_secret"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artifacts/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 作品（最新版带文件清单）。 */
        get: operations["get_artifact"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artifacts/{id}/archive.zip": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 某一版打成 zip（附件）。 */
        get: operations["artifact_archive"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artifacts/{id}/assets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 页面上传资源（`assets` 能力）。
         * @description 上传资源：请求体是文件。返回的 url 是页面里可用的相对地址 `__oaa/files/{id}/{name}`。作品没声明 assets 时网页会话得到 403 `capability_not_declared`。
         */
        post: operations["upload_artifact_asset"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artifacts/{id}/capabilities": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** 换掉能力声明。 */
        put: operations["put_artifact_capabilities"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artifacts/{id}/db/{collection}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 一页行。
         * @description 读一页行。网页会话：集合要在 `db` 声明里（否则 403 `capability_not_declared`，`error.capability` 是 `db:<集合>`），按 read 规则：all 都能读；own 只看到自己建的（对作品有编辑权限的人看到全部）；editors、none 读不了是 403 forbidden。agent 不受规则限制。
         */
        get: operations["list_artifact_rows"];
        put?: never;
        /**
         * 新建一行。
         * @description 新建一行（rev = 1，created_by 是调用者）。给的 id 已经有了：409 `row_exists`，`error.current` 是现有那一行（读不到时 null）。一行超过 64 KB、作品合计超过 `OAA_DB_MAX_MB`：413 too_large；集合数（50）、行数（10 万）到上限：409 `limit_reached`。
         */
        post: operations["insert_artifact_row"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artifacts/{id}/db/{collection}/{row}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 一行。 */
        get: operations["get_artifact_row"];
        /**
         * 整行替换（不存在就建）。
         * @description 整行替换；行不存在就建（if_rev 给 0 表示必须是新建）。冲突、规则、限额同 PATCH 和 POST。
         */
        put: operations["replace_artifact_row"];
        post?: never;
        /**
         * 删一行。
         * @description 删一行（本来就没有也算成功）。if_rev 对不上：409 `rev_conflict`。
         */
        delete: operations["delete_artifact_row"];
        options?: never;
        head?: never;
        /**
         * 改一行（浅合并）。
         * @description 浅合并：data 里的字段盖上去，值为 null 的删掉。if_rev 对不上：409 `rev_conflict`，`error.current` 是现在那一行（读不到时 null）。write 规则是 own 时只能改自己建的（否则 403 forbidden）。
         */
        patch: operations["update_artifact_row"];
        trace?: never;
    };
    "/artifacts/{id}/edit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 改一处（几处），生成新版本。
         * @description 按顺序替换，每段 old_text 必须在当时的文件里恰好出现一次，有一处不满足就整次不生效：422，`error.code = edit_not_applied`，`error.index`（第几段，从 0 数）、`error.reason`（not_found / ambiguous）。base_version 不是最新版：409 `version_conflict`。
         */
        post: operations["edit_artifact"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artifacts/{id}/files": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 文件清单。 */
        get: operations["list_artifact_files"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artifacts/{id}/files/{path}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 读一个文件的原始字节：一律是附件、`nosniff`、`CSP: sandbox`，HTML 按纯文本给（用户的 HTML 永远不在应用的源上渲染）。
         * @description 文件的原始字节。一律带 `Content-Disposition: attachment`、`X-Content-Type-Options: nosniff`、`Content-Security-Policy: sandbox`；HTML、脚本、XML 按 `text/plain; charset=utf-8` 给。支持 Range、ETag。
         */
        get: operations["get_artifact_file"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artifacts/{id}/room": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * WebSocket：作品的 room（谁在看、互相发消息），见 docs/m2-contract.md §2。消息是 JSON 文本：客户端发 `{t:"presence",data}`（≤ 4 KB，覆盖自己的）、`{t:"broadcast",data}`（≤ 16 KB，每人每秒最多 30 条）；服务器发 `{t:"welcome",conn,person}`（进来后第一条）、`{t:"peers",peers:[{conn,person,data}]}`（全量，含自己）、`{t:"broadcast",from:{conn,person},data}`（不发回给自己）、`{t:"error",code,message}`（`rate_limited`、`too_large`、`bad_request`）。网页会话要求作品声明了 room。没权限、没声明、房间满了（100 个连接，`room_full`）：升级后发 error 再关。公开访客不提供。
         * @description WebSocket：作品的 room（谁在看、互相发消息），见 docs/m2-contract.md §2。消息是 JSON 文本：客户端发 `{t:"presence",data}`（≤ 4 KB，覆盖自己的）、`{t:"broadcast",data}`（≤ 16 KB，每人每秒最多 30 条）；服务器发 `{t:"welcome",conn,person}`（进来后第一条）、`{t:"peers",peers:[{conn,person,data}]}`（全量，含自己）、`{t:"broadcast",from:{conn,person},data}`（不发回给自己）、`{t:"error",code,message}`（`rate_limited`、`too_large`、`bad_request`）。网页会话要求作品声明了 room。没权限、没声明、房间满了（100 个连接，`room_full`）：升级后发 error 再关。公开访客不提供。
         */
        get: operations["artifact_room"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artifacts/{id}/sample": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 让服务器配置的模型（OpenAI 兼容，`OAA_LLM_*`）写一段。`stream: true` 时用 SSE 逐段返回：`event: delta` / `data: {"text":"…"}`，结束 `event: done` / `data: {"text":"全文"}`，出错 `event: error` / `data: {"code","message"}`。网页会话要求作品声明了 sample。每人每分钟最多 `OAA_LLM_RATE` 次（默认 20），超了 429 `rate_limited`；没配置 503 `not_configured`；上游出错 502 `upstream_error`。
         * @description 让服务器配置的模型（OpenAI 兼容，`OAA_LLM_*`）写一段。`stream: true` 时用 SSE 逐段返回：`event: delta` / `data: {"text":"…"}`，结束 `event: done` / `data: {"text":"全文"}`，出错 `event: error` / `data: {"code","message"}`。网页会话要求作品声明了 sample。每人每分钟最多 `OAA_LLM_RATE` 次（默认 20），超了 429 `rate_limited`；没配置 503 `not_configured`；上游出错 502 `upstream_error`。
         */
        post: operations["sample_artifact"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artifacts/{id}/state": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 共享状态（以 prefix 开头的键）。
         * @description 共享状态。作品没声明 state 时，网页会话得到 403 `capability_not_declared`（agent 不受限）。
         */
        get: operations["list_artifact_state"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artifacts/{id}/state/{key}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 一个键。 */
        get: operations["get_artifact_state"];
        /**
         * 写一个键。
         * @description 写一个键（rev 加一；新建时记下建的人 created_by）。if_rev 对不上：409，`error.code = rev_conflict`，`error.current` 是现在的条目（不存在是 null）。网页会话按声明里 state 的写入规则（`write`、`rules`：editors / own / all，默认 editors），违反了 403 `forbidden`（`error.message` 说明是哪条规则）；agent 不受规则限制。值太大、键太多、合计太大：413 too_large。
         */
        put: operations["put_artifact_state"];
        post?: never;
        /**
         * 删一个键。
         * @description 删一个键（本来就没有也算成功）。写入规则和写一样：违反了 403 `forbidden`；if_rev 对不上 409 `rev_conflict`。
         */
        delete: operations["delete_artifact_state"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artifacts/{id}/ticket": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 内容票据：`url` 是 index.html 的完整地址，iframe 直接用；`channel` 给宿主桥。
         * @description 内容票据。`url` 是 `{内容域名}/c/{票据}/index.html`（iframe 的 src，sandbox 见 docs/m1-contract.md §4），`channel` 给宿主桥认运行时。票据只对这个作品的这一版有效。
         */
        get: operations["artifact_ticket"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artifacts/{id}/versions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 版本列表。 */
        get: operations["list_artifact_versions"];
        put?: never;
        /**
         * 发新版本（成为最新版）。
         * @description 发新版本。base_version 不是最新版时整次不生效：409，`error.code = version_conflict`，`error.live_version` 是最新版本号。类型作品只能动类型的 content.root 下的文件（不然 400 `path_reserved_by_type`）；写了主内容文件要符合类型的 schema（400 `invalid_content`）；类型不可用（被卸载、没有这个大版本）时 409 `type_unavailable`，可以用 type_major 换到装着的大版本。
         */
        post: operations["publish_artifact_version"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artifacts/{id}/versions/{seq}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 某一版（带文件清单）。 */
        get: operations["get_artifact_version"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artifacts/{id}/versions/{seq}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 恢复某一版：生成新版本，文件和那一版一样。 */
        post: operations["restore_artifact_version"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/config": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /auth/config */
        get: operations["auth_config"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/demo": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 演示登录（`OAA_DEMO_USER`，本地登录模式）：不用密码，以配的演示账号登录，Set-Cookie 带会话（1 天）。这个账号只能看：改东西的接口都回 403 `demo_read_only`（退出登录、库的查询、文件签名、把通知标成已读除外），自己的资料、密码也不能改。没配演示账号时 404；账号在哪个工作区不只是 viewer 时 403（不让进）；每个 IP 每小时最多 20 次，超了 429 + Retry-After。
         * @description 演示登录（`OAA_DEMO_USER`，本地登录模式）：不用密码，以配的演示账号登录，Set-Cookie 带会话（1 天）。这个账号只能看：改东西的接口都回 403 `demo_read_only`（退出登录、库的查询、文件签名、把通知标成已读除外），自己的资料、密码也不能改。没配演示账号时 404；账号在哪个工作区不只是 viewer 时 403（不让进）；每个 IP 每小时最多 20 次，超了 429 + Retry-After。
         */
        post: operations["demo_login"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/login": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** POST /auth/login */
        post: operations["login"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/logout": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** POST /auth/logout */
        post: operations["logout"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/oidc/callback": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * OIDC 的回调（提供方跳回来）。成功：Set-Cookie 带会话，跳到 next。失败：跳到 `/login?error=<错误码>`，错误码是 invalid_state（流程 cookie 没有、不对）、state_mismatch（state 对不上）、expired（超过 10 分钟）、access_denied（在提供方那边取消了）、provider_error（提供方报别的错、换 token 失败）、invalid_token（id_token 的签名、iss、aud、exp、alg 不对）、nonce_mismatch、domain_not_allowed、email_not_verified、signup_closed（不开放注册）、account_conflict（邮箱对上的账号已经连着别的外部身份）、oidc_not_configured、server_error。
         * @description OIDC 的回调（提供方跳回来）。成功：Set-Cookie 带会话，跳到 next。失败：跳到 `/login?error=<错误码>`，错误码是 invalid_state（流程 cookie 没有、不对）、state_mismatch（state 对不上）、expired（超过 10 分钟）、access_denied（在提供方那边取消了）、provider_error（提供方报别的错、换 token 失败）、invalid_token（id_token 的签名、iss、aud、exp、alg 不对）、nonce_mismatch、domain_not_allowed、email_not_verified、signup_closed（不开放注册）、account_conflict（邮箱对上的账号已经连着别的外部身份）、oidc_not_configured、server_error。
         */
        get: operations["oidc_callback"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/oidc/start": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * OIDC 登录（浏览器直接打开）：跳到提供方（授权码 + PKCE S256），Set-Cookie 带签名的流程 cookie（10 分钟内回来）。没配 OIDC 时跳到 `/login?error=oidc_not_configured`；提供方的发现文档取不到时跳到 `/login?error=provider_error`。
         * @description OIDC 登录（浏览器直接打开）：跳到提供方（授权码 + PKCE S256），Set-Cookie 带签名的流程 cookie（10 分钟内回来）。没配 OIDC 时跳到 `/login?error=oidc_not_configured`；提供方的发现文档取不到时跳到 `/login?error=provider_error`。
         */
        get: operations["oidc_start"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/signup": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 注册（本地登录模式）。OAA_SIGNUP：invite（默认，要凭邀请）、open、off。
         * @description 注册（本地登录模式）。OAA_SIGNUP：invite（默认，要凭邀请）、open、off。
         */
        post: operations["signup"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/comments/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** DELETE /comments/{id} */
        delete: operations["delete_comment"];
        options?: never;
        head?: never;
        /**
         * 只有作者能改。
         * @description 只有作者能改。
         */
        patch: operations["edit_comment"];
        trace?: never;
    };
    "/databases/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 库的页面、表结构、视图、现在的 seq。 */
        get: operations["info"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/databases/{id}/button/{row}/{key}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 按一行上的按钮：按设置改属性，有 `comment` 的在这一行上发一条评论（可以叫 Agent）。 */
        post: operations["press"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/databases/{id}/export.csv": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 导出 CSV（UTF-8，按第一个视图的列）。 */
        get: operations["export"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/databases/{id}/history": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /databases/{id}/history */
        get: operations["db_history"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/databases/{id}/history/undo": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** POST /databases/{id}/history/undo */
        post: operations["db_undo"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/databases/{id}/query": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 服务器算的查询：给了 view_id 就从那个视图出发，别的字段覆盖它。 */
        post: operations["query"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/databases/{id}/rows": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 行（全量或增量）。按 Accept-Encoding 压缩：br 优先，其次 gzip（1 万行的全量压缩后 < 1MB）。 */
        get: operations["rows"];
        put?: never;
        /** POST /databases/{id}/rows */
        post: operations["add_rows"];
        /** DELETE /databases/{id}/rows */
        delete: operations["delete_rows"];
        options?: never;
        head?: never;
        /** PATCH /databases/{id}/rows */
        patch: operations["patch_rows"];
        trace?: never;
    };
    "/databases/{id}/rows/{row}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** DELETE /databases/{id}/rows/{row} */
        delete: operations["delete_one"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/databases/{id}/schema": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** PATCH /databases/{id}/schema */
        patch: operations["change_schema"];
        trace?: never;
    };
    "/databases/{id}/schema/undo": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** POST /databases/{id}/schema/undo */
        post: operations["undo_schema"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/databases/{id}/views": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** 整个换掉：`[...]` 或 `{ views: [...] }`。 */
        put: operations["put_views"];
        /** 加一个视图（不给 type 是表格），返回它（带上新的 id）。 */
        post: operations["add_view"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/databases/{id}/views/{view}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** 删一个视图（最后一个不能删）。 */
        delete: operations["delete_view"];
        options?: never;
        head?: never;
        /** 改一个视图的几项：给了的字段覆盖，null 去掉。返回改好的视图。 */
        patch: operations["patch_view"];
        trace?: never;
    };
    "/files/sign": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 给文件、转存的图片签名，拿到不用登录就能打开的地址（`<img>`、链接带不了 `Authorization`：跨域 iframe、Web Component、宿主自己渲染的 HTML 用）。签名不包含 `w` 和文件名，拿到以后可以自己加 `w=`。只签调用者看得到的；拿到地址的人在有效期内不登录也能打开，别外传。
         * @description 给文件、转存的图片签名，拿到不用登录就能打开的地址（`<img>`、链接带不了 `Authorization`：跨域 iframe、Web Component、宿主自己渲染的 HTML 用）。签名不包含 `w` 和文件名，拿到以后可以自己加 `w=`。只签调用者看得到的；拿到地址的人在有效期内不登录也能打开，别外传。
         */
        post: operations["sign_files"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/files/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 同 `/files/{id}/{name}`，不带文件名。
         * @description 同 `/files/{id}/{name}`，不带文件名。
         */
        get: operations["get_file_bare"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/files/{id}/copy": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 把一个上传文件复制到某个节点（编辑器粘贴、拖进来别处的图片和文件时调）：新文件和原来的共用同一份内容，归属是这个节点（能看到这个节点的人能读）。要能读原来的文件、能写这个节点。原来的归属已经是它就原样返回；没有归属、是自己传的就直接归过去。同一个节点里已经有内容和名字都一样的文件时返回那一个。读不了的文件、看不到的节点是 404，能看不能写是 403。
         * @description 把一个上传文件复制到某个节点（编辑器粘贴、拖进来别处的图片和文件时调）：新文件和原来的共用同一份内容，归属是这个节点（能看到这个节点的人能读）。要能读原来的文件、能写这个节点。原来的归属已经是它就原样返回；没有归属、是自己传的就直接归过去。同一个节点里已经有内容和名字都一样的文件时返回那一个。读不了的文件、看不到的节点是 404，能看不能写是 403。
         */
        post: operations["copy_file"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/files/{id}/{name}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 下载上传的文件：原来的类型；带 ETag、长缓存、Range。`?w=` 给图片的缩略图（WebP）。SVG、HTML 之类带 `Content-Security-Policy: sandbox`，SVG 当附件下载。不是这个工作区的成员当不存在（404）。带了有效的签名（`?exp=&sig=`，见 `POST /files/sign`）就不用登录；签名过期了或者不对回 403（登录了、看得到的照样给）。
         * @description 下载上传的文件：原来的类型；带 ETag、长缓存、Range。`?w=` 给图片的缩略图（WebP）。SVG、HTML 之类带 `Content-Security-Policy: sandbox`，SVG 当附件下载。不是这个工作区的成员当不存在（404）。带了有效的签名（`?exp=&sig=`，见 `POST /files/sign`）就不用登录；签名过期了或者不对回 403（登录了、看得到的照样给）。
         */
        get: operations["get_file"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/groups/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 组和组员（工作区成员都能看）：members 是组员列表。 */
        get: operations["get_group"];
        put?: never;
        post?: never;
        /** 删组（管理员），授权单子里给这个组的一起删。 */
        delete: operations["delete_group"];
        options?: never;
        head?: never;
        /** 改组名、说明、OIDC 组名（管理员）。名字重复 409 `name_taken`。 */
        patch: operations["update_group"];
        trace?: never;
    };
    "/groups/{id}/members/{user_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** 加进组（管理员）。要是这个工作区的成员（人或 agent）；已经在组里也是 200。 */
        put: operations["add_group_member"];
        post?: never;
        /** 移出组（管理员）。不在组里 404。 */
        delete: operations["remove_group_member"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/invites/{token}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 打开邀请链接时看的：哪个工作区、什么角色、谁邀请的。不用登录。
         * @description 打开邀请链接时看的：哪个工作区、什么角色、谁邀请的。不用登录。
         */
        get: operations["invite_info"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/invites/{token}/accept": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 接受邀请，加入工作区（已经在里面的不降角色）。返回加入后的 /me。
         * @description 接受邀请，加入工作区（已经在里面的不降角色）。返回加入后的 /me。
         */
        post: operations["accept"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /me */
        get: operations["me"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** PATCH /me */
        patch: operations["update_me"];
        trace?: never;
    };
    "/me/notifications": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /me/notifications */
        get: operations["my_notes"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/me/notifications/read": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** POST /me/notifications/read */
        post: operations["read_my_notes"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/me/password": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 改密码（本地登录）。别的会话都退出，这次请求用的会话保留。
         * @description 改密码（本地登录）。别的会话都退出，这次请求用的会话保留。
         */
        post: operations["change_password"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/media/{hash}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 转存的外部图片（链接卡片的封面、头像之类），按内容的 hash。登录了就能看，带了有效的签名（`?exp=&sig=`）也行。`?w=` 给缩略图（WebP），支持 Range。
         * @description 转存的外部图片（链接卡片的封面、头像之类），按内容的 hash。登录了就能看，带了有效的签名（`?exp=&sig=`）也行。`?w=` 给缩略图（WebP），支持 Range。
         */
        get: operations["get_media"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/pages/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /pages/{id} */
        get: operations["get_page"];
        put?: never;
        post?: never;
        /** DELETE /pages/{id} */
        delete: operations["delete_page"];
        options?: never;
        head?: never;
        /** PATCH /pages/{id} */
        patch: operations["patch_page"];
        trace?: never;
    };
    "/pages/{id}/access": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /pages/{id}/access */
        get: operations["get_page_access"];
        /**
         * 改访问设置：要有这个节点的完全权限（full）。改完后自己不再是 full 时拒绝（`400 would_lock_out`，管理员不受限制）；
         *     从继承改成自己设置时，单子自动加上自己（full）。行不能单独设。
         */
        put: operations["set_page_access"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/pages/{id}/authors": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /pages/{id}/authors */
        get: operations["authors"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/pages/{id}/blocks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** POST /pages/{id}/blocks */
        post: operations["insert_blocks"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/pages/{id}/blocks/{block_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /pages/{id}/blocks/{block_id} */
        get: operations["get_block"];
        /** PUT /pages/{id}/blocks/{block_id} */
        put: operations["put_block"];
        post?: never;
        /** DELETE /pages/{id}/blocks/{block_id} */
        delete: operations["delete_block"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/pages/{id}/comments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /pages/{id}/comments */
        get: operations["list_comments"];
        put?: never;
        /** POST /pages/{id}/comments */
        post: operations["create_thread"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/pages/{id}/content": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /pages/{id}/content */
        get: operations["get_content"];
        /** PUT /pages/{id}/content */
        put: operations["put_content"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/pages/{id}/export": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 导出一页（附件下载，文件名用标题）。看到的是原文：修订建议按全部拒绝，占位块跳过；本站的相对地址（图片、文件、页面）
         *     拼成绝对地址。`docx` 是服务器生成的 Word：图片从存储里取（取不到的写成链接），内嵌的数据库视图导出成表格（最多 1000 行）。
         */
        get: operations["export_page"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/pages/{id}/share": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /pages/{id}/share */
        get: operations["get_share"];
        put?: never;
        /**
         * 打开分享或改设置（已经分享了的，链接不变）。
         * @description 打开分享或改设置（已经分享了的，链接不变）。
         */
        post: operations["put_share"];
        /**
         * 关掉分享，链接马上失效。
         * @description 关掉分享，链接马上失效。
         */
        delete: operations["del_share"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/pages/{id}/suggestions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 页面里的建议（一次改动一组），按在文档里第一次出现的位置排。 */
        get: operations["list_suggestions"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/pages/{id}/suggestions/resolve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 全部（或某个人、某个 agent 提的全部）建议一起接受或拒绝，一次编辑。返回处理了哪些编号。 */
        post: operations["resolve_suggestions"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/pages/{id}/suggestions/{sid}/accept": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 接受一组建议：插入的字留下、删除的字和块去掉。是一次正常的编辑（网页上实时看到，进历史）；
         *     发 SSE `page.suggestions`，建议是 agent 提的就给它发一条 `suggestion` 通知。要能编辑这一页。
         */
        post: operations["accept_suggestion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/pages/{id}/suggestions/{sid}/reject": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 拒绝一组建议：插入的字和块去掉、删除的字留下。其他同接受。 */
        post: operations["reject_suggestion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/pages/{id}/versions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /pages/{id}/versions */
        get: operations["history_list"];
        put?: never;
        /** POST /pages/{id}/versions */
        post: operations["save"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/pages/{id}/versions/{v}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /pages/{id}/versions/{v} */
        get: operations["one"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/pages/{id}/versions/{v}/diff": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /pages/{id}/versions/{v}/diff */
        get: operations["diff"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/pages/{id}/versions/{v}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** POST /pages/{id}/versions/{v}/restore */
        post: operations["history_restore"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/sync/{page_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * WebSocket（y-websocket 协议）：协同编辑。没权限时升级后发 permission-denied 再关。
         * @description WebSocket（y-websocket 协议）：协同编辑。没权限时升级后发 permission-denied 再关。
         */
        get: operations["handler"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/threads/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** PATCH /threads/{id} */
        patch: operations["patch_thread"];
        trace?: never;
    };
    "/threads/{id}/comments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** POST /threads/{id}/comments */
        post: operations["reply"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/trash/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** DELETE /trash/{id} */
        delete: operations["purge"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/trash/{id}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** POST /trash/{id}/restore */
        post: operations["trash_restore"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/unfurl": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 解析一个网址成卡片：上传的文件直接从库里给，本站的库给视图列表，别的网址去抓（有缓存，图片转存到 /media）。
         * @description 解析一个网址成卡片：上传的文件直接从库里给，本站的库给视图列表，别的网址去抓（有缓存，图片转存到 /media）。
         */
        get: operations["unfurl"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/workspaces/{ws}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /**
         * 改工作区的名字、图标（admin 以上）。
         * @description 改工作区的名字、图标（admin 以上）。
         */
        patch: operations["update_ws"];
        trace?: never;
    };
    "/workspaces/{ws}/agents": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /workspaces/{ws}/agents */
        get: operations["list_agents"];
        put?: never;
        /** POST /workspaces/{ws}/agents */
        post: operations["create_agent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/workspaces/{ws}/artifacts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 工作区里的作品。
         * @description 工作区里的作品（不含回收站里的），最近更新的在前；能看工作区就能列。每项和 get_artifact 一样（最新版带文件清单），`creator` 是创建者（带名字）。`cursor` 不是 null 时还有下一页，原样传回来接着取。
         */
        get: operations["list_artifacts"];
        put?: never;
        /**
         * 建作品（第 1 版）。
         * @description 建作品（第 1 版）。files 里每个文件 content（文本）和 content_base64（二进制）恰好给一个；要有 index.html。路径不能以 / 开头或结尾，不能有空段、. 或 ..，不能以 __oaa/ 开头。给了 type 是从类型建：文件是类型的模板（template/）盖上给的 files，路径都要在类型的 content.root 下（不然 400 `path_reserved_by_type`），要有主内容文件 content.index、符合类型的 schema（不然 400 `invalid_content`，`error.errors`）；capabilities 是作品自己的声明，不能多出类型的（400 `invalid_capabilities`，`error.capability`）。
         */
        post: operations["create_artifact"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/workspaces/{ws}/artifacts/import": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 导入：请求体是 zip 或单个 HTML。
         * @description 导入作品：请求体是 zip（`application/zip`）或单个 HTML（`text/html`，存成 index.html）。zip 里如果所有文件都在同一个顶层目录下，去掉这一层；要有 index.html。给了 type 是导入成类型作品：zip 里的文件都要在类型的 content.root 下（没有一个在的话整体放进 content.root），单个文件存成主内容文件，再盖在类型的模板上。
         */
        post: operations["import_artifact"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/workspaces/{ws}/audit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 审计日志（工作区的所有者、管理员）：谁在什么时候做了什么，新的在前。动作见 docs/m5-contract.md §4。
         * @description 审计日志（工作区的所有者、管理员）：谁在什么时候做了什么，新的在前。动作见 docs/m5-contract.md §4。
         */
        get: operations["list_audit"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/workspaces/{ws}/audit.csv": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 审计日志导出成 CSV（UTF-8 带 BOM），参数和列表一样，按编号倒序一批批流式输出。列：id、at（UTC 时间）、actor_id、actor_name、actor_kind、action、target_type、target_id、target_name、detail（JSON）、ip、user_agent。`=`、`+`、`-`、`@` 开头的格子前面加 `'`。
         * @description 审计日志导出成 CSV（UTF-8 带 BOM），参数和列表一样，按编号倒序一批批流式输出。列：id、at（UTC 时间）、actor_id、actor_name、actor_kind、action、target_type、target_id、target_name、detail（JSON）、ip、user_agent。`=`、`+`、`-`、`@` 开头的格子前面加 `'`。
         */
        get: operations["audit_csv"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/workspaces/{ws}/databases": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** POST /workspaces/{ws}/databases */
        post: operations["create"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/workspaces/{ws}/databases/import": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 导入 CSV：multipart 的 `file`（和可选的 `title`、`parent_id`），或者原始正文（`?title=`）。 */
        post: operations["import"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/workspaces/{ws}/events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * SSE：工作区的实时事件，事件名和数据见 webhooks（page.created、db.changed……）。慢了会收到 resync。
         * @description SSE：工作区的实时事件，事件名和数据见 webhooks（page.created、db.changed……）。慢了会收到 resync。
         */
        get: operations["events"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/workspaces/{ws}/files": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 上传：`multipart/form-data` 的 `file` 字段，或者原始正文 + `X-Filename` 头。边读边数，超过上限就停。
         * @description 上传文件：`multipart/form-data` 的 `file` 字段，或者原始正文 + `X-Filename` 头（文件名按网址规则编码）。大小上限见 OAA_MAX_UPLOAD_MB。图片会算宽高和 blurhash，音视频算时长。
         */
        post: operations["upload"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/workspaces/{ws}/groups": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /workspaces/{ws}/groups */
        get: operations["list_groups"];
        put?: never;
        /** 建组（管理员）。名字重复 409 `name_taken`。 */
        post: operations["create_group"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/workspaces/{ws}/import": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 导入 Markdown 或 Word，建出一个新文档，返回页面（同新建页面）。请求体是文件本身（按 Content-Type 认格式，
         *     认不出按 `filename` 的扩展名），也可以是 multipart 的 `file` 字段。Word 里的图片存成这一页的附件。
         *     最大 20 MB（超了 413 `too_large`）；读不了 400 `invalid_document`。
         */
        post: operations["import_page"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/workspaces/{ws}/invites": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /workspaces/{ws}/invites */
        get: operations["list_invites"];
        put?: never;
        /** POST /workspaces/{ws}/invites */
        post: operations["create_invite"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/workspaces/{ws}/invites/{token}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** DELETE /workspaces/{ws}/invites/{token} */
        delete: operations["revoke_invite"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/workspaces/{ws}/members": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /workspaces/{ws}/members */
        get: operations["members"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/workspaces/{ws}/members/{user}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** DELETE /workspaces/{ws}/members/{user} */
        delete: operations["remove_member"];
        options?: never;
        head?: never;
        /** PATCH /workspaces/{ws}/members/{user} */
        patch: operations["set_role"];
        trace?: never;
    };
    "/workspaces/{ws}/pages": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /workspaces/{ws}/pages */
        get: operations["list_pages"];
        put?: never;
        /** POST /workspaces/{ws}/pages */
        post: operations["create_page"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/workspaces/{ws}/search": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /workspaces/{ws}/search */
        get: operations["search"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/workspaces/{ws}/settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 工作区的设置（所有者、管理员）：内容 CSP 白名单、sample 用的模型、谁能装类型。
         * @description 工作区的设置（所有者、管理员）：内容 CSP 白名单、sample 用的模型、谁能装类型。
         */
        get: operations["get_ws_settings"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /**
         * 改工作区的设置（所有者、管理员），只改给了的项。
         * @description 改工作区的设置（所有者、管理员），只改给了的项。
         *
         *     - `content_csp_sources`：每一项只能是 `https://主机[:端口]`、`https://*.主机`，或者 `http://localhost[:端口]`、`http://127.0.0.1[:端口]`，最多 50 项；null 回到服务器的默认，`[]` 是都不许。改了马上生效。
         *     - `sample`：只改给了的项，给 null 或空字符串是清掉这一项（回到服务器的配置）；`sample: null` 全部清掉。`api_key` 只能写不能读，明文存在库里（数据库的备份里也有）。换了 `base_url` 时不会用服务器的 key；工作区填的地址只能是公网地址。`rate` 是数字或 `"30/min"`。
         *     - `types_install`：`admins`（默认）或 `editors`。
         *
         *     每次改都记一条审计 `settings.changed`（只记改了哪些项）。
         */
        patch: operations["patch_ws_settings"];
        trace?: never;
    };
    "/workspaces/{ws}/trash": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** GET /workspaces/{ws}/trash */
        get: operations["trash_list"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/workspaces/{ws}/types": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 类型列表：内置、工作区装的、原生的。 */
        get: operations["list_types"];
        put?: never;
        /**
         * 装类型：请求体是 zip，或 JSON `{ "url": … }`。
         * @description 装一个类型（工作区管理员才行）。请求体是 zip（`application/zip`），或 JSON `{ "url": "https://…/x.zip" }`（不连内网地址，大小上限同作品）。zip 里所有文件都在同一个顶层目录下时去掉这一层。类型不合规 400 `invalid_type`（message 说明是哪一项），运行时版本不认识 400 `unsupported_runtime`；同一 id、同一版本已装，或者和内置类型重名，409 `type_exists`。
         */
        post: operations["install_type"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/workspaces/{ws}/types/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 类型的详情：type.json（补全过的）、SKILL.md 原文、主内容的 JSON Schema、文件清单。
         * @description 类型的详情。原生类型（doc、database）没有 meta、文件，skill 是一段说明。
         */
        get: operations["get_type"];
        put?: never;
        post?: never;
        /**
         * 卸载类型（工作区管理员才行）。
         * @description 卸载：给了 version 只卸这一版，否则所有版本。还有作品（不算回收站里的）在用要卸掉的大版本（同一大版本没有别的版本留下）时 409 `type_in_use`，`error.count` 是作品数。内置、原生类型不能卸（400）。卸掉以后不再被引用的文件会被回收。
         */
        delete: operations["uninstall_type"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/workspaces/{ws}/types/{id}/files/{path}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 类型的一个文件：和读作品的文件一样是附件、`nosniff`、`CSP: sandbox`，HTML、脚本按纯文本给。
         * @description 类型的文件的原始字节。一律带 `Content-Disposition: attachment`、`X-Content-Type-Options: nosniff`、`Content-Security-Policy: sandbox`；HTML、脚本、XML 按 `text/plain; charset=utf-8` 给。支持 ETag。
         */
        get: operations["get_type_file"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export interface webhooks {
    "agent.notification": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Agent 的 webhook：POST 到 Agent 设的地址；头 X-OAD-Timestamp（毫秒）、X-OAD-Signature: sha256=<hex(HMAC-SHA256(webhook_secret, "<timestamp>.<body>"))>、X-OAD-Delivery（通知编号）。回 2xx 算送到，否则退避重试 */
        post: operations["agent_notification"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "artifact.db": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** SSE：作品 db 的一行变了（新建、改、删）。按集合的读规则过滤：own 只发给行的主人和对作品有编辑权限的人，editors 只发给有编辑权限的人，none 和没声明的集合只发给 agent。删掉时 deleted 为 true；没删且数据序列化后不超过 8 KB 时带整行 row */
        post: operations["artifact_db"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "artifact.state": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** SSE：作品的共享状态改了；写入时带 created_by（建这个键的人），value 序列化后不超过 8 KB 才带，删掉时 deleted 为 true */
        post: operations["artifact_state"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "artifact.version": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** SSE：作品发了新版本（发布、改、恢复） */
        post: operations["artifact_version"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "comment.created": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** SSE：新评论 */
        post: operations["comment_created"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "comment.deleted": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** SSE：评论删了 */
        post: operations["comment_deleted"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "comment.updated": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** SSE：评论改了 */
        post: operations["comment_updated"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "db.changed": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** SSE：库的行变了，拉 rows?since= */
        post: operations["db_changed"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "db.schema": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** SSE：库的表结构或视图变了 */
        post: operations["db_schema"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    notification: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** SSE：给本人的通知（收件箱） */
        post: operations["notification"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "page.created": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** SSE（GET /workspaces/{ws}/events）：新建 / 从回收站放回的页面 */
        post: operations["page_created"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "page.deleted": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** SSE：页面进了回收站（行不发） */
        post: operations["page_deleted"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "page.moved": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** SSE：页面挪了位置 */
        post: operations["page_moved"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "page.purged": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** SSE：页面彻底删了 */
        post: operations["page_purged"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "page.suggestions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** SSE：页面的修订建议被接受或拒绝了（ids 是处理了的建议编号，action 是 accept / reject） */
        post: operations["page_suggestions"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "page.updated": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** SSE：页面改了标题、图标（行的标题改了也有，kind = row） */
        post: operations["page_updated"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    resync: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** SSE：落下了事件，重新拉列表 */
        post: operations["resync"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "thread.updated": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** SSE：评论串解决 / 重新打开 */
        post: operations["thread_updated"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "workspace.updated": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** SSE：工作区改了名字、图标 */
        post: operations["workspace_updated"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export interface components {
    schemas: {
        /** @description 改访问设置：`{ "inherit": true }`，或者 `{ "inherit": false, "general": "none", "grants": [...] }`。 */
        AccessInput: {
            /** @description workspace / view / none；inherit 是 false 时要给 */
            general?: string | null;
            /** @description 整个换掉；inherit 是 false 时不给 = 空单子（再加上自己，见约定 §1.1） */
            grants?: components["schemas"]["GrantInput"][] | null;
            inherit: boolean;
        };
        /** @description 节点的访问设置（`GET /pages/{id}/access`）。继承时 general、grants 是访问根的。 */
        AccessView: {
            /** @description 调用者能不能改访问设置（full） */
            can_manage: boolean;
            general: components["schemas"]["General"];
            grants: components["schemas"]["GrantView"][];
            /** @description 继承上级（没有自己的设置） */
            inherit: boolean;
            /** @description 调用者在这个节点上的角色 */
            my_role: components["schemas"]["NodeRole"];
            /** @description 访问根：设置从哪个节点来（自己有设置时是自己）；null = 一直到顶都没有设置 */
            root?: string | null;
        };
        /** @description 处理完了：给 ids，或者 upto（编号 ≤ upto 的都算），至少给一个。 */
        Ack: {
            /** @description 这些编号 */
            ids?: number[];
            /**
             * Format: int64
             * @description 编号 ≤ 这个的
             */
            upto?: number | null;
        };
        Acked: {
            /**
             * Format: int64
             * @description 标了几条
             */
            acked: number;
        };
        AddRow: {
            /** @description 排在这一行后面（不给放最后） */
            after?: string | null;
            /** @description 行页面的正文（Markdown） */
            body?: string | null;
            /** @description 属性：键是属性的 key 或名字，值是存的样子（选项也可以写名字） */
            props?: Record<string, unknown>;
        };
        AddRows: {
            rows: components["schemas"]["AddRow"][];
        };
        AddedRows: {
            /** @description 新行的 id（和给的顺序一样） */
            ids: string[];
            /** Format: int64 */
            seq: number;
        };
        Agent: {
            about: string;
            /** Format: int64 */
            created_at: number;
            created_by?: string | null;
            id: string;
            /** Format: int64 */
            last_used_at?: number | null;
            name: string;
            /** Format: int64 */
            revoked_at?: number | null;
            scope: components["schemas"]["Scope"];
            webhook?: string | null;
            workspace_id: string;
        };
        AgentList: {
            agents: components["schemas"]["AgentView"][];
        };
        AgentNotes: {
            /** @description 取满了一页时是最后一条的编号，带 `?cursor=` 接着取；没有就是取完了 */
            next_cursor?: string | null;
            notifications: components["schemas"]["AgentNotification"][];
        };
        /** @description Agent 收到的一条通知（webhook 的正文；长轮询 / SSE 取到的也是这样）。 */
        AgentNotification: {
            /** @description type 是 suggestion 时才有：accept / reject */
            action?: string | null;
            agent: components["schemas"]["NoteAgent"];
            /** @description 评论在作品上时才有：页面给的锚点数据（任意 JSON），没有是 null */
            anchor?: Record<string, unknown> | null;
            artifact?: components["schemas"]["NoteArtifact"] | null;
            /** @description 评论挂在哪一块上（对整页的评论是 null） */
            block_id?: string | null;
            /** @description type 是 suggestion 时才有：谁处理的，`{ kind, id, name }` */
            by?: Record<string, unknown> | null;
            comment?: components["schemas"]["NoteComment"] | null;
            /** Format: int64 */
            created_at: number;
            /**
             * Format: int64
             * @description 通知编号（处理完带回来当 after / cursor）
             */
            id: number;
            /** @description type 是 suggestion 时才有：这次处理了它提的哪些建议（编号） */
            ids?: string[] | null;
            page: components["schemas"]["NotePage"];
            /** @description type 是 suggestion 时才有：哪一页 */
            page_id?: string | null;
            /** @description 一段可以直接当消息发给 Agent 的话（按 Agent 的语言） */
            prompt: string;
            /** @description 选中的原文 */
            quote?: string | null;
            /** @description 评论串（type 是 comment 时才有） */
            thread_id?: string | null;
            /** @description comment（评论、页面请求）/ suggestion（它提的修订建议被接受或拒绝了） */
            type: string;
        };
        /** @description Agent 列表里的一项：加上没处理的通知数和最近的 webhook 错误。 */
        AgentView: components["schemas"]["Agent"] & {
            /** Format: int64 */
            pending: number;
            webhook_error?: string | null;
        };
        /**
         * @description 评论挂在哪：一段文字（start / end 是网页给的 Yjs RelativePosition，服务器原样存）、整段（只有 block_id）或整页（None）。
         *     作品上的评论用 `data`（页面自己定的任意 JSON，≤ 4 KB）。
         */
        Anchor: {
            block_id?: string | null;
            /** @description 作品上的锚点：任意 JSON（≤ 4 KB），原样存、原样返回 */
            data?: Record<string, unknown> | null;
            end?: string | null;
            quote?: string | null;
            start?: string | null;
        };
        /** @description 作品的一个文件：内容在 blob 存储里（按 SHA-256），版本里只记哈希。 */
        ArtifactFile: {
            /** @description 内容的 SHA-256（十六进制） */
            hash: string;
            /** @description 按扩展名，文本类型带 `; charset=utf-8` */
            mime: string;
            /** @description 作品里的路径，如 `index.html`、`js/app.js` */
            path: string;
            /** Format: int64 */
            size: number;
        };
        ArtifactFileList: {
            files: components["schemas"]["ArtifactFile"][];
            /** Format: int64 */
            version: number;
        };
        /** @description 工作区里的作品，最近更新的在前。 */
        ArtifactList: {
            artifacts: components["schemas"]["ArtifactView"][];
            /** @description 还有下一页时，把它原样作为 `cursor` 传回来；没有了是 null */
            cursor?: string | null;
        };
        ArtifactStateList: {
            /** @description 按 key 排 */
            entries: components["schemas"]["StateEntry"][];
        };
        /**
         * @description 作品的类型（`ArtifactView.type`）。类型不可用（卸载了、没有作品的大版本）时 `ArtifactView.type` 是 null，
         *     `type_id`、`type_major` 照旧有值。
         */
        ArtifactTypeRef: {
            /** @description 作品自己的内容放在哪：`{ root, index, template, schema }` */
            content: components["schemas"]["TypeContent"];
            /** @description 页面入口（类型里的路径） */
            entry: string;
            icon?: string | null;
            id: string;
            /**
             * Format: int64
             * @description 作品记的大版本号
             */
            major: number;
            name: components["schemas"]["I18nText"];
            /** @description 总是 false（原生类型的文档、数据库不是作品） */
            native: boolean;
            /** @description 作品记的大版本里装着的最新版（内容服务用的就是它） */
            version: string;
        };
        ArtifactVersionList: {
            /** @description 新的在前，不带文件清单 */
            versions: components["schemas"]["VersionView"][];
        };
        /** @description 作品。 */
        ArtifactView: {
            agent?: components["schemas"]["AuthorRef"] | null;
            /** @description 能力，如 `{ "state": {}, "user": {} }`。类型作品是类型的能力加上作品自己声明的（同名的用作品的设置） */
            capabilities: Record<string, unknown>;
            /** Format: int64 */
            created_at: number;
            created_by?: string | null;
            creator?: components["schemas"]["AuthorRef"] | null;
            /** @description 服务器提供的功能（宿主据此决定 `use()` 给不给） */
            features: components["schemas"]["Features"];
            icon?: string | null;
            id: string;
            /** @description 总是 `artifact` */
            kind: string;
            /** Format: int64 */
            live_version: number;
            parent_id?: string | null;
            title: string;
            type?: components["schemas"]["ArtifactTypeRef"] | null;
            /** @description 作品类型的 id（M3）；null = 自由 HTML 作品 */
            type_id?: string | null;
            /**
             * Format: int64
             * @description 建作品时类型的大版本号（M3）；自由作品是 null
             */
            type_major?: number | null;
            /** Format: int64 */
            updated_at: number;
            /** @description 网页里的地址 */
            url: string;
            /** @description 最新版（带文件清单） */
            version: components["schemas"]["VersionView"];
            workspace_id: string;
        };
        /** @description 上传的资源。 */
        AssetView: {
            id: string;
            mime: string;
            name: string;
            /** Format: int64 */
            size: number;
            /** @description 页面里可用的相对地址 `__oaa/files/{id}/{name}`（运行时补全成绝对地址） */
            url: string;
        };
        /** @description 一页审计，新的在前。 */
        AuditList: {
            items: components["schemas"]["AuditRow"][];
            /** @description 还有下一页时给，带上它（`before=` 或 `cursor=`）再取 */
            next_cursor?: string | null;
        };
        /** @description 库里的一条。 */
        AuditRow: {
            /** @description 动作，如 `auth.login`、`member.role_changed`、`settings.changed` */
            action: string;
            /** @description 操作人的编号；系统做的（定时清理）、没登录成功的是 null */
            actor_id?: string | null;
            /** @description user / agent / system */
            actor_kind: string;
            actor_name: string;
            /**
             * Format: int64
             * @description 毫秒时间戳
             */
            at: number;
            /** @description 附加的信息（每种动作不一样，见 docs/m5-contract.md §9） */
            detail: Record<string, unknown>;
            /** Format: int64 */
            id: number;
            ip?: string | null;
            target_id?: string | null;
            target_name?: string | null;
            /** @description 对象的类型：user、agent、invite、share、type、workspace、page、database、artifact、group…… */
            target_type?: string | null;
            user_agent?: string | null;
        };
        /** @description 登录方式和站点设置。 */
        AuthConfigBody: {
            /**
             * @description 允许跨源嵌入的宿主（`OAA_ALLOWED_ORIGINS`，加上 `OAA_PUBLIC_URL` 的 origin），如 `https://app.example.com`。
             *     iframe 里的网页只认这些 origin（和同源）发来的 `oad:token`；`/api/v1` 也只对它们回 CORS 头。旧版服务器没有这个字段
             */
            allowed_origins?: string[];
            /**
             * @description 演示登录（`OAA_DEMO_USER`，本地登录模式）：配了、账号在、而且在它所在的每个工作区都只是 viewer。
             *     登录页显示“进入演示（只读）”，点了 `POST /api/v1/auth/demo`。旧版服务器没有这个字段
             */
            demo?: boolean;
            /** @description 登录方式：local（账号密码）/ header（宿主反代带身份头）/ none（不登录，单人）/ jwt（宿主签的 JWT） */
            mode: components["schemas"]["AuthMode"];
            /**
             * @description 账号密码登录（local）而服务器上一个账号也没有：谁都登录不了，要先建管理员
             *     （`open-agent-artifacts user add`，或设 `OAA_ADMIN_EMAIL` / `OAA_ADMIN_PASSWORD` 后重启）。配了 OIDC 时不算（第一个用 SSO 登录的人
             *     是所有者）。旧版服务器没有这个字段
             */
            needs_admin?: boolean;
            oidc?: components["schemas"]["OidcInfo"] | null;
            signup: components["schemas"]["SignupMode"];
            /** @description 服务器的时区（IANA 名字） */
            timezone: string;
        };
        /** @enum {string} */
        AuthMode: "local" | "header" | "none" | "jwt";
        AuthorRef: {
            id: string;
            kind: components["schemas"]["PrincipalKind"];
            name: string;
        };
        /** @description 每个 Yjs client id（字符串）是谁写的。 */
        Authors: {
            clients: {
                [key: string]: components["schemas"]["AuthorRef"];
            };
        };
        BlockBody: {
            after?: string | null;
            base?: string | null;
            markdown: string;
        };
        BlockContent: {
            block: components["schemas"]["DocNode"];
            markdown: string;
            version: string;
        };
        /** @description 对比里的一块。 */
        BlockDiff: {
            after?: string | null;
            before?: string | null;
            /** @description 这块里在两版之间写了字的人 */
            by?: components["schemas"]["VersionAuthor"][];
            id: string;
            /** @description added / removed / changed / same */
            op: string;
            /** @description 块的类型（paragraph、heading…） */
            type: string;
        };
        BlockIds: {
            ids: string[];
        };
        CapabilitiesBody: {
            /** @description 如 `{ "state": {}, "user": {} }`；能力：user、state、comments、assets、downloads、db、room、databases、agent、sample（见 docs/m1-contract.md、docs/m2-contract.md） */
            capabilities: Record<string, unknown>;
        };
        /** @description 一格的改动。 */
        CellChange: {
            new?: unknown;
            old?: unknown;
            prop: string;
            row_id: string;
        };
        /** @description 改一行的几格：值为 null 的清掉。给了 `after` 是挪位置（排在那一行后面，null 是最前面）。 */
        CellOp: {
            after?: string | null;
            row_id: string;
            set?: {
                [key: string]: unknown;
            };
        };
        CommentView: {
            author: components["schemas"]["AuthorRef"];
            /** @description 删掉的是空字符串。 */
            body: string;
            /** Format: int64 */
            created_at: number;
            /** Format: int64 */
            deleted_at?: number | null;
            /** Format: int64 */
            edited_at?: number | null;
            id: string;
            thread_id: string;
        };
        /** @description 正文：`markdown`（默认）、`doc`（`?format=json`）或 `html`（`?format=html`，只读），带当前版本（改的时候作为 base 带回来）。 */
        Content: {
            /**
             * Format: int64
             * @description `html` 里图片、文件地址的签名什么时候过期（毫秒时间戳）；没有签名地址时是 null。只有 `?format=html` 才有。
             *     宿主缓存这段 HTML 的话，缓存别超过这个时间（过期前重新取一次）
             */
            assets_expire_at?: number | null;
            doc?: components["schemas"]["DocNode"] | null;
            /**
             * @description 只读 HTML（`?format=html`）：外面包 `<div class="oad-content">`，配 `/embed/content.css` 显示。
             *     只有白名单里的标签和属性；公式、链接卡片是带 `data-*` 的占位；设了 `OAA_PUBLIC_URL` 时文件、页面链接是完整地址。
             *     调用者看得到的图片、文件地址带签名（`?exp=&sig=`），不登录也打得开，过期时间见 `assets_expire_at`
             */
            html?: string | null;
            markdown?: string | null;
            /** @description 顶层块一共几个（给了 `limit` 才有） */
            total?: number | null;
            version: string;
        };
        /** @description 把文件复制到一个节点。 */
        CopyFile: {
            /** @description 目标节点（页面、库、行、作品）：要能写它 */
            page_id: string;
        };
        CreateAgent: {
            /** @description 介绍（给人和别的 Agent 看） */
            about?: string | null;
            /** @description 1 到 40 个字，不能有空白和 @ [ ] ( ) < > 引号 逗号 */
            name: string;
            /** @description read / write / admin */
            scope: string;
            /** @description 收通知的 webhook 地址 */
            webhook?: string | null;
        };
        /** @description 新建作品。 */
        CreateArtifactBody: {
            /** @description 声明的能力，如 `{ "state": {}, "user": {} }` */
            capabilities?: Record<string, unknown> | null;
            /** @description 文件。自由作品要有 index.html；类型作品盖在类型的模板上（同名的换掉），都要在类型的 content.root 下 */
            files?: components["schemas"]["FileInput"][];
            icon?: string | null;
            /** @description 版本标签 */
            label?: string | null;
            /** @description 放在哪个页面下面（不给在根上） */
            parent_id?: string | null;
            /** @description 标题；不给用 index.html 的 `<title>`（类型作品用类型的名字） */
            title?: string | null;
            /** @description 从这个类型建（类型的 id，用它最新的版本）；不给是自由 HTML 作品 */
            type?: string | null;
        };
        CreateGroup: {
            /** @description 说明 */
            about?: string | null;
            /** @description OIDC 的组名：登录时按它同步成员 */
            external?: string | null;
            /** @description 组名，工作区里不能重复 */
            name: string;
        };
        CreatePage: {
            after?: string | null;
            icon?: string | null;
            parent_id?: string | null;
            title?: string | null;
        };
        /** @description 新建的 Agent；token 和 webhook_secret 只有这一次能看到。 */
        CreatedAgent: {
            agent: components["schemas"]["Agent"];
            /** @description `oad_…`，当 Bearer token 用 */
            token: string;
            /** @description `whsec_…`，验 webhook 的签名 */
            webhook_secret: string;
        };
        /** @description 库的历史。 */
        DbHistory: {
            /** @description 新的在前；同一次改动（同一个 seq）的格子不会分在两页 */
            items: components["schemas"]["DbHistoryItem"][];
            /** @description 还有下一页时给 */
            next_cursor?: string | null;
            /**
             * Format: int64
             * @description 库现在的 seq
             */
            seq: number;
        };
        /** @description 历史里的一条。`kind`：`cell`（一格改了）、`row`（加 / 删了一行）、`schema`（表结构改了，只在不按行 / 属性筛时有）。 */
        DbHistoryItem: {
            /** Format: int64 */
            at: number;
            by?: components["schemas"]["AuthorRef"] | string | null;
            /** @description schema 有：顺带改了几格 */
            cells?: number | null;
            /** @description schema 有：这次动了哪些属性 */
            changes?: Record<string, unknown>[] | null;
            /** @description cell / row / schema */
            kind: string;
            new?: unknown;
            old?: unknown;
            /** @description cell 有：属性的 key */
            prop?: string | null;
            /** @description cell 有：属性的名字 */
            prop_name?: string | null;
            /** @description cell / row 有 */
            row_id?: string | null;
            /** @description cell / row 有 */
            row_title?: string | null;
            /** Format: int64 */
            seq: number;
            /** @description row / schema 有：一句话说明 */
            summary?: string | null;
            /** @description schema 有：撤销过了 */
            undone?: boolean | null;
        };
        /** @description 库的信息（GET /databases/{id}）。 */
        DbInfo: {
            page: components["schemas"]["Page"];
            schema: components["schemas"]["DbSchema"];
            /** Format: int64 */
            seq: number;
            views: components["schemas"]["DbView"][];
        };
        /** @description 一个属性（一列）。`key` 是短随机串，改名不动数据；各类型自己的配置只在那个类型上有。 */
        DbProp: {
            /** @description button 按下时通知的 Agent（id） */
            agent?: string;
            /** @description button 按下时发的评论 */
            comment?: string;
            /** @description 日期的显示：iso | zh | slash | relative */
            date_format?: string;
            /** @description 数字的格式：number | comma | percent | cny | usd（number、formula、rollup） */
            format?: string;
            /** @description formula 的公式 */
            formula?: string;
            key: string;
            /** @description button 的文字 */
            label?: string;
            name: string;
            /** @description select / multi_select / status 的选项 */
            options?: components["schemas"]["SelectOption"][];
            /**
             * Format: int32
             * @description 显示几位小数
             */
            precision?: number;
            /** @description unique_id 的前缀（T-12） */
            prefix?: string;
            relation?: components["schemas"]["RelationConf"];
            rollup?: components["schemas"]["RollupConf"];
            /** @description button 按下时设的值：`{ 属性 key 或名字: 值 }` */
            set?: Record<string, unknown>;
            type: components["schemas"]["PropType"];
        };
        /** @description 库里的一行。`props` 是存的样子（键是属性的 key），标题也在里面（和行页面的标题同步）。 */
        DbRow: {
            /** Format: int64 */
            created_at: number;
            created_by?: string | null;
            db_id: string;
            /** Format: int64 */
            deleted_at?: number | null;
            id: string;
            position: string;
            props: {
                [key: string]: unknown;
            };
            /** Format: int64 */
            seq: number;
            /** Format: int64 */
            unique_id: number;
            /** Format: int64 */
            updated_at: number;
            updated_by?: string | null;
        };
        /** @description 表结构。 */
        DbSchema: {
            /**
             * Format: int64
             * @description 下一个自动编号
             */
            next_id?: number;
            props: components["schemas"]["DbProp"][];
        };
        /** @description 排序：`dir: "asc" | "desc"`。 */
        DbSort: {
            dir?: string;
            prop: string;
        };
        /** @description 撤销的结果：格子改动只有 `seq`；表结构改动还有新的 `schema`、`views`。 */
        DbUndone: {
            schema?: components["schemas"]["DbSchema"] | null;
            /**
             * Format: int64
             * @description 撤销后库的 seq
             */
            seq: number;
            views?: components["schemas"]["DbView"][] | null;
        };
        /** @description 一个视图。存的时候按表结构清理（去掉指向已删属性的排序、分组、隐藏、列宽）。 */
        DbView: {
            /** @description 日历按哪个日期属性 */
            calendar_by?: string;
            /** @description 筛选：`{ op: "and" | "or", items: [{ prop, op, value } 或嵌套的组] }` */
            filter?: Record<string, unknown>;
            /** @description 按哪个属性分组（看板的列） */
            group_by?: string;
            /** @description 按日期分组时怎么分：day | week | month | year | relative */
            group_date?: string;
            /** @description 隐藏的属性 key */
            hidden?: string[];
            /** @description 去掉没有行的分组 */
            hide_empty_groups?: boolean;
            id: string;
            name: string;
            /** @description 列的顺序（属性 key） */
            order?: string[];
            sorts?: components["schemas"]["DbSort"][];
            sub_group_by?: string;
            sub_group_date?: string;
            /** @description 每列底部的汇总：`{ key: fn }` */
            totals?: Record<string, unknown>;
            type: components["schemas"]["ViewType"];
            /** @description 列宽：`{ key: 像素 }` */
            widths?: Record<string, unknown>;
        };
        Deleted: {
            /** @description 进了回收站的页面（连子页面） */
            deleted: string[];
        };
        /** @description 对比的另一头：版本号，或 `"current"`。 */
        DiffTo: number | string;
        DocMark: {
            /** @description 没有属性时不给 */
            attrs?: Record<string, unknown>;
            type: string;
        };
        /** @description 正文的节点树（和编辑器的 ProseMirror JSON 一样）：`{ type, attrs?, content?, text?, marks? }`。 */
        DocNode: {
            /** @description 没有属性时不给 */
            attrs?: Record<string, unknown>;
            content?: components["schemas"]["DocNode"][] | null;
            marks?: components["schemas"]["DocMark"][] | null;
            text?: string | null;
            type: string;
        };
        /** @description 改一个文本文件里的几处。 */
        EditArtifactBody: {
            /** Format: int64 */
            base_version: number;
            /** @description 按顺序替换；每段 old_text 在当时的文件里要恰好出现一次 */
            edits: components["schemas"]["TextEdit"][];
            label?: string | null;
            /** @description 改哪个文件，默认 index.html */
            path?: string | null;
        };
        EditComment: {
            /** @description 新的正文（Markdown） */
            body: string;
        };
        /**
         * @description 统一的错误：`{ error: { code, message, ... } }`。message 按调用者的语言（中文 / 英文）。
         *     有些错误带更多字段，和 code、message 放在一起：`version_conflict` 带 `live_version`；
         *     `edit_not_applied` 带 `index`（第几段，从 0 数）和 `reason`（`not_found` / `ambiguous`）；
         *     `rev_conflict` 带 `current`（现在的 StateEntry 或 null）；`capability_not_declared` 带 `capability`。
         */
        ErrorBody: {
            error: components["schemas"]["ErrorInfo"];
        };
        /**
         * @description 错误码：not_found 404、bad_request 400、unauthorized 401、forbidden 403、conflict 409、gone 410（邀请过期之类）、
         *     too_large 413、too_many_requests 429（带 Retry-After）、bad_gateway 502（去外部网站取东西失败）、internal 500；
         *     作品：version_conflict 409（base_version 不是最新版）、edit_not_applied 422（替换对不上）、rev_conflict 409（状态的修订号对不上）、
         *     capability_not_declared 403（作品没声明这个能力）、not_a_document 409（对作品调了文档的接口）、
         *     forbidden_origin 403（沙箱里的页面，Origin: null，不能调接口）；
         *     M2：row_exists 409（db 新建时 id 已经有了）、limit_reached 409（db 的集合数、行数到上限）、invalid_capabilities 400（声明的库越权）、
         *     no_agent 409（页面请求找不到目标 agent）、rate_limited 429（sample 次数到上限）、not_configured 503（服务器没配模型）、
         *     upstream_error 502（模型服务出错）；
         *     M3 类型：invalid_type 400（类型包不合规）、unsupported_runtime 400（type.json 的 runtime 不认识）、invalid_content 400
         *     （主内容文件不符合类型的 schema，`error.errors`）、path_reserved_by_type 400（类型作品写 content.root 以外的路径）、
         *     type_exists 409（同一版本已装、和内置类型重名）、type_in_use 409（卸载时还有作品在用，`error.count`）、
         *     type_unavailable 409（作品的类型被卸载了，发布时）；
         *     M5：would_lock_out 400（改访问设置后自己就不是 full 了）、name_taken 409（组名重复）。
         * @enum {string}
         */
        ErrorCode: "not_found" | "bad_request" | "unauthorized" | "forbidden" | "conflict" | "gone" | "too_large" | "too_many_requests" | "bad_gateway" | "internal" | "version_conflict" | "edit_not_applied" | "rev_conflict" | "capability_not_declared" | "not_a_document" | "forbidden_origin" | "row_exists" | "limit_reached" | "invalid_capabilities" | "invalid_type" | "unsupported_runtime" | "invalid_content" | "path_reserved_by_type" | "type_exists" | "type_in_use" | "type_unavailable" | "no_agent" | "rate_limited" | "not_configured" | "upstream_error" | "would_lock_out" | "name_taken";
        ErrorInfo: {
            code: components["schemas"]["ErrorCode"];
            /** @description 给人看的原因 */
            message: string;
        };
        /**
         * @description 导出格式。
         * @enum {string}
         */
        ExportFormat: "md" | "html" | "docx";
        /** @description 服务器这边配没配的功能。 */
        Features: {
            /** @description 配了模型（`OAA_LLM_*`），`sample` 能用 */
            sample: boolean;
        };
        /** @description 发布时的一个文件：`content`（文本）和 `content_base64`（二进制）恰好给一个。 */
        FileInput: {
            /** @description 文本内容（UTF-8） */
            content?: string | null;
            /** @description 二进制内容，base64 */
            content_base64?: string | null;
            /** @description 作品里的路径，如 `index.html`、`js/app.js` */
            path: string;
        };
        /**
         * @description 一般访问：工作区成员凭工作区角色能拿到什么。
         * @enum {string}
         */
        General: "workspace" | "view" | "none";
        /** @description 一条授权（`PUT /pages/{id}/access` 的请求体里）。 */
        GrantInput: {
            id: string;
            /** @description viewer / editor / full */
            role: string;
            /** @description user / agent / group */
            type: string;
        };
        /** @description `GET /pages/{id}/access` 里单子上的一项。 */
        GrantView: {
            id: string;
            kind?: components["schemas"]["PrincipalKind"] | null;
            /**
             * Format: int64
             * @description 组的成员数（type 是 group 时）
             */
            members?: number | null;
            name: string;
            role: components["schemas"]["NodeRole"];
            /** @description user（人或 agent）/ group */
            type: string;
        };
        /** @description 用户组。 */
        Group: {
            about: string;
            /** Format: int64 */
            created_at: number;
            created_by?: string | null;
            /** @description OIDC 的组名：登录时按它同步成员；null = 只在这里管 */
            external?: string | null;
            id: string;
            /**
             * Format: int64
             * @description 成员数（人和 agent）
             */
            members: number;
            name: string;
            workspace_id: string;
        };
        /** @description 组和组员（`GET /groups/{id}`）：和列表里的一样，只是 members 是组员列表（不是人数）。 */
        GroupDetail: {
            about: string;
            /** Format: int64 */
            created_at: number;
            created_by?: string | null;
            /** @description OIDC 的组名：登录时按它同步成员；null = 只在这里管 */
            external?: string | null;
            id: string;
            /** @description 组员（人和 agent），按注册的先后排 */
            members: components["schemas"]["GroupMember"][];
            name: string;
            workspace_id: string;
        };
        /** @description 工作区的组，按名字排；members 是人数。 */
        GroupList: {
            groups: components["schemas"]["Group"][];
        };
        /** @description 组员（`GET /groups/{id}` 的 members 里一项）。 */
        GroupMember: {
            avatar?: string | null;
            email?: string | null;
            id: string;
            /** @description user / agent */
            kind: components["schemas"]["PrincipalKind"];
            name: string;
        };
        /** @description 中英两种语言的一句话（type.json 里可以只写一种，另一种用同一句）。 */
        I18nText: {
            en: string;
            zh: string;
        };
        Ids: {
            /** @description 要删的行（进回收站） */
            ids: string[];
        };
        /** @description multipart 导入的字段。 */
        ImportForm: {
            /** @description CSV 文件（第一行是列名） */
            file: string;
            /** @description 放在哪个页面下 */
            parent_id?: string | null;
            /** @description 库名 */
            title?: string | null;
        };
        Inbox: {
            /** @description 取满了一页时是最后一条（最旧的）的编号，带 `?cursor=` 往旧的翻；没有就是到头了 */
            next_cursor?: string | null;
            /** @description 新的在前 */
            notifications: components["schemas"]["InboxNotification"][];
            /**
             * Format: int64
             * @description 没读的总数
             */
            unread: number;
        };
        /** @description 收件箱里的一条。 */
        InboxNotification: {
            /** Format: int64 */
            created_at: number;
            /** @description 页面、评论串、谁写的之类（按 type 不同） */
            data: Record<string, unknown>;
            /** Format: int64 */
            id: number;
            /**
             * Format: int64
             * @description 没读是 null
             */
            read_at?: number | null;
            /** @description mention / reply / resolved */
            type: string;
            workspace_id: string;
        };
        InsertRowBody: {
            /** @description 这一行的数据（JSON 对象，序列化后 ≤ 64 KB） */
            data: Record<string, unknown>;
            /** @description 行 id（1–64 个字符，字母、数字、_、-）；不给由服务器生成（12 位） */
            id?: string | null;
        };
        /** @description 从网址装。 */
        InstallTypeBody: {
            /** @description zip 的地址（http / https，不能是内网地址） */
            url: string;
        };
        InviteBy: {
            name: string;
        };
        /** @description 邀请链接打开时看到的（不用登录）。 */
        InviteInfo: {
            /** Format: int64 */
            expires_at?: number | null;
            invited_by?: components["schemas"]["InviteBy"] | null;
            role: components["schemas"]["Role"];
            /** @description 能不能凭它注册 */
            signup: boolean;
            workspace: components["schemas"]["InviteWorkspace"];
        };
        InviteList: {
            /** @description 还能用的 */
            invites: components["schemas"]["InviteView"][];
        };
        /** @description 一条邀请链接。 */
        InviteView: {
            /** Format: int64 */
            created_at: number;
            /**
             * Format: int64
             * @description 毫秒时间戳；null = 不过期
             */
            expires_at?: number | null;
            /** @description 凭它加入后的角色 */
            role: components["schemas"]["Role"];
            token: string;
            /** @description 发给别人的完整链接 */
            url: string;
            /**
             * Format: int64
             * @description 用过几次
             */
            uses: number;
        };
        /** @description 邀请到哪个工作区。 */
        InviteWorkspace: {
            icon?: string | null;
            id: string;
            name: string;
        };
        LoginBody: {
            email: string;
            password: string;
        };
        /** @description 我是谁、在哪些工作区。 */
        Me: {
            user: components["schemas"]["MeUser"];
            workspaces: components["schemas"]["MeWorkspace"][];
        };
        /** @description 改个人资料：只改给了的字段；给 null 是清掉。 */
        MePatch: {
            /** @description 头像（emoji 或图片地址） */
            avatar?: string | null;
            /** @description zh / en；null = 跟浏览器 */
            locale?: string | null;
            name?: string | null;
            /** @description IANA 时区名；null = 跟服务器 */
            timezone?: string | null;
        };
        MeUser: {
            avatar?: string | null;
            /**
             * @description 演示账号（`OAA_DEMO_USER`）：只能看，改东西的接口都回 403 `demo_read_only`（自己的资料、密码也不能改）。
             *     旧版服务器没有这个字段
             */
            demo?: boolean;
            email?: string | null;
            id: string;
            kind: components["schemas"]["PrincipalKind"];
            /** @description zh / en / null（跟浏览器） */
            locale?: string | null;
            name: string;
            timezone?: string | null;
        };
        MeWorkspace: {
            icon?: string | null;
            id: string;
            name: string;
            role: components["schemas"]["Role"];
        };
        Member: {
            role: components["schemas"]["Role"];
            user: components["schemas"]["MemberUser"];
        };
        /** @description 工作区的人（按加入先后）和 Agent。 */
        MemberList: {
            agents: components["schemas"]["AgentView"][];
            members: components["schemas"]["Member"][];
        };
        MemberRole: {
            role: components["schemas"]["Role"];
            user_id: string;
        };
        MemberUser: {
            avatar?: string | null;
            email?: string | null;
            id: string;
            name: string;
        };
        /** @description 建库（POST /workspaces/{ws}/databases 的正文）。 */
        NewDb: {
            /** @description 放在同级里这个页面后面 */
            after?: string | null;
            parent_id?: string | null;
            /**
             * @description 表结构 `{ props: [{ name, type, … }] }`，和 DbSchema 一样，但属性可以不给 key（自动分配），
             *     选项可以只写名字（`options: ["做", "完"]`）。不给只有标题
             */
            schema?: Record<string, unknown> | null;
            title?: string | null;
            /** @description 视图（和 DbView 一样，id 可以不给）；不给是一个表格视图 */
            views?: Record<string, unknown>[] | null;
        };
        NewInvite: {
            /**
             * Format: int64
             * @description 多少秒后过期；不给 = 不过期
             */
            expires_in?: number | null;
            /** @description viewer / editor / admin / owner */
            role: string;
        };
        NewSecret: {
            /** @description 新的 webhook 签名密钥 */
            webhook_secret: string;
        };
        NewThread: {
            anchor?: components["schemas"]["Anchor"] | null;
            /** @description Markdown；`@[名字](agent:<id>)` / `@[名字](user:<id>)` 或 `@名字` 叫人 */
            body: string;
            notify?: components["schemas"]["Notify"] | null;
        };
        NewToken: {
            /** @description 新 token（旧的马上失效） */
            token: string;
        };
        /**
         * @description 节点角色。
         * @enum {string}
         */
        NodeRole: "none" | "viewer" | "editor" | "full";
        NoteAgent: {
            id: string;
            name: string;
        };
        NoteArtifact: {
            id: string;
            /** Format: int64 */
            live_version: number;
        };
        NoteComment: {
            /** @description `{ kind, id, name }` */
            author: Record<string, unknown>;
            body: string;
            id: string;
        };
        NotePage: {
            id: string;
            title: string;
            url: string;
        };
        /** @description 评论时叫谁：false = 谁也不叫，`["agent:<id>", ...]` = 只叫这些（不给 / null = 按规则）。 */
        Notify: boolean | string[];
        /** @description 登录页的 SSO 按钮。 */
        OidcInfo: {
            /** @description 按钮上的字（`OAA_OIDC_LABEL`，默认 `SSO`） */
            label: string;
            /** @description 登录页只显示 SSO（`OAA_OIDC_ONLY`）；密码登录仍可用 `/login?password=1` 进 */
            only: boolean;
        };
        Page: {
            access?: components["schemas"]["General"] | null;
            /** Format: int64 */
            created_at: number;
            created_by?: string | null;
            /** Format: int64 */
            deleted_at?: number | null;
            icon?: string | null;
            id: string;
            /** @description page / database / row / artifact。 */
            kind?: string;
            my_role?: components["schemas"]["NodeRole"] | null;
            /** @description 上级看不到、自己看得到（网页放到“共享给我”下面）：页面列表和详情里给 */
            orphan?: boolean | null;
            parent_id?: string | null;
            position: string;
            title: string;
            /** Format: int64 */
            updated_at: number;
            workspace_id: string;
        };
        PageList: {
            /** @description 不含回收站里的、库里的行；按 (parent_id, position) 排 */
            pages: components["schemas"]["Page"][];
        };
        PasswordBody: {
            /** @description 现在的密码 */
            current: string;
            /** @description 新密码 */
            new: string;
        };
        PatchAgent: {
            about?: string | null;
            /** @description 通知里那段话用的语言：zh / en；null = 跟工作区 */
            locale?: string | null;
            name?: string | null;
            /** @description read / write / admin */
            scope?: string | null;
            /** @description null = 不用 webhook */
            webhook?: string | null;
        };
        PatchGroup: {
            about?: string | null;
            /** @description OIDC 的组名；null 清掉，不给不改 */
            external?: string | null;
            name?: string | null;
        };
        PatchPage: {
            after?: string | null;
            icon?: string | null;
            parent_id?: string | null;
            title?: string | null;
        };
        PatchRows: {
            ops: components["schemas"]["CellOp"][];
        };
        PatchThread: {
            /** @description true = 解决，false = 重新打开 */
            resolved: boolean;
        };
        /** @description 改了的格子和改完的 seq。 */
        Patched: {
            /** @description 真的变了的格子（值没变的不在里面） */
            changes: components["schemas"]["CellChange"][];
            /** Format: int64 */
            seq: number;
        };
        /** @description 按按钮的结果。 */
        Pressed: {
            /** @description 按钮设的属性里真的变了的格子 */
            changes: components["schemas"]["CellChange"][];
            /** Format: int64 */
            seq: number;
            /** @description 按钮带评论时，发在这一行上的评论串 */
            thread_id?: string;
        };
        /** @enum {string} */
        PrincipalKind: "user" | "agent";
        /**
         * @description 属性类型。
         * @enum {string}
         */
        PropType: "title" | "text" | "number" | "select" | "multi_select" | "status" | "date" | "person" | "checkbox" | "url" | "email" | "phone" | "files" | "created_time" | "updated_time" | "created_by" | "updated_by" | "relation" | "rollup" | "formula" | "unique_id" | "button";
        /** @description 发新版本。 */
        PublishArtifactBody: {
            /**
             * Format: int64
             * @description 基于哪一版改（要是最新版，不然 409 `version_conflict`，带 `live_version`）
             */
            base_version: number;
            /** @description 同时换掉能力声明 */
            capabilities?: Record<string, unknown> | null;
            files?: components["schemas"]["FileInput"][];
            label?: string | null;
            /** @description patch（默认）：没提到的文件保留；replace：只留这次给的 */
            mode?: components["schemas"]["PublishMode"];
            /** @description 要删的文件 */
            remove?: string[];
            /**
             * Format: int64
             * @description 类型作品：换到类型的这个大版本（要装着；类型不可用时用它换到装着的大版本）
             */
            type_major?: number | null;
        };
        /**
         * @description 发新版本的方式。
         * @enum {string}
         */
        PublishMode: "patch" | "replace";
        PutContent: {
            /** @description 读的时候拿到的版本：在那个版本上改，这期间别人写的不会被覆盖 */
            base?: string | null;
            doc?: components["schemas"]["DocNode"] | null;
            markdown?: string | null;
        };
        /** @description 分享设置；不给正文就都是 false。 */
        PutShare: {
            /** @description 子页面也公开 */
            include_children?: boolean;
            /** @description 允许搜索引擎收录 */
            indexable?: boolean;
        };
        PutStateBody: {
            /**
             * Format: int64
             * @description 要对上的修订号；0 = 必须还不存在
             */
            if_rev?: number | null;
            /** @description 任意 JSON（序列化后 ≤ 256 KB） */
            value: Record<string, unknown>;
        };
        /** @description 换掉全部视图的正文：视图的数组，或 `{ views: [...] }`。 */
        PutViews: components["schemas"]["ViewObj"][] | {
            views: components["schemas"]["ViewObj"][];
        };
        /** @description 一个分组。空值的分组 `key` 是 ""，排在最后。 */
        QueryGroup: {
            color?: string;
            count: number;
            /** @description 子分组（视图有 sub_group_by 时） */
            groups?: components["schemas"]["QueryGroup"][];
            ids: string[];
            key: string;
            name: string;
            totals?: Record<string, unknown>;
        };
        /** @description 服务器算的查询（给 Agent、给不想加载全部数据的客户端）。给了 view_id 就从那个视图出发，别的字段覆盖它。 */
        QueryReq: {
            /** @description 筛选 `{ op: "and" | "or", items: [...] }` */
            filter?: Record<string, unknown> | null;
            group_by?: string | null;
            limit?: number | null;
            offset?: number | null;
            search?: string | null;
            /** @description 排序 `[{ key, dir }]` */
            sorts?: Record<string, unknown>[] | null;
            /** @description 每列底部的汇总：`{ 属性 key: 汇总方式 }` */
            totals?: Record<string, unknown> | null;
            view_id?: string | null;
        };
        /** @description 查询结果。 */
        QueryResult: {
            /** @description 按 group_by 分的组；没分组不给 */
            groups?: components["schemas"]["QueryGroup"][];
            /** @description 按排序的行 id（给了 limit / offset 是那一段） */
            ids: string[];
            /** @description 这一段的行，带算出来的值 */
            rows: components["schemas"]["QueryRow"][];
            /**
             * Format: int64
             * @description 库现在的 seq
             */
            seq: number;
            /** @description 符合条件的总行数 */
            total: number;
            /** @description 每列底部的汇总（键是属性的 key）；没要不给 */
            totals?: Record<string, unknown>;
        };
        /**
         * @description 查出来的一行：存的样子（`props`，键是属性的 key，空值不存），加上 `computed`（公式、汇总、反向关联算出来的值）。
         *     和 `DbRow` 不同：不带 `db_id`、`position`（顺序看 `ids`），时间是毫秒数。
         */
        QueryRow: {
            computed: Record<string, unknown>;
            /**
             * Format: double
             * @description 毫秒时间戳
             */
            created_at?: number;
            created_by?: string;
            id: string;
            props: Record<string, unknown>;
            /** Format: int64 */
            seq: number;
            /**
             * Format: int64
             * @description 自动编号
             */
            unique_id?: number;
            /**
             * Format: double
             * @description 毫秒时间戳
             */
            updated_at?: number;
            updated_by?: string;
        };
        ReadCount: {
            /**
             * Format: int64
             * @description 标了几条
             */
            read: number;
        };
        /** @description 标成已读：给 ids，或者 `all: true`。 */
        ReadNotes: {
            /** @description 全部 */
            all?: boolean;
            /** @description 这些编号 */
            ids?: number[] | null;
        };
        /** @description 关联：指向哪个库；`mirror_of` 有值时是双向关联的反向那一半。 */
        RelationConf: {
            db_id: string;
            mirror_of?: string;
        };
        Reply: {
            /** @description Markdown */
            body: string;
            notify?: components["schemas"]["Notify"] | null;
        };
        /** @description 一起处理。 */
        ResolveAll: {
            action: components["schemas"]["SuggestAction"];
            /** @description 只处理这个人或 agent（编号）提的；不给是全部 */
            author?: string | null;
        };
        /** @description 处理了哪些建议。 */
        Resolved: {
            action: components["schemas"]["SuggestAction"];
            /** @description 处理了的建议编号（没有要处理的是空的） */
            ids: string[];
        };
        RestoreArtifactBody: {
            /**
             * Format: int64
             * @description 给了就要是最新版（不然 409）
             */
            base_version?: number | null;
        };
        Restored: {
            /** @description 恢复后新存的一版（kind = restore） */
            version: components["schemas"]["VersionMeta"];
        };
        /** @description 放回来的那个页面，加上 `restored`（连同放回来的所有页面 id）。 */
        RestoredPage: components["schemas"]["Page"] & {
            /** @description 放回来的所有页面（这个和一起删的子页面） */
            restored: string[];
        };
        /** @enum {string} */
        Role: "viewer" | "editor" | "admin" | "owner";
        RoleBody: {
            /** @description viewer / editor / admin / owner */
            role: string;
        };
        /** @description 汇总：沿关联属性 `relation` 取对方库的属性 `prop`，按 `fn` 归总。 */
        RollupConf: {
            fn: string;
            prop: string;
            relation: string;
        };
        /** @description 一页行。 */
        RowList: {
            /** @description 还有下一页时给下一页的游标 */
            cursor?: string | null;
            rows: components["schemas"]["RowView"][];
        };
        /** @description 一行（给页面、agent 的样子）。 */
        RowView: {
            collection: string;
            /** Format: int64 */
            created_at: number;
            created_by?: components["schemas"]["AuthorRef"] | null;
            /** @description 这一行的数据（JSON 对象） */
            data: Record<string, unknown>;
            id: string;
            /**
             * Format: int64
             * @description 修订号：新建是 1，每次写 +1
             */
            rev: number;
            /** Format: int64 */
            updated_at: number;
            updated_by?: components["schemas"]["AuthorRef"] | null;
        };
        /** @description 增量（GET /databases/{id}/rows）。 */
        RowsDelta: {
            deleted: string[];
            rows: components["schemas"]["DbRow"][];
            /** Format: int64 */
            seq: number;
        };
        /** @description 一条对话。 */
        SampleMessage: {
            content: string;
            /** @description `user` 或 `assistant` */
            role: string;
        };
        /** @description 改 sample：只改给了的项；给 null 或空字符串是清掉这一项（回到服务器的）。 */
        SamplePatch: {
            /** @description 只能写；读的时候只给 `api_key_set` */
            api_key?: string | null;
            /** @description OpenAI 兼容接口的地址，如 `https://api.openai.com/v1` */
            base_url?: string | null;
            /** @description false = 这个工作区不用 sample */
            enabled?: boolean | null;
            model?: string | null;
            /** @description 每人每分钟几次：数字或 `"30/min"` */
            rate?: Record<string, unknown> | null;
        };
        /** @description 页面的请求：`prompt` 和 `messages` 至少给一个（都给时 prompt 接在最后当一条 user 消息）。 */
        SampleRequest: {
            /** @description 图片（data URL，合计 ≤ 4 MB），跟在最后一条 user 消息里 */
            images?: string[] | null;
            /**
             * Format: int32
             * @description 最多写多少 token（不能超过服务器配置的）
             */
            max_tokens?: number | null;
            messages?: components["schemas"]["SampleMessage"][] | null;
            prompt?: string | null;
            /** @description true：用 SSE 逐段返回 */
            stream?: boolean;
            system?: string | null;
        };
        /** @description 接口里的 sample：实际生效的配置，key 只说有没有。 */
        SampleView: {
            /** @description 有没有 key（key 本身读不出来） */
            api_key_set: boolean;
            base_url?: string | null;
            /** @description 页面现在能不能用 sample */
            enabled: boolean;
            model?: string | null;
            /** @description 工作区自己设了哪几项（`enabled`、`base_url`、`model`、`api_key`、`rate`）；空 = 全用服务器的 */
            overridden: string[];
            /** @description 每人每分钟几次，如 `30/min` */
            rate: string;
        };
        /** @description 模型写的全文。 */
        Sampled: {
            text: string;
        };
        SaveBody: {
            /** @description 这一版的名字 */
            label?: string | null;
        };
        /** @description 改完的表结构。 */
        SchemaChanged: {
            /** @description 动了哪些属性（`{ op, key, name, … }`） */
            changes: Record<string, unknown>[];
            /** @description 新的表结构 */
            schema: components["schemas"]["DbSchema"];
            /**
             * Format: int64
             * @description 这次改动的 seq（历史里撤销用；什么也没变时是现在的 seq）
             */
            seq: number;
            /** @description 改了但有问题的地方（比如公式有错）；没有就不给 */
            warnings?: string[];
        };
        SchemaOps: {
            /** @description 依次做的改动：`{ op: "add" | "update" | "delete" | "move" | …, … }`，见 docs/phase4-contract.md */
            ops: Record<string, unknown>[];
        };
        /** @description 撤销后的表结构和视图。 */
        SchemaUndone: {
            schema: components["schemas"]["DbSchema"];
            /** Format: int64 */
            seq: number;
            views: components["schemas"]["DbView"][];
        };
        /** @enum {string} */
        Scope: "read" | "write" | "admin";
        /** @description 一条搜索结果（GET /workspaces/{ws}/search）。 */
        SearchResult: {
            block_id?: string | null;
            /** @description 这个页面命中了几处（标题、正文的段） */
            blocks: number;
            /** @description 行所在的库 */
            db_id?: string | null;
            icon?: string | null;
            /** @description page / database / row / artifact */
            kind: string;
            page_id: string;
            /** Format: float */
            score: number;
            snippet: string;
            title: string;
            /** Format: int64 */
            updated_at: number;
        };
        SearchResults: {
            results: components["schemas"]["SearchResult"][];
        };
        /** @description 选项。status 的有 `group`：todo / doing / done。 */
        SelectOption: {
            color: string;
            group?: string;
            id: string;
            name: string;
        };
        /** @description 改完后库的 seq。 */
        Seq: {
            /** Format: int64 */
            seq: number;
        };
        /** @description 改设置：只改给了的项。 */
        SettingsPatch: {
            /** @description 作品页面能加载脚本、样式、字体的来源；null = 用服务器的默认，`[]` = 都不许 */
            content_csp_sources?: string[] | null;
            sample?: components["schemas"]["SamplePatch"] | null;
            types_install?: components["schemas"]["TypesInstall"] | null;
        };
        /** @description 页面的公开分享链接。 */
        ShareView: {
            /** Format: int64 */
            created_at: number;
            /** @description 子页面也公开 */
            include_children: boolean;
            /** @description 允许搜索引擎收录 */
            indexable: boolean;
            token: string;
            /** @description 公开的网址（`/s/<token>`） */
            url: string;
        };
        /** @description 签名地址的请求。 */
        SignFileUrls: {
            /**
             * @description 要签的：文件地址 `/api/v1/files/<id>[/<文件名>]`、转存图片的地址 `/api/v1/media/<hash>`（根相对的或者带域名的，可以带 `?w=`），
             *     或者只给文件 id。最多 500 个
             */
            urls: string[];
        };
        /** @description 签好的地址。 */
        SignedFileUrls: {
            /**
             * Format: int64
             * @description 签名什么时候过期（毫秒时间戳）。有效期是 `OAA_SIGNED_URL_TTL`（默认 24 小时），往后凑整到一个刻度（最多一小时）
             */
            expires_at: number;
            /**
             * @description 和请求的 `urls` 一一对应：原来的地址加上 `exp`、`sig`（只给 id 的是 `/api/v1/files/<id>?exp=…&sig=…`）；
             *     不是本站的文件、不存在、调用者看不到的是 null
             */
            urls: (string | null)[];
        };
        SignupBody: {
            email: string;
            /** @description 邀请的 token（OAA_SIGNUP=invite 时必须有），注册完直接加入那个工作区 */
            invite?: string | null;
            /** @description 显示的名字；不给就用邮箱 @ 前面那段 */
            name?: string;
            password: string;
        };
        /**
         * @description 注册方式。
         * @enum {string}
         */
        SignupMode: "invite" | "open" | "off";
        /** @description 共享状态里的一条。 */
        StateEntry: {
            created_by?: components["schemas"]["AuthorRef"] | null;
            key: string;
            /**
             * Format: int64
             * @description 这个键的修订号，从 1 起，每次写 +1
             */
            rev: number;
            /** Format: int64 */
            updated_at: number;
            updated_by?: components["schemas"]["AuthorRef"] | null;
            /** @description 任意 JSON */
            value: Record<string, unknown>;
        };
        /**
         * @description 接受还是拒绝。
         * @enum {string}
         */
        SuggestAction: "accept" | "reject";
        /** @description 一组建议（同一次改动）。 */
        SuggestionView: {
            /** @description 提建议的人或 agent：`{ id, name, kind }` */
            author: components["schemas"]["AuthorRef"];
            /** @description 涉及的顶层块编号 */
            blocks: string[];
            /**
             * Format: int64
             * @description 毫秒时间戳
             */
            created_at: number;
            /** @description 删除的字（同上） */
            deleted: string;
            /** @description 建议编号（`s` 开头） */
            id: string;
            /** @description 插入的字（最多 200 字；不连着的几处用“ … ”隔开） */
            inserted: string;
        };
        /** @description 一处替换：`old_text` 在当时的文件里要恰好出现一次。 */
        TextEdit: {
            new_text: string;
            old_text: string;
        };
        ThreadList: {
            threads: components["schemas"]["ThreadView"][];
        };
        ThreadView: {
            anchor?: components["schemas"]["Anchor"] | null;
            comments: components["schemas"]["CommentView"][];
            /** Format: int64 */
            created_at: number;
            created_by: components["schemas"]["AuthorRef"];
            id: string;
            page_id: string;
            /** Format: int64 */
            resolved_at?: number | null;
            resolved_by?: components["schemas"]["AuthorRef"] | null;
        };
        /** @description 内容票据。 */
        Ticket: {
            /** @description 宿主桥认运行时用的通道号 */
            channel: string;
            /**
             * Format: int64
             * @description 过期时间（unix 秒）
             */
            expires_at: number;
            /** @description `index.html` 的完整地址（`{内容域名}/c/{票据}/index.html`） */
            url: string;
            /** Format: int64 */
            version: number;
        };
        TrashItem: {
            /** Format: int64 */
            deleted_at: number;
            deleted_by?: components["schemas"]["AuthorRef"] | null;
            icon?: string | null;
            id: string;
            kind: string;
            parent_id?: string | null;
            /** @description 原来在哪个页面下（行是所在的库） */
            parent_title?: string | null;
            title: string;
        };
        /** @description 回收站里的页面、库、行（只列单独删的，新删的在前）。 */
        TrashList: {
            items: components["schemas"]["TrashItem"][];
            /** @description 还有下一页时给 */
            next_cursor?: string | null;
        };
        /** @description type.json 的 `content`：作品自己的内容放在哪里。 */
        TypeContent: {
            /** @description 主内容文件（作品里的完整路径，在 root 下），建作品时必须有 */
            index: string;
            /** @description 作品自己的文件只能放在这个目录下（以 `/` 结尾，默认 `content/`） */
            root: string;
            /** @description 类型包里主内容文件的 JSON Schema（有的话发布时服务器校验） */
            schema?: string | null;
            /** @description 类型包里的模板目录（以 `/` 结尾，默认 `template/`）：新建作品时复制进作品 */
            template: string;
        };
        /** @description 类型的详情。 */
        TypeDetail: components["schemas"]["TypeSummary"] & {
            /** @description 类型的文件 */
            files: components["schemas"]["ArtifactFile"][];
            /** @description 主内容文件的 JSON Schema（有的话） */
            schema?: Record<string, unknown> | null;
            /** @description SKILL.md 原文（给 agent 看的写作说明） */
            skill: string;
            type?: components["schemas"]["TypeMeta"] | null;
        };
        /** @description 工作区能用的类型。 */
        TypeList: {
            /** @description 调用者能不能装、卸类型（管理员；工作区设置 `types_install` 是 `editors` 时编辑者也能；agent 不能） */
            can_install: boolean;
            /** @description 内置 + 工作区装的 + 原生（文档、数据库），按英文名排 */
            types: components["schemas"]["TypeSummary"][];
        };
        /** @description 校验、补全过的 type.json。 */
        TypeMeta: {
            /** @description 类型的页面要用的能力（从类型建的作品自动带上） */
            capabilities: Record<string, unknown>;
            content: components["schemas"]["TypeContent"];
            description: components["schemas"]["I18nText"];
            /** @description 页面入口（类型包里的 HTML，默认 index.html） */
            entry: string;
            /** @description 图标（一个词，如 kanban，或一个 emoji） */
            icon?: string | null;
            /** @description `[a-z0-9-]{2,40}` */
            id: string;
            name: components["schemas"]["I18nText"];
            /** @description 运行时大版本，现在只有 "1" */
            runtime: string;
            /** @description semver */
            version: string;
        };
        /** @description 卸掉的版本。 */
        TypeRemoved: {
            removed: string[];
        };
        /** @description 类型列表里的一项。 */
        TypeSummary: {
            /** @description 内置类型（随服务器带的，不能卸载） */
            builtin: boolean;
            description: components["schemas"]["I18nText"];
            icon?: string | null;
            id: string;
            /** Format: int64 */
            installed_at?: number | null;
            installed_by?: components["schemas"]["AuthorRef"] | null;
            name: components["schemas"]["I18nText"];
            /** @description 原生类型（文档、数据库）：新建走它们自己的接口 */
            native: boolean;
            /** @description 最新版本（原生类型是 null） */
            version?: string | null;
            /** @description 装着的所有版本（新的在前；内置类型只有一个，原生类型是空的） */
            versions: string[];
        };
        /**
         * @description 谁能装、卸类型。
         * @enum {string}
         */
        TypesInstall: "admins" | "editors";
        Undo: {
            /**
             * Format: int64
             * @description 要撤销的那次表结构改动
             */
            seq: number;
        };
        UndoBody: {
            /**
             * Format: int64
             * @description 要撤销的那次改动（历史里的 seq）
             */
            seq: number;
        };
        /**
         * @description 链接卡片。除了 kind / provider / source / url 都可能缺；按 kind 还有别的字段
         *     （canonical_url、description、site_name、favicon、author、thumbnail、media、published_at、embed；
         *     上传的文件有 name、mime、size、width、height、blurhash、duration_ms；本站的库有 db_id、view_id、icon、views）。
         */
        UnfurlCard: {
            /** @description video / post / repo / issue / pull_request / article / image / file / bookmark / database */
            kind: string;
            /** @description youtube / x / github / bilibili / wechat / generic；上传的文件是 upload，本站的库是 oad */
            provider: string;
            /** @description api / syndication / oembed / html / url_only */
            source: string;
            /** @description 过期了先给旧的，后台在刷新 */
            stale?: boolean | null;
            title?: string | null;
            url: string;
        };
        /** @description multipart 上传的表单。 */
        UploadForm: {
            /** @description 文件（文件名取这个字段的 filename） */
            file: string;
        };
        /** @description 上传接口的返回。 */
        Uploaded: {
            blurhash?: string | null;
            /** Format: int64 */
            duration_ms?: number | null;
            /** Format: int64 */
            height?: number | null;
            id: string;
            mime: string;
            name: string;
            /** Format: int64 */
            size: number;
            url: string;
            /** Format: int64 */
            width?: number | null;
        };
        /** @description 一版里改过的人。 */
        VersionAuthor: {
            id: string;
            kind: components["schemas"]["PrincipalKind"];
            name: string;
        };
        /** @description 某一版的内容。 */
        VersionContent: {
            doc: components["schemas"]["DocNode"];
            markdown: string;
            version: components["schemas"]["VersionMeta"];
        };
        VersionDiff: {
            /** @description 按块的增删改，按新的顺序 */
            blocks: components["schemas"]["BlockDiff"][];
            /** Format: int64 */
            from: number;
            to: components["schemas"]["DiffTo"];
        };
        /** @description 版本列表，新的在前。 */
        VersionList: {
            /** @description 还有下一页时给，带上它再取 */
            next_cursor?: string | null;
            versions: components["schemas"]["VersionMeta"][];
        };
        /** @description 历史版本（不含快照）。kind：auto（停下来 / 改得多了自动存）、agent（Agent 的一次写入）、restore（恢复）、manual（手动存，带名字）。 */
        VersionMeta: {
            authors: components["schemas"]["VersionAuthor"][];
            /** Format: int64 */
            created_at: number;
            created_by?: string | null;
            /** Format: int64 */
            id: number;
            kind: string;
            label?: string | null;
            page_id: string;
        };
        /** @description 作品的一个版本。 */
        VersionView: {
            author?: components["schemas"]["AuthorRef"] | null;
            /** Format: int64 */
            created_at: number;
            file_count: number;
            /** @description 文件清单（按路径排；版本列表里不带）。类型作品只有作品自己的文件（都在类型的 content.root 下） */
            files?: components["schemas"]["ArtifactFile"][] | null;
            label?: string | null;
            /** Format: int64 */
            seq: number;
            /**
             * Format: int64
             * @description 所有文件合计（字节）
             */
            size: number;
            /** @description 类型作品：发布这一版时用的类型版本（只用来显示）；自由作品是 null */
            type_version?: string | null;
        };
        /** @description 一个视图（DbView 的样子；id 不给或重复时分配新的，type 不给是 table，name 不给是“视图”）。 */
        ViewObj: Record<string, unknown>;
        /**
         * @description 视图类型。
         * @enum {string}
         */
        ViewType: "table" | "board" | "calendar" | "gallery" | "list";
        /** @description 库的全部视图。 */
        Views: {
            views: components["schemas"]["DbView"][];
        };
        Workspace: {
            /** Format: int64 */
            created_at: number;
            icon?: string | null;
            id: string;
            name: string;
        };
        WriteRowBody: {
            /** @description PATCH：要改的字段（浅合并，值为 null 删掉这个字段）；PUT：整行的数据 */
            data: Record<string, unknown>;
            /**
             * Format: int64
             * @description 要对上的修订号（PUT 时 0 = 必须是新建）
             */
            if_rev?: number | null;
        };
        WsPatch: {
            /** @description 图标（emoji 或图片地址）；null = 去掉 */
            icon?: string | null;
            /** @description 新名字 */
            name?: string | null;
        };
        /** @description 工作区的设置。 */
        WsSettingsBody: {
            /** @description 服务器的默认（`OAA_CONTENT_CSP_SOURCES`） */
            content_csp_default: string[];
            /** @description 作品页面能加载脚本、样式、字体的来源；null = 用服务器的默认（`content_csp_default`） */
            content_csp_sources?: string[] | null;
            /** @description `sample` 能力用的模型：实际生效的配置（没设的项用服务器的 `OAA_LLM_*`）；key 读不出来，只给 `api_key_set` */
            sample: components["schemas"]["SampleView"];
            /** @description 谁能装、卸类型 */
            types_install: components["schemas"]["TypesInstall"];
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    poll_notes: {
        parameters: {
            query?: {
                /** @description 从这个编号之后取 */
                after?: number;
                /** @description 同 after（上次的 next_cursor） */
                cursor?: string;
                /** @description 最多几条，默认 50，最多 100 */
                limit?: number;
                /** @description 没有就等几秒，默认 0，最多 60 */
                wait?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AgentNotes"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    ack_notes: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["Ack"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Acked"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    stream_notes: {
        parameters: {
            query?: {
                /** @description 从这个编号之后 */
                after?: number;
                /** @description 同 after */
                cursor?: string;
            };
            header?: {
                /** @description 断线重连时浏览器自动带的 */
                "Last-Event-ID"?: string | null;
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 事件流，每条 data 是一个 AgentNotification */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "text/event-stream": components["schemas"]["AgentNotification"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    revoke_agent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Agent */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Agent"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    update_agent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Agent */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PatchAgent"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Agent"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 冲突 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    rotate_token: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Agent */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NewToken"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    rotate_secret: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Agent */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NewSecret"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    get_artifact: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ArtifactView"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    artifact_archive: {
        parameters: {
            query?: {
                /** @description 版本号，不给是最新版 */
                version?: number;
            };
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description zip */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/zip": unknown;
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    upload_artifact_asset: {
        parameters: {
            query?: {
                /** @description 文件名（默认 file） */
                name?: string;
            };
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/octet-stream": unknown;
            };
        };
        responses: {
            /** @description 建好了 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AssetView"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 太大 */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    put_artifact_capabilities: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CapabilitiesBody"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ArtifactView"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    list_artifact_rows: {
        parameters: {
            query?: {
                /** @description 网址编码的 JSON：字段 → 值，等值匹配，可以多个；`{"$by":"me"}` 是自己建的 */
                where?: string;
                /** @description 字段名，`-` 开头倒序；`created_at`、`updated_at` 是行的时间。默认按建的先后 */
                order?: string;
                /** @description 一页几行（默认 100，最多 500） */
                limit?: number;
                /** @description 上一页返回的 cursor */
                cursor?: string;
            };
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
                /** @description 集合 */
                collection: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RowList"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    insert_artifact_row: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
                /** @description 集合 */
                collection: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["InsertRowBody"];
            };
        };
        responses: {
            /** @description 建好了 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RowView"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 冲突 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 太大 */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    get_artifact_row: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
                /** @description 集合 */
                collection: string;
                /** @description 行 id */
                row: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RowView"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    replace_artifact_row: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
                /** @description 集合 */
                collection: string;
                /** @description 行 id */
                row: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WriteRowBody"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RowView"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 冲突 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 太大 */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    delete_artifact_row: {
        parameters: {
            query?: {
                /** @description 要对上的修订号 */
                if_rev?: number;
            };
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
                /** @description 集合 */
                collection: string;
                /** @description 行 id */
                row: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功，没有内容 */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 冲突 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    update_artifact_row: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
                /** @description 集合 */
                collection: string;
                /** @description 行 id */
                row: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WriteRowBody"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RowView"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 冲突 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 太大 */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    edit_artifact: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EditArtifactBody"];
            };
        };
        responses: {
            /** @description 建好了 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["VersionView"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 冲突 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没改成 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    list_artifact_files: {
        parameters: {
            query?: {
                /** @description 版本号，不给是最新版 */
                version?: number;
            };
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ArtifactFileList"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    get_artifact_file: {
        parameters: {
            query?: {
                /** @description 版本号，不给是最新版 */
                version?: number;
            };
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
                /** @description 作品里的路径 */
                path: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 文件内容 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/octet-stream": unknown;
                };
            };
            /** @description 一段 */
            206: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 没变 */
            304: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description Range 不对 */
            416: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    artifact_room: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 升级成 WebSocket */
            101: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    sample_artifact: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SampleRequest"];
            };
        };
        responses: {
            /** @description 全文；stream 为 true 时是 text/event-stream */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Sampled"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 太大 */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 请求太多 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 外部网站出错 */
            502: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 响应 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    list_artifact_state: {
        parameters: {
            query?: {
                /** @description 键的前缀，不给是全部 */
                prefix?: string;
            };
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ArtifactStateList"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    get_artifact_state: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
                /** @description 键（网址编码） */
                key: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StateEntry"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    put_artifact_state: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
                /** @description 键（网址编码） */
                key: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PutStateBody"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StateEntry"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 冲突 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 太大 */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    delete_artifact_state: {
        parameters: {
            query?: {
                /** @description 要对上的修订号（0 = 必须不存在） */
                if_rev?: number;
            };
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
                /** @description 键（网址编码） */
                key: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功，没有内容 */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 冲突 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    artifact_ticket: {
        parameters: {
            query?: {
                /** @description 版本号，不给是最新版 */
                version?: number;
            };
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Ticket"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    list_artifact_versions: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ArtifactVersionList"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    publish_artifact_version: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PublishArtifactBody"];
            };
        };
        responses: {
            /** @description 建好了 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["VersionView"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 冲突 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 太大 */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    get_artifact_version: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
                /** @description 版本号 */
                seq: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["VersionView"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    restore_artifact_version: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 作品 */
                id: string;
                /** @description 要恢复的版本 */
                seq: number;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["RestoreArtifactBody"] | null;
            };
        };
        responses: {
            /** @description 建好了 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["VersionView"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 冲突 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    auth_config: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AuthConfigBody"];
                };
            };
        };
    };
    demo_login: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 登录了，Set-Cookie 带会话（Max-Age 86400） */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Me"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 请求太多 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    login: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["LoginBody"];
            };
        };
        responses: {
            /** @description 登录了，Set-Cookie 带会话 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Me"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 请求太多 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    logout: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功，没有内容 */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    oidc_callback: {
        parameters: {
            query?: {
                code?: string;
                state?: string;
                /** @description 提供方报错时有 */
                error?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 跳到 next 或登录页 */
            303: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    oidc_start: {
        parameters: {
            query?: {
                /** @description 登录完跳到哪：本站的相对路径（`/` 开头，不能是 `//`），不合格的当 `/` */
                next?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 跳到提供方，或者（失败时）登录页 */
            303: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    signup: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SignupBody"];
            };
        };
        responses: {
            /** @description 注册了，Set-Cookie 带会话 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Me"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 邮箱注册过了 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 邀请过期了 */
            410: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 请求太多 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    delete_comment: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 评论 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功，没有内容 */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    edit_comment: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 评论 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EditComment"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CommentView"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    info: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DbInfo"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    press: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                /** @description 行的 id */
                row: string;
                /** @description 按钮属性的 key 或名字 */
                key: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Pressed"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    export: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    /** @description attachment; filename*=UTF-8''<库名>.csv */
                    "Content-Disposition"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "text/csv": string;
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    db_history: {
        parameters: {
            query?: {
                /** @description 只看这一行 */
                row?: string;
                /** @description 只看这个属性（key 或名字） */
                prop?: string;
                /** @description 一页几条，默认 200，最多 1000 */
                limit?: number;
                /** @description 上一页给的 `next_cursor` */
                cursor?: string;
            };
            header?: never;
            path: {
                /** @description 库的 id */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DbHistory"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    db_undo: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 库的 id */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UndoBody"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DbUndone"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    query: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["QueryReq"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["QueryResult"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    rows: {
        parameters: {
            query?: {
                /** @description 只要这个 seq 之后改了的行（和删了的行 id）；不给是全量 */
                since?: number;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 行（全量或 since 之后的增量）。按 Accept-Encoding 压缩：br 优先，其次 gzip；不到 1KB 的不压 */
            200: {
                headers: {
                    /** @description br / gzip（压了才有） */
                    "Content-Encoding"?: string;
                    /** @description accept-encoding */
                    Vary?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RowsDelta"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    add_rows: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AddRows"];
            };
        };
        responses: {
            /** @description 建好了 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AddedRows"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    delete_rows: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["Ids"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Seq"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    patch_rows: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PatchRows"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Patched"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    delete_one: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                /** @description 行的 id */
                row: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Seq"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    change_schema: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SchemaOps"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SchemaChanged"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    undo_schema: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["Undo"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SchemaUndone"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    put_views: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PutViews"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Views"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    add_view: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, unknown>;
            };
        };
        responses: {
            /** @description 加好的视图 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DbView"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    delete_view: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                /** @description 视图的 id */
                view: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功，没有内容 */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    patch_view: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                /** @description 视图的 id */
                view: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, unknown>;
            };
        };
        responses: {
            /** @description 改好的视图 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DbView"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    sign_files: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SignFileUrls"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SignedFileUrls"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    get_file_bare: {
        parameters: {
            query?: {
                /** @description 缩略图宽度（图片才有，给 WebP） */
                w?: number;
                /** @description 签名地址的过期时间（unix 秒），见 `POST /files/sign` */
                exp?: number;
                /** @description 签名，和 `exp` 一起给；有效就不用登录 */
                sig?: string;
            };
            header?: {
                /** @description `bytes=a-b`，只认一段 */
                Range?: string | null;
            };
            path: {
                /** @description 文件 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 文件内容 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/octet-stream": unknown;
                };
            };
            /** @description Range 的那一段 */
            206: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/octet-stream": unknown;
                };
            };
            /** @description If-None-Match 对上了 */
            304: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 签名过期了或者不对 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description Range 不对 */
            416: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    copy_file: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 文件 id */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CopyFile"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Uploaded"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    get_file: {
        parameters: {
            query?: {
                /** @description 缩略图宽度（图片才有，给 WebP） */
                w?: number;
                /** @description 签名地址的过期时间（unix 秒），见 `POST /files/sign` */
                exp?: number;
                /** @description 签名，和 `exp` 一起给；有效就不用登录 */
                sig?: string;
            };
            header?: {
                /** @description `bytes=a-b`，只认一段 */
                Range?: string | null;
            };
            path: {
                /** @description 文件 */
                id: string;
                /** @description 文件名（只为好看，不校验） */
                name: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 文件内容 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/octet-stream": unknown;
                };
            };
            /** @description Range 的那一段 */
            206: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/octet-stream": unknown;
                };
            };
            /** @description If-None-Match 对上了 */
            304: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 签名过期了或者不对 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description Range 不对 */
            416: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    get_group: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 组 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GroupDetail"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    delete_group: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 组 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 删了 */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    update_group: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 组 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PatchGroup"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Group"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 冲突 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    add_group_member: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 组 */
                id: string;
                /** @description 成员（人或 agent） */
                user_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Group"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    remove_group_member: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 组 */
                id: string;
                /** @description 成员（人或 agent） */
                user_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Group"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    invite_info: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 邀请 */
                token: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["InviteInfo"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 过期或撤销了 */
            410: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    accept: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 邀请 */
                token: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Me"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 过期或撤销了 */
            410: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    me: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Me"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    update_me: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MePatch"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Me"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    my_notes: {
        parameters: {
            query?: {
                /** @description 从这个编号往旧的翻 */
                after?: number;
                /** @description 同 after（上次的 next_cursor） */
                cursor?: string;
                /** @description 最多几条，默认 50，最多 100 */
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Inbox"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    read_my_notes: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ReadNotes"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReadCount"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    change_password: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PasswordBody"];
            };
        };
        responses: {
            /** @description 成功，没有内容 */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    get_media: {
        parameters: {
            query?: {
                /** @description 缩略图宽度 */
                w?: number;
                /** @description 签名地址的过期时间（unix 秒），见 `POST /files/sign` */
                exp?: number;
                /** @description 签名，和 `exp` 一起给；有效就不用登录 */
                sig?: string;
            };
            header?: {
                /** @description `bytes=a-b`，只认一段 */
                Range?: string | null;
            };
            path: {
                /** @description 内容的 hash */
                hash: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 图片 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/octet-stream": unknown;
                };
            };
            /** @description Range 的那一段 */
            206: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/octet-stream": unknown;
                };
            };
            /** @description If-None-Match 对上了 */
            304: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 签名过期了或者不对 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description Range 不对 */
            416: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    get_page: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Page"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    delete_page: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Deleted"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    patch_page: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PatchPage"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Page"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    get_page_access: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 页面、库、作品或行（行给出所在库的设置） */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AccessView"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    set_page_access: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 页面、库或作品 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AccessInput"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AccessView"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    authors: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 页面 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Authors"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    insert_blocks: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["BlockBody"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BlockIds"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    get_block: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                block_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BlockContent"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    put_block: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                block_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["BlockBody"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BlockIds"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    delete_block: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                block_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功，没有内容 */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    list_comments: {
        parameters: {
            query?: {
                /** @description false（默认，没解决的）/ true / all */
                resolved?: string;
            };
            header?: never;
            path: {
                /** @description 页面 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ThreadList"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    create_thread: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 页面 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["NewThread"];
            };
        };
        responses: {
            /** @description 建好了 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ThreadView"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    get_content: {
        parameters: {
            query?: {
                /** @description markdown（默认）/ json / html（只读 HTML，见 `Content.html`） */
                format?: string;
                /** @description 只要前 N 个顶层块（先画第一屏），响应里带 `total` */
                limit?: number;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Content"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    put_content: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PutContent"];
            };
        };
        responses: {
            /** @description 成功，没有内容 */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    export_page: {
        parameters: {
            query?: {
                /** @description md（默认）/ html / docx */
                format?: components["schemas"]["ExportFormat"];
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 文件 */
            200: {
                headers: {
                    /** @description attachment; filename="<ASCII 名>"; filename*=UTF-8''<标题>.<扩展名> */
                    "Content-Disposition"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": number[];
                    "text/html": string;
                    "text/markdown": string;
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 是作品，不是文档 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    get_share: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 页面 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ShareView"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 页面不存在或没分享 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    put_share: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 页面 */
                id: string;
            };
            cookie?: never;
        };
        /** @description 可以不给 */
        requestBody?: {
            content: {
                "application/json": components["schemas"]["PutShare"] | null;
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ShareView"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    del_share: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 页面 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功，没有内容 */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    list_suggestions: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SuggestionView"][];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 是作品，不是文档 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    resolve_suggestions: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ResolveAll"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Resolved"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    accept_suggestion: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                /** @description 建议编号 */
                sid: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Resolved"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 页面或建议不存在 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    reject_suggestion: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                /** @description 建议编号 */
                sid: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Resolved"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 页面或建议不存在 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    history_list: {
        parameters: {
            query?: {
                /** @description 一页几条，默认 200 */
                limit?: number;
                /** @description 上一页给的 `next_cursor` */
                cursor?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["VersionList"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    save: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description 可以不带正文 */
        requestBody?: {
            content: {
                "application/json": components["schemas"]["SaveBody"] | null;
            };
        };
        responses: {
            /** @description 手动存的一版（kind = manual） */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["VersionMeta"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    one: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                /** @description 版本号 */
                v: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["VersionContent"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    diff: {
        parameters: {
            query?: {
                /** @description 和哪一版比：版本号，或 `current`（默认，现在的正文） */
                to?: string;
            };
            header?: never;
            path: {
                id: string;
                /** @description 版本号 */
                v: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["VersionDiff"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    history_restore: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                /** @description 版本号 */
                v: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Restored"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    handler: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                page_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 升级成 WebSocket */
            101: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    patch_thread: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 评论串 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PatchThread"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ThreadView"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    reply: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 评论串 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["Reply"];
            };
        };
        responses: {
            /** @description 建好了 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CommentView"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    purge: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 回收站里的页面 id */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 彻底删了（连子页面、正文、版本、评论） */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    trash_restore: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 回收站里的页面 id */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RestoredPage"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    unfurl: {
        parameters: {
            query: {
                /** @description 要解析的网址 */
                url: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UnfurlCard"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 外部网站出错 */
            502: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    update_ws: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WsPatch"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Workspace"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    list_agents: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AgentList"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    create_agent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateAgent"];
            };
        };
        responses: {
            /** @description 建好了 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CreatedAgent"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 冲突 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    list_artifacts: {
        parameters: {
            query?: {
                /** @description 排序：只有 `updated`（默认，最近更新的在前） */
                sort?: string;
                /** @description 只要这个类型的作品；`html` 表示自由 HTML 作品 */
                type?: string;
                /** @description 标题里含这段（不分大小写） */
                q?: string;
                /** @description 上一页返回的 cursor */
                cursor?: string;
                /** @description 一页几个，1–200，默认 50 */
                limit?: number;
            };
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ArtifactList"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    create_artifact: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateArtifactBody"];
            };
        };
        responses: {
            /** @description 建好了 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ArtifactView"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 太大 */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    import_artifact: {
        parameters: {
            query?: {
                /** @description 标题；不给用 index.html 的 `<title>`（类型作品用类型的名字） */
                title?: string;
                /** @description 放在哪个页面下面 */
                parent_id?: string;
                /** @description 导入成这个类型的作品（zip 里是作品自己的文件；单个文件存成主内容文件） */
                type?: string;
            };
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/zip": unknown;
                "text/html": unknown;
            };
        };
        responses: {
            /** @description 建好了 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ArtifactView"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 太大 */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    list_audit: {
        parameters: {
            query?: {
                /** @description 只要编号比它小的：上一页给的 `next_cursor` */
                before?: string;
                /** @description 同 `before`（和别的列表接口的翻页参数一样） */
                cursor?: string;
                /** @description 一页几条，默认 50，最多 500（导出 CSV 时是最多导出几条，不给就全部） */
                limit?: number;
                /** @description 动作，如 `member.role_changed`；以 `*` 结尾按前缀，如 `auth.*` */
                action?: string;
                /** @description 操作人的编号 */
                actor?: string;
                /** @description 对象的编号 */
                target?: string;
            };
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AuditList"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    audit_csv: {
        parameters: {
            query?: {
                /** @description 只要编号比它小的：上一页给的 `next_cursor` */
                before?: string;
                /** @description 同 `before`（和别的列表接口的翻页参数一样） */
                cursor?: string;
                /** @description 一页几条，默认 50，最多 500（导出 CSV 时是最多导出几条，不给就全部） */
                limit?: number;
                /** @description 动作，如 `member.role_changed`；以 `*` 结尾按前缀，如 `auth.*` */
                action?: string;
                /** @description 操作人的编号 */
                actor?: string;
                /** @description 对象的编号 */
                target?: string;
            };
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description CSV */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "text/csv": unknown;
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    create: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["NewDb"];
            };
        };
        responses: {
            /** @description 建好了 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DbInfo"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    import: {
        parameters: {
            query?: {
                /** @description 库名（multipart 里的 title 优先；都没有用文件名） */
                title?: string;
                /** @description 放在哪个页面下（不给放在根上） */
                parent_id?: string;
            };
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        /** @description multipart 的 file 字段，或者原始的 CSV 正文；最大 64MB */
        requestBody: {
            content: {
                "multipart/form-data": components["schemas"]["ImportForm"];
                "text/csv": string;
            };
        };
        responses: {
            /** @description 建好了 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DbInfo"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 太大 */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    events: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                ws: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 事件流 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "text/event-stream": unknown;
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    upload: {
        parameters: {
            query?: {
                /** @description 归属节点（页面、库、行、作品），要能编辑它（只能看 403，看不到 404）：能看到它的人能读这个文件。不给时只有上传者和管理员能读，之后上传者经接口或 MCP 把它写进哪个节点就归到哪里 */
                page_id?: string;
            };
            header?: {
                /** @description 原始正文上传时的文件名（百分号编码），默认 file */
                "X-Filename"?: string | null;
            };
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/octet-stream": unknown;
                "multipart/form-data": components["schemas"]["UploadForm"];
            };
        };
        responses: {
            /** @description 建好了 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Uploaded"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 太大 */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    list_groups: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GroupList"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    create_group: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateGroup"];
            };
        };
        responses: {
            /** @description 建好了 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Group"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 冲突 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    import_page: {
        parameters: {
            query?: {
                /** @description 放在哪个页面下（不给放在根上） */
                parent_id?: string;
                /** @description 标题（不给用文档里的标题：Word 的 Title 样式、最前面的一级标题，再没有用文件名） */
                title?: string;
                /** @description 文件名（Content-Type 认不出格式时按扩展名 .md / .docx 认，也用来当标题） */
                filename?: string;
            };
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        /** @description Markdown 或 Word 文件（原始正文），或 multipart 的 file 字段；最大 20 MB */
        requestBody: {
            content: {
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document": number[];
                "multipart/form-data": components["schemas"]["ImportForm"];
                "text/markdown": string;
            };
        };
        responses: {
            /** @description 建好了 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Page"];
                };
            };
            /** @description 格式认不出（bad_request）或读不了（invalid_document） */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 太大 */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    list_invites: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["InviteList"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    create_invite: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["NewInvite"];
            };
        };
        responses: {
            /** @description 建好了 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["InviteView"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    revoke_invite: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
                /** @description 邀请 */
                token: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功，没有内容 */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    members: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MemberList"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    remove_member: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
                /** @description 用户 */
                user: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功，没有内容 */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 会去掉最后一个所有者 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    set_role: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
                /** @description 用户 */
                user: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RoleBody"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MemberRole"];
                };
            };
            /** @description 角色不对，或者会去掉最后一个所有者 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    list_pages: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PageList"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    create_page: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                ws: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreatePage"];
            };
        };
        responses: {
            /** @description 建好了 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Page"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    search: {
        parameters: {
            query: {
                /** @description 搜索词 */
                q: string;
                /** @description 最多几条，默认 20，最多 100 */
                limit?: number;
                /** @description page / row / all（默认） */
                kind?: string;
                /** @description `block`：每块一条（同一页最多两条）；默认每页一条 */
                per?: string;
            };
            header?: never;
            path: {
                ws: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SearchResults"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    get_ws_settings: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WsSettingsBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    patch_ws_settings: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SettingsPatch"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WsSettingsBody"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    trash_list: {
        parameters: {
            query?: {
                /** @description 一页几条，默认 200 */
                limit?: number;
                /** @description 上一页给的 `next_cursor` */
                cursor?: string;
            };
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TrashList"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    list_types: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TypeList"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    install_type: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["InstallTypeBody"];
                "application/zip": unknown;
            };
        };
        responses: {
            /** @description 建好了 */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TypeSummary"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 冲突 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 太大 */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 外部网站出错 */
            502: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    get_type: {
        parameters: {
            query?: {
                /** @description 哪个版本（不给是最新的） */
                version?: string;
            };
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
                /** @description 类型 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TypeDetail"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    uninstall_type: {
        parameters: {
            query?: {
                /** @description 哪个版本（不给是最新的） */
                version?: string;
            };
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
                /** @description 类型 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TypeRemoved"];
                };
            };
            /** @description 参数不对 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 冲突 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    get_type_file: {
        parameters: {
            query?: {
                /** @description 哪个版本（不给是最新的） */
                version?: string;
            };
            header?: never;
            path: {
                /** @description 工作区 */
                ws: string;
                /** @description 类型 */
                id: string;
                /** @description 类型里的路径 */
                path: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 文件内容 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/octet-stream": unknown;
                };
            };
            /** @description 没变 */
            304: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 没有登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 没有权限 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
            /** @description 找不到 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorBody"];
                };
            };
        };
    };
    agent_notification: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["AgentNotification"];
            };
        };
        responses: {
            /** @description 收到 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    artifact_db: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": {
                    by?: {
                        id?: string;
                        kind?: string;
                        name?: string;
                    };
                    collection?: string;
                    deleted?: boolean;
                    id?: string;
                    page_id?: string;
                    rev?: number;
                    row?: components["schemas"]["RowView"];
                };
            };
        };
        responses: {
            /** @description 收到 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    artifact_state: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": {
                    by?: {
                        id?: string;
                        kind?: string;
                        name?: string;
                    };
                    created_by?: {
                        id?: string;
                        kind?: string;
                        name?: string;
                    };
                    deleted?: boolean;
                    key?: string;
                    page_id?: string;
                    rev?: number;
                    value?: unknown;
                };
            };
        };
        responses: {
            /** @description 收到 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    artifact_version: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": {
                    author?: {
                        id?: string;
                        kind?: string;
                        name?: string;
                    };
                    page_id?: string;
                    seq?: number;
                };
            };
        };
        responses: {
            /** @description 收到 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    comment_created: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": {
                    comment_id?: string;
                    page_id?: string;
                    thread?: components["schemas"]["ThreadView"];
                    thread_id?: string;
                };
            };
        };
        responses: {
            /** @description 收到 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    comment_deleted: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": Record<string, unknown>;
            };
        };
        responses: {
            /** @description 收到 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    comment_updated: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": Record<string, unknown>;
            };
        };
        responses: {
            /** @description 收到 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    db_changed: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": {
                    db_id?: string;
                    seq?: number;
                };
            };
        };
        responses: {
            /** @description 收到 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    db_schema: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": {
                    db_id?: string;
                };
            };
        };
        responses: {
            /** @description 收到 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    notification: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": Record<string, unknown>;
            };
        };
        responses: {
            /** @description 收到 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    page_created: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["Page"];
            };
        };
        responses: {
            /** @description 收到 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    page_deleted: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["Page"];
            };
        };
        responses: {
            /** @description 收到 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    page_moved: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["Page"];
            };
        };
        responses: {
            /** @description 收到 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    page_purged: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": {
                    id?: string;
                };
            };
        };
        responses: {
            /** @description 收到 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    page_suggestions: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": {
                    /** @enum {string} */
                    action?: "accept" | "reject";
                    by?: {
                        id?: string;
                        kind?: string;
                        name?: string;
                    };
                    ids?: string[];
                    page_id?: string;
                };
            };
        };
        responses: {
            /** @description 收到 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    page_updated: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["Page"];
            };
        };
        responses: {
            /** @description 收到 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    resync: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": Record<string, unknown>;
            };
        };
        responses: {
            /** @description 收到 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    thread_updated: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": Record<string, unknown>;
            };
        };
        responses: {
            /** @description 收到 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    workspace_updated: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["Workspace"];
            };
        };
        responses: {
            /** @description 收到 */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
}
