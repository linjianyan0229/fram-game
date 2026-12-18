import { useState } from 'react';
import { ASSETS, PRODUCE_ICON } from '../../config/assets';
import { SPECIES_CONFIG, ISLAND_CONFIG } from '../../config/gameConfig';
import { produceQuote } from '../../engine/economy';
import { ITEM_IDS } from '../../engine/items';
import { useGameStore } from '../../store/useGameStore';
import type { AnimalState, GameState, ProduceType } from '../../types/game';
import { HarborOrders, orderProgress, useOrderFeedback } from './HarborOrders';
import { animalQuote, ModalFrame, number, PixelImage, produceNames, useNow } from './uiShared';
import './merchant.css';

type TradeTab = 'produce' | 'animals' | 'orders';

function produceSellRow(state: GameState, type: ProduceType, now: number) {
  const available = state.inventory[type] ?? 0;
  const quote = produceQuote(state, type, available, now);
  const unitQuote = produceQuote(state, type, 1, now);
  const { special } = state.dailyOrders;
  const isSpecial = unitQuote.specialCount > 0;
  const split = (amount: number, specialCount: number) => specialCount > 0 && amount > specialCount
    ? '前 ' + specialCount + ' 份特惠，余下 ' + (amount - specialCount) + ' 份按行情 ×' + quote.market : '';
  const saleTitle = (amount: number) => {
    const estimate = produceQuote(state, type, amount, now);
    const detail = split(amount, estimate.specialCount);
    return '出售 ' + amount + ' 份' + produceNames[type] + '，预计获得 ' + number(estimate.coins) + ' 金币、+' + number(estimate.xp) + ' XP' + (detail ? ' · ' + detail : '');
  };
  const sell = (amount: number) => {
    const latest = useGameStore.getState();
    if ((latest.inventory[type] ?? 0) < amount) return;
    latest.sellProduce(type, amount);
  };
  const icon = PRODUCE_ICON[type];
  return <article key={type} className={'trade-row' + (isSpecial ? ' special-row' : '')}>
    <PixelImage src={icon} alt={produceNames[type]} size={46} />
    <div className="trade-copy">
      <strong>{produceNames[type]} · 库存 {number(available)} 份</strong>
      {isSpecial && <span className="market-tag special-tag">特惠 ×{special.multiplier} · 剩余 {special.limit - special.sold} 份</span>}
      <small>{isSpecial ? '首份' : '单价'} {number(unitQuote.coins)} 金币 (+{number(unitQuote.xp)} XP)
        {available > 1 && ' · 全部可卖 ' + number(quote.coins) + ' 金币'}
        {!isSpecial && quote.market > 1 && ' · 热销 ×' + quote.market}
        {quote.barnCount > 0 && ' · 谷仓加成 ' + quote.barnCount + ' 份 +' + Math.round((quote.barn - 1) * 100) + '%'}
        {quote.level > 1 && ' · 等级 +10%'}</small>
      {quote.specialCount > 0 && available > quote.specialCount && <small>{split(available, quote.specialCount)}</small>}
      {available === 0 && <small>获得{produceNames[type]}后即可出售。</small>}
    </div>
    <div className="trade-actions">
      <button type="button" className="wood-button" disabled={available < 1} title={saleTitle(1)} onClick={() => sell(1)}>卖 1 份</button>
      <button type="button" className="wood-button" disabled={available < 5} title={saleTitle(5)} onClick={() => sell(5)}>卖 5 份</button>
      <button type="button" className="wood-button primary" disabled={available < 1} title={saleTitle(available)} onClick={() => sell(available)}>全部</button>
    </div>
  </article>;
}

