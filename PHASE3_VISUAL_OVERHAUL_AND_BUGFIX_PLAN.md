# 《创世界》进度 3（v3.0）视觉全面升级、真实化细节与核心 Bug 修复文档

> **文档定位**：针对 v2.0 实机体验中暴露出的 **4 大痛点**——① 现行 2.5D 单图挤出 3D 观感粗糙、② 联机切回单机后海盗卡死在岛上、③ 海盗零血不消失、④ 动物/人物行走僵硬滑步与海面不够真实——提供**逐行根因诊断、彻底治本的视觉与运动学重构方案、Google Flow Batch 3 新素材生产清单**，以及可分阶段验收的实施路线图。

---

## 一、P0 紧急 Bug 修复（海盗零血不消失 & 切联机回单机卡海盗）

### Bug 1：海盗血量归零（`hp <= 0`）后不会从岛上消失
- **精确根因定位**：
  1. `src/scene/IslandMesh.tsx`（第 `193` 行）：
     ```tsx
     {active && pirateRaid.targetIslandId === island.id && pirateRaid.pirates.map((pirate) => <PirateEntity key={pirate.id} pirate={pirate} island={island} />)}
     ```
     渲染海盗时**既没有过滤 `pirate.hp > 0`，也没有检查 `pirateRaid.phase === 'raiding'`**！导致刚进入预警阶段（海盗船还在远处）海盗就闪现到岛上，且海盗被打到 `0 HP` 后依然顶着空血条站死在原地。
  2. `src/engine/simulation.ts`（第 `1086–1091` 行 & 第 `1115–1118` 行）：
     `settleRaidMutable` 结算 `victory` / `defeated` 时直接保留了整个 `...raid`（包含未清空的 `pirates` 数组！），直到 `nextEligibleAt`（4~8 分钟后下一波海盗冷却结束）进入第 1117 行才执行 `pirates: []`！因此战斗结束后海盗会像木桩一样在岛上滞留整整 5~8 分钟。
- **修复要求**：
  1. **单只海盗击杀即时退场动画**：
     - 在 `PirateUnit`（`src/types/game.ts`）中新增可选字段 `deadAt?: number`。
     - 无论玩家弹弓（`useGameStore.ts` 第 `98` 行）、护岛卫兵（`simulation.ts` 第 `827` 行）还是椰子炮哨塔（`simulation.ts` 第 `840` 行）令 `pirate.hp` 降至 `0` 时，立即写入 `pirate.deadAt = eventAt` 并触发 `emitSceneVfx({ kind: 'dust', ... })` 击飞烟雾特效。
     - `PirateEntity.tsx` 检测到 `pirate.hp <= 0` 时播放 `0.45s` 的后仰击飞 + 缩小淡出退场动画；`IslandMesh.tsx` 仅渲染 `pirateRaid.phase === 'raiding'` 且 `pirate.hp > 0 || (pirate.deadAt && now - pirate.deadAt < 450)` 的海盗单位！
     - 在 `simulation.ts` 每次战斗 tick 清理掉 `deadAt` 超过 `600ms` 的已阵亡海盗，保持状态数组干净。
  2. **战斗结算立即清场**：
     - `simulation.ts` 中 `settleRaidMutable`（第 `1086` 行）结算 `victory` 或 `defeated` 时，**立即设置 `pirates: []` 与 `shipProgress: 0`**（不要等到 `nextEligibleAt` 下一波冷却结束！），仅保留 `lastRaidReport` 供玩家查看战报；同时触发一次「海盗船冒烟撤离 / 宝箱爆金币」VFX。

---

