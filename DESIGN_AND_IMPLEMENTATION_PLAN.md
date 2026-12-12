# 《创世界》（Create World）— Web 端 HD-2D 像素海岛经营游戏设计与实施计划

> **文档目标**：本文档面向负责代码实现的开发 Agent / 工程师，完整定义《创世界》的技术栈、已就绪像素素材接入规范、3D/2.5D 渲染架构、核心游戏数值与状态机、清新木质 UI 设计系统、动画与音效方案，以及分阶段开发与验收标准。严格按本计划即可一次性交付高完成度可玩版本。

---

## 1. 游戏核心概念与视觉定位

- **游戏名称**：《创世界》（Create World）
- **平台形态**：现代桌面/平板浏览器 Web 端网页游戏（单机离线自动存档，零后端依赖即可畅玩）
- **核心玩法循环**：
  1. 玩家在蔚蓝海面上获得初始 **1 座绿草小岛**、**500 金币**与 **Lv.1** 等级。
  2. **Lv.1 起步**：搭建可自动拼接拐角的**木栅栏**，购买**绵羊幼崽**与**奶牛幼崽**放养在岛上；若用木栅栏围出闭合区域，圈内牛羊获得「温馨围栏」产速加成且不会乱跑。
  3. **混合收益机制**：牛羊会定时产出**牛奶**与**羊毛**（点击头顶冒泡即可收获），同时幼崽会随时间长成**成年牛羊**（产速更高，且可直接出售活畜换取高额金币与经验）。
  4. **海上收购商船**：停靠在主岛木码头（可随时召唤），收购玩家的牛奶、羊毛和成年牛羊，并定时刷新「今日紧俏 ×1.3 倍」高价行情。
  5. **升级与群岛扩张**：出售与经营积累经验值自动升级，逐级解锁**购买新岛屿**（新岛从海面升起并自动架设跨海木桥）、干草饲料槽、海岛谷仓与岛屿装饰，逐步打造繁荣的海岛群世界。
- **美术风格定调（HD-2D 清新治愈像素海岛风）**：
  - **3D 立体世界底盘**（Three.js + React Three Fiber）：动态波光大海、立体像素纹理草地岛屿、3D 木栅栏/码头/跨海木桥、柔和暖阳与飘动白云、自由旋转缩放镜头。
  - **2.5D 精致像素精灵**（Billboard Sprite）：已通过 Google Flow 生成并完成专业去背切片的 25 张高细节像素素材（牛羊幼崽与成年多动作、商船、船长头像、建筑设施、UI 图标、海岛植被）。
  - **UI 风格**：清新治愈原木/羊皮纸圆润卡通风（类似《动物森友会》与现代《星露谷物语》的结合）。

---

## 2. 已就绪像素素材与目录现状

工作区中以下文件**已经生成并验证通过**，开发 Agent **务必保留并直接引用**，切勿在初始化脚手架时覆盖或清空 `public/assets/`、`scripts/`、`docs/` 或 `ASSET_MANIFEST.json`！

```text
g:\vscode\创世界\
├── DESIGN_AND_IMPLEMENTATION_PLAN.md    # 本文档
├── ASSET_MANIFEST.json                  # 25 张已处理素材的完整机器可读元数据（路径/尺寸/锚点/建议3D缩放）
├── docs/
│   └── ASSET_PREVIEW.png                # 25 张去背切片素材的可视化检阅总览图
├── scripts/
│   └── process_assets.py                # 像素去背 + 智能缝隙切片 + 清单生成脚本（可供未来 Batch 2 复用）
└── public/
    └── assets/
        ├── raw/                         # 8 张 Google Flow 原始 2K 备份图（运行时无需加载）
        ├── textures/                    # 3D 材质用无缝像素贴图 (512x512)
        │   ├── tile_grass.png           # 岛屿草地顶面贴图
        │   └── tile_wood_plank.png      # 木栅栏、码头、跨海木桥原木贴图
        ├── sprites/
        │   ├── animals/                 # 透明 PNG，256x256，底部居中对齐(bottomPad=8)，同物种等比缩放
        │   │   ├── sheep_baby_idle.png
        │   │   ├── sheep_baby_walk.png
        │   │   ├── sheep_adult_idle.png
        │   │   ├── sheep_adult_eat.png
        │   │   ├── cow_baby_idle.png
        │   │   ├── cow_baby_walk.png
        │   │   ├── cow_adult_idle.png
        │   │   └── cow_adult_eat.png
        │   ├── props/                   # 透明 PNG，底部居中对齐
        │   │   ├── merchant_ship.png    # 512x512 收购商帆船（带挥手船员、灯笼、货箱）
        │   │   ├── fence_segment.png    # 256x256 木栅栏 2.5D 展示插画
        │   │   ├── hay_trough.png       # 256x256 Lv.2 干草饲料槽
        │   │   ├── barn_shed.png        # 384x384 Lv.3 海岛木谷仓
        │   │   ├── tree_oak.png         # 384x384 草原橡树
        │   │   ├── tree_palm.png        # 384x384 热带椰子树
        │   │   ├── bush_flower.png      # 256x256 开花灌木
        │   │   └── rock_mossy.png       # 256x256 苔藓海礁石
        │   └── npcs/
        │       └── merchant_captain.png # 256x256 收购商老船长立绘（用于商船交易弹窗）
        └── icons/                       # 透明 PNG，128x128 居中对齐（用于 React HUD/按钮/气泡）
            ├── icon_milk.png            # 牛奶瓶
            ├── icon_wool.png            # 羊毛团
            ├── icon_coin.png            # 星星金币
            ├── icon_fence.png           # 木栅栏图标
            ├── icon_hay.png             # 干草饲料图标
            └── icon_map.png             # 海图/扩张岛屿图标
```

