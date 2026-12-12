# 《创世界》进度 2（v2.0）全面升级设计与开发文档

> **文档定位**：本文档承接进度 1（`DESIGN_AND_IMPLEMENTATION_PLAN.md` 与 `FIX_CHECKLIST.md`）已落地的 HD-2D 海岛牧场版本，系统规划 **v2.0 的 8 大核心扩展系统**：单机/联机双模式（排行榜 + P2P 交易市场）、6 种畜牧与 Batch 2 素材体系、果园种植、海盗袭岛与防卫、2D 像素贴纸实时转 3D 立体渲染、高难度多维岛屿升阶体系、岛屿人员与装备系统，以及深度人畜互动生态。
> 本文档可直接交付给开发 Agent 分阶段实施，并兼容 `create-world-save-v1` 既有存档结构。

---

## 0. v2.0 总体玩法闭环与架构演进

### 0.1 八大系统如何联动成一个闭环
v2.0 并非 8 个孤立功能的堆砌，而是围绕**「农牧果园生态 + 人员武装防卫 + 立体 3D 视觉升级 + 联机经济社交」**构成的长期成长闭环：

```text
[畜牧(6种)] ──产有机肥──► [果园(4种果树)] ──最爱水果喂养──► [畜牧高心情/黄金产出]
     │                          │                                    │
     ▼                          ▼                                    ▼
[人员自主照料 & 玩家深度互动]  (产水果补人员体力)              [多维产物 + 稀缺资源]
     │                                                               │
     ├──► 护岛卫兵 + 装备锻造 ──► 击退 [海盗袭击] ──► 宝箱/装备图纸/护岛勋章
     │                                                               │
     └──► 满足苛刻条件 ──► [岛屿 Tier 1~4 升阶扩建 & 解锁 4 号雪松岛] ◄──┘
                                                                     │
                                            [联机模式：金币榜 / 等级榜 / 玩家交易市场]
```

### 0.2 v1 → v2 存档无损迁移规范
- Zustand 持久化升级为 `name: 'create-world-save-v2', version: 2`（迁移函数同时检测读取旧 `create-world-save-v1`）：
  - 旧 `islands` 中每座岛自动补齐 `tier: 1`、`orchardPlots: {}`、`manureDrops: []`、`damagedCells: {}`、`memorials: []`、`securityRating: 0`。
  - 旧 `animals` 自动补齐四维状态默认值：`hunger: 85`、`mood: 80`、`cleanliness: 100`、`bond: 0`、`scaredUntil: 0`。
  - 旧 `inventory` 保留 `wool` / `milk`，扩展为统一 `Record<ItemId, number>`（含新增畜牧产物、水果、黄金产物、有机肥、装备材料）。
  - 新增 `workers: WorkerState[]`、`equipmentBag: EquipmentInstance[]`、`pirateRaid: PirateRaidState`、`offlinePirateMode: 'cozy' | 'normal' | 'danger'`（默认 `'cozy'`）、`survival: IslandSurvivalState`（含 `islandFoundedAt`、`hearthHp`、`hearthMaxHp`、`bestSurvivalSeconds`、`fallsCount`）、`renderMode: 'voxel3d' | 'billboard2d'`、`playMode: 'offline' | 'online'`。

---

## 1. 单机与联机双模式（排行榜 + 交易市场）

### 1.1 双模式隔离与防作弊原则（核心设计）
- **单机模式 (`offline`)**：
  - 零网络依赖，完全使用 `localStorage` 自动存档，支持离线收益结算与自由体验全部单人玩法（含 NPC 老船长收购）。
  - **海盗机制自由三选一**：建档时或设置面板中可自由选择 **「🟢 治愈 / 🟠 普通 / 🔴 危险」** 三大难度机制（切向普通/危险时弹出风险确认提示），满足休闲种田党与硬核生存党的不同偏好。
  - 可随时在标题界面/右上角模式徽章切换至联机模式。
- **联机模式 (`online`)**：
  - **独立云端档（公平铁律）**：为了杜绝直接篡改本地 `localStorage` 污染联机榜单与市场经济，联机模式使用独立云端存档（支持「昵称 + 密码」或「快速游客令牌绑定账号」登录），单机存档**不可直接上行覆盖**联机资产。
  - **全服统一演进式海盗机制（不可手动降难）**：联机模式下海盗机制由**服务端记录的岛屿建岛存活时间**自动驱动演进——**0~7 天为治愈机制 → 满 7 天自动切入普通机制 → 满 30 天（一个月后）自动进入危险机制**，确保全服「岛屿存活时间排行榜」完全公平！
  - **断网容错**：联机模式网络短暂抖动时本地缓存操作队列并提示「重连中」，断网时可一键切回单机档继续游玩。

### 1.2 推荐联机后端技术栈（同仓库轻量化，可一键本地启动与云部署）
新增根目录 `server/` 独立 TypeScript 服务，通过根目录 `npm run dev:full` 同时启动前端（Vite）与后端（Fastify）：
- **Web & WS 框架**：`Fastify 5` + `@fastify/cors` + `@fastify/jwt` + `@fastify/websocket`
- **数据库**：开发期内置 `better-sqlite3`（零外部安装成本，开启 `WAL` 模式 + `BEGIN IMMEDIATE` 强事务），通过仓储接口 `server/src/db/` 预留 `PostgreSQL` / `Supabase` 适配器，线上可无缝切换。
- **共享协议**：根目录新建 `shared/protocol.ts`，前后端共用 API 请求/响应类型与商品 ID 枚举。

### 1.3 数据库核心表结构（SQLite / Postgres 兼容）
```sql
-- 1. 玩家账号与排行榜索引表
CREATE TABLE players (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  nickname TEXT NOT NULL,
  avatar_id TEXT NOT NULL DEFAULT 'merchant_captain',
  coins INTEGER NOT NULL DEFAULT 500,
  total_earned INTEGER NOT NULL DEFAULT 0,
  level INTEGER NOT NULL DEFAULT 1,
  xp INTEGER NOT NULL DEFAULT 0,
  islands_owned INTEGER NOT NULL DEFAULT 1,
  max_island_tier INTEGER NOT NULL DEFAULT 1,
  pirates_defeated INTEGER NOT NULL DEFAULT 0,
  island_founded_at INTEGER NOT NULL,     -- 服务端签发的当前岛屿建岛时间戳（防篡改本地时间）
  current_survival_seconds INTEGER NOT NULL DEFAULT 0,
  best_survival_seconds INTEGER NOT NULL DEFAULT 0,
  island_falls_count INTEGER NOT NULL DEFAULT 0,
  online_pirate_stage TEXT NOT NULL DEFAULT 'cozy', -- 'cozy'(<7d) | 'normal'(7~30d) | 'danger'(>=30d)
  save_blob TEXT NOT NULL,                -- 完整游戏状态 JSON 快照
  save_version INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_players_coins ON players (coins DESC, total_earned DESC);
CREATE INDEX idx_players_level ON players (level DESC, xp DESC, updated_at ASC);
CREATE INDEX idx_players_survival_best ON players (best_survival_seconds DESC, current_survival_seconds DESC);
CREATE INDEX idx_players_survival_curr ON players (current_survival_seconds DESC, pirates_defeated DESC);

-- 2. 联机交易市场挂单表（支持农牧产物、水果、黄金产物、装备）
CREATE TABLE market_listings (
  id TEXT PRIMARY KEY,
  seller_id TEXT NOT NULL REFERENCES players(id),
  seller_nickname TEXT NOT NULL,
  category TEXT NOT NULL,                 -- 'produce' | 'fruit' | 'golden' | 'equipment'
  item_id TEXT NOT NULL,
  item_payload TEXT,                      -- 装备实例 JSON（词条/强化/耐久），堆叠商品为 NULL
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price > 0),
  status TEXT NOT NULL DEFAULT 'active',  -- 'active' | 'sold' | 'cancelled' | 'expired'
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL             -- 默认挂单 24 小时，过期自动退回邮箱
);
CREATE INDEX idx_listings_active ON market_listings (status, category, item_id, unit_price ASC);

-- 3. 交易成交记录与离线邮件箱（货款/退货领取）
CREATE TABLE player_mail (
  id TEXT PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES players(id),
  kind TEXT NOT NULL,                     -- 'sale_payout' | 'listing_expired' | 'system_reward'
  title TEXT NOT NULL,
  coins INTEGER NOT NULL DEFAULT 0,
  items_json TEXT NOT NULL DEFAULT '[]',  -- 退回物品或附件
  claimed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
```

