# 《创世界》v3.0 渲染性能优化与防掉帧专项方案 (`PERF_OPTIMIZATION_PLAN.md`)

> **目标**：在不牺牲 v3.0「真实感海洋 + 真 3D 贴图建筑 + 多向 HD-2D 精灵」视觉品质的前提下，彻底解决**纹理/标记过多、DrawCall 偏高、阴影与海洋片元过重、每 250ms 全场景 React 重渲染**造成的掉帧与卡顿问题，在普通笔记本/核显 1440×900 屏幕下稳跑 **55~60 FPS**。

---

## 一、性能瓶颈根因汇总（源码核实）

| 优先级 | 瓶颈模块 | 源码位置 | 实测根因 | 预期收益 |
| :---: | :--- | :--- | :--- | :--- |
| **P0** | 250ms 全 3D 树重渲染 | `simulation.ts:28-62`<br>`WorldCanvas.tsx:45`<br>`IslandTerrain.tsx:165` | 每次 `tick` 深拷贝全部 `islands/structures/orchardPlots`，触发整棵 3D 场景树每秒 4 次全量 React diff 与 80 格草地重算 | 消除周期性卡顿，主线程 CPU 耗时降 **70%+** |
| **P0** | 海洋 Shader 远海空转 + `dpr=2` 像素 4 倍暴涨 | `WorldCanvas.tsx:77`<br>`Ocean.tsx:71-135, 198` | `dpr=[1,2]` + `128×128` 网格 + 占屏 80% 的远海像素仍白算 2 次焦散采样、噪声与 6 轮 `pow/exp` 涟漪 | GPU 片元与顶点耗时直降 **60%~70%** |
| **P0** | 散图纹理 90+ 张 + 重复上传显存 + 满地有机肥标记 | `textureLoader.ts:21-27`<br>`MultiViewSprite.tsx:57-63, 101`<br>`IslandEntities.tsx:113-132` | 4 角色占 48 张独立纹理且切帧改 `material.needsUpdate`；同贴图不同 repeat 重复加载显存；有机肥无限堆满草地（25+ 个 = 75+ DrawCall） | GPU 纹理数降 **65%+**，消除纹理切换抖动与草地杂乱 |
| **P0** | 建筑/栅栏/树未合批 + 过度 `castShadow` + 实时点光源 | `Buildings3D.tsx`<br>`Trees3D.tsx:144`<br>`WoodenFenceSystem.tsx`<br>`SkyAtmosphere.tsx:177` | 单座哨塔 34 Mesh、船 26 Mesh、草槽 18 Mesh、树 28 Mesh；云群（2,800 面）与透明测试树叶全开 `castShadow`；3 盏额外实时点/聚光灯 | DrawCall 从 **400~600+ 降至 <120**，阴影图耗时降 **70%** |
| **P1** | 每实体自带 6 个独立粒子 Mesh | `MultiViewSprite.tsx:166-170` | 15 只动物/人员额外产生 90 个独立 Mesh 与每帧 `worldToLocal` | 减少 90+ 场景节点与 DrawCall |

---

## 二、P0 级核心优化改造清单（按收益最高顺序实施）

### 优化 1：斩断每 250ms 全 3D 场景树 React 级联重渲染
1. **结构共享（Structural Sharing）替代无脑深拷贝**（`src/engine/simulation.ts`）：
   - 改造 `cloneState`：仅在某座岛的 `structures`、`orchardPlots`、`enclosedCells`、`damagedCells`、`memorials`、`manureDrops` **真正发生增删改时**才创建新对象/新数组，未变动字段直接复用原引用！
2. **精细化 Zustand 订阅 + `React.memo` 隔离静态 3D 组件**：
   - `WorldCanvas.tsx`：不要订阅整个 `state.islands`，改按固定 4 个 `ISLAND_IDS` 渲染 `<IslandSlot id={id} />`，每个岛内部只订阅自身必要字段。
   - 对 `IslandTerrain`、`MeadowDetails`、`WoodenFenceSystem`、`PropBillboard`、`Buildings3D`、`Tree3D` 全部使用 `React.memo`（仅当 `island.gridSize` / `island.structures` / `island.orchardPlots` 引用真正改变时重渲染）。
   - `App.tsx`：非海盗战斗期将逻辑 `tick` 间隔从 `250ms` 放宽至 `500ms`（海盗 `warning`/`raiding` 时保持 `250ms`），主线程 GC 压力减半。

---

