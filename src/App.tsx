import { gameStorage } from './engine/gameStorage';
import { useEffect } from 'react';
import { WorldCanvas } from './scene/WorldCanvas';
import { BottomDock } from './components/ui/BottomDock';
import { BuildSubPalette } from './components/ui/BuildSubPalette';
import { CoinFlyLayer } from './components/ui/CoinFlyLayer';
import { EntityInspector } from './components/ui/EntityInspector';
import { IslandMapModal } from './components/ui/IslandMapModal';
import { LevelUpModal } from './components/ui/LevelUpModal';
import { MerchantModal } from './components/ui/MerchantModal';
import { Phase2Panel } from './components/ui/Phase2Panel';
import { ToastFeed } from './components/ui/ToastFeed';
import { TopHud } from './components/ui/TopHud';
import { TutorialBar } from './components/ui/TutorialBar';
import { OnlineWorldModal } from './components/ui/OnlineWorldModal';
import { MiniChatDock } from './components/ui/MiniChatDock';
import { useGameStore } from './store/useGameStore';
import { playSound, setAudioEnabled, unlockAudio } from './engine/audio';
import { emitSceneVfx } from './scene/sceneUtils';
import { ISLAND_CONFIG } from './config/gameConfig';
import { ASSETS } from './config/assets';
import { cacheOnlineProgress, readOnlineIdentity, refreshOnlineSave, subscribeOnlineEvents, syncOnlineSave } from './engine/onlineApi';

