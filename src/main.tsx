import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { applyCloudSave, authenticateLinyanEntry, persistOnlineIdentity, PlatformLaunchError } from './engine/onlineApi';
import { hasPlatformTicket } from './engine/gameStorage';
import { useGameStore } from './store/useGameStore';
import './index.css';

const root = ReactDOM.createRoot(document.getElementById('root')!);
function play(restoreSession: boolean) {
  root.render(<React.StrictMode><App restoreSession={restoreSession} /></React.StrictMode>);
}

// Redeem once, outside StrictMode and before starting the simulation or restoring a cached account.
async function start() {
  const url = new URL(window.location.href);
  if (!hasPlatformTicket(url)) return play(true);
  root.render(<main className="platform-launch"><div className="wood-panel" role="status">正在载入云端海岛…</div></main>);
  try {
    const result = await authenticateLinyanEntry();
    if (!result) throw new Error();
    applyCloudSave(result.identity, result.save);
    useGameStore.getState().setModal(null);
    play(false);
  } catch (error) {
    persistOnlineIdentity(null);
    const message = error instanceof PlatformLaunchError
      ? error.message : '暂时无法载入云岛，请从游戏中心重新启动。';
    root.render(<main className="platform-launch"><section className="wood-panel">
      <img src="/assets/icons/icon_map.png" width="48" height="48" alt="" />
      <h2>未能进入联机海域</h2><p role="alert">{message}</p>
      <button className="wood-button primary" onClick={() => play(false)}>进入单机模式</button>
    </section></main>);
  }
}
void start();