### Bug 2：海盗在岛屿时切入联机，再退出联机回单机，海盗永久卡死在岛上
- **精确根因定位**：
  1. `src/store/useGameStore.ts`（第 `70–74` 行）：
     - 玩家单机有海盗在岛上时切入联机：`offlineSnapshot = s` 拍了内存快照，此时快照里的 `pirateRaid.warningEndsAt` 与 `raidEndsAt` 是离开前的旧时间戳。
     - 玩家在联机玩了几分钟后点「退出联机」执行 `restoreOfflineSave()`：直接把过期的 `offlineSnapshot` 原样塞回 state，没有任何时间戳顺延或清理。
     - 下一帧 `tick` 检测到 `now() >= raid.raidEndsAt`，立刻静默判定 `defeated` 切入 5~8 分钟冷却——再叠加 Bug 1（`settleRaidMutable` 不清 `pirates` 且 `IslandMesh` 不判断 `phase === 'raiding'`），于是所有海盗**血条打不动、卫兵不攻击、原地定格卡死在岛上，只能等下一波海盗刷新才消失**！
  2. `src/store/useGameStore.ts`（第 `143` 行）：
     - `partialize` 将活跃中的 `pirateRaid` 连同旧 `pirates` 数组写入了持久化存储，跨模式切换或刷新页面若未做清理也会残留僵尸海盗。
- **修复要求**：
  1. **模式切换时安全清理活跃海盗状态**（`useGameStore.ts` `setPlayMode` / `applyOnlineSave` / `restoreOfflineSave`）：
     - 定义统一清洗函数 `sanitizePirateRaidOnRestore(raid: PirateRaidState, at: number)`：
       - 若恢复的单机档中 `raid.phase === 'warning' || raid.phase === 'raiding'`，**安全撤离海盗、不判负不扣血**：重置为 `phase: 'peace'`、`pirates: []`、`shipProgress: 0`、`targetIslandId: null`，并将 `nextEligibleAt` 设为 `Math.max(raid.nextEligibleAt, at + 45_000)`（给玩家 45 秒喘息时间），弹出轻提示「切换模式期间，海盗船已暂时退回外海」。
       - 若恢复的档处于 `victory` / `defeated`，强制保证 `pirates: []` 与 `shipProgress: 0`。
  2. **补齐必填回归单测**（`tests/`）：
     - 单测 A：海盗 HP 降至 0 后立即触发退场并在结算/清场后 `pirates.length === 0`，不会滞留到 `nextEligibleAt`。
     - 单测 B：单机 `raiding` 状态下进入联机、经过 120 秒后退出联机回到单机，`pirateRaid.phase === 'peace'` 且 `pirates.length === 0`，绝不出现卡死海盗或误判战败。

---

## 二、彻底重构「2.5D 转 3D」视觉方案（告别糊块体素饼干！）

### 2.1 为什么现行 `spriteTo3D.ts` 观感极差？（4 大核心问题）
1. **36×36 强降采样毁画质**：Google Flow 原图是极其细腻的 256×256 / 384×384 像素艺术，`spriteTo3D.ts` 把它粗暴降采样到 `36×36` 体素块，所有眼睛、毛发高光、表情、船帆补丁全部糊成粗糙色块。
2. **单张 2D 图数学挤出的先天缺陷**：单张 3/4 侧视图沿 Z 轴对称鼓起只能做出「双面镜像厚饼干」——正面发糊、侧面是拉长彩条墙、背面是正面的镜像反贴；本就带有轴测透视的树/灯塔/商船再强行挤厚，立体透视完全畸变。
3. **朝向公式错误导致螃蟹漂移**：`AnimalEntity.tsx` 第 167 行 `group.current.rotation.y = Math.atan2(dx, dz)` 假定模型朝 `+Z`，而精灵原图朝 `+X`，导致动物走动时常以「大厚侧面拉丝墙」对着镜头横着漂移！
4. **全屏关闭抗锯齿导致满屏狗牙**：`WorldCanvas.tsx` 第 75 行写了 `gl={{ antialias: false }}` 且强加 `imageRendering: 'pixelated'`，让整个 3D 岛屿、斜边、云朵、阴影边缘布满刺眼锯齿。

### 2.2 治本升级方案：【真 · 多视角 HD-2D 精灵 + 真 3D 贴图建筑 + 多层立体果树】

> **核心理念**：借鉴《八方旅人 (Octopath Traveler)》《动物森友会》《风来之国》《仙境传说 RO》等高口碑作品的黄金法则——**让 2D 像素画发挥极致精致度，让 3D 建模只做真正适合 3D 的建筑/地形/光影**，而不是硬把 2D 纸片拉厚成饼干！