### ⚠️ Three.js 像素精灵与纹理强制渲染规范（防糊、防白边、防浮空）

1. **像素锐度配置**：所有从 `/assets/` 加载的 `THREE.Texture` 必须通过统一工具函数 `configurePixelTexture(tex)` 处理：
   ```ts
   export function configurePixelTexture(tex: THREE.Texture, repeat?: [number, number]) {
     tex.colorSpace = THREE.SRGBColorSpace;
     tex.magFilter = THREE.NearestFilter;
     tex.minFilter = THREE.NearestFilter;
     tex.generateMipmaps = false;
     if (repeat) {
       tex.wrapS = THREE.RepeatWrapping;
       tex.wrapT = THREE.RepeatWrapping;
       tex.repeat.set(repeat[0], repeat[1]);
     }
     tex.needsUpdate = true;
     return tex;
   }
   ```
2. **2.5D Billboard 材质规范**：
   - 使用 `<meshBasicMaterial>` 或 `<meshStandardMaterial roughness={0.9} metalness={0}>`（推荐 `meshStandardMaterial` 配轻微 `emissive` 提亮，或 `meshBasicMaterial` 配环境色微调以保留像素原色锐度）。
   - 必须设置 `transparent: true`、`alphaTest: 0.5`、`side: THREE.DoubleSide`、`depthWrite: true`（避免多个动物前后重叠时出现深度排序闪烁）。
3. **底部精准落地公式**：
   - 所有动物与道具 PNG 均已在切片时底部居中对齐（`bottomPaddingPx` 详见 `ASSET_MANIFEST.json`，动物为 `8px / 256px`，大道具为 `10px / 384px`）。
   - 渲染高度为 `S` 的正方形平面时，精灵中心 Y 坐标设为：
     ```ts
     const y = ISLAND_SURFACE_Y + S * 0.5 - (bottomPaddingPx / canvasHeight) * S;
     ```
   - 所有动物精灵默认朝向右侧（`+X`）；当水平速度方向向左时，将平面 `scale.x` 乘以 `-1`（不要直接改共享 texture 的 `repeat.x`，避免影响同物种其他动物！）。
4. **接触阴影**：在每个动物/道具脚底 `ISLAND_SURFACE_Y + 0.015` 处放置一个压扁的深绿色半透明椭圆（`<circleGeometry>`，`color="#1e3a1e"`，`opacity={0.28}`，`depthWrite={false}`），视觉接地感极强且零阴影锯齿。

---

## 3. 技术栈与工程初始化规范

### 3.1 技术栈选型
| 层级 | 技术选型 | 版本建议 | 职责 |
| :--- | :--- | :--- | :--- |
| 构建与框架 | **Vite + React + TypeScript** | Vite 6+, React 19, TS 5.6+ | 高速热更新、严格类型约束 |
| 3D 渲染引擎 | **Three.js + `@react-three/fiber` + `@react-three/drei`** | Three 0.170+, R3F 9, Drei 10 | 3D 海洋、岛屿、相机控制、光照与 Billboard 精灵 |
| 样式与动效 | **Tailwind CSS + Framer Motion** | Tailwind v4 (或 v3.4), Framer Motion 11+ | 治愈木质 UI、弹性弹窗、金币飞入与升级庆贺动效 |
| 状态与存档 | **Zustand (`persist` 中间件)** | Zustand 5+ | 统一游戏状态、实时 Tick 驱动、`localStorage` 自动存档 |
| 图标补充 | **lucide-react** | 最新版 | 辅助功能图标（音量、保存、相机复位、锁头、关闭等） |
| 音效引擎 | **Web Audio API（内置手写合成器）** | 浏览器原生 | 零外链轻量化治愈音效（放栅栏、收产、卖货、升级、海浪） |

### 3.2 工程原地初始化指令（重要）
因工作区已有 `public/assets/` 与 `scripts/`，**请勿执行清空目录的模板初始化**。直接原地创建 `package.json`、`tsconfig.json`、`vite.config.ts`、`index.html` 与 `src/`，然后执行 `npm install` 安装依赖并运行 `npm run dev` / `npm run build` 验证。

---

## 4. 目标项目目录架构

