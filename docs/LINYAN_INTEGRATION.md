# star-realm 平台接入与验收

在平台后台登记下面两个 HTTPS 地址。将示例域名 `island.example.com` 替换为游戏实际域名，入口留空查询参数和片段。`http://127.0.0.1:8088/game` 仅用于服务器本机验收。

| 后台项目 | 配置 |
| --- | --- |
| 游戏标识 slug | `star-realm` |
| 内嵌游戏入口 | `https://island.example.com/game` |
| 事件推送 | `POST https://island.example.com/api/linyan/push`，请求类型为 `application/json` |
| 推送认证 | 默认 `HMAC_SHA256`，双方也可约定 `BEARER_KEY` |
| 推送启动返回方式 | `sessionToken`，由平台放入入口 URL 的片段 |

## 配置游戏服务器

只给 `api` 注入下列变量。独立 Compose 部署可按 `.env.example` 在未入库的 `.env` 中设置。1Panel 测试机使用 `/data/config/create-world-test.env` 保存项目变量，保留已有 `JWT_SECRET`。托管的 `/data/config/project-test.env` 提供数据库及缓存连接参数。不要将任何密钥放进前端构建变量、命令行、镜像或日志。

| 变量 | 取值和用途 |
| --- | --- |
| `LINYAN_GAME_ID` | 平台分配的游戏 ID。验证响应中的 `platformGameId`、推送中的 `gameId` 与查询入口的 `ly_game` 必须与它一致。 |
| `LINYAN_PLATFORM_SECRET` | 游戏服务端向平台验证凭据、兑换查询票据和回传角色时使用。与游戏 ID 一起配置。 |
| `LINYAN_PROVIDER_KEY` | 认证平台发来的推送。启用握手和片段入口时必填。只使用查询票据时可留空。 |
| `LINYAN_AUTH_MODE` | `HMAC_SHA256` 或 `BEARER_KEY`，需与平台后台一致。 |
| `CORS_ORIGINS` | 填入游戏页面的完整来源，例如 `https://island.example.com`。多个来源用逗号分隔，保留所需测试来源，不带路径或结尾斜杠。WebSocket 也会检查此来源。 |

游戏 ID、平台 Secret 和 Provider Key 均留空时，平台登录和推送返回 `503 GAME_NOT_VERIFIED`。玩家仍可通过 `/` 使用本机存档或账号密码登录。缺少必需的配对值或使用无效模式会使后端启动失败。

对外代理需保留 `/game`、`/assets/`、`/api/` 和 `/ws` 的路径，支持 WebSocket 升级，原样转发签名请求体，并允许后端通过 HTTPS 访问 `https://auth.sulmate.cn/api/v1/games/`。游戏 HTML 应返回 `Content-Security-Policy: frame-ancestors https://auth.sulmate.cn` 和 `Referrer-Policy: no-referrer`。检查外层代理是否追加了冲突的 `X-Frame-Options` 或 CSP。查询票据随首次请求到达代理，外层代理、CDN 和监控也要避免记录查询参数、认证头、请求体、响应体和玩家资料。

## 两种启动流程

**平台推送和片段入口**

1. 推送 JSON 包含 `event`（`HANDSHAKE` 或 `PLAYER_LAUNCH`）、`gameId`、`slug`（`star-realm`）和 `timestamp`。两种认证都要传 `X-Linyan-Game-Id`、`X-Linyan-Timestamp` 和 `X-Linyan-Nonce`。游戏 ID 和时间戳必须与请求体一致。时间戳使用 Unix 秒，允许前后偏差 300 秒。每次请求使用新的 Nonce，同一游戏在有效期内跨实例去重。
2. HMAC 模式使用 Provider Key 对 `时间戳.随机数.原始请求体` 计算 HMAC-SHA256，其中随机数取自 Nonce 头，两个分隔符均为英文句点。`X-Linyan-Signature` 填 `v1=` 加小写十六进制摘要。Bearer 模式用 `Authorization` 头传 `Bearer` 加空格和 Provider Key。
3. 握手成功返回 `{"ok":true}`。启动事件需带 `openId`，后端返回 `playerId` 和 60 秒内只能使用一次的 `sessionToken`。平台打开 `/game#ly_ticket={sessionToken}`，浏览器向游戏的 `POST /api/auth/linyan` 提交 `source=fragment` 和入口码。若携带 `ly_game`，后端也会核对。