| 对象类别 | v2.0 粗糙做法（废弃） | v3.0 电影级新方案 | 旋转 360° 视觉效果 |
| :--- | :--- | :--- | :--- |
| **动态生命体**<br>（6 种畜牧、3 职业人员、2 种海盗） | 36×36 单图体素挤出厚饼干 + 单朝向滑步 | **Google Flow 生成「4 方向（朝前/朝背/朝左/朝右）× 4 帧流畅行走循环 + 待机/进食/作业」高清精灵表** + **相机相对角度自动选向渲染 (`MultiViewSprite.tsx`)** | 无论相机如何 360° 旋转或角色朝任何方向走，始终呈现**真实的正面、背面、侧面高清像素原画**，眼神毛发纤毫毕现，零拉丝穿帮！ |
| **静态建筑与船只**<br>（木栅栏、码头、跨海桥、**谷仓、铁匠工坊、椰子炮哨塔、岛心灯塔、干草饲料槽、商船、海盗船**） | 把 2D 斜视图挤成 12 层厚砖块 | **Three.js 复合精致 3D 低模结构 + Google Flow 无缝像素建筑材质贴图**（斜坡木瓦屋顶、原木墙、海岛石砖、发光暖黄窗户、旋转灯塔光束、铁匠铺跳动炉火、立体帆船船体与微鼓白帆） | **100% 真 3D 建筑！** 360° 环视四面八方结构完整、光影真实立体，完美融入海岛世界！ |
| **树木与果园**<br>（橡树、椰子树、4 种果树、灌木） | 单张树图挤成畸形扁厚树块 | **真 3D 粗细渐细原木树干 + 立体双/三交叉层叠像素叶冠（Crossed Multi-Plane Canopy）+ 真实 3D 挂果小球（红苹果/甜橙/金椰/发光金桃）+ 微风摇曳顶点着色器** | 旋转 360° 树冠丰满圆润、微风吹拂树叶摇曳、果实沉甸甸挂在枝头！ |
| **全局渲染管线**<br>（`WorldCanvas.tsx` & `SkyAtmosphere.tsx`） | `antialias: false` + 方形盒子云 | 开启 **`antialias: true`、`dpr={[1, 2]}`、`ACESFilmicToneMapping`**；柔和 `PCFSoftShadowMap`；温暖阳光定向光 + 淡蓝天空反射 + 蓬松柔光低模云群 + 缓慢移动云影 | 画面立刻告别粗糙狗牙，呈现通透、柔和、高饱和治愈系精品网游质感！ |

### 2.3 相机相对四向选图算法 (`src/scene/MultiViewSprite.tsx`)
让 4 向高清精灵表在 3D 自由旋转镜头下呈现「真立体转身」的核心数学逻辑（仅 ~30 行代码，零性能开销）：
```ts
// entityYaw: 实体在世界 XZ 平面的真实朝向弧度 (Math.atan2(vx, vz)，+Z 为朝前/南，-Z 为朝背/北，+X 为朝右/东)
// cameraAzimuth: 相机当前围绕目标的水平方位角 (Math.atan2(camPos.x - pos.x, camPos.z - pos.z))
const rel = normalizeAngle(entityYaw - cameraAzimuth); // [-PI, PI]
// rel ≈ 0       -> 角色正面对着镜头 -> 使用 'front'（正面朝前帧）
// |rel| ≈ PI    -> 角色背对着镜头   -> 使用 'back'（背面朝后帧）
// rel ∈ (0, PI) -> 角色朝向镜头右侧 -> 使用 'side'，flipX = 1
// rel ∈ (-PI,0) -> 角色朝向镜头左侧 -> 使用 'side'，flipX = -1
```
- **技术红利**：只需为每个角色生成 **3 个视角（正面 `front`、背面 `back`、右侧 `side`，左侧通过 `flipX = -1` 镜像复用）**，即可无缝覆盖全部 360° 立体旋转！
- 渲染设置：`Billboard` 锁定 Y 轴竖直朝向镜头（`lockX lockZ`），保留 `NearestFilter` 与 `alphaTest: 0.5`，但外层 WebGL 画布开启 `antialias: true` 让 3D 建筑、岛屿和海面丝滑无锯齿。