```text
src/
├── main.tsx
├── App.tsx                             # 根布局：3D WorldCanvas + UI HUD 叠加层 + 游戏循环驱动
├── index.css                           # Tailwind + 治愈木质按钮/面板工具类 + 像素图像 crisp-edges 样式
├── types/
│   └── game.ts                         # 全部核心 TypeScript 类型定义
├── config/
│   ├── assets.ts                       # 25 个素材路径与渲染元信息强类型映射
│   └── gameConfig.ts                   # 等级表、物品/生物/设施数值、3座岛屿配置、商船行情配置
├── engine/
│   ├── enclosure.ts                    # 木栅栏闭合牧场判定算法（边界 BFS Flood-Fill）+ 连通区缓存
│   ├── audio.ts                        # Web Audio API 治愈系音效合成器（带静音开关）
│   └── textureLoader.ts                # 统一像素纹理加载与 NearestFilter 缓存工具
├── store/
│   └── useGameStore.ts                 # Zustand 核心状态（经济、等级、岛屿、建造、养殖、商船、特效、存档）
├── scene/
│   ├── WorldCanvas.tsx                 # R3F Canvas、光照、阴影、OrbitControls、平滑切岛相机控制器
│   ├── Ocean.tsx                       # 自定义 GLSL Shader 动态海面（像素风波纹 + 岛屿岸边白浪花）
│   ├── SkyAtmosphere.tsx               # 晴空背景、柔暖定向阳光、漂浮像素风格低模白云
│   ├── IslandMesh.tsx                  # 单座 3D 立体岛屿（草地网格、沙滩斜面、岩礁底盘、悬停预览、买岛升起动画）
│   ├── WoodenFenceSystem.tsx           # 3D 自动拼接木栅栏系统（桩柱 + 4向自动连接横梁 + 落地弹跳）
│   ├── InterIslandBridge.tsx           # 跨海木桥（购入新岛后自动架设）
│   ├── AnimalEntity.tsx                # 2.5D 牛羊精灵（漫步/吃草/跳跃 AI、围栏边界约束、头顶收获气泡、选中光环）
│   ├── PropBillboard.tsx               # 放置型设施与自然装饰（饲料槽、谷仓、橡树、椰子树、花丛、礁石）
│   ├── MerchantShip.tsx                # 停靠码头的收购商船（浪涌轻晃、靠岸动画、点击开面板、高价行情冒泡）
│   └── VfxOverlay3D.tsx                # 3D 尘土粒子、收获星星粒子、升级光柱、浮空收益文字 (+$55 / +10 XP)
└── components/
    └── ui/
        ├── TopHud.tsx                  # 左上角等级经验条+金币胶囊；右上角切岛/商船入口/存档/音效
        ├── BottomDock.tsx              # 底部木质圆角工具栏（建造/养殖/互动收获/拆除/海图）
        ├── BuildSubPalette.tsx         # 选中「建造」或「养殖」时展开的物品卡片条（含未解锁等级锁态）
        ├── MerchantModal.tsx           # 收购商船交易面板（船长立绘、热销行情、卖产物、卖活畜）
        ├── IslandMapModal.tsx          # 海图与购岛面板（3座岛屿状态、价格、解锁条件、购岛与一键切镜头）
        ├── EntityInspector.tsx         # 点击牛羊或设施时的悬浮状态卡片（成长/产出倒计时/围栏加成/出售）
        ├── LevelUpModal.tsx            # 升级庆祝弹窗（展示解锁新物品/新岛屿清单）
        ├── CoinFlyLayer.tsx            # 售卖成功时金币从按钮/商船抛物线飞向左上角余额的 2D 动效层
        ├── ToastFeed.tsx               # 轻量提示通知（建成温馨围栏、金币不足、已自动存档等）
        └── TutorialBar.tsx             # 可折叠/可关闭的新手 5 步轻量引导条
```

---

## 5. 核心玩法数值与系统设计（可直接转化为代码配置）

### 5.1 开局初始状态
- **初始资金**：`500` 金币
- **初始等级**：`Lv.1`（`xp = 0`）
- **初始岛屿**：1 座 **「青草初始岛」**（网格 `8×8`，格距 `1.0` 单位，世界中心 `[0, 0, 0]`），东侧自带 1 座小木码头（供收购商船停靠），岛屿四角点缀 2 棵不可阻挡核心区的海岸装饰树/礁石（可保留在网格外缘或允许玩家拆除回收）。
- **初始仓库**：`milk: 0`, `wool: 0`

