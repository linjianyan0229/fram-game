# 创世界 v2.0 实现与验收记录

> 本文保留 2026-12-11 的 Phase 2 历史记录。2026-12-12 完成的 Phase 3 当前实现、素材数量与验收结果见 [PHASE3_ACCEPTANCE.md](PHASE3_ACCEPTANCE.md)。以下旧帧率和素材数量不代表当前版本。

验收日期：2026-12-11（Asia/Shanghai）。依据根目录 PHASE2_DESIGN_AND_DEVELOPMENT_PLAN.md、ASSET_MANIFEST.json 与 FIX_CHECKLIST.md。本项目版本 2.0.0。

## Milestone 2A–2G

| 阶段 | 已实现内容 | 主要证据 |
| --- | --- | --- |
| 2A | 像素采样、透明边缘距离场、圆润体积、隐藏面剔除、贪心面合并、共享几何缓存；动物、人员、建筑、果树、船只双渲染；v1→v2 存档迁移 | spriteTo3D 单测、browser-report、production-report、browser-phase2-report |
| 2B | 88 张素材注册；六种动物、四维状态、黄金产物、有机肥、抚摸/最爱水果/刷毛/牵引、冷却、亲密售价溢价 | game/simulation 单测；浏览器六种动物购买与 6/6 最爱水果黄金保证 |
| 2C | 四种果树和四阶段外观；浇水、施肥、黄金/双倍水果、全岛一键采收、NPC 收购；小猪/鹿邻树加成、小猪拱土发现 | 果园循环单测与 browser-phase2-report |
| 2D | 各岛四阶真实网格与容量；复合交付清单、四岛解锁、雪地贴图与木桥；升级光柱、岛阶彩旗，扩建保留原实体坐标 | game/progression 单测、雪岛购入浏览器验收 |
| 2E | 三职业、三品质、派驻、自动照料/采收/巡逻、体力/休息/水果恢复、熟练度；工坊十装备、三槽换装、数值与外观；动物音符互动、人员工作气泡 | 43 个 simulation 单测及浏览器牧工刷毛、园丁浇水与打造换装 |
| 2F | 三档预警/登陆/战斗/胜负状态机；卫兵近战与仇恨、盾牌、哨塔、弹弓；损毁、纪念牌、灯塔、40% 维修、残桩清理重种、沦陷/重建；装备/图鉴/大师图纸/勋章保留 | 三档概率和边界单测；浏览器真实弹弓胜利、维修、清理、重建；服务端 3/10/35 天阶段验收 |
| 2G | Fastify/SQLite/WebSocket；注册登录、云档隔离、断线本地缓存/恢复、跨窗口 revision 冲突备份；五种榜单视图；分类搜索/排序/挂单/购买/撤单/到期退货/邮件；原子事务和私有成交通知 | server/tests；三个独立浏览器账号同时购买一单，仅一人成功，无负库存和重复邮件 |

大师图纸在 Lv.6 解锁船长帽和海盗王弯刀打造；Lv.7 卖家市场税由 5% 降至 3%；Lv.8 高心情黄金产出率额外 +8%。护岛勋章胜利 +1，危险模式 +2。仓库抽屉显示图鉴、勋章和图纸，重建保留收藏及装备。

果树残桩提供免费清理后重新种植，同时保留 40% 原价恢复原树的便利选项；恢复会重置成熟、浇水、施肥与收成，不能立即恢复旧果实或重复领奖。

## 静态检查、测试与构建

- npm run typecheck：前端和服务端 TypeScript 检查。
- npm run test：最终 88/88 通过，包括围栏、经济、成长、果园、升阶、存档、体素、三档海盗、照料 AI、社交冷却、船长帽、事务/税率/身份/重复领取/时间权威。
- npm run build：生成 dist/ 生产包，并执行前后端编译检查。
- npm run verify:assets：109/109 文件的 SHA256 与长度等于原始基线；88/88 清单路径和 PNG 尺寸一致。

最终运行结果汇总见 artifacts/final-validation.json；完整命令日志在 artifacts/final-*.log。素材基线保持 docs/asset-baseline.json，未重新记录、覆盖或修改 public/assets/ 中任何文件。

## 浏览器验收