### 1.4 联机核心功能与 API 契约
| 模块 | 接口 / 通道 | 核心逻辑与风控 |
| :--- | :--- | :--- |
| **账号与存档** | `POST /api/auth/register` / `login`<br>`GET /api/save`<br>`PUT /api/save/sync` | JWT 鉴权；客户端每 30 秒及关键事件（升阶/买岛/打海盗）上行同步。服务端做**合理性校验**（如单次同步金币增幅不得超过当前岛屿理论最大产出上限 + 已确认交易额），异常请求拒绝覆盖并记录审计日志。 |
| **金币排行榜** | `GET /api/leaderboard/coins?tab=current\|total&page=1` | 支持切换「当前现金榜」「历史总收益榜」，返回 Top 50 列表（排名、昵称、Lv、岛屿数、金币数）+ 当前登录玩家自身实时排名与距离前一名差额。 |
| **等级排行榜** | `GET /api/leaderboard/level?page=1` | 按 `level DESC, xp DESC` 排序，额外展示「最高岛阶」「累计击退海盗数」作为荣誉标签。 |
| **岛屿存活时间排行榜** | `GET /api/leaderboard/survival?tab=current\|best&page=1`<br>`POST /api/island/rebuild` | 1. **服务端权威计时**：`current_survival_seconds = floor((serverNow - island_founded_at) / 1000)`，严禁信任客户端本地系统时间。<br>2. **双视角榜单**：支持切换「当前连存榜（展示正在坚持守岛的在世岛主）」与「历史最长存活榜（记录最高生存传奇）」，每行展示昵称、存活时长（如 `36天 12小时`）、当前海盗阶段徽章（🟢治愈 / 🟠普通 / 🔴危险）与击退海盗次数。<br>3. **沦陷重建接口**：若在普通/危险阶段触发岛屿沦陷，客户端上报并经服务端归档更新 `best_survival_seconds`、`island_falls_count += 1`，重置 `island_founded_at = serverNow` 开启新一轮 7 天新手治愈保护与生存挑战（保留账号等级与历史最高存活记录）。 |
| **交易市场** | `GET /api/market/listings?category=&itemId=&sort=price_asc`<br>`POST /api/market/listings`<br>`POST /api/market/listings/:id/buy`<br>`DELETE /api/market/listings/:id`<br>`GET /api/mail` / `POST /api/mail/:id/claim` | 1. **价格护栏**：挂单单价限制在 NPC 基础收购价的 `0.8x ~ 3.5x` 之间，防止小号洗钱。<br>2. **原子事务**：挂单立即锁定扣除卖家库存；购买在 `BEGIN IMMEDIATE` 事务中验证状态为 `active`、扣除买家全额金币、买家库存入账、扣除 **5% 交易税** 后将净收益写入卖家 `player_mail`。<br>3. **实时推送**：WebSocket `/ws` 广播 `listing_created` / `listing_sold` / `mail_arrived`，卖家在线时立即弹出金色铃铛提示可一键领款！ |

---

## 2. 更多畜牧种类与 Batch 2 完整像素素材体系

### 2.1 扩展后的 6 大畜牧完整数值表
在进度 1 已有 `sheep`（绵羊）与 `cow`（奶牛）基础上，新增 **4 种**梯度分明、各具联动特色的畜牧（统一保留幼年/成年双形态与黄金产物机制）：

| 物种 ID | 名称 | 解锁等级 | 购入价 | 成长耗时 | 常规产物（基础价） | 黄金产物（×2价） | 产率（幼/成） | 成年卖活畜价 | 专属最爱水果 | 特色生态联动 |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- | :---: | :---: | :---: | :--- |
| `chicken` | **走地小鸡** | **Lv.1** | 45 | 40s | `egg` 鲜鸡蛋 (14) | `golden_egg` 金鸡蛋 (28) | 12s / 9s | 85 | 苹果 | 便宜快产，前期快速起手与凑升级贡品 |
| `sheep` | **绵羊** | Lv.1 | 80 | 60s | `wool` 羊毛 (25) | `golden_wool` 金羊毛 (50) | 18s / 14s | 150 | 香橙 | 经典均衡，剪毛交互高亲密回报 |
| `cow` | **奶牛** | Lv.1 | 150 | 90s | `milk` 牛奶 (55) | `golden_milk` 醇金奶 (110) | 26s / 20s | 280 | 苹果 | 高单价主力，产有机肥效率双倍 |
| `pig` | **松露小猪** | **Lv.2** | 260 | 100s | `truffle` 黑松露 (95) | `golden_truffle` 白松露 (190) | 34s / 26s | 460 | 椰子 | 周围 3×3 内有橡树或果树时产速 **+30%** |
| `alpaca` | **云朵羊驼** | **Lv.3** | 480 | 120s | `alpaca_wool` 彩云绒 (170) | `golden_alpaca_wool` 霓虹绒 (340) | 40s / 30s | 860 | 金桃 | 心情值不易下降，联机市场高需求轻奢原料 |
| `deer` | **星光梅花鹿** | **Lv.4** | 880 | 150s | `dewdrop` 晨露结晶 (310) | `golden_dewdrop` 星辉露 (620) | 50s / 38s | 1550 | 金桃 | **森林灵气光环**：周围 3×3 内的果树生长速度 **+20%** |

### 2.2 Batch 2 像素素材清单一览（✅ 全部 13 组 63 张均已生成并切片入库，可直接调用）
全部 **13 组 63 张 Batch 2 像素素材**均已完成去背、智能缝隙切片、底部/居中对齐与人工视觉复检（详见总览图 `docs/ASSET_PREVIEW_BATCH2.png` 与机器可读清单 `ASSET_MANIFEST.json`，全库累计 **88 张**可用像素 PNG + 21 张原图备份，已通过 `npm run verify:assets` 109/109 文件全量校验），开发 Agent **无需再生成任何素材，直接按以下路径接入代码即可**：