---

## 三、海面、天空与岛屿环境「真实化」细节升级

### 3.1 清透风格化真实海洋 (`src/scene/Ocean.tsx` v3 重写)
彻底废弃旧版 `floor(vWorld.xz * 6.0)` 粗糙大马赛克方块，升级为**多层次、有波浪起伏、有清透水深感与阳光碎波的治愈大海**：
1. **顶点微起伏波浪（Gerstner Wave）**：
   - 将海洋平面细分提升至 `<planeGeometry args={[220, 220, 128, 128]} />`，在 Vertex Shader 中叠加 3 组不同方向和波长的柔和正弦/Gerstner 波浪，让海面真正「缓缓呼吸起伏」。
2. **三段清透水深渐变 + Google Flow 水波焦散贴图 (`tile_water_caustics.png`)**：
   - 依据像素到最近岛屿岸线的有符号距离 `shoreDist`：
     - **浅滩水（`0 ~ 2.2` 单位）**：清透薄荷浅翡翠色（`#58e0d0`），隐约叠加水下浅沙漫反射与缓慢流动的**双层水波焦散网纹（UV 双向交叉卷动采样 `tile_water_caustics.png`）**；
     - **中海（`2.2 ~ 12` 单位）**：晴朗松石海蓝（`#2799d4`）；
     - **远海（`> 12` 单位）**：沉静深蔚蓝（`#155b99`），边缘柔和融合晴空地平线菲涅尔雾效（Fresnel Reflection）。
3. **有机潮汐白浪花（不再是生硬方框！）**：
   - 给海岸距离场叠加低频 Perlin/Simplex 噪声扰动（`shoreNoise`），生成 **2 道交替推向岸边又消散的有机白色浪花带**（类似《塞尔达：风之杖》/《动物森友会》海滩拍岸），并在**商船、海盗船与码头木桩周围**单独渲染柔和环形水纹涟漪！
4. **阳光水面碎光（Specular Sun Glint）**：
   - 基于波浪法线与太阳方向向量计算高光，海面波峰自然闪烁细碎的暖金白色水光。
5. **海天动态生机点缀 (`SkyAtmosphere.tsx`)**：
   - 替换旧版方形 `<boxGeometry>` 云块，改为**柔和圆润多球簇体积云**（`icosahedronGeometry` 柔光组合 + 轻微漂浮与海面投影云影）；
   - 新增 **3~5 只高空盘旋的白色海鸥**（双翅简单扇动动画）与远海偶尔跃出的小鱼白色水花，瞬间让大海活过来！

### 3.2 岛屿地形与自然植被质感升级 (`src/scene/IslandMesh.tsx`)
- **告别纯色方盒子基座**：
  - 给岛屿外缘沙滩斜面贴上 Google Flow 生成的 **`tile_sand_shore.png`**（细腻暖金沙滩+小贝壳纹理），水下岩礁底座贴上 **`tile_cliff_rock.png`**（海蚀暖棕岩壁纹理）并略带圆角/不规则倒角层次。
- **隐藏常态网格线**：
  - 网格参考线（`lineSegments`）改为**仅在 `build` / `orchard` / `demolish` / `herd` 模式下平滑淡入显示**；平时浏览互动模式下隐藏生硬的网格框，让草地呈现自然完整的海岛草原风貌！
- **草地微生态装饰**：
  - 在非建造空草地上通过 `InstancedMesh` 撒播 40~80 簇极轻量的 3D 小草叶与点点野花，随海风 Shader 轻柔摇摆，几乎零性能消耗却极大提升画面真实感。

---

## 四、动物、人物、海盗「更真实」的行走与微动画系统

### 4.1 彻底告别「僵直直角滑步」：自然运动学引擎
1. **自由平滑曲线漫步（替代纯 90° 格中心折线）**：
   - `AnimalEntity.tsx` 与 `WorkerEntity.tsx` 取消每次只走正东/正西/正南/正北整数格的死板寻路；允许在岛屿/闭合围栏内选取**任意斜向目标点（带 0.25 格安全边缘避免贴穿栅栏）**，并在起走与停步时加入 **Smoothstep 加减速缓动**（起步渐快 → 匀速小跑 → 临近目标缓缓刹停）。
