# 《创世界》v2.0（进度 2）实机巡检修复清单 (`FIX_CHECKLIST_V2.md`)

> 2026-12-12：P1～P3 全部修复并完成自动化和浏览器验收，详见 [修复与验收记录](docs/FIX_CHECKLIST_V2_RESULT.md)。

> **背景**：进度 2（`v2.0.0`）已完成全栈浏览器（`1440×900`）与后端联机接口实机巡检，主流程（2D 转 3D 体素与 2.5D 纸片切换、6 种畜牧与四维照料、果园、4 座岛屿与升阶 Checklist、3 职业人员与 10 种铁匠装备、单机三档海盗与岛心灯塔、联机账号/三大排行榜/P2P 交易市场/WebSocket）全部跑通，**0 Console / WebGL 报错、0 HTTP 404/500**。
> 本清单汇总实机巡检并已逐行核对源码确认的 **6 项边界缺陷与体验打磨项**，按优先级排序，供负责修改的 Agent 精准落地。

---

## P1 — 明确功能与文案 Bug（必须修复）

### 1. 「建造」子面板混入了 0 金币的废墟与焦黑树桩
- **源码定位**：
  - `src/components/ui/uiShared.tsx`（第 `11` 行）
  - `src/components/ui/BuildSubPalette.tsx`（第 `28` 行）
  - `src/config/gameConfig.ts`（第 `27–28` 行）
- **根因**：
  - `uiShared.tsx` 第 11 行直接导出 `export const buildItems = Object.keys(BUILD_CONFIG) as BuildableType[];`，将仅用于海盗破坏生成的内部占位建筑 `ruin_damaged`（冒烟的废墟，0 金币）和 `tree_stump_damaged`（焦黑树桩，0 金币）也一并暴露到了玩家「建造」子面板中（尽管 `useGameStore.ts` 第 54 行 `placeStructure` 已拦截禁止放置）。
- **修复要求**：
  - 在 `uiShared.tsx` 第 11 行过滤掉不可手动建造的损毁占位项：
    ```ts
    export const buildItems = (Object.keys(BUILD_CONFIG) as BuildableType[]).filter(
      (key) => key !== 'ruin_damaged' && key !== 'tree_stump_damaged',
    );
    ```
  - 同时确认其他引用 `buildItems` 的位置（如 `TopHud.tsx` 升级预告）也不会误显示废墟或残桩。

---

### 2. 旧版 v1 存档升级至 v2 后，首次获取经验触发 `Lv.3 → Lv.2` 反向降级
- **源码定位**：
  - `src/store/useGameStore.ts`（第 `34–35` 行、`migrateSave` 第 `36–41` 行）
  - `src/config/gameConfig.ts`（第 `3` 行 `LEVEL_XP`）
- **根因**：
  - 进度 1 的 `LEVEL_XP` 为 `[0, 100, 300, 700, 1400]`，进度 2 扩展为 `[0, 120, 380, 900, 1900, 3600, 6200, 10000]`。
  - 当旧版存档携带 `level: 3, xp: 350` 进入 v2 时，`migrateSave` 保留了 `level: 3`，但首次收获触发 `xpPatch(state, earned)`（第 35 行）直接执行 `const level = levelForXp(xp)`，导致玩家等级瞬间从 `Lv.3` 被降回 `Lv.2`，随后卖货又重新弹升级。
- **修复要求**：
  1. 在 `useGameStore.ts` 第 35 行 `xpPatch` 中确保等级**只升不降**：
     ```ts
     const level = Math.max(state.level, levelForXp(xp));
     ```
  2. 在 `migrateSave` 中同样做一次兜底对齐：若旧档 `level` 高于新曲线 `LEVEL_XP[level - 1]`，可保留旧 `level` 并将 `xp` 抬升至 `Math.max(value.xp ?? 0, LEVEL_XP[level - 1] ?? 0)`，避免经验条出现负数或进度倒退。

---

### 3. 售卖产物成功 Toast 泄露英文物品 Key（如 `售出 wool 6 份`）
- **源码定位**：`src/store/useGameStore.ts`（第 `67` 行）
- **根因**：
  - `sellProduce` 生成 Toast 时直接拼接了原始英文 ID `type`：
    `message('售出 ' + type + ' ' + count + ' 份，获得 ' + quote.coins + ' 金币', 'success')`
- **修复要求**：
  - 引入 `ITEM_NAMES`（来自 `../engine/items`），将提示文案改为：
    ```ts
    message('售出 ' + (ITEM_NAMES[type] ?? type) + ' ' + count + ' 份，获得 ' + quote.coins + ' 金币', 'success')
    ```

---

### 4. 商船「产物收购」列表中普通桃与黄金品质桃重名（均显示「黄金仙桃」）
- **源码定位**：
  - `src/components/ui/uiShared.tsx`（第 `12` 行 `produceNames`）
  - `src/engine/items.ts`（第 `4–5` 行 `ITEM_NAMES`）
- **根因**：
  - `uiShared.tsx` 第 12 行中 `peach: '黄金仙桃'` 与 `golden_peach: '黄金仙桃'` 完全重名，导致商船面板同时出现两行名为「黄金仙桃」的商品（分别为 145 金币和 290 金币），且与 `items.ts`（`golden_peach: '黄金品质仙桃'`）不一致。