| 批次编号 | 原始图备份 (`public/assets/raw/`) | 切片输出目标 (`public/assets/...`) | 数量 | 说明 |
| :---: | :--- | :--- | :---: | :--- |
| **B2-01** | `sprite_chicken_sheet.jpg` | `sprites/animals/chicken_{baby_idle,baby_walk,adult_idle,adult_eat}.png` | 4 | 走地小鸡幼/成 4 态（`256×256` 底部对齐） |
| **B2-02** | `sprite_pig_sheet.jpg` | `sprites/animals/pig_{baby_idle,baby_walk,adult_idle,adult_eat}.png` | 4 | 松露小猪幼/成 4 态（`256×256` 底部对齐） |
| **B2-03** | `sprite_alpaca_sheet.jpg` | `sprites/animals/alpaca_{baby_idle,baby_walk,adult_idle,adult_eat}.png` | 4 | 云朵羊驼幼/成 4 态（`256×256` 底部对齐） |
| **B2-04** | `sprite_deer_sheet.jpg` | `sprites/animals/deer_{baby_idle,baby_walk,adult_idle,adult_eat}.png` | 4 | 星光梅花鹿幼/成 4 态（`256×256` 底部对齐） |
| **B2-05** | `sprite_orchard_trees.jpg` | `sprites/orchard/tree_{apple,orange,coconut,peach}_fruiting.png` | 4 | 4 种挂果果树（`384×384` 底部对齐） |
| **B2-06** | `sprite_orchard_stages.jpg` | `sprites/orchard/orchard_{sapling,growing,blooming}.png`<br>`sprites/props/smithy_forge.png` | 4 | 果树 3 阶成长态 + Lv.2 海岛铁匠工坊（底部对齐） |
| **B2-07** | `sprite_pirates_sheet.jpg` | `sprites/pirates/{pirate_ship,pirate_raider,pirate_boss,watchtower}.png` | 4 | 黑帆海盗船(`512×512`)、喽啰、头目、椰子炮哨塔 |
| **B2-08** | `sprite_workers_sheet.jpg` | `sprites/workers/{rancher,gardener,guard}_{idle,action}.png` | 6 | 牧工/园丁/卫兵 待机与作业/战斗双动作（同比例 `256×256`） |
| **B2-09** | `icons_produce_fruits.jpg` | `icons/icon_{egg,truffle,alpaca_wool,dewdrop,apple,orange,coconut,peach}.png` | 8 | 4 种新畜牧产物 + 4 种水果 UI 图标（`128×128` 居中） |
| **B2-10** | `icons_equipment_misc.jpg` | `icons/icon_{crook,watercan,sword,shield,hat,chest,fertilizer,brush}.png` | 8 | 装备、海盗宝箱、有机肥、刷毛刷 UI 图标（`128×128` 居中） |
| **B2-11** | `tile_snow_ice.jpg` | `textures/tile_snow.png` | 1 | 4 号雪松冰原岛无缝雪地贴图（`512×512`） |
| **B2-12** | `sprite_raid_damage_sheet.jpg` | `sprites/pirates/ruin_damaged.png` (`256×256`)<br>`sprites/pirates/tree_stump_damaged.png` (`256×256`)<br>`sprites/pirates/memorial_marker.png` (`256×256`)<br>`sprites/props/island_hearth.png` (`384×384`) | 4 | 损毁木建筑废墟、焦黑果树残桩、阵亡纪念木牌、主岛「岛心灯塔」（底部对齐） |
| **B2-13** | `icons_survival_modes.jpg` | `icons/icon_mode_{cozy,normal,danger}.png`<br>`icons/icon_{hourglass,repair_hammer,warning_bell,fire_damage,skull_cross}.png` | 8 | 治愈/普通/危险三档徽章、存活沙漏、修复木锤、警报铜钟、建筑起火、海盗战损图标（`128×128` 居中） |

---

## 3. 果园机制（Orchard System）

### 3.1 四大果树数值表
| 果树 ID | 名称 | 解锁等级 | 树苗价 | 成长至结果总时长 | 挂果循环周期 | 果实（基础收购价） | 适种岛屿生态加成 | 特殊用途 |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- | :--- | :--- |
| `apple_tree` | **红苹果树** | Lv.2 | 120 | 75s | 35s（每次 2 颗） | `apple` 红苹果 (24) | 青草岛 / 繁花岛 +15% | 奶牛/小鸡最爱水果；Tier 3 升阶贡品 |
| `orange_tree` | **甜香橙树** | Lv.2 | 180 | 90s | 40s（每次 2 颗） | `orange` 甜香橙 (36) | 繁花副岛 **+25%** | 绵羊最爱水果；给岛屿人员食用恢复 +45 体力 |
| `coconut_tree` | **金椰果树** | Lv.3 | 320 | 120s | 48s（每次 2 颗） | `coconut` 冰椰子 (62) | 椰风热岛 **+30%** | 小猪最爱水果；椰子哨塔弹药增伤彩蛋 |
| `golden_peach_tree` | **黄金桃树** | Lv.4 | 650 | 180s | 65s（每次 1~2 颗） | `peach` 黄金仙桃 (145) | 全岛通用，梅花鹿光环 +20% | 羊驼/梅花鹿最爱水果；Tier 4 升阶必备 & 市场硬通货 |

### 3.2 果园核心循环机制
1. **四阶段可视化成长**：
   - `seedling (0~30%)` → `growing (30~70%)` → `blooming (70~100%)` → `fruiting（满树挂果，头顶浮现水果气泡，上限暂存 4 颗）`。
   - 采摘后树体不消失，自动回到 `blooming` 阶段继续循环挂果，成为稳定的中后期收益支柱。
2. **浇水与有机肥联动（打通畜牧→果园循环）**：
   - **浇水 (`wateredUntil`)**：玩家点击果树或由「果园园丁」自动浇水，赋予 60 秒湿润状态（树下泥土变深 + 蓝色水滴特效），生长与结果速度 **+50%**。
   - **有机肥 (`fertilized`)**：牧场牛羊每隔 90 秒在草地留下可收集的「牧场有机肥 (`fertilizer`)」（清洁动物也可获得），对果树施肥后，下一次挂果必触发 **双倍产量 + 20% 概率产出「黄金水果（售价 ×2）」**！

---

## 4. 海盗机制（三档难度 + 联机时间演进 + 岛屿存活判定）

### 4.1 三大海盗难度机制对比（治愈 / 普通 / 危险）
为了同时满足休闲经营与硬核守岛体验，游戏定义 **三大海盗机制**，区别在于**建筑破坏、动物/人员伤亡与岛心灯塔受损规则**：

| 机制档位 | 标识 | 建筑与果树破坏规则 | 畜牧与人员杀害规则 | 岛心灯塔（存活核心） | 买路钱免战 | 击退奖励倍率 |
| :--- | :---: | :--- | :--- | :--- | :---: | :---: |
| **治愈 (`cozy`)** | 🟢 | **0% 绝不破坏**任何建筑、栅栏与果树 | **0% 绝不杀害**任何动物与人员（失利仅令动物受惊 20s 暂停产出） | 无敌免疫伤害，永不沦陷 | 支持（现金 5%，封顶 300） | `×1.0` |
| **普通 (`normal`)** | 🟠 | **概率触发破坏**：海盗突破防线/失利时，**35% 概率**将 1~2 格非核心建筑/木栅栏变成「冒烟废墟 (`ruin_damaged`)」或砍毁 1 棵果树为「残桩 (`tree_stump_damaged`)」（建筑废墟可花 **40% 原价一键修复**，果树残桩需清理重种） | **概率触发杀害**：防线失守且未及时击退时，**25% 概率**导致 1 只未受卫兵保护的动物阵亡（原地留下治愈风「纪念小木牌 `memorial_marker`」）；卫兵 HP 归零有 **30% 概率阵亡**（其余重伤昏迷休息，**阵亡卫兵装备自动退回仓库绝不蒸发**） | 海盗靠近主岛「岛心灯塔」时有 **40% 概率**发动攻击（每次扣 `15~25` HP，可随时用金币维修） | 支持（现金 10%，封顶 800，冷却 15 分钟） | **`×1.35`**（装备掉落率 +15%） |
| **危险 (`danger`)** | 🔴 | **100% 必然触发破坏**：海盗只要抵达目标或袭岛失利，**100% 摧毁/损毁** `2~4` 格建筑、木栅栏或果树（每波额外刷出 1 名「海盗纵火头目」专拆建筑与果树） | **100% 必然触发杀害**：一旦防线失守/袭岛失利，**100% 杀害** `1~3` 只畜牧（优先攻击围栏外或无人看守的动物，留下纪念木牌）；HP 归零的护岛卫兵 **100% 阵亡**（装备仍安全退回仓库） | 海盗 **100% 强攻岛心灯塔**（头目伤害翻倍），必须依靠满配卫兵 + 哨塔阵主动守卫！ | **不可买路免战**，只能血战到底！ | **`×1.8`**（必掉装备或稀有蓝图 + 2倍勋章） |