2. **4 帧步态与真实速度严格同步**：
   - 成年动物、幼崽、3 种人员、2 种海盗均接入 **4 帧循环行走序列 `[walk_0, walk_1, walk_2, walk_3]`**（左脚迈出 → 落地支撑 → 右脚迈出 → 落地支撑）。
   - 步态相位按真实位移推进：`stridePhase += actualMovedDistance * strideFrequency`，绝不会出现「原地狂蹬腿」或「站着平移滑步」！
   - 每当步态到达落地帧（`frame === 1 || frame === 3`），在脚底有 35% 概率溅起 1~2 粒极淡的**草地微尘/小草屑粒子**。
3. **细腻生命微动态（Secondary Motion）**：
   - **呼吸感**：待机状态下以 `0.45Hz` 频率叠加极轻微的呼吸缩放（`scaleY: 1 + sin(t) * 0.018`, `scaleX: 1 - sin(t) * 0.012`），动物站着也有鲜活生命力；
   - **进食/啄食/拱土演出**：成年牛羊低头吃草时伴随规律的轻微点头咀嚼节奏 + 偶发绿色嫩草叶碎屑；小鸡啄地有快速双次点啄节奏；松露小猪嗅土带小泥点微粒；
   - **转向自然过渡**：动物/人物改变行走方向时，用 `lerpAngle` 在 `0.18s` 内平滑过渡朝向角，触发 `MultiViewSprite` 从正面平滑转过侧面再到背面！
4. **移除人物身上违和的几何占位装备**：
   - 删掉 `WorkerEntity.tsx` 第 20–54 行里戳在像素小人头上的 3D 圆锥/圆柱/长方体占位几何体 (`EquipmentVisuals`)！
   - 改为：① 人物使用 Google Flow 高精多向像素作业动画；② 装备品质通过脚底极淡的**稀有度光环丝线** + 头顶悬停/选中时显示的精致**像素装备小徽章图标**（直接复用已有 `icon_sword` / `icon_shield` / `icon_crook` / `icon_watercan` / `icon_hat`）表现，协调美观百倍！

---

## 五、Batch 3 素材规划（全部由 Google Flow 生成的高精多向动画与环境材质）

> **生成策略说明**：考虑到 Google Flow 连续高频请求容易触发风控冷却，建议将 Batch 3 拆为 **Tier 1（核心优先 6 组：立刻让海面、3D 建筑、主力牛羊鸡与牧工/卫兵产生脱胎换骨的质变）** 与 **Tier 2（进阶完整 7 组：补齐其余动物、园丁与海盗四向行走表）**，每波生成 3~4 组间隔操作，稳妥高效！

### 5.1 Tier 1 核心素材（✅ 全部 6 组 53 张已通过 Google Flow 生成、切片验收并入库！）
> **开发 Agent 注意**：以下 6 组（5 张高精无缝环境/建筑材质 + 绵羊/奶牛/牧工/卫兵共 48 帧 3 视角×4 帧行走精灵）**已经全部保存在 `public/assets/` 并登记于 `ASSET_MANIFEST.json`**（预览总览见 `docs/ASSET_PREVIEW_BATCH3_TIER1.png`，全库累计 **141 张可用 PNG / 168 文件**已通过 `npm run verify:assets` 校验），**无需重新生图，直接按表内精确路径接入代码即可**！