### 5.2 玩家等级与解锁路线
| 等级 | 升级所需累计 XP（本级跨度） | 解锁内容 |
| :---: | :---: | :--- |
| **Lv.1** | 0 | **木栅栏**、**绵羊幼崽**、**奶牛幼崽**、**收购商船交易** |
| **Lv.2** | 100 (+100) | 购买 **2 号岛「繁花副岛」**（800 金币）、**干草饲料槽**、装饰（橡树、花丛、苔藓石） |
| **Lv.3** | 300 (+200) | 购买 **3 号岛「椰风热岛」**（2500 金币）、**海岛木谷仓**（自动收产+售价加成）、装饰（椰子树） |
| **Lv.4** | 700 (+400) | 全岛产出价值永久 +10%（「岛屿大亨」称号加成，预留后续扩展槽位） |
| **Lv.5** | 1400 (+700) | 全岛成长与产出速度永久 +15%（「创世领主」称号加成） |

### 5.3 建造、养殖与设施完整数值表

#### A. 畜牧生物（Lv.1 核心盈利循环）
| ID | 名称 | 解锁等级 | 购入价 | 成长为成年耗时 | 产物 | 产率（幼年 / 成年） | 产物基础收购价 | 收获经验 | 成年直接卖活畜价 | 卖活畜经验 |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `sheep` | 绵羊 | Lv.1 | **80** | `60s` | `wool`（羊毛） | `18s` / `14s` | **25** | `+6 XP` | **150**（幼年卖退 45） | `+25 XP` |
| `cow` | 奶牛 | Lv.1 | **150** | `90s` | `milk`（牛奶） | `26s` / `20s` | **55** | `+10 XP` | **280**（幼年卖退 85） | `+40 XP` |

> **混合玩法手感设计**：
> - 动物产出满时头顶冒出可点击的**像素图标气泡**（`icon_wool.png` / `icon_milk.png`），支持**单点收获**、切换到「收获模式」**划过批量收获**，或直接在底部按**「一键全收」**按钮。
> - 每只动物最多可暂存 **3 份未收获产物**（防止玩家忙着建栅栏时浪费产出），满 3 份后气泡带金色微闪提醒。
> - 幼崽长成成年后触发一次小星星升级特效，外观从 `*_baby_*` 自动切换为 `*_adult_*`，此时可继续留着高产，也可在收购商船中卖出腾出牧场空间赚快钱与高额经验！

#### B. 建造与设施
| ID | 名称 | 解锁等级 | 购入价 | 拆除返还 | 建造 XP | 功能说明 |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `fence` | 木栅栏 | Lv.1 | **10** | 5 | `+2 XP` | 3D 自动连角；围成闭合区域激活 **「温馨围栏」：圈内动物产出速度 +25%**，且动物仅在围栏内漫步 |
| `hay_trough` | 干草饲料槽 | Lv.2 | **120** | 60 | `+15 XP` | 占 1 格；以自身为中心 `3×3`（曼哈顿距离 ≤ 2）内的牛羊 **成长速度 +40%、产出速度 +20%**（不与同类叠加，可与围栏叠加） |
| `barn_shed` | 海岛木谷仓 | Lv.3 | **600** | 300 | `+45 XP` | 占 `2×2`（或 1 格大外观）；每岛限建 1 座；每 `8s` **自动收取本岛所有已产出物品**，并使本岛牛羊产出基础价值 **+20%** |
| `tree_oak` | 草原橡树 | Lv.2 | **40** | 20 | `+5 XP` | 治愈装饰，提升岛屿生机 |
| `bush_flower` | 繁花灌木 | Lv.2 | **30** | 15 | `+4 XP` | 治愈装饰 |
| `rock_mossy` | 苔藓礁石 | Lv.2 | **25** | 12 | `+3 XP` | 海岸装饰 |
| `tree_palm` | 热带椰子树 | Lv.3 | **60** | 30 | `+6 XP` | 热带海岛风情装饰 |

#### C. 群岛扩张配置（3 座风格化岛屿）
| 岛屿 ID | 名称 | 解锁等级 | 购入价 | 网格尺寸 | 世界坐标中心 `[x, y, z]` | 跨海木桥连接 | 生态特色与加成 |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| `island_meadow` | 青草初始岛 | Lv.1 | 初始拥有 | `8×8` | `[0, 0, 0]` | 主岛（自带东侧木码头） | 经典绿草地，开局牧场 |
| `island_flower` | 繁花副岛 | Lv.2 | **800** | `8×8` | `[-12.5, 0, -3.5]` | 与主岛西侧架设木桥 | 暖绿草地 + 购入自带 3 处繁花灌木与 1 棵橡树，视野开阔 |
| `island_tropical` | 椰风热岛 | Lv.3 | **2500** | `10×10` | `[4.5, 0, -14.0]` | 与主岛北侧架设木桥 | 金色沙滩宽边 + 购入自带 3 棵椰子树，**「阳光充沛」全岛产速 +15%** |

> **岛屿动物容量上限**：为保证画面整洁与帧率流畅，单座岛屿默认动物上限为 `12` 只（`8×8` 岛）与 `18` 只（`10×10` 岛），并清晰显示在顶部/海图面板中，进一步强化购买新岛屿的驱动力！