### 4.2 单机与联机的机制生效规则
- **单机模式 (`offline`)**：
  - 玩家在**新建海岛时**即可选择 `治愈 / 普通 / 危险`，且后续随时可在右上角「设置面板」自由切换（从治愈切往普通/危险时弹出醒目二次确认说明）。
- **联机模式 (`online`) — 全服统一时间演进机制（禁止手动降难）**：
  - 严格按服务端权威记录的建岛存活天数 `survivalDays = floor((serverNow - islandFoundedAt) / 86_400_000)` 自动切换阶段，并在顶部 HUD 展示当前阶段徽章与下一阶段倒计时：
    1. **第 0 ~ 7 天（`survivalDays < 7`）**：🟢 **治愈机制 (`cozy`)** — 7 天和平发育保护期，安心建牧场、铺果园、招卫兵、攒铁匠装备。
    2. **第 7 ~ 30 天（`7 ≤ survivalDays < 30`）**：🟠 **普通机制 (`normal`)** — 满 7 天全岛弹出号角公告进入普通海盗阶段，开始面临概率破坏与伤亡考验。
    3. **满 30 天及以上（`survivalDays ≥ 30`，一个月后）**：🔴 **危险机制 (`danger`)** — 满月后进入终极高危海域，海盗 **100% 破坏与杀害**，考验长期经营布局、多哨塔防线、紫装卫兵与联机交易市场补给！
- **通用保护规则**：Lv.1 期间绝不触发海盗袭击；玩家离线/关闭页面期间绝不触发海盗袭击；每次袭击结束后享有固定安全冷却（治愈 `6~8` 分钟、普通 `5~7` 分钟、危险 `4~6` 分钟）。

### 4.3 岛心灯塔与「岛屿沦陷 / 存活计时」判定规则
为支撑联机 **「⏳ 岛屿存活时间排行榜」** 与单机高危挑战，主岛北岸默认矗立一座 **「岛心守护灯塔 (`island_hearth`)」**（初始 `maxHp = 200`，随主岛升阶 `Tier 1~4` 提升至 `200 / 350 / 550 / 800`，点击可花费 `1 金币 / 2 HP` 修复）：
- **存活计时 (`currentSurvivalSeconds`)**：从建岛起持续累计（联机由服务端时间戳权威计算，单机记录本地计时）。
- **触发「☠️ 岛屿沦陷」条件**（仅在 `normal` 或 `danger` 机制下可能发生）：
  1. 主岛「岛心灯塔」耐久度降至 `0`；**或**
  2. 玩家遭遇连番洗劫后，全部岛屿**无存活畜牧、无结果果树、仓库价值 + 现金总额 `< 45` 金币**（已无法买回最便宜的走地小鸡恢复生产）。
- **沦陷结算与重生**：
  - 弹出沉重但充满仪式感的「海岛生存战报」：展示本轮存活天数、经历阶段、累计击退海盗数，并把本次成绩写入 `bestSurvivalSeconds` 刷新排行榜纪录。
  - 点击「扬帆重建」：保留玩家账号等级、已解锁图鉴、历史最长存活纪录与仓库装备蓝图，重置一座全新主岛并开启新一轮存活挑战（联机模式重新获得 7 天治愈保护期）。

### 4.4 海盗袭击完整状态机 (`PirateRaidState`)
```ts
export type PirateDifficultyMode = 'cozy' | 'normal' | 'danger';
export type RaidPhase = 'peace' | 'warning' | 'raiding' | 'victory' | 'defeated';

export interface PirateUnit {
  id: string;
  kind: 'raider' | 'boss';
  islandId: IslandId;
  x: number; z: number;
  hp: number; maxHp: number;
  attack: number;
  targetType: 'hearth' | 'structure' | 'orchard' | 'animal' | 'guard';
  stolenValue: number;
  stunUntil: number;
}

export interface IslandSurvivalState {
  islandFoundedAt: number;
  hearthHp: number;
  hearthMaxHp: number;
  currentSurvivalSeconds: number;
  bestSurvivalSeconds: number;
  fallsCount: number;
  fallen: boolean;
}

export interface PirateRaidState {
  phase: RaidPhase;
  effectiveMode: PirateDifficultyMode; // 单机取自设置，联机按 7天/30天 自动计算
  targetIslandId: IslandId | null;
  warningEndsAt: number;       // 30 秒预警倒计时
  raidEndsAt: number;          // 登岛持续最长 45 秒
  nextEligibleAt: number;      // 冷却时间戳
  shipProgress: number;        // 0→1 驶近岸边动画进度
  pirates: PirateUnit[];
  difficultyTier: number;      // 1~4 随玩家等级、岛屿阶数与危险档位递增
  lastRaidReport?: {
    outcome: 'victory' | 'defeated';
    coinsDelta: number;
    destroyedStructures: number;
    killedAnimals: number;
    killedWorkers: number;
    hearthDamage: number;
  };
}
```

### 4.5 袭击流程与攻防结算数值
| 阶段 | 持续/条件 | 画面与交互表现 |
| :--- | :--- | :--- |
| **1. 预警 (`warning`)** | 30 秒 | 目标岛屿外海出现黑帆海盗船 (`pirate_ship`) 缓缓驶近，海面卷起红警示光环；顶部弹出预警条，醒目标注当前海盗机制徽章（🟢治愈 / 🟠普通 / 🔴危险）+ 30s 倒计时 + 快捷按钮「切到目标岛」「集结卫兵」（非危险模式额外显示「付买路钱免战」）。 |
| **2. 登岛 (`raiding`)** | 最长 45 秒 | 依难度与档位刷出 `2~5` 名海盗喽啰（`HP 60~140`）+（难度 ≥3 或危险模式必出）1 名海盗头目（`HP 240~360`）。在普通/危险模式下，若无卫兵拦截，海盗会直接挥棒破坏沿途建筑/果树、攻击动物与冲击岛心灯塔。 |
| **3. 防守与反击** | 实时结算 | • **护岛卫兵**：自动锁定最近海盗近战拦截并强行拉住仇恨保护身后建筑与牛羊（每秒攻击 1 次，伤害 = `卫兵基础攻击 + 武器攻击`，防御减免来袭伤害）。<br>• **海岛木哨塔 (`watchtower`，Lv.2 建筑，350 金币)**：覆盖 5×5 范围，每 `1.8s` 抛射 1 发椰子炮弹造成 `22` 伤害并附带 `0.6s` 减速。<br>• **玩家点击弹弓**：左键点击海盗立即造成 `15 + level * 4` 伤害 + 击退 + 星星受击闪白（冷却 0.35s）。 |
| **4. 胜利 (`victory`)** | 全部海盗 HP≤0 | 海盗船冒烟撤离，弹出「海盗战利品宝箱」与战报：基础奖励 `150 × 难度` 金币 + `40 × 难度` XP 再乘以当前档位奖励倍率（治愈 `×1.0` / 普通 `×1.35` / 危险 `×1.8`），掉落装备/蓝图，`piratesDefeated += 1`。 |
| **5. 失利 (`defeated`)** | 倒计时结束仍有海盗存活 | 弹出「海盗袭岛战报」并按 4.1 节档位规则结算：<br>• **治愈**：扣现金 ≤12%（封顶 `400×难度`）+ 少量库存 + 动物受惊 20s，0 破坏 0 杀害。<br>• **普通**：扣现金与库存 + **35% 概率**破坏建筑/果树 + **25% 概率**杀害 1 只动物 + **40% 概率**重创灯塔。<br>• **危险**：扣现金与库存 + **100% 破坏** `2~4` 格建筑/果树 + **100% 杀害** `1~3` 只动物 + 卫兵阵亡（装备退库）+ **100% 猛攻灯塔**，并立即检测是否触发「岛屿沦陷」。 |