| 编号 | 原图备份 (`public/assets/raw/`) | 已切片输出路径 (`public/assets/...`) | 数量 | 用途 |
| :---: | :--- | :--- | :---: | :--- |
| **B3-01** | `tile_water_caustics.jpg` | `textures/tile_water_caustics.png` (`512×512`) | 1 | 真实海洋水波焦散与波纹叠加贴图（`LinearMipmapLinearFilter`） |
| **B3-02** | `tile_sand_cliff_atlas.jpg` | `textures/tile_sand_shore.png`<br>`textures/tile_cliff_rock.png`<br>`textures/tile_roof_shingles.png`<br>`textures/tile_stone_brick.png` | 4 | 岛屿金色沙滩、海蚀岩壁、3D 建筑木瓦屋顶、灯塔/铁匠铺白石砖墙（均 `512×512`） |
| **B3-03** | `anim_sheep_multiview.jpg` | `sprites/anim/sheep/{front,back,side}_walk_{0..3}.png` | 12 | 绵羊 3 视角 × 4 帧真实行走循环（`256×256` 同比例底部对齐） |
| **B3-04** | `anim_cow_multiview.jpg` | `sprites/anim/cow/{front,back,side}_walk_{0..3}.png` | 12 | 奶牛 3 视角 × 4 帧真实行走循环（`256×256` 同比例底部对齐） |
| **B3-05** | `anim_rancher_multiview.jpg` | `sprites/anim/rancher/{front,back,side}_walk_{0..3}.png` | 12 | 牧场牧工 3 视角 × 4 帧真实行走循环（`256×256` 同比例底部对齐） |
| **B3-06** | `anim_guard_multiview.jpg` | `sprites/anim/guard/{front,back,side}_walk_{0..3}.png` | 12 | 护岛卫兵 3 视角 × 4 帧真实行走循环（`256×256` 同比例底部对齐） |

### 5.2 Tier 2 进阶全覆盖素材（7 组 — 补齐剩余角色多向行走与叶冠）

| 编号 | 目标原图 (`public/assets/raw/`) | 布局与背景 | 切片输出目标 (`public/assets/...`) | 说明（沿用与 Tier 1 完全一致的 4×3 提示词模板） |
| :---: | :--- | :---: | :--- | :--- |
| **B3-07** | `anim_chicken_multiview.jpg` | 4×3 `#00FF00` | `sprites/anim/chicken/{front,back,side}_walk_{0..3}.png` | 走地小鸡 3 视角 × 4 帧小碎步行走循环 |
| **B3-08** | `anim_pig_multiview.jpg` | 4×3 `#00FF00` | `sprites/anim/pig/{front,back,side}_walk_{0..3}.png` | 松露小猪 3 视角 × 4 帧小跑循环 |
| **B3-09** | `anim_alpaca_multiview.jpg` | 4×3 `#00FF00` | `sprites/anim/alpaca/{front,back,side}_walk_{0..3}.png` | 云朵羊驼 3 视角 × 4 帧轻快步态循环 |
| **B3-10** | `anim_deer_multiview.jpg` | 4×3 `#00FF00` | `sprites/anim/deer/{front,back,side}_walk_{0..3}.png` | 星光梅花鹿 3 视角 × 4 帧优雅漫步循环 |
| **B3-11** | `anim_gardener_multiview.jpg` | 4×3 `#00FF00` | `sprites/anim/gardener/{front,back,side}_walk_{0..3}.png` | 果园园丁 3 视角 × 4 帧提水壶行走循环 |
| **B3-12** | `anim_pirate_multiview.jpg` | 4×3 `#00FF00` | `sprites/anim/pirate/{front,back,side}_walk_{0..3}.png` | 海盗喽啰 3 视角 × 4 帧鬼祟冲锋行走循环（配倒地晕眩帧） |
| **B3-13** | `foliage_canopy_pack.jpg` | 2×2 `#FF00FF` | `sprites/foliage/{canopy_oak,canopy_fruit,canopy_palm,grass_tuft}.png` | 立体交叉树冠高清树叶层（用于 3D 立体真树干 + 交叉叶冠组装）与草地摇曳微草簇 |

> **向后兼容降级机制（极其重要！）**：`MultiViewSprite.tsx` 设计为**智能渐进加载**——若某物种/角色已入库 `sprites/anim/<id>/{front,back,side}_walk_{0..3}.png`，自动启用真 4 视角 × 4 帧流畅动画；若尚未生成对应 Batch 3 表，自动优雅降级使用现有 Batch 1/2 高清 2D 精灵 + 平滑呼吸与步态弹跳，**零报错、支持一边分批生图一边热替换**！

---

## 六、分阶段开发路线图（Milestone 3A ~ 3D）