| 脚本 | 验收范围 | 报告 |
| --- | --- | --- |
| npm run test:browser | 新档经营、拖动围栏和围栏闭合、采收、商船、存档离线收益、升阶购岛、谷仓/饲料槽、旧档与素材、390 窄屏 | artifacts/browser-report.json |
| npm run test:browser:phase2 | 六动物、四果树、三职业、打造换装、自动照料、雪岛、三档海盗、真实弹弓、维修清理、图鉴、重建、双渲染、360° 旋转、390 窄屏、性能 | artifacts/browser-phase2-report.json |
| npm run test:browser:online | 独立账号/单机隔离、WS 握手与私有邮件、挂单成交撤单领款、断网刷新恢复、五榜、3/10/35 天阶段、在线重建、冲突备份、三账号并发抢购 | artifacts/browser-online-report.json |
| node scripts/browser-world-alive.mjs | 音符互动/小猪拱土的实际 WebGL 气泡、成熟果树相邻奖励、图鉴与大师图纸抽屉 | artifacts/browser-world-alive-report.json |
| npm run test:production | 实际 dist 生产包：新档和 v1 三岛旧档、四岛列表、活畜/产物准确报价、音效与静音、引导持久化、渲染切换、重置可取消、320/390/768 布局 | artifacts/production-report.json |

以上脚本会检查 Console/Page Error 与失败的素材请求。浏览器使用本机 Chrome 的独立临时上下文；联机脚本自启独立前端、随机后端端口与内存数据库，不改真实账号或 SQLite 文件。

为在合理时间内覆盖后期系统，Phase2 使用等级/材料测试夹具并推进模拟时钟，联机时间阶段使用测试服务端注入时钟；没有在生产客户端开放修改联机建岛日期的入口。真实点击仍覆盖招募、装备、交易、战斗、维修和重建等关键 UI。

性能报告同时记录 1440×900 下六动物/四果树/三人员主岛，以及 Tier 4 主岛容量 24 动物/15 果树/6 人员（四岛解锁）的实际渲染帧差，最低验收目标 55 FPS。本次常规主岛约 239.8 FPS，满容量主岛约 204.1 FPS（308 draw calls、172264 triangles）。数值为当前 Windows/Chrome 环境的短时采样，不代表所有显卡和手机的性能。

截图包括 browser-phase2.png、browser-phase2-mobile.png、browser-phase2-capacity.png、browser-phase2-collection.png、browser-online-seller.png、browser-online-buyer.png 、browser-world-alive.png 和 production 系列。

## 原 P1–P3 修复保留

| 检查项 | 实现与回归 |
| --- | --- |
| P1 商船黄色空块/徽章遮帆 | CanvasTexture 绘制行情倍率，徽章抬至桅杆以上；WebGL 标签不会覆盖 HTML 弹窗 |
| P1 码头与船体穿模 | 主岛东岸木码头、外移商船、水面船影与像素木纹 |
| P2 栅栏过暗 | 明亮蜂蜜原木材质与桩帽配色 |
| P2 建造托盘截断/收起消失 | 独立横滚列表与固定收起按钮，320/390/768 布局检查 |
| P2 收购价格歧义 | 显示单价与全部合计；生产浏览器核对实际入账 |
| P3 对比度/英文/首帧布局 | 明确禁用颜色、中文产物与容量文案、HUD 图标对齐、六种动物高频图标预载、100dvh 和 block canvas |

## 运行与部署

Node.js 24 或 26，当前实测 26.13.1。npm run dev:full 同时启动前后端；默认前端端口由 Vite 选择，后端默认 8787。当前本工作区前端在 http://127.0.0.1:5175/，生产预览在 http://127.0.0.1:4173/。

后端读取 PORT 与 JWT_SECRET；生产应设置自己的 JWT_SECRET，持久化 server/data/，反向代理 /api 到后端 HTTP、/ws 到后端 WebSocket。请从项目根目录启动后端，以保持 SQLite 相对路径一致。当前 preview 用于生产静态单机验收；联机使用开发代理或生产反向代理。

单机 localStorage: create-world-save-v2（兼容 v1），最多 30 分钟离线收益。联机 SQLite 独立保存；临时断线快照按账号/revision 缓存，版本冲突另存 :conflict: 时间戳备份并读取云端新版。

## 实现取舍与边界

后端使用 Node 内置 node:sqlite 替代方案中推荐的 better-sqlite3，保留 WAL、BEGIN IMMEDIATE 与数据库约束。当前实现是本机/单进程 SQLite，没有交付 PostgreSQL 或 Supabase 适配器。

服务端对云存档版本、收益/库存合理性、装备 UID、交易价格区间、余额、邮件、建岛时间与存活阶段进行校验和审计；交易和存活时间由服务端权威处理。经营过程仍采用客户端模拟快照，没有对全部玩家操作实施服务端逐步重放，不能视为完整防作弊架构。

文档的开发时间偏移验收通过隔离测试后端的可控时钟实现，覆盖第 3/10/35 天，而非给真实联机账号提供任意改时按钮。图鉴/勋章/大师图纸使用现有 UI 和素材，不增加美术资产。

## 子代理协作

本轮子代理负责模拟器与战斗回归、人员照料特效、动物社交/拱土、船长帽完整属性及勋章，主代理负责集成、UI、持久化、联机恢复、资产保护、浏览器验收和文档。最后一次子代理追加 16 个模拟器回归测试；父代理检查并运行全项目验收。
