# Phase 3 实现与验收记录

验收日期：2026-12-12（Asia/Shanghai）。依据根目录 PHASE3_VISUAL_OVERHAUL_AND_BUGFIX_PLAN.md 与 ASSET_MANIFEST.json。保留 v2 存档协议及兼容键，未变更像素素材、清单或素材基线。

| 阶段 | 交付实现 | 验收证据 |
| --- | --- | --- |
| 3A | 统一致命伤与 deadAt；450ms 击飞缩小淡出、烟尘；600ms 尸体清理；胜负立即清空海盗与船进度，最后击杀使用独立短暂视觉退场；恢复时统一安全撤离、45 秒保护期，不扣血不判负；WebGL AA、DPR 1–2、ACES、PCFSoft | game/simulation 单测；浏览器真实弹弓、胜败、账号登录退出及 120 秒偏移 |
| 3B | 三组 Gerstner 波浪、三段水深、双层焦散/潮汐、阳光碎光、云影、船/桩涟漪；球簇云、四海鸥与跳鱼；圆角沙岩地形、最多80簇实例草花；谷仓/工坊/哨塔/灯塔/槽/两种船真3D；实体树干、交叉叶冠、3D挂果、风摆 | 四角实景截图，场景几何及纹理检查，材质实际 uniform 递增，灯塔/火焰/树冠动画检查 |
| 3C | MultiViewSprite 相机相对 front/back/side 与左侧镜像；四帧由实际位移驱动；呼吸/进食/落地微尘；0.25格安全扫掠、斜向目标与起停缓动；人员和海盗绕建筑/果树导航；像素装备徽章与稀有度细环 | locomotion/navigation 单测；浏览器牛羊/牧工/卫兵完整0–3帧、静止帧0、正背左右选向、装备选中显示 |
| 3D | 53张Tier1全部接入；未入库Tier2不请求不存在的路径；完整清单动画包与叶冠包登记后经HMR/重新构建自动启用 | 53/53实际网络加载；无Tier2缺失请求；浏览器Console、请求及HTTP错误均为0 |

静态与构建命令全部通过：npm run typecheck、npm run test（107/107）、npm run verify:assets（168/168文件SHA256及长度，141/141 PNG路径与尺寸）、npm run build。

浏览器执行 npm run test:browser:phase3，使用本机 Google Chrome 的真实 WebGL2、独立临时上下文、内存数据库与隔离端口。测试夹具暂停自动经营 tick，在指定场景显式推进真实模拟器；联机使用实际注册、载入云档与退出UI。120秒离开通过浏览器及服务端受控时钟推进，无真实玩家档案被改动。

- 主报告：[phase3/report.json](../artifacts/phase3/report.json)。
- 桌面：[accepted-desktop.png](../artifacts/phase3/accepted-desktop.png)。
- 手机：[accepted-mobile.png](../artifacts/phase3/accepted-mobile.png)。
- 环绕：[0](../artifacts/phase3/world-angle-0.png)、[1](../artifacts/phase3/world-angle-1.png)、[2](../artifacts/phase3/world-angle-2.png)、[3](../artifacts/phase3/world-angle-3.png)。
- P0截图：[预警无单位](../artifacts/phase3/pirate-warning-no-units.png)、[退场](../artifacts/phase3/pirate-death-exit.png)、[胜利清场](../artifacts/phase3/victory-cleared.png)、[跨模式清场](../artifacts/phase3/mode-roundtrip-cleared.png)。

同时重新执行 npm run test:browser:checklist-v2，v1不降级、21产物名称、建造目录、托盘/战报响应式、东岸动物点击、商船船身/金币/倍率三点击、7/30天存活榜边界全部通过；报告在 artifacts/checklist-v2/report.json。npm run test:production 针对真实 dist 包通过新档经营、v1三岛迁移、报价/静音/持久化/设置、320/390/768布局；Console/Page/HTTP/请求错误与警告均为0。

性能为当前桌面短时采样：1440×900、Tier4主岛、六动物、四果树、三人员约155.9 FPS，P95帧间隔9.9ms；不是低配手机或满容量压力测试的保证。移动端验证390×844布局和WebGL运行，没有移动GPU性能结论。

素材边界：Tier2尚未入库的动物/园丁/海盗采用现有高清单图与呼吸/步态回退，无法凭空提供新的正背面原画。树冠使用现有树图在内存中裁取纯叶色；不写回素材。Tier2三个叶冠文件完整登记后自动改用原生叶冠。新高清模式为默认；经典体素兼容开关保留在剩余旧小物上，生命体、建筑与果树始终采用本次新管线。

子代理协作：Goodall负责复合建筑、树木、船；Lagrange负责海洋、天空、地形与抗锯齿；Kant负责多向精灵、动物人员运动与数学测试。主代理负责P0状态/持久化、海盗实体/VFX、统一导航、整合及全量浏览器验收。