### 优化 2：大幅压缩纹理数量、消除显存重复与限制有机肥标记
1. **多向角色散图合并为单张精灵图集（Sprite Atlas）**：
   - 扩展 `scripts/process_assets.py`：在保留单帧兼容性或直接替换的同时，为每个 4×3 角色（`sheep`、`cow`、`rancher`、`guard`）输出 **1 张透明精灵图集 `public/assets/sprites/anim/<id>/atlas_4x3.png`（`1024×768`，每格 `256×256`）**。
   - `MultiViewSprite.tsx` 优先加载单张 `atlas_4x3.png`（角色总纹理数从 **48 张骤降至 4 张**！），切帧时**不再替换 `material.map` 或置 `material.needsUpdate = true`**，改为直接修改 PlaneGeometry 的 4 个 UV 顶点坐标（或简单 `onBeforeCompile` / `ShaderMaterial` 的 `uniform vec4 uUvRect`），实现 **0 纹理切换开销**！
2. **消除同源贴图重复加载显存**（`src/engine/textureLoader.ts`）：
   - 底层按 `path` 缓存唯一一张主纹理（同一张 `Image` / `THREE.Source`）；需要不同 `repeat` 时通过 `base.clone()` 共享同一个 `base.source`（GPU 显存只上传 1 份，而不是现在的 3~4 份！）。
3. **地面有机肥标记软上限 + 一键收获联动 + 共享几何体**（`src/engine/simulation.ts`、`src/store/useGameStore.ts`、`src/scene/IslandEntities.tsx`）：
   - 单座岛屿的 `manureDrops` 数量上限设为 **`6` 个**；当某岛地面已满 6 个时，动物新产出的有机肥直接记入该岛已有掉落堆叠数量（`amount += 1`）或直接自动入库（避免草地堆满 20~30 个白圆标记！）。
   - `harvestAll`（「一键收获」按钮）顺带一键收取全部岛屿地面有机肥。
   - `ManureDrop` 组件将 `CircleGeometry`、`PlaneGeometry`、白色背景 `MeshBasicMaterial` 提升为模块级单例共享，避免 6 个气泡反复创建 18 个几何体与材质。

---

### 优化 3：合并 3D 静态几何体、实例化木栅栏、阴影与光源瘦身
1. **阴影投射精准瘦身（GPU 帧率暴涨关键！）**：
   - **`SkyAtmosphere.tsx` 第 177 行**：立即移除 `cloud-clusters` 上的 `castShadow`（海面 Shader 已手算云影，草地轻微云影可忽略或用轻量叠加，直接砍掉 2,800 个每帧重绘阴影面的高空球体！）。
   - **`Trees3D.tsx` 第 144 行**：立即移除 6 片交叉 `alphaTest` 树叶的 `castShadow`（脚底已有 `ContactShadow`，关闭 `alphaTest` 透明阴影能省下极高的 GPU 像素填充与 Early-Z 失效开销！仅保留树干 `castShadow` 或统一用柔和接触影）。
   - **`Buildings3D.tsx`**：仅大型主墙体、斜坡屋顶、塔身、船体保留 `castShadow`；所有细小零件（干草槽 9 根干草丝、哨塔 7 根梯子横档与斜撑、窗户窗框、船舷细柱、绳索、灯笼小柱、果实小柄）全部**移除 `castShadow`**。
2. **移除冗余实时动态点光源 / 聚光灯**：
   - `Buildings3D.tsx` 中 `smithy-forge-light` (`pointLight`)、`lighthouse-lantern-light` (`pointLight`)、`lighthouse-beacon-spot` (`spotLight`) 在全场景里会强迫每一个 `MeshStandardMaterial` 额外叠加 3 盏实时光照计算！
   - 铁匠铺已有跳动自发光火焰（+ 脚底一块静态暖橙光晕贴片），灯塔已有半透明旋转体积光锥与自发光灯芯——**默认（流畅/均衡画质）移除这 3 盏实时光源**，仅保留「1 盏太阳 `directionalLight` + 1 盏 `hemisphereLight`」，画面几乎无差，GPU 片元计算量直接腰斩！
