import { BUILD_CONFIG, ISLAND_CONFIG } from '../../config/gameConfig';
import { useGameStore } from '../../store/useGameStore';
import { buildItems, islandIds, ModalFrame } from './uiShared';

export function LevelUpModal() {
  const active = useGameStore((state) => state.activeModal === 'level');
  const notice = useGameStore((state) => state.levelUpNotice);
  const level = useGameStore((state) => state.level);
  const setModal = useGameStore((state) => state.setModal);
  if (!active) return null;
  const reached = notice ?? level;
  const unlocked = [
    ...buildItems.filter((key) => BUILD_CONFIG[key].level === reached).map((key) => ({ label: BUILD_CONFIG[key].name, description: '牧场建筑与装饰' })),
    ...islandIds.filter((id) => ISLAND_CONFIG[id].level === reached).map((id) => ({ label: ISLAND_CONFIG[id].name, description: '新岛屿可供购买 · ' + ISLAND_CONFIG[id].price.toLocaleString('zh-CN') + ' 金币' })),
  ];
  const close = () => setModal(null);
  return <ModalFrame title="恭喜升级！" onClose={close}>
    <div className="level-celebration">
      <div className="level-medal" aria-label={'达到等级 ' + reached}>Lv.{reached}</div>
      <strong style={{ fontSize: 18 }}>你的海岛牧场迈入新阶段</strong>
      <span className="muted">现在可以经营更多设施与岛屿了。</span>
    </div>
    <h3 style={{ margin: '4px 0 9px' }}>本级解锁</h3>
    {unlocked.length ? <div className="trade-list">
      {unlocked.map((item) => <div key={item.label} className="trade-row" style={{ gridTemplateColumns: '1fr' }}><div className="trade-copy"><strong>✨ {item.label}</strong><small>{item.description}</small></div></div>)}
    </div> : <p className="modal-note">继续建造、照料牛羊和交易，逐步扩展你的岛屿。</p>}
    <section className="level-rewards" aria-label="等级经营奖励">
      <h3>等级经营奖励</h3>
      <div className="trade-row level-reward"><div className="trade-copy"><strong>Lv.4 · 产物与售卖价值 +10%</strong><small>{reached >= 4 ? '已解锁，持续生效' : '达到 Lv.4 后解锁'}</small></div></div>
      <div className="trade-row level-reward"><div className="trade-copy"><strong>Lv.5 · 牛羊成长与产速 +15%</strong><small>{reached >= 5 ? '已解锁，持续生效' : '达到 Lv.5 后解锁'}</small></div></div>
      <div className="trade-row level-reward"><div className="trade-copy"><strong>Lv.6 · 大师装备图纸</strong><small>{reached >= 6 ? '船长帽与海盗王弯刀可在工坊打造' : '达到 Lv.6 后解锁'}</small></div></div>
      <div className="trade-row level-reward"><div className="trade-copy"><strong>Lv.7 · 联机交易税降至 3%</strong><small>{reached >= 7 ? '卖家交易结算自动生效' : '达到 Lv.7 后解锁'}</small></div></div>
      <div className="trade-row level-reward"><div className="trade-copy"><strong>Lv.8 · 黄金产出概率 +8%</strong><small>{reached >= 8 ? '高心情动物持续生效' : '达到 Lv.8 后解锁'}</small></div></div>
    </section>
    <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}><button type="button" className="wood-button primary" data-autofocus onClick={close}>继续经营</button></div>
  </ModalFrame>;
}
