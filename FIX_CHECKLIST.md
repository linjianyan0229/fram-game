# 《创世界》首轮实机巡检修复与打磨清单 (`FIX_CHECKLIST.md`)

> **背景**：首版《创世界》已完成桌面端浏览器（`1440×900`）全流程实测，主流程（建木栅栏与闭合围栏加成、买牛羊、互动/成长/收获、商船交易与行情、群岛海图）全部跑通，**0 Console/WebGL 报错、0 资产 404**。
> 本清单汇总实机巡检与源码核查定位出的 **6 项视觉与交互细节问题**，按优先级排序并附精确文件行号与修复方案，供负责修改的 Agent 逐项落实。

---

## P1 — 明显 3D 画面瑕疵（必须修复）

### 1. 商船桅杆上方出现空白纯黄色矩形色块，且徽章压住主帆顶端
- **源码定位**：`src/scene/MerchantShip.tsx`（第 `44–56` 行）
- **根因**：
  - 第 `52–54` 行渲染了一个纯色 `<planeGeometry args={[0.6, 0.27]} /><meshBasicMaterial color="#f5bd35" />` 用于提示热销行情，但没有任何文字或贴图，画面中表现为一个悬空的黄色空白方块。
  - 外层 `<Billboard position={[0, 3.4, 0]}>` 高度偏低，圆形金币徽章刚好遮挡商船顶旗与主帆上部。
- **修复要求**：
  1. 为热销倍率标签绘制清晰文字（如 `×1.3`，动态读取 `bonus.multiplier`）：
     - **推荐方案**：用离屏 `<canvas>` 生成圆角木框/暖金底 + 深棕粗体文字 `×1.3` 的 `THREE.CanvasTexture`（设置 `SRGBColorSpace` + `NearestFilter`），按 `bonus.multiplier` 缓存后贴到标签平面上，保持纯 3D 渲染不遮挡任何 HTML 弹窗。
     - （如改用 `@react-three/drei` 的 `<Html>`，务必配置低层级 `zIndexRange={[1, 2]}`，确保绝不覆盖弹窗与 HUD。）
  2. 将商船头顶 `<Billboard>` 的 Y 坐标上移至约 `4.15 ~ 4.35`（并随 `ship` 轻晃同步或略微悬浮在桅顶上方），避免遮挡船帆与旗帜。

---

### 2. 收购商船与东侧木码头穿模重叠
- **源码定位**：`src/scene/MerchantShip.tsx`（第 `24–43` 行）
- **根因**：
  - 外层 `<group>` 位于 `[mainIsland.center[0] + mainIsland.gridSize / 2 + 3.5, 0, mainIsland.center[2] + 1.5]`（世界 `x = 7.5, z = 1.5`）。
  - 木码头子组位于相对 `[-0.9, 0.68, 0]`（旋转 `-Math.PI / 2` 后在 X 方向宽 `2.3`，覆盖世界 `x ≈ 5.45 ~ 7.75`），而宽 `4.2` 的商船精灵直接摆在相对 `[0, 0, 0]`（世界 `x = 7.5`），导致木码头直接插入商船船身，且码头西端未紧贴岛屿东岸（岛屿草地东缘位于 `x = 4.0`，沙滩边缘约 `x = 4.58`）。
- **修复要求**：
  1. **重新对齐木码头**：将木码头向西挪近主岛东岸，使其稳固衔接在岛屿东侧边缘（如覆盖世界 `x ≈ 4.1 ~ 6.2`，顶面高度与草地齐平或略低于 `0.70`），并给码头甲板贴上 `ASSETS.textures.wood`（`/assets/textures/tile_wood_plank.png`）与深棕木桩，提升与整岛像素风格的一致性。
  2. **外移商船消除穿模**：将 `ship` 分组（及头顶徽章）相对码头再向海面外侧偏移（例如世界 `x ≈ 8.2 ~ 8.6, z ≈ 1.8 ~ 2.1`），确保在默认视角及自由旋转镜头时，商船完整停泊在码头外侧海面、无木板穿插船体。
  3. **加分项**：在商船正下方海面处（`y = OCEAN_Y + 0.02`）增加一块压扁的半透明深蓝椭圆形水影（`opacity: 0.25`, `depthWrite: false`），让帆船更稳重地“浮在水面上”。

---

## P2 — 美术统一性与核心 UI 交互打磨

### 3. 3D 木栅栏色调过暗偏红棕，与暖蜂蜜原木风格不统一
- **源码定位**：`src/scene/WoodenFenceSystem.tsx`（第 `14–15` 行、第 `37` 行）
- **根因**：`/assets/textures/tile_wood_plank.png` 本身已具备温暖原木色，第 `15` 行再乘以偏深的 `color: '#9f6b3e'`，造成二次压暗，渲染出来偏深红褐，与码头及清新草地反差过大。
- **修复要求**：
  - 将 `wood` 材质的 `color` 调整为 `'#f6e5ce'` 或 `'#ffffff'`（桩顶帽改为 `'#ffe8c6'`），还原原木贴图本身的明快治愈暖色调；可适当把 `roughness` 设为 `0.92` 以呈现柔和阳光高光。

---

### 4. 「建造」子面板横向截断严重，且「收起」按钮被挤出可见区域
- **源码定位**：
  - `src/components/ui/BuildSubPalette.tsx`（第 `20–46` 行）
  - `src/index.css`（第 `66–70` 行、第 `135–147` 行）
- **根因**：
  - `src/index.css` 第 `136` 行将每张 `.palette-item` 固定为 `flex: 0 0 270px; width: 270px;`，而 `.palette` 最大宽度被限制在 `710px`（`270 × 3 = 810 > 710`），导致桌面端刚点开「建造」时第 3 张卡片右侧就被截断，第 4~7 张锁定卡片和位于列表末尾的「收起」按钮全在横向滚动区外。