function animalRow(state: GameState, animal: AnimalState, now: number) {
  const config = SPECIES_CONFIG[animal.species];
  const quote = animalQuote(state, animal, now);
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
  const state = useGameStore(s => s.activeModal === 'merchant' ? s : null);
  const levelUp = useGameStore(s => s.activeModal === 'level');
  const { runAction, feedback } = useOrderFeedback();
  const [tab, setTab] = useState<TradeTab>('produce');
  const localNow = useNow(!!state);
  if (!state) return levelUp ? feedback : null;
  const { inventory, animals, marketBonus: market, dailyOrders, setModal } = state;
  const { special } = dailyOrders;
  const remaining = Math.max(0, special.limit - special.sold);
  const progress = orderProgress(dailyOrders, inventory);
  const now = localNow + (state.playMode === 'online' ? state.serverClockOffsetMs : 0);
  const bonusRemaining = Math.max(0, Math.ceil((market.expiresAt - now) / 1000));
  const sortedAnimals = tab !== 'animals' ? [] : [...animals].sort((a, b) => {
    const quoteA = animalQuote(state, a, now);
    const quoteB = animalQuote(state, b, now);
    return Number(b.isAdult) - Number(a.isAdult)
      || Number(quoteB.market > 1) - Number(quoteA.market > 1)
      || quoteB.coins - quoteA.coins
      || a.id.localeCompare(b.id);
  });
  const close = () => setModal(null);
  const showSpecial = () => {
    setTab('produce');
    requestAnimationFrame(() => document.querySelector('.trade-list .special-row')?.scrollIntoView({ block: 'center' }));
  };
  return <ModalFrame title="老船长的收购商船" onClose={close} wide>
    <div className="captain-banner">
      <PixelImage src={ASSETS.captain} alt="收购商船的老船长" size={78} />
      <div>
        <p>{market.headline}</p>
        <p className="modal-note" style={{ margin: '5px 0 0' }}>行情 ×{market.multiplier} · 约 {bonusRemaining} 秒后轮换</p>
      </div>
    </div>
    <button type="button" className="merchant-special" disabled={!remaining} onClick={showSpecial} title={remaining ? '查看特惠商品报价' : undefined}>
      {remaining ? <>
        <strong>今日特惠 {special.multiplier}×</strong>
        <span><PixelImage src={PRODUCE_ICON[special.target]} />{produceNames[special.target]}</span>
        <span>剩余额度 {remaining} / {special.limit} 份</span>
      </> : '今日特惠额度已用完'}
    </button>
    <div className="trade-tabs" role="tablist" aria-label="收购种类">
      <button type="button" role="tab" aria-selected={tab === 'produce'} className={'trade-tab' + (tab === 'produce' ? ' active' : '')} onClick={() => setTab('produce')}>全部产物</button>
      <button type="button" role="tab" aria-selected={tab === 'animals'} className={'trade-tab' + (tab === 'animals' ? ' active' : '')} onClick={() => setTab('animals')}>出售活畜 · {animals.length}</button>
      <button type="button" role="tab" aria-selected={tab === 'orders'} title={progress.hint} className={'trade-tab' + (tab === 'orders' ? ' active' : '')} onClick={() => setTab('orders')}>
        每日委托 · {progress.done}/3
        {(progress.readyCount > 0 || progress.bonusReady) && <i className="order-dot" aria-hidden="true" />}
      </button>
    </div>
    {tab === 'produce' && <>
      <div className="trade-list" role="tabpanel" aria-label="出售产物">
        {ITEM_IDS.map(type => produceSellRow(state, type, now))}
      </div>
      <p className="modal-note">特惠与热销取较高价，超出额度按当前行情收购。报价已计入谷仓和等级加成。</p>
    </>}
    {tab === 'animals' && <div className="trade-list" role="tabpanel" aria-label="出售活畜">
      {sortedAnimals.length ? sortedAnimals.map(animal => animalRow(state, animal, now)) : <p className="modal-note">岛上还没有牲畜。选择底部「养殖」即可购入。</p>}
    </div>}
    {tab === 'orders' && <HarborOrders daily={dailyOrders} inventory={inventory} progress={progress} now={localNow} runAction={runAction} />}
    {feedback}
  </ModalFrame>;
}
