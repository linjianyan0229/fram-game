# 部署与运维

后端使用 PostgreSQL 16；单机存档继续保存在浏览器。API 和数据库不发布宿主机端口，入口默认是 127.0.0.1:8088。集成测试通过 TEST_DATABASE_URL 指定真实数据库，各自创建随机 schema，不清空共享业务表。

## 选择部署方式

1Panel 测试机请按[测试机部署与验证说明](LINYAN_INTEGRATION.md#1panel-测试机启用与验证)单独使用 `docker-compose.test.yml`。该编排只启动 `api` 和 `web`，保留托管 PostgreSQL 和 Redis。下文涉及自建数据库、三个容器重启和数据库恢复的操作仅适用于独立部署。

接入 `star-realm` 游戏中心时，按 [平台接入与验收](LINYAN_INTEGRATION.md) 配置独立 HTTPS 入口、推送和服务端凭据。

## 独立部署启动

需要 Docker Compose 2.24.4+。复制 .env.example 为 .env，用独立随机值替换 POSTGRES_PASSWORD 和 JWT_SECRET，配置精确的 CORS_ORIGINS。生产拒绝缺失或占位 JWT 密钥。不要把 .env 放入镜像或版本控制。

    docker compose config --quiet
    docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
    docker compose ps
    curl --fail http://127.0.0.1:8088/ready

Instabox 的默认 docker0 不存在，构建时追加 -f docker-compose.instabox.yml，让构建步骤使用宿主机网络。三个运行容器仍使用项目独立桥接网络。普通服务器不需要该覆盖文件。

Windows 没有 Docker 时，将远端 127.0.0.1:8088 通过 SSH 转发到本机 8088，再访问 http://localhost:8088/。SSH 参数从机器的安全配置读取，本手册不复制部署凭据。

## 开发与验收

Node 22+；仅可选 SQLite 导入使用 node:sqlite，需要支持该内置模块的 Node 版本。生产 API 不加载 SQLite。先 npm ci 并设置 TEST_DATABASE_URL，再运行：

    npm run typecheck
    npm test
    npm run verify:assets
    npm run build
    npm run build:server
    npm run test:browser:online
    npm run test:browser:checklist-v2
    npm run test:browser:phase3
    npm run test:performance
    PRODUCTION_URL=http://localhost:8088/ npm run test:production
    PRODUCTION_URL=http://localhost:8088/ node scripts/deployment-online-smoke.mjs

PowerShell 使用 $env:TEST_DATABASE_URL 设置变量。不要输出密码；URL 中密码需要编码。Compose 入口脚本自动编码 POSTGRES_* 凭据。

部署冒烟会创建专用 QA 账号，通过 Nginx 验证注册、页面登录、五个榜单、交易、领取邮件、云档刷新和单次票据 WebSocket。首次成功后重启当前项目三个容器，待 healthy，再运行 node scripts/deployment-online-smoke.mjs --verify-persistence。

冒烟凭据仅写入被忽略的 artifacts/deployment/persistence-private.json，公开报告不含 JWT 或密码。开发浏览器回归和集成测试使用独立 schema，结束后删除。

历史 SQLite 导入需要显式设置 SQLITE_PATH 与 DATABASE_URL，运行 npm run db:migrate:sqlite。导入时停止目标 API 写入并先备份。源数据库只读；目标整笔事务导入，幂等重试不覆盖较新的存档。导入命令应在安装开发依赖的维护环境执行。

## 备份、恢复与回滚

    bash scripts/backup-pg.sh
    bash scripts/restore-pg.sh /var/backups/create-world/create_world_YYYYMMDD_HHMMSS.dump
    bash scripts/monitor-deployment.sh
    bash scripts/verify-backup.sh /var/backups/create-world/create_world_YYYYMMDD_HHMMSS.dump

备份采用 PostgreSQL custom 格式，验证可读后原子落盘，默认保留 14 天，umask 077。BACKUP_DIR 可覆盖目录。恢复仅停止本项目 API，采用单事务，成功后启动；失败时 API 保持停止，先查错误再手动启动。不要删除生产数据卷。

每日 03:30（Asia/Shanghai）配置备份任务，生产需要离机副本。监测脚本检查三个容器、就绪探针、连接数、Docker 磁盘及审计汇总；非零退出接入实际告警渠道。

deploy/systemd/ 提供备份和巡检 service/timer。安装时把 WorkingDirectory 改为部署绝对路径，复制到 /etc/systemd/system 并执行 systemctl daemon-reload、systemctl enable --now create-world-backup.timer create-world-monitor.timer。备份 timer 显式指定 Asia/Shanghai，不依赖服务器时区；巡检每 5 分钟运行。Instabox 测试机已安装并验证两项任务，日志在 systemd journal。正式对外告警渠道仍须在生产环境接入。

发版前备份数据库并保留 API/web 镜像标签，替换应用时保留数据库卷。镜像回滚不回滚迁移；不兼容结构需要单独的数据库回滚或前向修复方案。

## HTTPS / WSS 正式发布

正式域名和主机需由实际环境提供。正式环境重新生成数据库密码、JWT 密钥，不复用测试 .env。

deploy/Caddyfile 是宿主机 Caddy 模板。配置 GAME_DOMAIN、DNS 和 80/443，Caddy 反代回环地址 8088 并自动处理 TLS 和 WebSocket。CORS_ORIGINS 设置精确的 HTTPS 域名，浏览器自动使用 WSS。入口覆盖客户端转发头；如需真实用户 IP，按已知代理地址配置代理链。

公网放量前验证证书续期、WSS、备份恢复、外部告警和容量。测试机通过不代表已完成正式域名发布。