3. **几何体合批与实例化（大幅压低 DrawCall）**：
   - **`WoodenFenceSystem.tsx`**：改用 2 个 `<instancedMesh>`（木桩 + 横梁），无论岛上铺 10 根还是 60 根木栅栏，永远只占 **2 次 DrawCall**！
   - **`Buildings3D.tsx`**：使用 `three/examples/jsm/utils/BufferGeometryUtils.js` 的 `mergeGeometries` 按材质（木、瓦、石、纯色）将 `Barn3D`、`Smithy3D`、`Watchtower3D`、`HayTrough3D`、`Lighthouse3D`、`SailingShip3D` 的静态部件在模块级预合并并缓存共享：
     - 单座哨塔：`34 DrawCall → 3~4 DrawCall`
     - 单艘商船：`26 DrawCall → 4~5 DrawCall`
     - 单座谷仓/铁匠铺：`16~20 DrawCall → 3~4 DrawCall`
     - 单座干草槽：`18 DrawCall → 2 DrawCall`
   - **全局共享微尘粒子池**：移除 `MultiViewSprite.tsx` 第 166–170 行每只实体自带的 6 个 `<mesh>`，在 `VfxOverlay3D.tsx` 中新建 1 个全局 `<instancedMesh max={48}>` 处理全部行走微尘与吃草草屑（总计 1 次 DrawCall！）。

---

### 优化 4：海洋 Shader 远海早退 + 网格减半 + 三档画质设置
1. **`Ocean.tsx` 高性价比加速**：
   - 海洋网格细分从 `128×128`（32,768 三角形）降为 **`64×64`**（8,192 三角形，波浪波长 6.6~18m，64×64 曲面毫无折角感，顶点计算直降 **75%**！）。
   - **片元着色器近岸分支早退（最立竿见影！）**：
     - 焦散纹理采样 (`uCaustics`) 与双层海岸白浪花 (`foamA / foamB`) 只在 `depth < 5.0` 的近岸生效；在 `fragmentShader` 中加入 `if (depth < 5.0) { ... }`，直接让全屏 **75% 的远海像素跳过 2 次 512 纹理采样与 2 次噪声计算**！
     - 涟漪循环 `uRipples` 先做粗半径平方距离快判（`if (dot(q, q) < 12.0)`）再跑 `sin / pow / exp`，避免远海像素白跑 6 次幂函数！
2. **`WorldCanvas.tsx` DPR 封顶与三档画质开关（接入「设置」面板）**：
   - 将默认 `dpr` 从 `[1, 2]` 改为 **`[1, 1.5]`**（在 2K/Retina 屏上像素量减少 44%，画面依旧锐利清晰）。
   - 在 `SettingsPanel` 新增 **「画质档位」**（持久化保存，默认 `balanced` 均衡档）：
     | 画质档位 | `dpr` | 抗锯齿 | 阴影贴图 | 海洋网格 | 草地微草上限 | 实时点光源 |
     | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
     | **流畅 (`low`)** | `[1, 1]` | 关闭 | `512`（或关闭仅留接触影） | `48×48` | `24` 簇 | 关闭 |
     | **均衡 (`balanced`，默认)** | `[1, 1.5]` | 开启 | `1024` (`PCFShadowMap`) | `64×64` | `56` 簇 | 关闭 |
     | **高清 (`high`)** | `[1, 2]` | 开启 | `2048` (`PCFSoftShadowMap`) | `96×96` | `80` 簇 | 开启 |

---

## 三、开发期性能监控与验收红线

1. **内置轻量性能指示器（按 `F3` 键切换显示，默认隐藏）**：
   - 利用 `useThree(({ gl }) => gl.info)` 每秒刷新一次：`FPS | DrawCalls | Triangles | Textures | Geometries`，方便直接量化优化前后对比。
2. **硬性验收指标（`1440×900` 桌面端，均衡画质，2 座已解锁岛 + 20 栅栏 + 4 建筑 + 8 动物 + 2 人员）**：
   - [x] `gl.info.render.calls`（DrawCalls）：**`≤ 120`**（优化前约 `350~550+`）
   - [x] `gl.info.memory.textures`（GPU 纹理总数）：**`≤ 45`**（优化前 `90+`）
   - [x] 帧率稳定 **`≥ 55 FPS`**，连续观察 15 秒无每 250ms 规律性掉帧尖峰
   - [x] 地面有机肥标记单岛 **`≤ 6` 个**，且「一键收获」同步收取
   - [x] `npm run typecheck`、`npm run test`、`npm run verify:assets`、`npm run build` 全绿通过，浏览器 0 Console / WebGL 报错


## 本机验收记录（2026-12-12）

P0–P2 改造及海盗按钮冷却提示已完成。1440×900、均衡档、DPR 1.5、规定实体场景的 16 秒 F3 实测：DrawCalls 最高 93、纹理最高 23、最低 208.6 FPS，Console / WebGL 错误 0；四项必需检查与浏览器回归通过。测试硬件为 RTX 4050 Laptop，尚未覆盖核显，且仍观察到孤立长帧。完整实现清单、原始数据位置与实测限制见 [渲染性能验收记录](docs/PERF_OPTIMIZATION_ACCEPTANCE.md)。
