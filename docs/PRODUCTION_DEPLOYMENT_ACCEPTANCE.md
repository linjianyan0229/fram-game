# PostgreSQL 与 Docker 部署验收

2026-12-12，Asia/Shanghai。已完成计划阶段 A 和阶段 B，并部署到 Instabox：/data/workspace/create-world。通过本机 SSH 隧道访问 http://localhost:8088/。正式公网发布仍需实际域名、生产主机、独立密钥及外部告警配置。

## 已交付

- PostgreSQL 16 连接池、JSONB、受安全整数限制的 BIGINT、咨询锁迁移、真实异步事务和行锁。市场抢购、同买家多单、并发同步、撤单、过期退回与邮件领取均保持原子性。
- 排行榜 SQL 分页和个人排名，支持离页查询与稳定同分顺序。测试库采用随机 schema 和独立 search_path，结束后清理。
- 生产 JWT 配置校验、CORS 白名单、全局与认证接口限流、就绪/存活探针、单次 WebSocket 票据、日志脱敏与优雅停机。修复 PostgreSQL 关闭后迟到的 idle error 导致未处理事件的问题。
- SQLite 只读导入、幂等冲突检查、全表事务和审计序列恢复；保留源文件并避免覆盖较新的目标存档。
- Node 22 API、Nginx、PostgreSQL 16 三容器，日志轮转、内存上限和持久数据卷。仅 web 发布回环端口 8088，API 用 node 用户运行。
- 原始素材不进入构建上下文或最终静态镜像；静态目录实测 13.2MiB，raw 路径返回 404。
- 备份、恢复、隔离恢复演练、巡检脚本及 systemd timers、HTTPS/WSS 的 Caddy 模板和运维手册。

## 实测结果

| 检查 | 结果 |
| --- | --- |
| npm run typecheck | PASS，前后端零类型错误 |
| npm test | 131/131 PASS，0 跳过，含 30 项真实 PG 后端/导入用例 |
| npm run verify:assets | 172/172 文件，145/145 清单项 |
| npm run build / build:server | PASS，前端产物和单一 ESM 后端 |
| 联机 / Checklist-v2 / Phase3 浏览器回归 | 全部 PASS |
| npm run test:production | PASS，errors/warnings/failures/badResponses 均为空 |
| F3 16 秒红线与三档画质 | PASS，最低 145.8 FPS、最高 91 calls、22 textures；P95 最高 5.8ms |
| 通过 Nginx 的实际联机页面 | 注册、登录、五榜、购买、邮箱、云档刷新 PASS |
| WebSocket 反代 | listing_created、listing_sold、mail_arrived 均收到 |
| 停机时保持 WS 连接 | 1001 / Server shutting down / wasClean=true，API 退出码 0 |
| API / 全部三容器重启 | healthy 恢复，余额、库存、revision、邮件领取状态保留 |
| 备份与独立数据库恢复 | custom dump 完整恢复，七张表逐一比对行数，源库不变 |
| Compose base / prod / Instabox 配置 | 全部通过 config --quiet；三服务 healthy |

F3 未观察到每 250ms 规律性尖峰，但仍有孤立 80.5ms 和 377.2ms 长帧。测试环境为 RTX 4050 Laptop、1440×900、DPR1.5；不能外推普通核显性能，也不将 FPS 红线通过描述为无长帧。完整分析见 PERF_OPTIMIZATION_ACCEPTANCE.md。

## 测试机运维状态

部署前安全清理构建缓存；两份确认无容器使用的历史镜像先归档至 /var/backups/create-world-predeploy/unused-cat-images.tar.gz，校验 gzip 后才移除镜像。没有停止或删除其他项目容器、数据卷。部署后再清构建缓存，/data 剩余约 4.2GB、使用率 79%。

create-world-backup.timer 已启用：北京时间每日 03:30（测试机 UTC 显示前日 19:30）；create-world-monitor.timer 每 5 分钟执行。两项服务已手动触发并成功，结果写入 journal。备份位于 /var/backups/create-world/，默认保留 14 天。外部通知渠道尚未接入，巡检失败体现为 systemd 失败状态与日志。

测试数据库是独立的 create-world-qa-pg，PostgreSQL16、tmpfs、仅监听远端回环15432，通过隧道供本机复测；其凭据仅在被忽略的配置中。业务数据库不暴露宿主端口。

## 原始证据与复现

artifacts/deployment/ 包含 typecheck.log、test.log、build.log、production.log、online-report.json、persistence-report.json、shutdown-report.json、performance.log。原始生产页面报告在 artifacts/production-report.json，F3 报告在 artifacts/performance/report.json。

线上冒烟专用账号凭据只存 artifacts/deployment/persistence-private.json，受忽略规则保护，不应分享。联机/Checklist/Phase3 报告在各自 artifacts 目录。复现和环境变量见 DEPLOYMENT_RUNBOOK.md。

阶段 C 未执行公网放量：没有实际生产域名与主机，无法验证生产 TLS 证书、WSS、独立生产密钥或对外告警。对应配置模板与测试机备份/恢复已经准备完毕，根计划保留阶段 C 未勾选以避免混淆。