### Milestone 3A：P0 海盗两大 Bug 彻底修复 + 渲染抗锯齿提质
- 修复 `IslandMesh.tsx`（仅 `phase === 'raiding'` 渲染存活/退场中海盗）、`simulation.ts`（`settleRaidMutable` 立即清空 `pirates: []`，击杀单只海盗设 `deadAt` 播 0.45s 击飞烟雾退场）与 `useGameStore.ts`（单机↔联机切换调用 `sanitizePirateRaidOnRestore` 彻底根治海盗卡岛）。
- 补齐 2 条海盗回归单元测试并通过 `npm run test`。
- `WorldCanvas.tsx` 开启 `antialias: true`、`dpr={[1, 2]}`、ACES 色调映射；将默认渲染模式从粗糙的 36×36 体素饼干切换为新的 **高清混合 3D/HD-2D 引擎**（保留旧模式仅作可选开关或彻底移除）。
- **验收**：击杀单只海盗 0.45s 内化烟消失；打赢/打输立即清场；海盗在岛上时切联机再退回单机，岛上无任何残留卡死海盗。

### Milestone 3B：真实感海洋 Shader + 柔和晴空云群 + 真 3D 复合建筑与立体果树
- 重写 `Ocean.tsx`（Gerstner 微浪 + 浅滩翡翠/中海湛蓝/深海渐变 + 接入 `tile_water_caustics.png` 焦散 + 有机双层潮汐白浪花 + 阳光碎波闪光 + 船体/码头水纹）。
- 升级 `SkyAtmosphere.tsx`（蓬松多球簇体积云 + 缓慢云影 + 高空盘旋海鸥）。
- 新建 `src/scene/Buildings3D.tsx`：用 Three.js 复合精致几何体 + 像素建筑材质贴图构建真正的 3D 立体 **海岛木谷仓、铁匠工坊（带跳动炉火）、椰子炮哨塔、岛心灯塔（带旋转暖金光束）、干草饲料槽、商船、海盗船**；升级 `OrchardEntity` 与装饰树为 **3D 树干 + 交叉多层立体叶冠 + 3D 挂果小球 + 微风摇曳**。
- `IslandMesh.tsx` 仅在建造/种植/拆除模式显示网格线，常态草地撒播随风轻摆的 `InstancedMesh` 微草簇与野花。
- **验收**：360° 旋转岛屿，海面清透波光粼粼、建筑与灯塔立体真实无纸片穿帮、果树随风轻摇，整体画面达到精品治愈 3D 游戏水准。

### Milestone 3C：真实运动学与 `MultiViewSprite` 多向行走引擎
- 实现 `src/scene/MultiViewSprite.tsx`（相机相对方位角自动切换 `front / back / side + flipX`，支持 4 帧步态同步与无缝回退兼容）。
- 重构 `AnimalEntity.tsx`、`WorkerEntity.tsx`、`PirateEntity.tsx`：
  - 自由斜向避障漫步 + 平滑加减速 + 转向阻尼插值；
  - 步频绑定真实位移 + 迈步草地微尘粒子 + 待机呼吸起伏 + 吃草点头碎屑；
  - 移除 `WorkerEntity.tsx` 中违和的 3D 圆锥/圆柱占位装备几何体，改为优雅像素装备徽章与脚底稀有度微光。
- **验收**：所有动物、人员、海盗走动丝滑流畅、不滑步、不横漂、转向自然，360° 旋镜始终清晰生动。

### Milestone 3D：全量实机 QA（并预留 Tier 2 素材一键热替换接口）
- Tier 1 全部 53 张新素材（水波焦散、4 格地貌/建筑贴图、绵羊/奶牛/牧工/卫兵 4×3 行走循环）已全部在 `public/assets/` 就绪并接入；其余 Tier 2 物种（小鸡/小猪/羊驼/梅花鹿/园丁/海盗）先由 `MultiViewSprite.tsx` 自动兼容现有 Batch 2 高清图 + 流畅呼吸/步态动效，后续补齐 Tier 2 后零代码改写自动升级为 4×3 多向动画。
- 跑通全量 `npm run typecheck`、`npm run test`、`npm run verify:assets`、`npm run build` 及 `/browser` 实机多角度视觉与海盗 Bug 回归验收。