**平台查询票据**

1. 平台打开 `/game?ly_ticket={ticket}&ly_game={gameId}`，可附加 `ly_lang`。参数值应按 URL 编码。一次启动只传一张票据。
2. 浏览器清理地址栏，再向 `POST /api/auth/linyan` 提交 `source=query`、`ticket` 和 `gameId`。游戏后端调用平台 `tickets/exchange` 获取身份，并通过 `players/ack` 回传 `openId` 和 `providerPlayerId`。回传失败会记录警告，玩家仍可继续游戏。

两条流程都按游戏 ID 和 `openId` 查找同一角色，首次启动创建角色和云档。不会按昵称或邮箱合并普通账号。登录后游戏签发有效期 1 小时的会话令牌并加载 `GET /api/save`。票据过期、重复使用或会话失效时，从游戏中心重新启动。

`/game` 和内嵌页使用 `sessionStorage` 隔离普通入口 `/` 的 `localStorage`。浏览器限制存储时使用内存，刷新后可能需要重新启动。平台错误页的“进入单机模式”使用当前隔离环境。要找回原有本机牧场，直接打开 `/`。

## 1Panel 测试机启用与验证

先核对服务器 `/data/config/1Panel-Docker-Test.md`，在已部署的项目目录操作。只使用独立的测试编排，确认服务只有 `api` 和 `web`。首次部署按仓库 `TESTING_AND_DEPLOY_RULES.md` 完成构建和增量迁移，确认已应用 `003_linyan.sql`。以下命令适用于已部署版本更新真实平台配置后。

```sh
compose_test() {
  docker compose --env-file /data/config/project-test.env -f docker-compose.test.yml "$@"
}
docker network inspect 1panel-network --format '{{.Name}}'
compose_test config --quiet
compose_test config --services
```

确认配置来自平台后台后，在同一终端更新 API 容器并验证。

```sh
compose_test up -d --no-deps --force-recreate --wait api
compose_test exec -T api node deploy/entrypoint.mjs --verify-linyan
compose_test ps
curl -fsS http://127.0.0.1:8088/health
curl -fsS http://127.0.0.1:8088/ready
```

验证命令调用 `provider/verify`，成功时输出 `star-realm provider credentials verified`。如果重建 API 后反代探针返回 502，检查 `web` 对新 API 容器地址的解析，必要时运行 `compose_test exec -T web nginx -s reload` 再复测。关闭平台入口时清空三项凭据配置并重建 API，保留角色映射和云档。

## 验收清单

- 本地用 `npm run build` 生成前端，再运行 `node --env-file=.env.test.local --import tsx scripts/browser-linyan.ts`。需要本机 Chrome 和指向独立测试库的 `TEST_DATABASE_URL`。脚本使用临时 PostgreSQL schema，模拟平台兑换和回传，覆盖两种入口、云档、WebSocket、存储受限及重复核销。
- 真实联调时在平台后台发起握手和内嵌检查。通过游戏中心首次启动，确认没有顶层跳转，地址栏无票据，联机大厅显示 WebSocket 已连接。保存进度后用同一平台账号重新启动，确认原角色、存档修订和进度恢复。启用查询模式时在平台侧核对角色回传。
- 用已核销的入口码确认无法再次登录。检查普通入口仍能恢复原单机进度并使用密码登录。复查业务和代理日志，只报告状态、错误码及脱敏统计。
- 未配置时可验证中文提示和单机回退。只有真实凭据验证、平台握手、独立 HTTPS 内嵌与真实启动全部通过后，才记录为已完成平台联调。