---

## 5. 2D 贴纸转渲染 3D 管线（`spriteTo3D.ts`）

> **核心目标**：无需美术师手工重做几十个 `.glb` 模型，直接把**现有 25 张 + Batch 2 全部 2D 像素 PNG 贴纸**在前端运行时一键转化为**真正具有 3D 厚度、圆润侧面轮廓、实时光照与真实立体阴影的 3D 像素体素模型**，旋转 360° 镜头毫无薄纸片穿帮感！

### 5.1 核心算法设计 (`src/engine/spriteTo3D.ts`)

```text
2D 透明 PNG (256x256)
   │
   ▼ Step 1: 像素网格量化采样 (downscale → 32×32 或 48×48 逻辑像素格，中心点 Nearest 采样)
   │
   ▼ Step 2: 2D 轮廓欧氏距离场计算 (EDT: 每个不透明格到最近透明边界的格距 dist[y][x])
   │
   ▼ Step 3: 分模式计算 Z 轴对称厚度层 (halfDepth[y][x])
   │   • 'flat-extrude'（栅栏/图标/牌子）: 均匀厚度 depth = 2 层
   │   • 'sculpt-rounded'（动物/人员/果树/商船）: 圆润鼓起 halfDepth = clamp(1 + floor(dist * 0.85), 1, maxHalfDepth)
   │     → 绵羊/奶牛躯干圆滚滚鼓起 6~8 层体素，而四肢/耳朵/尾巴自然薄至 2 层！
   │     → 侧面体素色继承正面像素原色，并对边缘深一档轻微 AO 压暗（×0.92），层次极强！
   │
   ▼ Step 4: 3D 隐藏面剔除 + 贪心面合并 (Hidden-Face Culling & Greedy Meshing)
   │   • 只为「邻格为空」的 6 个方向（±X, ±Y, ±Z）生成 Quad 面片
   │   • 同平面同色连续体素合并为大矩形，单只动物最终仅约 300~900 个三角形，1 次 DrawCall！
   │   • 写入 BufferGeometry (position / normal / vertexColors)，底部居中对齐 y = 0
   │
   ▼ Step 5: 全局 LRU 几何体缓存 (Map<cacheKey, THREE.BufferGeometry>)
       • 同物种所有动物共享同一份 Geometry
       • 动画帧 (idle / walk / eat) 预编译为 3 份共享 Geometry，切换动画直接换 geometry 引用！
```

### 5.2 不同对象的 3D 化模式映射
| 资产类别 | 采样逻辑分辨率 | 立体化模式 | 最大厚度 (`maxDepth`) | 旋转朝向行为 |
| :--- | :---: | :--- | :---: | :--- |
| 6 种畜牧（幼/成） | `36×36` | `sculpt-rounded` | 7~9 体素 | **不再强制面向镜头 Billboard！** 改用真实 3D 朝向 `rotation.y = Math.atan2(-vz, vx)`（沿实际行走方向自然转身，配轻微步态左右摇摆 + 真实 `castShadow` 投影！） |
| 岛屿人员 & 海盗 | `32×32` | `sculpt-rounded` | 6 体素 | 真实 3D 朝向随移动方向转向，攻击/挥工具时叠加前倾挥臂摆动 |
| 商船 & 海盗船 | `56×56` | `sculpt-rounded` | 12 体素 | 固定停泊航向 + 波浪俯仰 (`rotation.x/z`)，船身立体饱满 |
| 果树 / 橡树 / 椰子树 / 灌木 / 礁石 | `40×40` | `sculpt-rounded` | 10~14 体素 | 圆润立体树冠，微风轻摆 Shader/顶点倾斜 |
| 谷仓 / 饲料槽 / 哨塔 | `44×44` | `sculpt-rounded`（建筑屋顶饱满） | 12 体素 | 3D 实景建筑，旋转镜头四面都有厚实木纹色彩 |
| 浮空收获气泡图标 | 保持 2D Billboard | 平面 Sprite | — | UI 气泡始终面向玩家便于点击辨认 |

### 5.3 性能与兼容性兜底
- **异步不卡帧**：单张图片体素化在 `1~3ms` 内完成；采用 `requestIdleCallback` / Web Worker 分批预编译，并优先渲染已就绪帧，未完成帧短暂回退 2D `PixelSprite` 无缝过渡。
- **双渲染模式开关**：右上角设置面板提供 **「立体 3D 体素（默认）」 / 「经典 2.5D 纸片（省电）」** 实时热切换（`state.renderMode`），任何核显/老旧手机也能流畅 60 FPS。

---

## 6. 增加岛屿升级的条件难度（单岛升阶 + 高门槛扩岛）

### 6.1 单座岛屿升阶体系（每座岛独立 `Tier 1 → Tier 4`）
每座已拥有的岛屿均可在「海图/岛屿管理」中升阶，升阶不仅提升产能与人口上限，还会**真实扩大岛屿可建造网格面积**（平滑向外生长一圈草地！）：

| 岛屿阶数 | 称号 | 网格扩张（原 8×8 岛 / 原 10×10 岛） | 动物上限 | 果树上限 | 人员编制上限 | 升阶硬性条件（以青草主岛为基准，高阶副岛按系数 ×1.4~2.0 递增） |
| :---: | :--- | :---: | :---: | :---: | :---: | :--- |
| **Tier 1** | 荒野初岛 | `8×8` / `10×10` | 10 / 14 | 4 / 6 | 1 人 | 初始解锁 |
| **Tier 2** | 温馨农庄 | `9×9` / `11×11` | 14 / 18 | 7 / 9 | 2 人 | 玩家 `Lv.2` + **800 金币** + 交付 `15 羊毛 + 10 牛奶 + 12 鸡蛋` + 建成 1 处闭合围栏 |
| **Tier 3** | 繁荣庄园 | `10×10` / `12×12` | 18 / 24 | 10 / 14 | 4 人 | 玩家 `Lv.3` + **2,800 金币** + 交付 `18 苹果 + 12 香橙 + 10 黑松露` + 雇佣 ≥2 名人员 + 累计击退 **2 次海盗** |
| **Tier 4** | 创世圣岛 | `12×12` / `14×14` | 24 / 30 | 15 / 20 | 6 人 | 玩家 `Lv.5` + **9,000 金币** + 交付 `20 彩云绒 + 12 黄金仙桃 + 8 晨露结晶 + 5 份任意黄金产物` + 建造谷仓与哨塔 + 累计击退 **6 次海盗** |

