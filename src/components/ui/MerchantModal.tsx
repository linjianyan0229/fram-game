import { useState } from 'react';
import { ASSETS, PRODUCE_ICON } from '../../config/assets';
import { SPECIES_CONFIG, ISLAND_CONFIG } from '../../config/gameConfig';
import { produceQuote } from '../../engine/economy';
import { ITEM_IDS } from '../../engine/items';
import { useGameStore } from '../../store/useGameStore';
import type { AnimalState, ProduceType } from '../../types/game';
import { animalQuote, ModalFrame, number, PixelImage, produceNames, useNow } from './uiShared';

type TradeTab = 'produce' | 'animals';

function produceSellRow(type: ProduceType, count: number, now: number) {
  const state = useGameStore.getState();
  const quote = produceQuote(state, type, count, now);
  const unitQuote = produceQuote(state, type, 1, now);
  const available = state.inventory[type] ?? 0;
  const saleTitle = (amount: number) => {
    const estimate = produceQuote(state, type, amount, now);
    return '出售 ' + amount + ' 份' + produceNames[type] + '，预计获得 ' + number(estimate.coins) + ' 金币、+' + number(estimate.xp) + ' XP';
  };
  const sell = (amount: number) => {
    const latest = useGameStore.getState();
    if ((latest.inventory[type] ?? 0) < amount) return;
    latest.sellProduce(type, amount);
  };
  const icon = PRODUCE_ICON[type];
  return <article key={type} className="trade-row">
    <PixelImage src={icon} alt={produceNames[type]} size={46} />
    <div className="trade-copy">
      <strong>{produceNames[type]} · 库存 {number(available)} 份</strong>
      <small>单价 {number(unitQuote.coins)} 金币 (+{number(unitQuote.xp)} XP){available > 1 ? ' · 全部可卖 ' + number(quote.coins) + ' 金币' : ''}{unitQuote.market > 1 ? ' · 热销 ×' + unitQuote.market : ''}{unitQuote.barn > 1 ? ' · 谷仓 +20%' : ''}{unitQuote.level > 1 ? ' · 等级 +10%' : ''}</small>
      {available === 0 && <small>收集动物产出的{produceNames[type]}后即可出售。</small>}
    </div>
    <div className="trade-actions">
      <button type="button" className="wood-button" disabled={available < 1} title={saleTitle(1)} onClick={() => sell(1)}>卖 1 份</button>
      <button type="button" className="wood-button" disabled={available < 5} title={saleTitle(5)} onClick={() => sell(5)}>卖 5 份</button>
      <button type="button" className="wood-button primary" disabled={available < 1} title={saleTitle(available)} onClick={() => sell(available)}>全部</button>
    </div>
  </article>;
}

function animalRow(animal: AnimalState, now: number) {
  const config = SPECIES_CONFIG[animal.species];
  const quote = animalQuote(useGameStore.getState(), animal, now);
  const remaining = Math.max(0, config.growthSeconds - animal.ageSeconds);
  const image = ASSETS.animals[animal.species][animal.isAdult ? 'adultIdle' : 'babyIdle'];
  return <article key={animal.id} className="trade-row">
    <PixelImage src={image} alt={config.name + (animal.isAdult ? '成年' : '幼崽')} size={46} />
    <div className="trade-copy">
      <strong>{animal.isAdult ? '成年' : '幼年'}{config.name}{quote.market > 1 && <span className="market-tag" style={{ marginLeft: 6 }}>热销 ×{quote.market}</span>}</strong>
      <small>{ISLAND_CONFIG[animal.islandId].name} · {animal.isAdult ? '已长大，可出售' : '约 ' + Math.ceil(remaining) + ' 秒长大'}</small>
      <small>{number(quote.coins)} 金币 · +{number(quote.xp)} XP</small>
    </div>
    <div className="trade-actions">
      <button type="button" className="wood-button primary" title={'出售这只' + config.name + '，预计获得 ' + number(quote.coins) + ' 金币、+' + number(quote.xp) + ' XP'} onClick={() => useGameStore.getState().sellAnimal(animal.id)}>出售此只</button>
    </div>
  </article>;
}

export function MerchantModal() {
  const active = useGameStore((state) => state.activeModal === 'merchant');
  const setModal = useGameStore((state) => state.setModal);
  const inventory = useGameStore((state) => state.inventory);
  const animals = useGameStore((state) => state.animals);
  const market = useGameStore((state) => state.marketBonus);
  const [tab, setTab] = useState<TradeTab>('produce');
  const now = useNow(active);
  if (!active) return null;
  const bonusRemaining = Math.max(0, Math.ceil((market.expiresAt - now) / 1000));
  const quoteState = useGameStore.getState();
  const sortedAnimals = [...animals].sort((a, b) => {
    const quoteA = animalQuote(quoteState, a, now);
    const quoteB = animalQuote(quoteState, b, now);
    return Number(b.isAdult) - Number(a.isAdult)
      || Number(quoteB.market > 1) - Number(quoteA.market > 1)
      || quoteB.coins - quoteA.coins
      || a.id.localeCompare(b.id);
  });
  const close = () => setModal(null);
  return <ModalFrame title="老船长的收购商船" onClose={close} wide>
    <div className="captain-banner">
      <PixelImage src={ASSETS.captain} alt="收购商船的老船长" size={78} />
      <div>
        <p>{market.headline}</p>
        <p className="modal-note" style={{ margin: '5px 0 0' }}>行情 ×{market.multiplier} · 约 {bonusRemaining} 秒后轮换</p>
      </div>
    </div>
    <div className="trade-tabs" role="tablist" aria-label="收购种类">
      <button type="button" role="tab" aria-selected={tab === 'produce'} className={'trade-tab' + (tab === 'produce' ? ' active' : '')} onClick={() => setTab('produce')}>全部产物</button>
      <button type="button" role="tab" aria-selected={tab === 'animals'} className={'trade-tab' + (tab === 'animals' ? ' active' : '')} onClick={() => setTab('animals')}>出售活畜 · {animals.length}</button>
    </div>
    {tab === 'produce' ? <>
      <div className="trade-list" role="tabpanel" aria-label="出售产物" style={{ maxHeight: 'min(48vh, 390px)', overflowY: 'auto', padding: 2 }}>
        {ITEM_IDS.map((type) => produceSellRow(type, inventory[type] ?? 0, now))}
      </div>
      <p className="modal-note">每笔成交会获得金币与经验。热销行情和已建谷仓的加成已计入报价。</p>
    </> : <div className="trade-list" role="tabpanel" aria-label="出售活畜" style={{ maxHeight: 'min(55vh, 460px)', overflowY: 'auto', padding: 2 }}>
      {sortedAnimals.length ? sortedAnimals.map((animal) => animalRow(animal, now)) : <p className="modal-note">岛上还没有牛羊。选择底部「养殖」即可购入。</p>}
    </div>}
  </ModalFrame>;
}