#### D. 收购商船系统
- **可达性**：开局商船直接停泊在主岛东侧码头，玩家**随时点击 3D 商船或右上角「商船」按钮**即可交易（无强制冷却卡进度）；完成大笔售卖时商船可播放一段轻快的“满载轻晃 + 金币飞出 + 汽笛欢呼”反馈。
- **今日热销行情（每 180 秒自动刷新）**：
  - 每次随机挑选 1 项（`wool` / `milk` / `adult_sheep` / `adult_cow`）给予 **`×1.3` 紧俏高价倍率**，并配一条老船长趣味台词（如：“北方港口急需保暖羊毛，今天羊毛按 1.3 倍高价收！”）。
- **交易操作**：
  - **产物收购 Tab**：列出库存中的羊毛、牛奶，支持「卖 1 份」「卖 5 份」「一键全部出售」，实时展示总金额与即将获得的 XP。
  - **活畜收购 Tab**：列出所有岛屿上的牛羊（优先高亮「成年可高价出售」的牛羊，显示所属岛屿与成长状态），支持单只出售。

---

## 6. 核心数据结构与关键算法设计

### 6.1 TypeScript 核心状态类型 (`src/types/game.ts`)
```ts
export type ToolMode = 'interact' | 'build' | 'livestock' | 'harvest' | 'demolish';
export type Species = 'sheep' | 'cow';
export type ProduceType = 'wool' | 'milk';
export type BuildableType =
  | 'fence'
  | 'hay_trough'
  | 'barn_shed'
  | 'tree_oak'
  | 'tree_palm'
  | 'bush_flower'
  | 'rock_mossy';

export interface IslandState {
  id: 'island_meadow' | 'island_flower' | 'island_tropical';
  unlocked: boolean;
  unlockedAt?: number; // 用于触发购岛升起入场动画
  gridSize: number;    // 8 or 10
  /** key 格式为 "gx,gz" */
  structures: Record<string, { type: BuildableType; placedAt: number }>;
  /** 由 enclosure.ts 实时计算的闭合围栏内部格集合 ("gx,gz") */
  enclosedCells: string[];
}

export interface AnimalState {
  id: string;
  species: Species;
  islandId: IslandState['id'];
  /** 岛屿局部网格浮点坐标 (0 ~ gridSize) */
  x: number;
  z: number;
  facing: 1 | -1;
  ageSeconds: number;
  isAdult: boolean;
  produceTimer: number;
  readyProduceCount: number; // 0 ~ 3
  inEnclosure: boolean;
  nearTrough: boolean;
  createdAt: number;
}

export interface MarketBonus {
  target: 'wool' | 'milk' | 'adult_sheep' | 'adult_cow';
  multiplier: number; // e.g. 1.3
  headline: string;
  expiresAt: number;
}

export interface GameState {
  coins: number;
  level: number;
  xp: number;
  activeIslandId: IslandState['id'];
  cameraFocusTarget: [number, number, number];
  toolMode: ToolMode;
  selectedBuildItem: BuildableType | null;
  selectedSpecies: Species | null;
  selectedAnimalId: string | null;
  islands: Record<IslandState['id'], IslandState>;
  animals: AnimalState[];
  inventory: Record<ProduceType, number>;
  marketBonus: MarketBonus;
  soundEnabled: boolean;
  tutorialStep: number; // 0~5, 5 表示已完成/关闭
  stats: {
    totalEarned: number;
    totalSoldProduce: number;
    totalSoldAnimals: number;
    fencesBuilt: number;
    hasBuiltEnclosure: boolean;
  };
  lastSavedAt: number;
}
```

### 6.2 闭合木栅栏牧场判定算法 (`src/engine/enclosure.ts`)
每当某座岛屿放置或拆除木栅栏时，执行一次极速 `O(N²)` BFS（`N ≤ 10`，耗时 < 0.05ms）：
1. 构造 `gridSize × gridSize` 布尔矩阵 `isFence[gx][gz]`。
2. 将所有**位于岛屿四条边缘**且 `!isFence` 的格子加入 BFS 队列，标记为 `outside`。
3. 做 4-邻接 BFS，所有可达且 `!isFence` 的格子均标记为 `outside`。
4. 遍历全部格子：凡是 `!isFence && !outside` 的格子即属于**闭合木栅栏牧场内部 (`enclosedCells`)**！
5. 更新该岛每只动物的 `inEnclosure` 标志：
   - 若动物位于闭合牧场内：获得 `+25%` 产速加成，且动物 AI 移动寻路时**只选择合法的相邻非栅栏格**，自然被木栅栏稳稳圈在牧场里！
   - 若玩家首次围出非空 `enclosedCells` 且 `!stats.hasBuiltEnclosure`，弹出治愈成就提示：「🎉 建成首个温馨围栏！圈内牛羊产速 +25%」。

