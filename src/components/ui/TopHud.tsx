import { manureAmount } from '../../engine/manure';
import { useEffect, useRef, useState } from 'react';
import { Check, Globe2, LocateFixed, RotateCcw, Save, Settings2, Volume2, VolumeX } from 'lucide-react';
import { ASSETS } from '../../config/assets';
import { BUILD_CONFIG, ISLAND_CONFIG, LEVEL_XP } from '../../config/gameConfig';
import { useGameStore } from '../../store/useGameStore';
import { islandCapacity } from '../../engine/progression';
import { syncOnlineSave } from '../../engine/onlineApi';
import { orderProgress } from './HarborOrders';
import { ResetModal } from './ResetModal';
import { buildItems, clamp, islandIds, number, PixelImage, useMediaQuery, useNow } from './uiShared';

function AnimatedBalance({ value }: { value: number }) {
  const [display, setDisplay] = useState(value);
  const current = useRef(value);
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  useEffect(() => {
    if (reduced) { current.current = value; setDisplay(value); return; }
    const start = performance.now(); const from = current.current; let frame = 0;
    const animate = (time: number) => {
      const progress = clamp((time - start) / 400);
      current.current = Math.round(from + (value - from) * (1 - (1 - progress) ** 3));
      setDisplay(current.current);
      if (progress < 1) frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, [value, reduced]);
  return <span aria-hidden="true">{number(display)}</span>;
}

export function TopHud() {
  const coins = useGameStore((state) => state.coins);
  const level = useGameStore((state) => state.level);
  const xp = useGameStore((state) => state.xp);
  const inventory = useGameStore((state) => state.inventory);
  const dailyOrders = useGameStore((state) => state.dailyOrders);
  const animals = useGameStore((state) => state.animals);
  const activeIslandId = useGameStore((state) => state.activeIslandId);
  const islandState = useGameStore((state) => state.islands[state.activeIslandId]);
  const playMode = useGameStore((state) => state.playMode);
  const pirateMode = useGameStore((state) => state.playMode === 'online' ? state.serverPirateMode : state.offlinePirateMode);
  const survival = useGameStore((state) => state.survival);
  const soundEnabled = useGameStore((state) => state.soundEnabled);
  const onlineConnected = useGameStore((state) => state.onlineConnected);
  const onlineUnread = useGameStore((state) => state.onlineUnread);
  const marketIdentity = useGameStore((state) => state.marketIdentity);
  const market = useGameStore((state) => state.marketBonus);
  const clockOffset = useGameStore((state) => state.serverClockOffsetMs);
  const setModal = useGameStore((state) => state.setModal);
  const harvestAll = useGameStore((state) => state.harvestAll);
  const setSoundEnabled = useGameStore((state) => state.setSoundEnabled);
  const [saveStatus, setSaveStatus] = useState('');
  const narrow = useMediaQuery('(max-width: 700px)');
  const now = useNow();
  const required = LEVEL_XP[level]; const previous = LEVEL_XP[level - 1] ?? 0;
  const progress = required === undefined ? 1 : clamp((xp - previous) / (required - previous));
  const unlocks = [...buildItems.filter((key) => BUILD_CONFIG[key].level === level + 1).map((key) => BUILD_CONFIG[key].name), ...islandIds.filter((id) => ISLAND_CONFIG[id].level === level + 1).map((id) => ISLAND_CONFIG[id].name)];
  const ready = useGameStore((state)=>state.animals.reduce((sum, animal) => sum + animal.readyProduceCount, 0) + Object.values(state.islands).reduce((sum,island)=>sum+Object.values(island.orchardPlots).reduce((n,plot)=>n+plot.readyFruits,0)+island.manureDrops.reduce((n,drop)=>n+manureAmount(drop),0),0));
  const tradeCount = Object.values(inventory).reduce((sum, count) => sum + count, 0) + animals.filter((animal) => animal.isAdult).length;
  const { readyCount, bonusReady, hint } = orderProgress(dailyOrders, inventory);
  const hot = market.expiresAt > now + (playMode === 'online' ? clockOffset : 0);
  const tradeHint = '收购商船，可售产物及成年牲畜 ' + tradeCount + (hot ? '，热销 ' + market.multiplier + ' 倍' : '') + '，' + hint;
  const island = ISLAND_CONFIG[activeIslandId];
  const count = animals.filter((animal) => animal.islandId === activeIslandId).length;
  useEffect(() => {
    if (!saveStatus) return;
    const timer = window.setTimeout(() => setSaveStatus(''), 3500);
    return () => window.clearTimeout(timer);
  }, [saveStatus]);
  const save = async () => {
    try {
      const state = useGameStore.getState();
      if (state.playMode === 'online' && state.marketIdentity) { await syncOnlineSave(state.marketIdentity); setSaveStatus('已保存'); state.addToast('海岛进度已同步到云端。', 'success'); return; }
      useGameStore.setState({ lastSavedAt: Date.now() });
      setSaveStatus('已保存');
      useGameStore.getState().addToast('海岛进度已保存到本机。', 'success');
    } catch { setSaveStatus('暂未同步，已缓存进度，等待重连'); }
  };
  return <>
    <header id="game-hud" className="hud" aria-label="牧场状态与工具" style={{ flexWrap: narrow ? 'wrap' : undefined }}>
      <div className="hud-left" style={narrow ? { width: '100%' } : undefined}>
        <div className="hud-card">
          <div className="hud-main-row">
            <span className="level-badge">Lv.{level}</span>
            <div className="xp-block" title={required === undefined ? '已达到最高等级' : '累计经验 ' + xp + ' / ' + required + '；下级' + (unlocks.length ? '解锁：' + unlocks.join('、') : '继续扩建你的群岛')}>
              <div className="xp-meta"><span>{required === undefined ? '满级牧场主' : '距升级 ' + number(Math.max(0, required - xp)) + ' XP'}</span></div>
              <div className="xp-track" role="progressbar" aria-label="等级经验" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} aria-valuetext={xp + ' XP' + (required === undefined ? '，已满级' : '，下级需要 ' + required + ' XP')}>
                <div className="xp-fill" style={{ width: (progress * 100) + '%' }} />
              </div>
            </div>
            <div id="hud-coin-target" className="coin-balance tabular" aria-label={'余额 ' + number(coins) + ' 金币'} title={number(coins) + ' 金币'}><PixelImage src={ASSETS.icons.coin} className="coin-icon" /><AnimatedBalance value={coins} /></div>
          </div>
          <div className="xp-meta muted" style={{ margin: '6px 0 0' }}>{island.name} · 畜牧 {count}/{islandCapacity(islandState).animals}</div>
        </div>
        <button className="hud-mode-badge" type="button" aria-label="存档模式与联机中心" title={playMode === 'online' ? (pirateMode === 'danger' ? '已进入危险海域' : '距' + (pirateMode === 'cozy' ? '普通' : '危险') + '阶段还有 ' + Math.ceil(Math.max(0, (pirateMode === 'cozy' ? 7 : 30) * 86400 - survival.currentSurvivalSeconds) / 3600) + ' 小时') : '设置海盗难度或切换联机'} onClick={() => playMode === 'online' ? useGameStore.getState().openOnlineModal('overview') : useGameStore.getState().openPhase2Panel('settings')}>{playMode === 'online' ? '联机 · 存活 ' + Math.floor(survival.currentSurvivalSeconds / 86400) + '天' : '单机'} · {{ cozy: '🟢治愈', normal: '🟠普通', danger: '🔴危险' }[pirateMode]}</button>
        <div className="inventory-row" style={{ flexWrap: 'wrap' }}>
          <span className="inventory-item"><PixelImage src={ASSETS.icons.wool} alt="羊毛" />×{number(inventory.wool)}</span>
          <span className="inventory-item"><PixelImage src={ASSETS.icons.milk} alt="牛奶" />×{number(inventory.milk)}</span>
          <button type="button" className="inventory-open" onClick={() => useGameStore.getState().openPhase2Panel('inventory')}>库存 {Object.values(inventory).reduce((sum, amount) => sum + amount, 0)}</button>
          {ready > 0 && <button type="button" className="collect-all" onClick={harvestAll}>一键收获 ({ready})</button>}
        </div>
      </div>
      <nav className="hud-right" aria-label="系统操作" style={narrow ? { position: 'static', width: '100%', justifyContent: 'space-between', flexWrap: 'wrap' } : { flexWrap: 'wrap', justifyContent: 'flex-end' }}>
        <button type="button" className="hud-action trade" aria-label={tradeHint} title={tradeHint} onClick={() => setModal('merchant')}>
          <PixelImage src={ASSETS.props.ship} className="ship-mini" /><span>商船</span>{hot && <span className="market-tag">×{market.multiplier}</span>}{tradeCount > 0 && <span className="count-badge">{tradeCount > 99 ? '99+' : tradeCount}</span>}
          {(readyCount > 0 || bonusReady) && <i className="order-dot" aria-hidden="true" />}
        </button>
        <button type="button" className="hud-action" aria-label="海图与切换岛屿" title="海图与切岛" onClick={() => setModal('map')}><PixelImage src={ASSETS.icons.map} />{!narrow && ' 海图'}</button>
        <button type="button" className="hud-action" aria-label="经营中心" title="经营中心：仓库、畜牧、果园、人员、岛屿、海盗与设置" onClick={() => { const state = useGameStore.getState(); state.openPhase2Panel('animals'); state.setModal('phase2'); }}><Settings2 size={18} aria-hidden="true" />{!narrow && ' 经营'}</button>
        <button type="button" className="hud-action online" aria-label="联机" title="联机大厅" onClick={() => useGameStore.getState().openOnlineModal()}><Globe2 size={18} aria-hidden="true" />{!narrow && <span>联机</span>}{marketIdentity && <span className={'online-status-light ' + (onlineConnected ? 'connected' : 'reconnecting')} title={onlineConnected ? 'WebSocket 已连接' : '联机重连中'} aria-label={onlineConnected ? 'WebSocket 已连接' : '联机重连中'} />}{playMode === 'online' && (onlineUnread.mail + onlineUnread.friendRequests + onlineUnread.dm + onlineUnread.friendsChat) > 0 && <span className="count-badge">{Math.min(onlineUnread.mail + onlineUnread.friendRequests + onlineUnread.dm + onlineUnread.friendsChat, 100) > 99 ? '99+' : onlineUnread.mail + onlineUnread.friendRequests + onlineUnread.dm + onlineUnread.friendsChat}</span>}</button>
        <div className="hud-tools" style={{ position: 'static', flexWrap: 'wrap' }}>
          <button type="button" className="icon-button" aria-label={soundEnabled ? '关闭音效' : '开启音效'} aria-pressed={soundEnabled} title={soundEnabled ? '关闭音效' : '开启音效'} onClick={() => setSoundEnabled(!soundEnabled)}>{soundEnabled ? <Volume2 size={18} aria-hidden="true" /> : <VolumeX size={18} aria-hidden="true" />}</button>
          <button type="button" className="icon-button" aria-label="保存进度" title={saveStatus || '保存进度'} onClick={save}>{saveStatus === '已保存' ? <Check size={18} aria-hidden="true" /> : <Save size={18} aria-hidden="true" />}</button>
          <button type="button" className="icon-button" aria-label="镜头回到当前岛屿" title="镜头回到当前岛屿" onClick={() => { const state = useGameStore.getState(); state.setMode('interact'); state.setActiveIsland(state.activeIslandId); useGameStore.setState({ cameraFocusTarget: [...ISLAND_CONFIG[state.activeIslandId].center] }); }}><LocateFixed size={18} aria-hidden="true" /></button>
          <button type="button" className="icon-button" aria-label="重置存档" title={playMode === 'online' ? '联机岛屿可在沦陷后重建' : '重置存档'} disabled={playMode === 'online'} onClick={() => setModal('reset')}><RotateCcw size={18} aria-hidden="true" /></button>
        </div>
        {saveStatus && <span className="muted" role="status" style={{ fontSize: 11 }}>{saveStatus}</span>}
      </nav>
    </header>
    <ResetModal />
  </>;
}