> **升阶视觉反馈**：升阶完成时全岛升起金色光柱、新扩出的一圈草地与木栅栏边界弹性展开，并在岛屿码头升起更高阶的彩色旗帜！

### 6.2 购入新岛的多维复合条件（新增 4 号岛「雪松冰原岛」）
不再单靠「等级 + 金币」一键买岛，玩家必须证明自己的综合经营与防卫实力（UI 用清晰的勾选清单 `✅ / ⬜` 展示每一项进度）：

| 岛屿 ID | 名称 | 世界坐标中心 | 购岛复合解锁条件 | 专属生态 Buff |
| :--- | :--- | :---: | :--- | :--- |
| `island_meadow` | 青草初始岛 | `[0, 0, 0]` | 初始拥有 | 东侧商船码头 |
| `island_flower` | **繁花副岛** | `[-13.5, 0, -3.5]` | ① `Lv.2` ② **1,200 金币** ③ 青草主岛达 **Tier 2** ④ 累计售出 ≥25 份产物 | 香橙树 +25% 产速；动物心情自然回复 +30% |
| `island_tropical` | **椰风热岛** | `[5.0, 0, -15.5]` | ① `Lv.3` ② **4,500 金币** ③ 繁花副岛达 **Tier 2** ④ 交付 `15 苹果 + 15 香橙` ⑤ 击退 **2 次海盗** | 全岛畜牧产速 +15%；金椰树 +30% 产速 |
| `island_snow` *(新增)* | **雪松冰原岛** | `[17.5, 0, -5.0]` | ① `Lv.5` ② **12,000 金币** ③ 椰风热岛达 **Tier 3** ④ 交付 `15 彩云绒 + 10 金桃 + 5 黄金产物` ⑤ 击退 **5 次海盗** | `tile_snow.png` 极光雪地生态；羊驼/梅花鹿产出 **+30%**、海盗宝箱掉落率翻倍 |

### 6.3 扩展后的玩家等级曲线（Lv.1 → Lv.8）
配合新系统拉长成长体验：
`LEVEL_XP = [0, 120, 380, 900, 1900, 3600, 6200, 10000]`（对应 Lv.1 ~ Lv.8，Lv.6~Lv.8 分别解锁大师级装备图纸、联机交易税减免至 3%、全岛黄金产出概率 +8%）。

---

## 7. 岛屿人员与装备机制（Workers & Equipment）

### 7.1 三大岛屿职业人员
在「岛屿人员面板」（底部 Dock 新增「人员」入口或整合在管理栏）招募并派驻到任意已解锁岛屿：

| 职业 ID | 名称 | 解锁等级 | 招募费用 | 日常自动行为 AI | 基础属性（效率/攻击/防御/体力） |
| :--- | :--- | :---: | :---: | :--- | :---: |
| `rancher` | **牧场牧工** | Lv.2 | 280 金币 | 巡逻本岛畜牧：自动收取成熟产物入库、清理牧场有机肥、帮脏掉的动物刷毛、给饥饿/受惊动物喂食与安抚 | 效率 `1.0` / 攻 `6` / 防 `6` / 体力 `100` |
| `gardener` | **果园园丁** | Lv.2 | 300 金币 | 巡逻本岛果园：自动给未湿润果树浇水、优先把仓库有机肥施给高阶果树、自动采摘成熟水果入库 | 效率 `1.0` / 攻 `5` / 防 `5` / 体力 `100` |
| `guard` | **护岛卫兵** | Lv.2 | 360 金币 | 平时在海岸巡逻（降低本岛海盗掠夺比例 20%）；海盗登岛时第一时间迎战吸引仇恨并击杀海盗 | 效率 `1.0` / 攻 `16` / 防 `14` / 体力 `120` |

- **人员品质与成长**：招募刷新池提供 `普通 (×1.0)`、`精良 (×1.25，价格×1.6)`、`大师 (×1.5，Lv.4解锁，价格×2.8)` 三档；人员每完成 20 次照料/采摘或击退海盗可获得个人熟练度升级（Lv.1 → Lv.5，每级全属性 +10%）。
- **体力与休息机制**：每次干活/战斗消耗 `3~6` 体力；体力降至 `15` 以下时人员头顶冒「💤」气泡，自动走向谷仓/码头长椅休息回复（每秒 +5），或玩家直接点击人员**投喂 1 颗甜香橙/苹果**瞬间回复 `+45` 体力并附加 60 秒「干劲满满（移速/效率 +30%）」！

### 7.2 装备系统与工坊打造
每名岛屿人员拥有 **3 个装备槽位**：`weapon`（工具/武器）、`hat`（帽饰）、`accessory`（盾牌/护符）。装备来源：① 岛上建造 **「海岛铁匠工坊 (`smithy`，Lv.2，260 金币)」** 消费金币+产物/材料打造；② 击退海盗开启宝箱掉落稀有装备；③ **联机交易市场**与其他玩家买卖！

| 装备 ID | 名称 | 槽位 | 品质 | 适用职业 | 属性与特效 | 获取途径 |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| `oak_crook` | 橡木牧羊杖 | 工具/武器 | 白 | 牧工 | 照料/收获速度 `+25%` | 工坊打造 (120 金 + 5 羊毛) |
| `golden_shears` | 黄金牧剪 | 工具/武器 | 蓝 | 牧工 | 照料速度 `+40%`；收产 **+15% 概率触发双倍** | 工坊打造 (550 金 + 3 金羊毛) / 市场 |
| `copper_can` | 铜制洒水壶 | 工具/武器 | 绿 | 园丁 | 浇水持续时间 `+50%`，移速 `+15%` | 工坊打造 (220 金 + 8 苹果) |
| `spirit_can` | 灵露浇花壶 | 工具/武器 | 紫 | 园丁 | 浇水加速升至 `+75%`；采果 **+15% 出黄金水果** | Lv.4 工坊 / 海盗头目宝箱 |
| `iron_sword` | 精铁长剑 | 工具/武器 | 绿 | 卫兵 | 攻击 `+18`，暴击率 `+10%` | 工坊打造 (260 金 + 10 牛奶) |
| `pirate_cutlass` | 海盗王弯刀 | 工具/武器 | 紫 | 卫兵 | 攻击 `+42`，击退敌人额外掉 `+25%` 金币 | 海盗宝箱稀有掉落 / 联机市场 |
| `straw_hat` | 遮阳草帽 | 帽饰 | 白 | 通用 | 体力消耗 `-20%`，移速 `+10%` | 工坊打造 (90 金 + 4 羊毛) |
| `captain_hat` | 航海船长帽 | 帽饰 | 蓝 | 通用 | 全属性 `+15%`，人员经验获取 `+30%` | 海盗宝箱 / 市场 |
| `oak_shield` | 橡木圆盾 | 护具/饰品 | 绿 | 卫兵 | 防御 `+16`，海盗仇恨范围翻倍 | 工坊打造 (200 金 + 6 鸡蛋) |
| `clover_charm` | 幸运四叶护符 | 护具/饰品 | 蓝 | 通用 | 人员照料畜牧时亲密度 `+50%`、黄金产出概率 `+8%` | 工坊打造 (420 金 + 5 晨露) |

---

## 8. 更丰富的人员与畜牧交互机制

### 8.1 畜牧四维状态与正向激励设计
为了兼顾深度与治愈体验，四维状态**不引入动物饿死/病死惩罚**，而是用**「高状态给丰厚黄金溢价与双倍惊喜」**驱动互动：