### 6.3 3D 自动拼接木栅栏 (`src/scene/WoodenFenceSystem.tsx`)
为了让木栅栏在 3D 自由旋转视角下毫无纸片穿帮感，同时完美融入像素画风：
- 遍历当前岛屿所有 `type === 'fence'` 的网格 `(gx, gz)`：
  - 每个栅栏格中心放置 1 根 3D 方形木桩（`0.16 × 0.72 × 0.16`，材质贴 `tile_wood_plank.png` + 暖棕色加深边缘感）。
  - 检查东 `(gx+1, gz)`、西 `(gx-1, gz)`、南 `(gx, gz+1)`、北 `(gx, gz-1)` 是否有相邻木栅栏：
    - 若相邻方向存在木栅栏，则自动向该方向延伸上下两根水平横梁（`y = 0.24` 与 `y = 0.50`）连接到相邻格边界，天然形成直段、L 形拐角、T 形岔口与十字交叉！
    - 若某根栅栏孤立（四邻皆空），则附带一小段水平装饰短横梁，避免看起来像光秃秃的单根木棍。
  - 放置瞬间通过 `placedAt` 播放 `0.28s` 的弹性 Pop-in 缩放（`0.2 → 1.15 → 1.0`）并触发木屑尘土粒子 + 轻木头音效。

### 6.4 离线与前台 Tick 驱动
- 使用 `requestAnimationFrame` 或 `setInterval(250ms)` 调用 `store.tick(dt)` 更新动物成长、产速计时、谷仓自动收获、行情刷新。
- **离线收益（体验加分）**：加载 `localStorage` 存档时读取 `Date.now() - lastSavedAt`（上限按 `30 分钟` 折算，防止数值爆炸），自动结算成长进度与待收产物，并在进入游戏时弹出轻提示「欢迎回到创世界！离开期间牧场产出了 X 份羊毛、Y 瓶牛奶」。

---

## 7. 画面细节、动画与交互手感（Juice 规范）

### 7.1 3D 环境与 Shader 氛围
- **海面 (`Ocean.tsx`)**：
  - 大平面（`200 × 200`）自定义 GLSL `ShaderMaterial`：基础晴海渐变蓝（近岸浅碧绿 `#4fd1c5` → 远海晴天蓝 `#2b95d6`），叠加双层缓慢流动的柔和像素阶梯波纹（`floor(uv * scale)` 风格化高光），在三座已解锁岛屿坐标圆周周围渲染脉动的白色海岸浪花圈！
- **立体岛屿 (`IslandMesh.tsx`)**：
  - 三层立体结构：
    1. 顶层草地平面（`tile_grass.png`，按 `gridSize/2` 重复平铺，开启 `NearestFilter`），周围略带圆润或体素阶梯感；
    2. 外圈浅暖金色沙滩斜坡（`#f2d398`）；
    3. 底部深入海面的暖棕泥土与海蚀岩礁倒梯形底座（`#8b6447` / `#645b56`）。
  - 购买 2 号岛 / 3 号岛时，新岛在 `1.2s` 内从 `y = -4` 伴随浪花粒子平滑浮升至 `y = 0`（带弹性过冲），随后跨海木桥逐段铺开！
- **光照与天空**：
  - 晴朗天际渐变背景（浅蓝到暖米色地平线），暖白定向太阳光（强度 `1.45`）+ 天空/草地 `HemisphereLight`，点缀 6~8 朵缓缓飘过的蓬松体素白云。

### 7.2 动物 AI 与帧动画 (`AnimalEntity.tsx`)
- 状态机：`idle`（站立 `2~4s`）→ `walk`（随机选附近 1~2 格无栅栏空地平滑走过去，移动中每 `0.22s` 切换站立/走动帧并叠加轻快上下弹跳 `Math.abs(Math.sin(t * 9)) * 0.12`）→ `eat`（成年动物有 35% 概率切换 `*_adult_eat.png` 低头吃草 `2.5s`）。
- 若动物位于 `enclosedCells` 内，寻路候选格严格限制在 `enclosedCells` 中（被围栏温柔圈住！）。
- 点击动物时触发**可爱挤压回弹动画**（Squash & Stretch）+ 飘出小爱心，并打开 `EntityInspector` 悬浮小卡。

### 7.3 操作交互与防误触设计
- **普通浏览 / 互动模式 (`interact`)**：
  - 左键拖拽：旋转镜头；右键拖拽：平移镜头；滚轮：缩放视野（限制最小/最大距离与俯仰角，避免穿入海面以下）。
  - 左键点击动物头顶收获气泡 → 立即收获入库 + 星星特效 + 浮字 `+1 羊毛`。
  - 左键点击动物 → 选中并打开状态卡；左键点击商船 → 打开收购商船弹窗。
- **建造模式 (`build` / `livestock`)**：
  - 鼠标移到岛屿草地上方时显示**半透明绿色（可放）/ 红色（已有物体或金币不足）的网格高亮与虚影预览**。
  - **特别优化**：放置**木栅栏**时支持按住左键拖拽连续铺设一排栅栏（此时自动临时禁用 `OrbitControls` 的左键旋转，改由右键旋转镜头），铺牧场极度丝滑！
  - 按 `ESC` 或点击工具栏取消可一键退出建造模式回到浏览模式。

