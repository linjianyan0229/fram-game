import { Check, LockKeyhole } from 'lucide-react';
import { BUILD_CONFIG, BUILDING_UPGRADE_CONFIG, ISLAND_CONFIG, ORCHARD_CONFIG } from '../../config/gameConfig';
import { buildingUpgrade, structureRefund } from '../../engine/buildings';
import { useGameStore } from '../../store/useGameStore';
import type { IslandId, StructureState } from '../../types/game';
import { buildDescriptions, number, PixelImage } from './uiShared';

function currentEffect({ type, level = 1 }: StructureState) {
  switch (type) {
    case 'barn_shed':
      if (level === 3) return '每 5.6 秒自动收获本岛畜产和成熟水果，两者售价均为 1.35×。';
      if (level === 2) return '每 8 秒自动收获本岛畜产和成熟水果，畜产售价 1.28×。';
      return '每 8 秒自动收获本岛畜产，畜产售价 1.20×。';
    case 'smithy':
      if (level === 1) return '在「人员」页打造雇员装备。';
      return '锻造费 −' + (level === 2 ? 15 : 25) + '%，20% 概率返还 1 份主材料。' + (level === 3 ? '本岛雇员攻防、效率与体力上限 +8%。' : '');
    case 'watchtower':
      if (level === 3) return '伤害 50 · 间隔 1.4 秒 · 射程 3.5 格 · 眩晕 1 秒 · 1.2 格内溅射 50%';
      if (level === 2) return '伤害 34 · 间隔 1.6 秒 · 射程 3 格 · 眩晕 0.8 秒';
      return '伤害 22 · 间隔 1.8 秒 · 射程 2.5 格 · 眩晕 0.6 秒';
    case 'deco_golden_gate':
      return '仅雇员可通行，阻挡动物和海盗。闭合围栏内产速从 1.25× 提至 1.35×，多扇鎏金门不叠加。';
    case 'fence_gate':
      return '仅雇员可通行，阻挡动物和海盗。可补差价换成鎏金荣誉栅栏门。';
    case 'fence':
      return '闭合后圈内产速 +25%。可换成木栅栏门或鎏金荣誉栅栏门，方便雇员进出。';
    default:
      return buildDescriptions[type];
  }
}

interface StructureProps { islandId: IslandId; cell: string }

function FacilityUpgrade({ islandId, cell }: StructureProps) {
  const state = useGameStore();
  const structure = state.islands[islandId].structures[cell];
  if (!structure) return null;
  const upgrade = buildingUpgrade(state, structure);
  if (!upgrade) return <div className="p5-max-level">已达最高等级 ★</div>;
  const missing = upgrade.requirements.filter(row => !row.met).map(row => row.label);
  const hint = missing.length ? '尚未满足 · ' + missing.join('、') : upgrade.effect;
  return <section className="p5-upgrade">
    <h3>设施升级</h3>
    <p>{upgrade.effect}</p>
    <ul>{upgrade.requirements.map(({ label, met }) => <li key={label} data-met={met}>
      {met ? <Check size={14} aria-label="已满足" /> : <LockKeyhole size={13} aria-label="未满足" />}{label}
    </li>)}</ul>
    <div title={hint}>
      <button type="button" className="wood-button" disabled={!!missing.length} title={hint}
        onClick={() => state.upgradeStructure(cell, islandId)}>升级至 Lv.{upgrade.nextLevel}</button>
    </div>
  </section>;
}

export function StructureInspector({ islandId, cell }: StructureProps) {
  const structure = useGameStore(state => state.islands[islandId].structures[cell]);
  const damage = useGameStore(state => state.islands[islandId].damagedCells[cell]);
  const close = () => useGameStore.getState().selectStructure(null);
  if (!structure) return null;
  const config = BUILD_CONFIG[structure.type];
  const damaged = !!damage || structure.type === 'ruin_damaged' || structure.type === 'tree_stump_damaged';
  const original = damage && (damage.orchard ? ORCHARD_CONFIG[damage.orchard.treeType] : BUILD_CONFIG[damage.originalType]);
  const core = !damaged && structure.type in BUILDING_UPGRADE_CONFIG;
  const level = structure.level ?? 1;
  const refund = structureRefund(structure);
  const demolish = () => {
    const store = useGameStore.getState();
    const [gx, gz] = cell.split(',').map(Number);
    if (Number.isInteger(gx) && Number.isInteger(gz)) {
      store.setActiveIsland(islandId);
      store.demolishStructure(gx, gz);
    }
    close();
  };
  return <aside className="inspector wood-panel structure-inspector p5-inspector" aria-label={config.name + '设施信息'}>
    <div className="inspector-head">
      <strong className="inspector-title">{config.name}</strong>
      {core && <span className="p5-level" data-level={level}>Lv.{level}{level === 3 && ' MAX'}</span>}
      <button type="button" className="modal-close" aria-label="关闭设施卡片" onClick={close}>×</button>
    </div>
    <div className="inspector-animal">
      <PixelImage src={config.icon} alt={config.name} size={65} />
      <div className="inspector-stats">
        <strong>{ISLAND_CONFIG[islandId].name}</strong>
        {original ? <>
          <span>修复后恢复{original.name}{!damage.orchard && damage.originalType in BUILDING_UPGRADE_CONFIG && ' Lv.' + (damage.originalLevel ?? 1)}</span>
          <span>修复需 {number(Math.ceil(original.price * 0.4))} 金币（基础造价的 40%）</span>
        </> : <span>{currentEffect(structure)}</span>}
      </div>
    </div>
    {core && <FacilityUpgrade islandId={islandId} cell={cell} />}
    {!damaged && <div className="inspector-stats"><strong>拆除退款 {number(refund)} 金币</strong></div>}
    <div className="inspector-actions">
      {damaged ? <button type="button" className="wood-button" onClick={() => useGameStore.getState().openPhase2Panel('pirates')}>维修与清理</button>
        : <button type="button" className="wood-button danger" title={'拆除' + config.name + '并退还 ' + number(refund) + ' 金币'} onClick={demolish}>拆除并退款</button>}
      <button type="button" className="wood-button" onClick={close}>关闭</button>
    </div>
  </aside>;
}