- **修复要求**：
  - 统一 `src/engine/items.ts`、`src/components/ui/uiShared.tsx`、`src/components/ui/Phase2Panel.tsx`（第 25 行 `fruitName`）的中文命名（推荐统一直接复用 `ITEM_NAMES`，消除多处重复映射）：
    - `peach`: `'金桃'`（或 `'甜仙桃'`）
    - `golden_peach`: `'黄金仙桃'`（或 `'极品金桃'`）
  - 确保所有 21 种产物/水果/黄金产物在商船、仓库、市场与提示文案中的中文名 100% 唯一且一致。

---

## P2 — 底部托盘排版与交互体验优化

### 5. 「畜牧 / 果园」底部子面板左侧切页按钮微裁切，且卡片贴近/压住右侧「收起」
- **源码定位**：
  - `src/components/ui/BuildSubPalette.tsx`（第 `25–59` 行）
  - `src/phase2.css`（第 `122–124` 行 `.p2-online-subtabs`）
  - `src/index.css`（第 `66–70` 行、第 `135–150` 行 `.palette` / `.palette-scroll` / `.palette-collapse`）
- **根因**：
  - `BuildSubPalette.tsx` 第 26 行复用了原本给弹窗横向滚动栏设计的 `.p2-online-subtabs`（带 `overflow-x: auto` 且未设 `flex-shrink: 0`），放进横向 flex 容器 `.palette` 后被中间的 `.palette-scroll` 挤压，出现微小横向滚动条；同时 `.palette-scroll` 右侧缺少安全内边距，导致在 `果园` 页第 4 张卡片（`黄金桃树`）紧贴/微压右侧固定「收起」按钮。
- **修复要求**：
  1. 在 `BuildSubPalette.tsx` 中给左侧 `畜牧`/`果园` 切换组使用专用样式类（如 `.palette-mode-switch`：`display: flex; flex-direction: column; justify-content: center; gap: 4px; flex: 0 0 auto;`），保证按钮不压缩、不产生滚动条，且选中态（`aria-pressed="true"`）清晰高亮。
  2. 为 `.palette-scroll` 补齐 `min-width: 0; flex: 1 1 auto; padding-right: 4px;` 并确认 `.palette-collapse` 具有 `flex: 0 0 auto; align-self: stretch;`，使卡片列表与两侧固定控件清晰分隔、绝不重叠。

---

## P3 — 联机存活榜信息完整度与局部交互细节

### 6. 存活时间榜阶段说明、海盗战报间距与东岸点击热区微调
- **6a. 联机「当前存活 / 历史最长」榜单补充 7天/30天 海盗阶段演进提示**
  - **定位**：`src/components/ui/OnlineHubModal.tsx`（第 `148–152` 行）
  - **修改**：当 `board === 'current' || board === 'best'` 时，在榜单顶部或底部补充一行清晰说明条（如：`联机海域演进：0~7 天 🟢治愈 → 7~30 天 🟠普通 → 满 30 天 🔴危险（服务端权威计时）`），并给每行右侧的阶段图标加上 `title`（如 `当前阶段：治愈/普通/危险`）。
- **6b. 海盗战报网格间距与窄屏可读性**
  - **定位**：`src/phase2.css`（第 `85–87` 行 `.p2-report-grid`）
  - **修改**：将 `.p2-report-grid` 调整为 `gap: 8px 14px;` 并给每个 `span` 增加浅底胶囊或轻微底边框，避免数据列视觉拥挤。
- **6c. 商船透明点击热区略大，易遮挡东岸动物点击**
  - **定位**：`src/scene/MerchantShip.tsx`（透明点击命中平面）
  - **修改**：适度收紧商船不可见点击平面尺寸或略微外移其 X 中心，避免玩家点击主岛东侧边格的绵羊/奶牛时误触打开商船弹窗。

---

## 验收标准（修改完成后请逐项确认）

1. **静态检查与自动化测试**：
   - `npm run typecheck` 通过（前后端 0 错误）
   - `npm run test` 通过（新增 1 条单测覆盖「旧版 v1 存档 `level: 3, xp: 350` 升级至 v2 后首次收获不会降级为 `Lv.2`」）
   - `npm run build` 通过（0 错误）
   - `npm run verify:assets` 通过（`109/109` 文件、`88/88` PNG）
2. **浏览器实机复检（`1440×900`）**：
   - [x] 打开「建造」子面板不再出现「冒烟的废墟」「焦黑树桩」。
   - [x] 售卖任意产物 Toast 显示正确中文名称，无 `wool`/`milk` 等英文键名。
   - [x] 商船列表中普通桃与黄金品质桃名称清晰区分不重复。
   - [x] 「畜牧 / 果园」底部子面板左侧切页无滚动条截断，第 4 张果树卡片与右侧「收起」互不遮挡。
   - [x] 联机「当前存活 / 历史最长」榜单展示 7天/30天 海盗阶段演进提示；全程 0 Console Error / 0 404 / 0 500。