| 状态维度 | 范围 | 变化规律 | 提升方式 | 高/低状态效果 |
| :--- | :---: | :--- | :--- | :--- |
| **饱食度 (`hunger`)** | `0~100` | 每分钟缓降 `6` 点；草地吃草自动回 `+10`，饲料槽附近维持 `≥70` | 投喂干草/水果、牧工自动喂食 | `<30` 产速 `-20%`；`≥80` 成长速度 `+20%` |
| **心情值 (`mood`)** | `0~100` | 围栏内/晴天缓升；脏污或受海盗惊吓时下降 | 玩家抚摸、喂最爱水果、刷毛、同伴靠近互动 | **`≥80` 触发「开心光环」：产速 `+20%` + `15%` 概率产出黄金产物！** |
| **清洁度 (`cleanliness`)** | `0~100` | 每 2 分钟缓降 `12` 点并可能掉落 1 份「有机肥」 | 玩家/牧工使用「刷毛清洁」立即回满 | `<35` 动物头顶冒小泥点泡、心情缓降；清洁后立即奖 `+1 有机肥 +8 亲密` |
| **亲密度 (`bond`)** | `0~500` (Lv.0~5) | 永不倒退 | 抚摸(`+8`)、清洁(`+10`)、喂最爱水果(`+25`)、击退海盗护佑(`+15`) | 每升 1 级亲密，该动物产物与活畜售价永久 `+5%`（满级 Lv.5 共 **`+25%`** 且头顶亮起小金冠！） |

### 8.2 玩家主动交互动作（整合进 `EntityInspector` + 快捷工具）
点击任意动物后，`EntityInspector` 底部呈现清爽的 4 项互动按钮（带冷却微进度条防止无脑连点刷爆）：
1. **抚摸 (`pet`，冷却 15s)**：动物原地开心弹跳 + 冒粉色爱心粒子 + 治愈叫声，心情 `+18`、亲密 `+8`、立即解除「海盗受惊」状态。
2. **投喂水果 (`feedFruit`)**：展开玩家仓库中已有水果（**高亮标注该物种的「最爱水果 ⭐」**），投喂普通水果回满饱食 +15 心情；投喂**最爱水果**额外触发 **「美味大满足」：亲密 `+25` 且下一次产出 100% 为「黄金品质产物」**！
3. **刷毛清洁 (`groom`)**：播放白色泡泡粒子，清洁度回 `100`、额外收获 1 份 `fertilizer`（有机肥，直接拿去肥果园！）、亲密 `+10`。
4. **吹哨牵引 (`herd` / 赶入围栏)**：点击后点击本岛任意合法空地（例如刚刚围好的木栅栏内部！），动物头顶冒「！」开心小跑过去并更新 `inEnclosure` 归属——完美解决进度 1 中“先买牛羊再建围栏不好把动物赶进去”的痛点！

### 8.3 人员 × 畜牧 × 果园的自主世界生态演出（World-Alive）
让玩家就算什么都不点，看着海岛运转也充满治愈生机：
- **牧工主动照料**：牧工检测到岛上有 `cleanliness < 50`、`hunger < 50`、`scaredUntil > now` 或 `readyProduceCount > 0` 的动物，自动寻路跑至动物身旁，播放 `action` 动画 + 对应 3D 冒泡特效（刷毛泡泡 / 喂草图标 / 爱心安抚 / 收获星星），完成后动物原地开心转圈跳跃。
- **果农主动巡园**：果农按优先级巡逻「成熟待采 → 缺水 → 可施肥」的果树，跑至树旁播放浇水蓝色水滴粒子或摇树落果粒子。
- **跨实体趣味小彩蛋**：
  - 2 只动物距离 `< 1.2` 且都在闲逛时，有 20% 概率停下对视冒出「♪」音符，各自心情 `+3`。
  - 松露小猪在果树旁拱土时偶尔多刨出 1 颗成熟掉落果或有机肥。
  - 护岛卫兵日常巡逻经过围栏/果园时，若海面风平浪静会冒出「🛡️ 海域平安」微笑气泡；一旦海盗预警拉响，全岛卫兵立刻冒出「⚔️」集结奔向码头海岸！

---

## 9. v2.0 扩展数据模型与 UI 布局规范

### 9.1 新增核心类型概要（扩展 `src/types/game.ts` & `shared/protocol.ts`）
```ts
export type PlayMode = 'offline' | 'online';
export type RenderMode = 'voxel3d' | 'billboard2d';
export type IslandId = 'island_meadow' | 'island_flower' | 'island_tropical' | 'island_snow';
export type Species = 'chicken' | 'sheep' | 'cow' | 'pig' | 'alpaca' | 'deer';
export type FruitType = 'apple' | 'orange' | 'coconut' | 'peach';
export type OrchardTreeType = 'apple_tree' | 'orange_tree' | 'coconut_tree' | 'golden_peach_tree';
export type WorkerRole = 'rancher' | 'gardener' | 'guard';
export type EquipSlot = 'weapon' | 'hat' | 'accessory';
export type EquipRarity = 'common' | 'uncommon' | 'rare' | 'epic';

export interface OrchardPlotState {
  key: string;                 // "gx,gz"
  treeType: OrchardTreeType;
  plantedAt: number;
  growthSeconds: number;
  stage: 'seedling' | 'growing' | 'blooming' | 'fruiting';
  readyFruits: number;         // 0 ~ 4
  wateredUntil: number;
  fertilized: boolean;
}

export interface EquipmentInstance {
  uid: string;
  templateId: string;
  slot: EquipSlot;
  rarity: EquipRarity;
  equippedByWorkerId: string | null;
}

export interface WorkerState {
  id: string;
  name: string;
  role: WorkerRole;
  rarity: 'common' | 'rare' | 'master';
  level: number;
  exp: number;
  islandId: IslandId;
  x: number; z: number;
  stamina: number; maxStamina: number;
  state: 'idle' | 'moving' | 'working' | 'fighting' | 'resting';
  equipment: Partial<Record<EquipSlot, string>>; // EquipmentInstance.uid
}
```

### 9.2 UI 架构演进（保持清爽治愈，不堆砌杂乱按钮）
严格沿用进度 1 的暖羊皮纸与原木设计体系，通过**二级分页与抽屉归类**容纳全部新功能，不让主屏变得拥挤：
- **顶部左上**：保留等级/经验/金币；新增小巧的模式标签（`单机 · 🟢治愈/🟠普通/🔴危险` 或 `联机 · 已存活 X天 · 阶段徽章`，悬停可见联机距 7 天/30 天晋级倒计时）与综合库存胶囊（点击展开完整仓库清单：畜牧产物 / 水果 / 黄金产物 / 有机肥）。
- **顶部右上**：
  - `商船`（老船长 NPC 收购）
  - **`联机中心`（联机模式高亮显现）**：内含 **4 个 Tab**——`🏆 金币榜`、`⭐ 等级榜`、`⏳ 存活时间榜`、`⚖️ 交易市场` + 邮箱领款红点！
  - `海图`（内含「群岛扩张」与当前岛屿「升阶扩建 Checklist」双视图）
  - 设置齿轮弹出轻量浮层：音效开关、**3D 体素 / 2.5D 纸片渲染切换**、**单机海盗难度切换（治愈/普通/危险）**、手动保存、模式切换、重置。
- **底部木质工具栏 (`BottomDock`，保持简洁 6 键)**：
  - `互动` | `建造`（含栅栏/谷仓/饲料槽/哨塔/铁匠工坊/装饰） | `养殖与果园`（子面板分「畜牧」「果园」双切页） | `人员与装备`（打开人员招募、派驻与换装工坊弹窗） | `拆除` | `海图/升阶`。
