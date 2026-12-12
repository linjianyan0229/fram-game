import { ASSETS } from '../../config/assets';
import { ISLAND_CONFIG } from '../../config/gameConfig';
import { useGameStore } from '../../store/useGameStore';
import { islandCapacity, islandUnlockChecklist } from '../../engine/progression';
import { Coin, islandArt, islandDescriptions, islandIds, ModalFrame, number, PixelImage, rowStyle } from './uiShared';

export function IslandMapModal() {
  const active = useGameStore((state) => state.activeModal === 'map');
  useGameStore((state)=>state.coins);
  useGameStore((state)=>state.level);
  useGameStore((state)=>state.inventory);
  useGameStore((state)=>state.stats);
  const islands = useGameStore((state) => state.islands);
  const current = useGameStore((state) => state.activeIslandId);
  const setModal = useGameStore((state) => state.setModal);
  const setActiveIsland = useGameStore((state) => state.setActiveIsland);
  if (!active) return null;
  const close = () => setModal(null);
  return <ModalFrame title="群岛海图" onClose={close} wide>
    <p className="modal-note" style={{ marginTop: 0 }}>切换已拥有岛屿，购岛需满足等级、岛阶、贡品与经营条件。</p>
    <div className="island-list">
      {islandIds.map((id) => {
        const config = ISLAND_CONFIG[id];
        const island = islands[id];
        const unlocked = island.unlocked;
        const activeIsland = current === id;
        const state = useGameStore.getState();
        const missing = islandUnlockChecklist(state,id).filter(row=>!row.met);
        const reason = missing.length ? missing[0].label + ' ' + number(missing[0].current) + '/' + number(missing[0].required) : '';
        const capacity = islandCapacity(island);
        const purchase = () => {
          const state = useGameStore.getState();
          if (!state.buyIsland(id)) {
            const latest = state.islands[id];
            state.addToast(latest.unlocked ? '这座岛已经属于你了。' : state.level < config.level ? '达到 Lv.' + config.level + ' 后即可购岛。' : '金币不足，继续经营牧场积攒金币吧。', 'warning');
            return;
          }
          state.setModal(null);
        };
        return <article key={id} className={'island-row' + (!unlocked ? ' locked' : '')}>
          <div className={'island-visual ' + config.theme} aria-hidden="true"><PixelImage src={islandArt[id]} size={42} /></div>
          <div className="trade-copy">
            <strong>{config.name}{activeIsland && <span className="market-tag" style={{ marginLeft: 6 }}>当前岛屿</span>}</strong>
            <small>{island.gridSize} × {island.gridSize} · Tier {island.tier} · 畜牧 {capacity.animals} 只 · 解锁 Lv.{config.level}</small>
            <small>{islandDescriptions[id]}</small>
          </div>
          <div className="trade-actions" style={{ ...rowStyle, justifyContent: 'flex-end' }}>
            {unlocked ? <button type="button" className="wood-button blue" disabled={activeIsland} aria-current={activeIsland ? 'location' : undefined} onClick={() => { useGameStore.getState().selectAnimal(null); setActiveIsland(id); close(); }}>{activeIsland ? '所在岛屿' : '前往此岛'}</button> : <>
              <Coin value={config.price} />
              <button type="button" className="wood-button primary" disabled={!!reason} onClick={purchase} title={reason || '购买并前往' + config.name}>{reason || '购岛并前往'}</button>
            </>}
          </div>
        </article>;
      })}
    </div>
    <div style={{ ...rowStyle, marginTop: 12 }}><button type="button" className="wood-button" onClick={()=>useGameStore.getState().openPhase2Panel('island')}>升阶与完整购岛条件</button><PixelImage src={ASSETS.icons.map} alt="" /><span className="modal-note" style={{ margin: 0 }}>购买会自动切换到新岛，并为你安排基础景观。</span></div>
  </ModalFrame>;
}