export default function App({ restoreSession = true }: { restoreSession?: boolean }) {
  const tick = useGameStore((state) => state.tick);
  const inCombat = useGameStore((state) => state.pirateRaid.phase === 'warning' || state.pirateRaid.phase === 'raiding');
  const onlineBusy = useGameStore((state)=>state.onlineBusy);
  const setMode = useGameStore((state) => state.setMode);
  const onlineIdentity = useGameStore((state) => state.playMode === 'online' ? state.marketIdentity : null);

  useEffect(() => {
    if (!restoreSession) return;
    const identity = readOnlineIdentity();
    if (!identity || gameStorage.getItem('create-world-last-play-mode') !== 'online') return;
    useGameStore.getState().setPlayMode('online');
    void refreshOnlineSave(identity).catch(() => {
      const state = useGameStore.getState();
      if (state.playMode === 'online' && !state.marketIdentity && readOnlineIdentity()?.token === identity.token) {
        state.addToast('联机暂不可用，进度已保存在本机；可切回单机继续游玩。', 'warning');
      }
    });
  }, [restoreSession]);

  useEffect(() => {
    const sprites = [
      ...Object.values(ASSETS.icons),
      ...Object.values(ASSETS.animals).flatMap((animal)=>[animal.babyIdle,animal.adultIdle]),
      ASSETS.captain,
    ];
    for (const src of sprites) {
      const image = new Image();
      image.src = src;
      void image.decode().catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    setAudioEnabled(useGameStore.getState().soundEnabled);
    window.addEventListener('pointerdown', unlockAudio);
    const unsubscribe = useGameStore.subscribe((state, previous) => {
      setAudioEnabled(state.soundEnabled);
      if (state.level > previous.level) {
        playSound('level');
        const center = ISLAND_CONFIG[state.activeIslandId].center;
        emitSceneVfx({ kind: 'rise', position: [center[0], 1, center[2]] });
      } else if (state.stats.totalEarned > previous.stats.totalEarned) {
        playSound('sale');
        emitSceneVfx({ kind: 'coin', position: [7.5, 1.4, 1.5] });
      } else if (state.stats.totalHarvested > previous.stats.totalHarvested) playSound('harvest');
      else if (state.animals.length > previous.animals.length) playSound('purchase');
    });
    return () => { unsubscribe(); window.removeEventListener('pointerdown', unlockAudio); setAudioEnabled(false); };
  }, []);

  useEffect(() => {
    let previous = performance.now();
    const timer = window.setInterval(() => {
      const current = performance.now();
      if (!document.hidden) tick((current - previous) / 1000);
      previous = current;
    }, inCombat ? 250 : 500);
    let hiddenAt = 0;
    const visibility = () => {
      previous = performance.now();
      if (document.hidden) hiddenAt = Date.now();
      if (!document.hidden && hiddenAt && useGameStore.getState().playMode === 'online') {
        const pauseMs = Date.now() - hiddenAt;
        useGameStore.setState(({ pirateRaid }) => ({ pirateRaid: { ...pirateRaid, warningEndsAt: pirateRaid.warningEndsAt + pauseMs, raidEndsAt: pirateRaid.raidEndsAt + pauseMs, lastAttackAt: (pirateRaid.lastAttackAt ?? 0) + pauseMs } }));
        hiddenAt = 0;
      }
      if (!document.hidden && useGameStore.getState().playMode === 'offline') void useGameStore.persist.rehydrate();
    };
    document.addEventListener('visibilitychange', visibility);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', visibility); };
  }, [tick, inCombat]);

  useEffect(() => {
    const sync = async () => {
      const state = useGameStore.getState();
      if (state.playMode !== 'online') return;
      const identity = state.marketIdentity ?? readOnlineIdentity();
      if (!identity) return;
      try { await syncOnlineSave(identity); }
      catch (error) {
        if (useGameStore.getState().marketIdentity?.token === identity.token) {
          state.addToast(error instanceof Error ? '联机存档同步失败：' + error.message : '联机存档同步失败。', 'warning');
        }
      }
    };
    const timer = window.setInterval(() => void sync(), 30000);
    const cacheTimer = window.setInterval(cacheOnlineProgress, 2000);
    let importantSync: ReturnType<typeof setTimeout>;
    const unsubscribe = useGameStore.subscribe((state, previous) => {
      if (state.playMode !== 'online' || !state.marketIdentity || !previous.marketIdentity) return;
      const expanded = Object.values(state.islands).some((island) => island.tier !== previous.islands[island.id].tier || island.unlocked !== previous.islands[island.id].unlocked);
      if (expanded || state.stats.piratesDefeated !== previous.stats.piratesDefeated || state.survival.fallen !== previous.survival.fallen) { clearTimeout(importantSync); importantSync = setTimeout(() => void sync(), 300); }
    });
    const reconnect = () => void sync();
    window.addEventListener('online', reconnect);
    const visibility = () => { if (document.visibilityState === 'hidden') void sync(); };
    document.addEventListener('visibilitychange', visibility);
    return () => { window.clearInterval(timer); window.clearInterval(cacheTimer); clearTimeout(importantSync); unsubscribe(); window.removeEventListener('online', reconnect); document.removeEventListener('visibilitychange', visibility); };
  }, []);


  useEffect(() => {
    if (!onlineIdentity) return;
    let disconnected = false;
    return subscribeOnlineEvents(onlineIdentity, (event) => {
      window.dispatchEvent(new CustomEvent('online-market-event', { detail: event }));
      if (event.type === 'mail_arrived') useGameStore.getState().addToast('🔔 市场商品已售出，打开联机邮箱领取货款。', 'success');
    }, (connected) => {
      const current = useGameStore.getState();
      useGameStore.setState((state) => state.marketIdentity?.id === onlineIdentity.id ? { onlineConnected: connected } : state);
      if (!connected && !disconnected && current.playMode === 'online' && current.marketIdentity?.id === onlineIdentity.id) {
        current.addToast('联机重连中，当前进度已缓存在本机。', 'warning');
      }
      if (connected && disconnected) { useGameStore.getState().addToast('联机连接已恢复，正在同步进度。', 'success'); void syncOnlineSave(onlineIdentity).catch(() => undefined); }
      disconnected = !connected;
    });
  }, [onlineIdentity?.id, onlineIdentity?.token]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMode('interact');
      if (event.key.toLowerCase() === 'h' && !useGameStore.getState().activeModal) {
        setMode('harvest');
        useGameStore.getState().addToast('收获模式：划过牛羊收产物，按 Esc 返回互动。', 'info');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setMode]);

  return (
    <main className="game-shell">
      <WorldCanvas />
      {onlineBusy && <div role="status" aria-live="polite" style={{position:'fixed',inset:0,zIndex:1000,display:'grid',placeItems:'center',background:'#33281422',pointerEvents:'all'}}><span className="wood-button">正在处理交易…</span></div>}
      <div className="game-ui">
        <TopHud />
        <TutorialBar />
        <EntityInspector />
        <BuildSubPalette />
        <BottomDock />
        <CoinFlyLayer />
        <ToastFeed />
        <MerchantModal />
        <Phase2Panel />
        <IslandMapModal />
        <LevelUpModal />
        <OnlineWorldModal />
        <MiniChatDock />
      </div>
    </main>
  );
}