---

## 8. 清新治愈木质卡通 UI 规范

### 8.1 色彩与视觉 Token
```css
:root {
  --wood-dark: #5c3a21;        /* 主边框与厚阴影描边 */
  --wood-mid: #8b5a2b;         /* 木质底栏与主面板底色 */
  --wood-light: #c89666;       /* 木质高光与次级按钮 */
  --parchment: #fff8e7;        /* 卡片与弹窗暖羊皮纸背景 */
  --parchment-deep: #f4e6c8;   /* 卡片内嵌槽底色 */
  --meadow-green: #58b347;     /* 确认/购买/经验条绿 */
  --meadow-green-dark: #3b822e;
  --ocean-blue: #3aa6d8;       /* 海图/切岛按钮蓝 */
  --gold-coin: #f5b82e;        /* 金币与高价标签暖金 */
  --coral-warn: #e05a47;       /* 拆除与余额不足提醒红 */
  --ink-brown: #3e2716;        /* 主文字色（不用纯黑，更治愈） */
}
```
- **质感与手感**：
  - 卡片统一：`bg-[#fff8e7] border-2 border-[#5c3a21] rounded-2xl shadow-[0_4px_0_#5c3a21]`。
  - 交互按钮统一厚底立体感：`border-2 border-[#5c3a21] border-b-4 active:border-b-2 active:translate-y-[2px] transition-all`。
  - 所有像素图标 `<img>` 强制加 `image-rendering: pixelated;` 保持清晰像素边缘！
  - 数字显示使用 `tabular-nums`，金币变动时实现 0.4s 平滑数字滚动跳动。

### 8.2 页面 HUD 布局规范
1. **左上角（状态区）**：
   - 圆润木质胶囊显示：`Lv.X` 徽章 + 绿色经验进度条（悬停显示具体 `XP / NextXP` 及下级解锁预告）+ `icon_coin.png` 实时滚动金币数。
   - 下方紧贴小巧库存条：实时显示当前仓库的 `icon_wool.png ×N` 与 `icon_milk.png ×N`（有可收获产物时额外提供一个绿色快捷按钮「✨ 一键收获 (N)」）。
2. **右上角（导航与系统区）**：
   - **收购商船按钮**（配小船长头像或金币图标，当仓库有货或存在成年牛羊可售时显示红/橙色数字角标，有高价行情时附带 `×1.3` 闪动小标签）。
   - **海图 / 切岛按钮**（`icon_map.png`，展开或弹窗查看 3 座岛屿并快速切镜头）。
   - 圆形辅助小图标：音效开关、手动存档（带“已保存”轻闪）、相机复位、重置存档（需二次确认弹窗）。
3. **底部居中（木质操作栏 `BottomDock`）**：
   - 五大入口按钮：`互动`、`建造`、`养殖`、`拆除`、`买岛`。
   - 选中「建造」或「养殖」时，在底栏上方弹出横向卡片托盘（显示像素图、名称、价格、功能短语；等级未达标的物品显示半透明灰化 + 锁头 + `Lv.X 解锁` 徽标，激发探索欲）。
4. **新手引导条 (`TutorialBar`)**：
   - 位于顶部居中下方，轻巧单行羊皮纸胶囊，按当前玩家真实进度自动推进：
     - Step 1：铺设 4 根以上木栅栏围出牧场
     - Step 2：购买第 1 只绵羊或奶牛
     - Step 3：点击牛羊头顶气泡收获第 1 份羊毛或牛奶
     - Step 4：点击东侧商船将产物卖给老船长赚取金币与经验
     - Step 5：升至 Lv.2 并打开海图购买你的第 2 座海岛！

---

## 9. 分阶段实施路线图（供编码 Agent 按步推进）

请按以下 **6 个清晰阶段**依次开发，每完成一个阶段先确认 TypeScript 编译零错误后再进入下一阶段：

### Phase 1：工程脚手架与 3D 像素海岛世界骨架
- 原地创建 `package.json`、`vite.config.ts`、`tsconfig.json`、`index.html`、`src/index.css`（切勿覆盖 `public/assets/`！）。
- 创建 `src/types/game.ts`、`src/config/assets.ts`、`src/config/gameConfig.ts`、`src/engine/textureLoader.ts`。
- 搭建 `WorldCanvas.tsx`、`Ocean.tsx`（含波浪与岸边浪花 Shader）、`SkyAtmosphere.tsx`、`IslandMesh.tsx`（渲染主岛 `8×8` 草地与东侧小木码头，加载 `tile_grass.png` 和 `tile_wood_plank.png`）。
- **阶段验收**：`npm run build` 通过；页面全屏展示蔚蓝动态海面 + 立体像素草地岛屿 + 自由顺滑旋转/缩放镜头，像素纹理锐利不模糊。

