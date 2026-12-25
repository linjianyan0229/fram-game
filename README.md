# 创世界 · 海岛牧场 · Phase 3

HD-2D 像素海岛经营游戏，使用 React 19、TypeScript、Three.js / React Three Fiber、Zustand、Vite 与 Fastify。默认采用高清多向 HD-2D 角色、真 3D 贴图建筑与风摆果树，配合 Gerstner 海浪、焦散和柔和抗锯齿。

## 下载版本

在 [GitHub Releases](https://github.com/linjianyan0229/fram-game/releases/latest) 下载静态前端、API 或 [Docker 离线部署包](docs/DOCKER_OFFLINE.md)。发布时推送与 `package.json` 版本相符的 `vX.Y.Z` 标签，GitHub Actions 会运行测试、构建镜像并验证服务就绪后发布。

## 启动

使用 Node.js 22+ 与 PostgreSQL 16。先配置 DATABASE_URL，再启动联机服务；生产镜像使用 Node 22，当前本机验收为 Node 26.13.1。可选 SQLite 历史导入需要支持 node:sqlite 的 Node 版本，生产 API 不依赖 SQLite。

    npm install
    npm run dev:full

打开 Vite 输出的地址。只玩单机可用 npm run dev；联机需同时运行 npm run dev:server（默认 8787）。前端将 /api 与 /ws 代理到该端口。当前工作区开发入口为 http://127.0.0.1:5175/，已有其他项目占用时请以终端输出为准。

    npm run build
    npm run preview -- --port 4173

生产静态文件在 dist/。Docker Compose 提供 Nginx、API、PostgreSQL 三容器，默认回环入口 8088，并剔除 raw 素材。部署、迁移、备份恢复与 HTTPS 配置见 [部署手册](docs/DEPLOYMENT_RUNBOOK.md)。

游戏中心使用 `/game` 启动 `star-realm`，普通单机和账号密码登录继续使用 `/`。平台后台地址、两种票据流程和凭据验证见 [平台接入与验收](docs/LINYAN_INTEGRATION.md)。1Panel 测试机单独使用 `docker-compose.test.yml`，复用托管数据库和缓存。

## 操作与玩法

- 鼠标拖动旋转、右键平移、滚轮缩放；触屏单指旋转、双指缩放。建造木栅栏时可按住连续铺设。
- 底栏六键：互动、建造、养殖与果园、人员装备、拆除、海图/升阶。顶部海图可快速切岛，经营中心可访问全部管理页。
- 六种畜牧：小鸡、绵羊、奶牛、松露猪、羊驼、梅花鹿。点击动物可抚摸、投喂水果、刷毛、吹哨牵引；最爱水果保证下一份黄金产物。抚摸和刷毛有 15 秒冷却。
- 四种果树：苹果、香橙、金椰、金桃。浇水加速，施肥提高下一轮产量并可能获得黄金水果；一键收获同时采收动物与果园。
- 牧工、园丁、卫兵自主工作、休息与迎战。可招普通/精良/大师人员、调岛、喂水果；铁匠工坊打造十种装备，可穿脱三个槽位。
- 每岛 Tier 1–4 扩建真实网格与容量，四座岛的购入条件和升级贡品以 Checklist 显示。扩建保留已有坐标，雪松岛有羊驼和鹿的产出加成。
- 单机默认治愈海盗模式，设置中可确认切换普通或危险。预警时可迎战或支付买路钱（危险模式不可）；卫兵和哨塔自动防御，点击海盗或面板弹弓反击。
- 海盗战报提供废墟维修、果树残桩清理重种、灯塔修复和纪念木牌清理。沦陷后可保留等级、经验、历史纪录、图鉴、勋章、图纸与装备重建。Lv.6 解锁两张大师图纸；仓库中可查看收藏。
- 老船长按当前行情收购产物和活畜，明确显示单价、总价和加成。亲密售价溢价、谷仓加成随库存保存。
- 联机中心使用独立账号云档，提供现金/历史收益、等级、当前/历史存活榜，以及商品搜索、分类、排序、挂单、撤单和邮箱领款。基础交易税 5%，卖家 Lv.7 后为 3%，税额向下取整。
- 联机海盗阶段由服务端建岛时间决定：不足 7 天治愈、7–30 天普通、30 天起危险；沦陷后计时冻结，重建重新获得保护期。

## 存档与素材

单机使用 localStorage 的 create-world-save-v2，自动兼容迁移 create-world-save-v1，最多结算 30 分钟离线收益。联机独立保存于 PostgreSQL；单机数据不会上传覆盖云档。网络中断操作会暂存在本机，重连后同步；跨窗口版本冲突时载入服务器最新版并保留本机冲突备份。退出联机恢复原单机进度。

public/assets/ 共 172 文件、145 张已登记 PNG（含四张 4×3 角色图集）。SHA256 与字节基线位于 docs/asset-baseline.json，运行时不请求 raw 备份。角色保持 NearestFilter、sRGB；海洋/沙滩/岩壁使用 Linear mipmap 缓存，共享纹理源。F3 切换性能面板，设置页提供三档画质。

## 检查

    npm run typecheck
    npm run test
    npm run build
    npm run verify:assets
    npm run test:browser
    npm run test:browser:phase2
    npm run test:browser:online
    npm run test:browser:phase3
    npm run test:browser:checklist-v2
    node scripts/browser-world-alive.mjs
    npm run test:production

先设置 TEST_DATABASE_URL（或 DATABASE_URL）连接真实 PostgreSQL。浏览器脚本使用本机 Chrome 与独立临时上下文。基础和 Phase2 测试默认访问 5175，可设置 GAME_URL；生产测试访问 4173，可设置 PRODUCTION_URL。联机测试自行启动 5189 前端、随机后端端口和随机 PostgreSQL schema，结束后清理，不修改真实玩家数据。测试会注入后期条件、推进模拟时钟来覆盖完整流程。

Phase 3 验收脚本自启 5191 前端、随机后端端口和隔离 PostgreSQL schema，覆盖海盗退场、跨模式恢复、多向步态、53 张素材加载、360° 视觉与手机布局。报告和截图在 artifacts/phase3/；本阶段完整记录见 docs/PHASE3_ACCEPTANCE.md。历史阶段记录保留于 docs/IMPLEMENTATION_STATUS.md。
