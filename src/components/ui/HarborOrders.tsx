import { useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { RefreshCw } from 'lucide-react';
import { ASSETS, PRODUCE_ICON } from '../../config/assets';
import { minutesToReset, missingRequirement } from '../../engine/dailyOrders';
import { ITEM_IDS } from '../../engine/items';
import { useGameStore } from '../../store/useGameStore';
import type { DailyOrder, DailyOrdersState, Inventory } from '../../types/game';
import { number, PixelImage, produceNames, useMediaQuery } from './uiShared';

const tierNames = { basic: '常规委托', advanced: '进阶委托', featured: '精选委托' };
const paidLimit = 2;
const refreshPrice = 50;

export function orderProgress(daily: DailyOrdersState, inventory: Inventory) {
  const done = daily.orders.filter(order => order.completed).length;
  const readyCount = daily.orders.filter(order => !order.completed && !missingRequirement(order, inventory)).length;
  const bonusReady = done === 3 && !daily.bonusClaimed;
  const hint = '可交付委托 ' + readyCount + ' 单' + (bonusReady ? '，全清宝箱待领取' : '');
  return { done, readyCount, bonusReady, hint };
}

// The game's toast and coin layers are behind the modal. Reuse the store notification above it.
type Receipt = { id: number; from: DOMRect; to?: DOMRect };
type OrderAction = (source: HTMLButtonElement, action: () => boolean, refreshMessage?: string) => void;

export function useOrderFeedback() {
  const [receipt, setReceipt] = useState<Receipt>();
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const toast = useGameStore(state => receipt && state.toasts.find(entry => entry.id === receipt.id));
  const runAction: OrderAction = (source, action, refreshMessage) => {
    const from = source.getBoundingClientRect();
    const { addToast } = useGameStore.getState();
    const success = action();
    if (!success) addToast('委托或库存已变动，请核对后再试。', 'warning');
    else if (refreshMessage) addToast(refreshMessage, 'success');
    const latest = useGameStore.getState().toasts.at(-1);
    if (!latest) return;
    const to = success && !refreshMessage && !reduced ? document.getElementById('hud-coin-target')?.getBoundingClientRect() : undefined;
    setReceipt({ id: latest.id, from, to });
  };
  const feedback = receipt && toast && createPortal(<div key={toast.id} className="order-feedback">
    <div role={toast.tone === 'warning' ? 'alert' : 'status'} className={'toast ' + toast.tone}>{toast.message}</div>
    {!reduced && receipt.to && <OrderCoins from={receipt.from} to={receipt.to} />}
  </div>, document.body);
  return { runAction, feedback };
}

function OrderCoins({ from, to }: { from: DOMRect; to: DOMRect }) {
  const x = from.left + from.width / 2;
  const y = from.top + from.height / 2;
  const dx = to.left + to.width / 2 - x;
  const dy = to.top + to.height / 2 - y;
  return <div className="order-coins" aria-hidden="true">
    {[-2, -1, 0, 1, 2].map(i => <motion.img key={i} alt="" src={ASSETS.icons.coin}
      style={{ left: x - 13, top: y - 13 }} initial={{ opacity: 0 }}
      animate={{ x: [0, dx * .43 + i * 24, dx], y: [0, dy * .55 - 65 + i * 10, dy], rotate: [0, 120, 300], scale: [.65, 1.15, .65], opacity: [0, 1, 1, 0] }}
      transition={{ duration: .75, delay: (i + 2) * .065, ease: 'easeInOut' }} />)}
  </div>;
}

function OrderRewards({ order }: { order: DailyOrder }) {
  return <div className="order-rewards" aria-label="委托奖励">
    <span><PixelImage src={ASSETS.icons.coin} />{number(order.rewardCoins)} 金币</span>
    <span>+{number(order.rewardXp)} XP</span>
    {ITEM_IDS.map(id => {
      const count = order.rewardItems?.[id];
      return count ? <span key={id}><PixelImage src={PRODUCE_ICON[id]} />{produceNames[id]} ×{count}</span> : null;
    })}
    {!!order.rewardMedals && <span><PixelImage src={ASSETS.icons.medal} />护岛勋章 ×{order.rewardMedals}</span>}
  </div>;
}

type BoardProps = {
  daily: DailyOrdersState;
  inventory: Inventory;
  progress: ReturnType<typeof orderProgress>;
  now: number;
  runAction: OrderAction;
};

export function HarborOrders({ daily, inventory, progress, now, runAction }: BoardProps) {
  const level = useGameStore(state => state.level);
  const coins = useGameStore(state => state.coins);
  const playMode = useGameStore(state => state.playMode);
  const serverClockOffsetMs = useGameStore(state => state.serverClockOffsetMs);
  const { deliverOrder, claimDailyBonus, rerollOrder, openOnlineModal } = useGameStore.getState();
  const { done, bonusReady } = progress;
  const minutes = minutesToReset({ playMode, serverClockOffsetMs }, now);
  const resetTime = [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':');
  const chestLabel = daily.bonusClaimed ? '今日宝箱已领取 ✓' : bonusReady ? '领取全清宝箱' : '完成 3 单解锁全清宝箱';
  const chestRewards = number(250 * level) + ' 金币 · 100 XP · 护岛勋章 ×1 · 有机肥 ×5';
  const free = daily.freeRerollsLeft > 0;
  const paidLeft = Math.max(0, paidLimit - daily.paidRerollsUsed);
  const refreshDisabled = !free && (!paidLeft || coins < refreshPrice);
  const refreshLabel = free ? '免费刷新 1/1' : !paidLeft ? '刷新已用完' : refreshPrice + ' 金币刷新';
  const refreshHint = !paidLeft ? '今日刷新已用完' : refreshDisabled ? '金币不足' : '所有委托共用刷新次数，今天还可付费刷新 ' + paidLeft + ' 次';

  return <div className="harbor-orders" role="tabpanel" aria-label="每日委托">
    <section className="order-summary">
      <div className="order-heading">
        <PixelImage src={ASSETS.icons.order_board} />
        <div><h3>今日海港委托</h3><small>距明日刷新 <b>{resetTime}</b></small></div>
      </div>
      <div className="order-progress" role="progressbar" aria-label="已完成委托" aria-valuenow={done} aria-valuemin={0} aria-valuemax={3}>
        <strong>已完成 {done} / 3</strong>
        <div>{daily.orders.map((order, index) => <i key={order.slot} className={index < done ? 'filled' : ''} />)}</div>
      </div>
      <div className="order-chest" title={daily.bonusClaimed ? chestLabel : chestRewards}>
        <button type="button" className={'wood-button' + (bonusReady ? ' order-gold' : '')} disabled={!bonusReady}
          onClick={event => runAction(event.currentTarget, claimDailyBonus)}>
          <PixelImage src={ASSETS.icons.daily_chest} />{chestLabel}
        </button>
        {!daily.bonusClaimed && <small>{chestRewards}</small>}
      </div>
    </section>
    <div className="order-cards">
      {daily.orders.map(order => {
        const missing = missingRequirement(order, inventory);
        return <article key={order.slot} className={'order-card ' + order.tier + (order.completed ? ' delivered' : '')} aria-label={order.title}>
          <header>
            <span className="order-tier">{tierNames[order.tier]}</span>
            {!order.completed && <button type="button" className="order-refresh" disabled={refreshDisabled} title={refreshHint}
              onClick={event => runAction(event.currentTarget, () => rerollOrder(order.id), order.title + (free ? '已免费刷新' : '已刷新，花费 ' + refreshPrice + ' 金币'))}>
              <RefreshCw size={14} aria-hidden="true" />{refreshLabel}
            </button>}
          </header>
          <h4>{order.title}</h4>
          <div className="order-requirements">
            {order.requirements.map(({ itemId, required }) => {
              const stock = inventory[itemId] ?? 0;
              const enough = order.completed || stock >= required;
              return <div key={itemId} className={'order-item' + (enough ? ' fulfilled' : '')}>
                <PixelImage src={PRODUCE_ICON[itemId]} />
                <div><strong>{produceNames[itemId]}</strong><b>{order.completed ? '已交付 ×' + required : number(stock) + ' / ' + required}</b></div>
                <div className="order-track"><i style={{ width: (enough ? 100 : stock / required * 100) + '%' }} /></div>
              </div>;
            })}
          </div>
          <OrderRewards order={order} />
          <footer>
            {order.completed ? <strong className="order-delivered">已交付 ✓</strong> : <>
              <button type="button" className="wood-button order-gold" disabled={!!missing}
                onClick={event => runAction(event.currentTarget, () => deliverOrder(order.id))}>{missing ? '材料不足' : '交付委托'}</button>
              {missing && playMode === 'online' && <button type="button" className="wood-button order-buy" title={'采购' + produceNames[missing.itemId]}
                onClick={() => openOnlineModal('market', null, missing.itemId)}>去市场采购</button>}
            </>}
          </footer>
        </article>;
      })}
    </div>
    {done < 3 && <p className="order-budget">三单共享刷新次数 · 免费 {daily.freeRerollsLeft}/1 · 付费剩余 {paidLeft}/{paidLimit}（每次 {refreshPrice} 金币）{refreshDisabled && paidLeft > 0 && ' · 金币不足'}</p>}
  </div>;
}