### Phase 2：状态中心、自动拼接木栅栏与闭合牧场算法
- 实现 `src/engine/enclosure.ts`（闭合围栏 BFS 判定）与 `src/store/useGameStore.ts`（含 `persist` 自动存档、金币/等级/建造/拆除逻辑）。
- 实现 `WoodenFenceSystem.tsx`（3D 自动四向连角木栅栏 + 拖拽连铺 + 悬停预览 + 落地弹跳）与 `PropBillboard.tsx`（树/花/石/饲料槽/谷仓）。
- 实现 `TopHud.tsx`、`BottomDock.tsx`、`BuildSubPalette.tsx`、`ToastFeed.tsx`。
- **阶段验收**：能消费 10 金币拖拽连铺木栅栏，拐角自动连接，围出闭合圈后弹出「建成温馨围栏」提示并可对内圈格子呈现微淡暖色草地提示，拆除返还一半金币。

### Phase 3：牛羊养殖系统、AI 动画、产出收获与实体卡片
- 实现 `AnimalEntity.tsx`（加载 8 张牛羊像素精灵、按移动方向翻转、漫步/跳跃/吃草帧切换、围栏内边界约束、成长进化、头顶浮动收获气泡与脚底阴影）。
- 实现 `EntityInspector.tsx`（选中某只牛羊显示成长条、产出倒计时、围栏/饲料槽加成标签、抚摸互动、快速出售）。
- 实现游戏 Tick 循环（含离线收益结算）与一键全收按钮。
- **阶段验收**：在 Lv.1 买下绵羊与奶牛，能看到幼崽在岛上/围栏内活泼移动、定时冒出羊毛/牛奶气泡可点击收获，到达成长时间后平滑变成成年牛羊。

### Phase 4：收购商船、交易弹窗、高价行情与音画反馈
- 实现 `MerchantShip.tsx`（`merchant_ship.png` 停泊在主岛码头，海浪轻晃 + 行情气泡 + 点击开弹窗）。
- 实现 `MerchantModal.tsx`（`merchant_captain.png` 老船长立绘、180s 轮换 `×1.3` 紧俏行情、一键卖产物、卖成年/幼年活畜）。
- 实现 `src/engine/audio.ts`（Web Audio 合成音效）、`VfxOverlay3D.tsx`（尘土/星星/收益飘字）与 `CoinFlyLayer.tsx`（售卖金币飞向左上角余额）。
- **阶段验收**：把羊毛/牛奶或成年牛羊卖给商船，有金币飞入动画、余额滚动上涨、经验条增长与清脆音效。

### Phase 5：升级解锁、跨海买岛扩张与新手引导
- 实现 `LevelUpModal.tsx`（升级庆祝与解锁预览）、`IslandMapModal.tsx`（3 座岛屿预览、买岛与一键平滑切岛镜头）。
- 实现 `InterIslandBridge.tsx`（购入 2 号/3 号岛后架设跨海木桥）及买岛时新岛从海面升起的弹性入场动画。
- 接入 Lv.2 干草饲料槽光环加成与 Lv.3 海岛木谷仓自动收产 + 售价加成。
- 实现 `TutorialBar.tsx` 引导闭环。
- **阶段验收**：完整跑通 Lv.1 赚金币 → 升 Lv.2 买下「繁花副岛」看岛屿浮现+架桥 → 放饲料槽 → 升 Lv.3 买下「椰风热岛」与木谷仓，刷新页面存档完整恢复。

### Phase 6：打磨与最终验收 QA
- 检查并确保以下验收项 **100% 全部达成**：
  - [ ] `npm run build` 零 TypeScript 报错、零 Vite 打包警告。
  - [ ] 浏览器实测打开页面，Console **零 Runtime Error / 零 404 资产请求**。
  - [ ] 所有 25 张像素素材均以 `NearestFilter` / `image-rendering: pixelated` 锐利渲染，无绿边、无紫边、无浮空。
  - [ ] 相机缩放/旋转平滑且不穿海面底；建造拖拽连铺与相机旋转互不冲突。
  - [ ] 移动端/窄屏下 UI 不重叠遮挡，弹窗可正常滚动关闭。
  - [ ] 刷新浏览器后金币、等级、全部岛屿、栅栏、牛羊成长进度与库存完美持久化。

---

## 10. 后续 Batch 2 素材扩展说明（预留）

当游戏继续迭代至 Lv.4+（如新增小鸡/鸡蛋、奶酪工坊、纺织机、石栅栏、风车、雪山岛）时：
1. 按同样风格提示词（`HD-2D Stardew Valley style, warm dark-brown outlines, flat uniform #00FF00 or #FF00FF background`）在 Google Flow 生成 2K 原图并存入 `public/assets/raw/`。
2. 在 `scripts/process_assets.py` 中追加切片配置条目并运行：
   ```bash
   python scripts/process_assets.py
   ```
3. 脚本会自动去背、智能缝隙切片、底部对齐并同步更新 `ASSET_MANIFEST.json`，前端在 `src/config/assets.ts` 与 `src/config/gameConfig.ts` 注册即可立即上线新内容。