- **修复要求**：
  1. 在 `BuildSubPalette.tsx` 中调整结构：外层 `.palette` 改为 `display: flex; align-items: stretch;`，内部拆分为：
     - **左侧横向滚动列表**（`.palette-scroll`：`display: flex; gap: 8px; overflow-x: auto; flex: 1; min-width: 0;`）放所有建造/养殖卡片；
     - **右侧固定区域**放置「收起」按钮（`flex-shrink: 0`），保证无论卡片多长，「收起」按钮始终常驻可见、无需滚动即可一键关闭。
  2. 桌面端适度紧凑卡片宽度并放宽托盘上限（例如 `.palette` `max-width: min(920px, calc(100vw - 24px))`，`.palette-item` 宽 `210px ~ 225px`），让 1440px 屏幕下能清晰完整呈现多张卡片而不生硬截断；移动端保留顺滑横滑体验。

---

### 5. 商船「产物收购」价格展示混淆单价与总价
- **源码定位**：`src/components/ui/MerchantModal.tsx`（第 `11–38` 行）
- **根因**：
  - `produceSellRow` 仅计算并展示了全部库存的合并报价 `produceQuote(state, type, count, now)`（例如库存 2 份羊毛显示 `65 金币 · +12 XP`），但玩家点击旁边的 `卖 1 份` 实际只入账 `33 金币 · +6 XP`，界面上未标明单价，易产生误解。
- **修复要求**：
  1. 同时计算单份报价 `const unitQuote = produceQuote(state, type, 1, now);`。
  2. 在主报价行清晰展示：**`单价 {number(unitQuote.coins)} 金币 (+{number(unitQuote.xp)} XP)`**；当 `available > 1` 时补充显示 **`· 全部可卖 {number(quote.coins)} 金币`**（库存为 0 时依然能看到当前热销单价，更利于经营决策）。

---

## P3 — 对比度、细节文案与首屏稳态 Polish

### 6. UI 对比度、英文残留、图标首帧闪烁与首屏布局稳态
请顺手一并修正以下 4 处小细节：

- **6a. 禁用按钮对比度偏低 & 海图弹窗重复文案**
  - **定位**：`src/index.css`（第 `30–33` 行）、`src/components/ui/IslandMapModal.tsx`（第 `38–46` 行）
  - **修改**：
    - 给 `.wood-button:disabled` 指定明确的高可读禁用配色（如 `background: #e2d6bf; color: #705c45; border-color: #9e886c; opacity: 1; filter: none;`），避免绿底白字叠加 `opacity: .52` 变灰白糊成一片。
    - 在 `IslandMapModal.tsx` 中删除第 `40` 行与第 `45` 行按钮文案重复的 `{!unlocked && reason && <small>{reason}</small>}`（保留按钮上的清晰状态文字即可）。
- **6b. 实体检查器提示文案英文泄漏**
  - **定位**：`src/components/ui/EntityInspector.tsx`（第 `78` 行）
  - **修改**：将 `title={animal.readyProduceCount > 0 ? '收获一份' + config.produce : '等待产物成熟'}` 中的 `config.produce`（值为 `'wool'`/`'milk'`）替换为 `produceNames[config.produce]`（即 `'羊毛'`/`'牛奶'`）。
- **6c. 顶部「海图」按钮对齐 & 常用图标预加载**
  - **定位**：`src/index.css`（第 `55` 行）、`src/App.tsx`
  - **修改**：
    - 给 `.hud-action` 统一加上 `display: inline-flex; align-items: center; gap: 6px;`，保证「海图」按钮图标与文字垂直居中对齐。
    - 在应用挂载时预热加载高频 UI 精灵（`ASSETS.icons.*` 及 `ASSETS.animals.*.babyIdle / adultIdle`、`ASSETS.captain`），避免首次点开 `EntityInspector` 第一帧偶现图标晚一帧显示。
- **6d. 首屏初始化避免底部短暂露底条**
  - **定位**：`src/index.css`（第 `18, 23` 行）、`src/scene/WorldCanvas.tsx`（第 `73–80` 行）
  - **修改**：确保 `html, body, #root, .game-shell` 使用 `height: 100dvh; height: 100%;` 且 `<Canvas>` 内部 `<canvas>` 元素设置为 `display: block;` 消除行内元素基线空隙，避免加载瞬间在视口底端闪出约 `20px` 的浅蓝底色条。

---

## 验收标准（修改完成后请逐项确认）

1. **静态检查与构建**：
   - `npm run typecheck` 通过（0 错误）
   - `npm run test` 通过
   - `npm run build` 通过（0 错误）
2. **浏览器实机视觉验收（`1440×900` 桌面端 + `390×844` 窄屏）**：
   - [ ] 商船桅杆上方无空白黄色块，热销倍率（如 `×1.3`）清晰可读且不压住主帆。
   - [ ] 东侧木码头紧贴主岛边缘，商船稳稳停靠在码头外侧海面，无任何穿模。
   - [ ] 3D 木栅栏呈温暖明快的蜂蜜原木色，与原木码头和草地协调统一。
   - [ ] 打开「建造」子面板时卡片清晰完整，「收起」按钮始终固定可见不随横滚消失。
   - [ ] 商船弹窗的羊毛/牛奶清楚标出单价与全部可卖总价。
   - [ ] 禁用按钮文字清晰易读，`EntityInspector` 与 `IslandMapModal` 无英文泄漏、无重复文案、无图标首帧空白，全程 0 Console Error / 0 404。