- **海盗警报专属浮条**：仅在海盗 `warning` / `raiding` 期间取代新手引导位置显示，醒目但不遮挡岛屿操作区。

---

## 10. 分阶段开发路线图（Milestone 2A ~ 2G）

建议后续开发 Agent **严格按顺序分 7 个里程碑推进**，每阶段独立可编译、可测试、可回滚：

### Milestone 2A：2D 贴纸转 3D 立体渲染引擎 + 存档 v2 迁移底座
- 实现 `src/engine/spriteTo3D.ts`（像素采样、EDT 距离场圆润膨胀、隐藏面剔除 + 贪心面合并、共享 Geometry 缓存、真实朝向与 `castShadow`）。
- 改造 `AnimalEntity.tsx`、`PropBillboard.tsx`、`MerchantShip.tsx` 支持 `voxel3d` / `billboard2d` 双渲染模式无缝切换。
- 升级 `src/types/game.ts` 与 `useGameStore.ts`（`create-world-save-v2` 无损迁移 v1 存档）。
- **验收**：现有 25 张素材全部立体 3D 化呈现在岛上，旋转 360° 视角牛羊、橡树、谷仓、商船圆润立体无穿帮，帧率 ≥55 FPS，且可在设置里一键切换回 2D 纸片对比。

### Milestone 2B：接入已就绪 Batch 2 素材 + 6 种畜牧 + 深度人畜交互
- 在 `src/config/assets.ts` 中按 `ASSET_MANIFEST.json` 注册全部 63 张已入库的 Batch 2 素材路径（含 4 种新动物、果园、海盗及损毁/灯塔/三档模式图标，无需重新生图，直接引用 `public/assets/` 下已切片完成的 PNG）。
- 实装 4 种新畜牧（小鸡、松露猪、云朵羊驼、梅花鹿）与四维状态（饱食/心情/清洁/亲密）、黄金产物、有机肥掉落、抚摸/喂最爱水果/刷毛/吹哨赶入围栏交互。
- **验收**：6 种动物动画与 3D 体素正常，投喂最爱水果触发必出黄金产物，吹哨可把围栏外的牛羊顺利赶进木栅栏内。

### Milestone 2C：果园机制与畜牧联动循环
- 实装 4 种果树（苹果、香橙、金椰、金桃）的种植、四阶段成长外观、浇水加速、施有机肥双倍/黄金结果、一键收获与老船长收购扩展。
- 实装松露小猪（邻树+30%）与梅花鹿（邻果园+20%）跨系统联动光环。
- **验收**：完整跑通「牧场产有机肥 → 肥果园收高产水果 → 喂动物出黄金产物」生态闭环。

### Milestone 2D：岛屿升阶扩容与 4 号雪松岛（难度深化）
- 实装每座岛屿的 `Tier 1 → Tier 4` 升阶系统（交付多维产物贡品 + 网格尺寸真实扩大 + 光柱升级动画）及新购岛多维 Checklist 条件。
- 实装第 4 座岛屿「雪松冰原岛 (`island_snow`)」与 `tile_snow.png` 地形及跨海木桥。
- **验收**：岛屿升阶后网格面积实际扩建且旧建筑与动物坐标无偏移错位；购岛 Checklist 条件校验准确。

### Milestone 2E：岛屿人员、装备与铁匠工坊
- 实装 3 大职业人员（牧工、园丁、卫兵）招募、派驻、自主巡逻与照料/采果 AI、体力消耗与投喂水果恢复。
- 实装 `smithy` 铁匠工坊、10 种核心装备打造、人员 3 槽位穿脱与属性加成、人员×畜牧自主刷毛/安抚/彩蛋演出。
- **验收**：雇佣牧工与园丁后能肉眼看到小人自主跑向缺水果树浇水、帮脏掉的羊刷毛并收产物入库，更换装备后效率与外观/数值即时生效。

### Milestone 2F：三档海盗袭岛、破坏伤亡、岛心灯塔与防卫系统
- 实装 `PirateRaidState`、`IslandSurvivalState` 与三档海盗机制：`cozy`（不破坏不杀害）、`normal`（概率触发建筑废墟/果树残桩/动物与卫兵伤亡/灯塔受损）、`danger`（100% 触发破坏与杀害、不可买路免战）。
- 实装单机模式难度选择器（建档/设置切换）以及联机模式按建岛天数自动演进公式（`0~7天治愈` → `7~30天普通` → `30天+危险`），并提供开发环境时间偏移测试开关便于验收。
- 实装主岛「岛心灯塔 (`island_hearth`)」血条与维修、废墟 40% 原价一键修复、阵亡纪念木牌清理、护岛卫兵迎战 AI、`watchtower` 椰子炮哨塔自动远程射击、玩家手动弹弓反击、战报结算与「岛屿沦陷/重建」流程。
- **验收**：分别在 `cozy` / `normal` / `danger` 三档下完成攻防测试：治愈档失利 0 破坏 0 杀害；普通档概率出废墟与伤亡；危险档失利 100% 破坏建筑/杀害动物并扣灯塔血量，灯塔归零后正确触发沦陷结算并可无损保留账号等级重建新岛。

### Milestone 2G：单机/联机双模式 + 后端服务 + 三大排行榜与交易市场
- 搭建 `server/`（Fastify + TypeScript + `better-sqlite3` + WebSocket）与 `shared/protocol.ts`，新增根目录并发脚本 `npm run dev:full`。
- 实现账号注册/登录、联机云存档同步与防作弊校验、服务端权威建岛时间 `island_founded_at` 与 7天/30天 海盗阶段计算、单机/联机模式隔离切换。
- 实现 `OnlineHubModal.tsx` 完整 4 Tab：**金币排行榜（现金/总收益）**、**等级排行榜**、**岛屿存活时间排行榜（当前连存/历史最长，含海盗阶段徽章与沦陷归档接口）**、**P2P 交易市场**（搜索筛选、挂单、原子事务拍买、5% 税率、离线邮件箱领款 + WebSocket 实时成交通知）。
- **验收**：开两个浏览器无痕窗口登录不同账号——验证 P2P 挂单拍买并发事务安全；验证修改服务端模拟建岛时间至第 3 天 / 第 10 天 / 第 35 天时，客户端准确自动切换为治愈 / 普通 / 危险海盗机制，且金币榜、等级榜、存活时间榜均正确实时排序。

---

## 11. 最终端到端 QA 验收清单（v2.0 发布门槛）

- [ ] `npm run typecheck`、`npm run test`（含后端事务单测、围栏/果园/三档海盗破坏概率与 7天/30天阶段计算/体素化核心单测）、`npm run build` 全部 0 错误。
- [ ] 旧进度 1 存档 (`create-world-save-v1`) 升级至 v2.0 后数据完整无损，零白屏、零 Console Error、零 404 资产。
- [ ] **3D 立体渲染验收**：动物、人物、果树、船只旋转 360° 立体圆润且投影自然；切换 `2.5D 纸片模式` 与 `3D 体素模式` 无报错不丢帧。
- [ ] **海盗与存活验收**：单机可自由切换治愈/普通/危险三档且破坏/杀害概率严格符合设计（0% / 概率 / 100%）；联机严格按 7 天 / 30 天自动演进且「岛屿存活时间排行榜」权威计时准确。
- [ ] **联机公平与并发验收**：单机与联机存档严格隔离；双账号并发抢购同一挂单仅 1 人成交，绝不出现负库存或双倍发钱。
