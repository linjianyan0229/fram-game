import type { AuthResponse, LeaderboardResponse, MarketEvent, MarketListing, SaveResponse } from '../../shared/protocol';
import { useGameStore } from '../store/useGameStore';
import type { GameState, MarketIdentity } from '../types/game';

const AUTH_KEY = 'create-world-online-auth-v1';
const PENDING_PREFIX = 'create-world-online-pending-v1:';
const REVISION_PREFIX = 'create-world-online-revision-v1:';
let onlineQueue: Promise<unknown> = Promise.resolve();
const serialize = <T,>(work: () => Promise<T>): Promise<T> => {
  const task = onlineQueue.then(work, work);
  onlineQueue = task.catch(() => undefined);
  return task;
};

export interface OnlineMail { id: string; kind: string; title: string; coins: number; items: Array<{ itemId: string; quantity: number }>; claimed: boolean; createdAt: number }
export interface OnlineLeaderboard { coins: LeaderboardResponse; totalCoins: LeaderboardResponse; level: LeaderboardResponse; currentSurvival: LeaderboardResponse; bestSurvival: LeaderboardResponse }

export function readOnlineIdentity(): MarketIdentity | null {
  try {
    const value = JSON.parse(localStorage.getItem(AUTH_KEY) ?? 'null') as (MarketIdentity & { playerId?: string }) | null;
    if (value && typeof value.id === 'string' && typeof value.token === 'string') return value;
  } catch { /* Ignore invalid browser auth data. */ }
  return null;
}

export function persistOnlineIdentity(identity: MarketIdentity | null) {
  if (identity) localStorage.setItem(AUTH_KEY, JSON.stringify(identity));
  else localStorage.removeItem(AUTH_KEY);
}

async function request<T>(path: string, identity: MarketIdentity, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...init, headers: { Authorization: 'Bearer ' + identity.token, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers } });
  const payload = await response.json() as T | { error?: { message?: string } };
  if (!response.ok) { const error = new Error((payload as { error?: { message?: string } }).error?.message ?? '联机服务请求失败 (' + response.status + ')'); Object.assign(error, { code: (payload as { error?: { code?: string } }).error?.code }); throw error; }
  return payload as T;
}

export async function authenticateOnline(username: string, password: string, nickname: string, register: boolean): Promise<{ identity: MarketIdentity; save: SaveResponse }> {
  const auth = await fetch(register ? '/api/auth/register' : '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(register ? { username, password, nickname } : { username, password }) });
  const result = await auth.json() as AuthResponse | { error?: { message?: string } };
  if (!auth.ok) throw new Error((result as { error?: { message?: string } }).error?.message ?? '账号验证失败');
  const data = result as AuthResponse;
  const identity: MarketIdentity = { id: data.player.id, token: data.token, username: data.player.username, nickname: data.player.nickname };
  persistOnlineIdentity(identity);
  const save = await loadOnlineSave(identity);
  return { identity, save };
}

export function applyCloudSave(identity: MarketIdentity, response: SaveResponse) {
  localStorage.setItem(REVISION_PREFIX + identity.id, String(response.revision));
  const saveState = (response.save.state && typeof response.save.state === 'object' ? response.save.state : response.save) as Partial<GameState>;
  useGameStore.getState().applyOnlineSave(saveState, response.server, identity);
}

export function cacheOnlineProgress() {
  const state = useGameStore.getState();
  if (state.playMode !== 'online' || !state.marketIdentity) return;
  const id = state.marketIdentity.id;
  const revision = Number(localStorage.getItem(REVISION_PREFIX + id) ?? 0);
  localStorage.setItem(PENDING_PREFIX + id, JSON.stringify({ revision, state: { ...state, marketIdentity: null, onlineBusy: false, toasts: [], activeModal: null, phase2Panel: null } }));
}

export async function loadOnlineSave(identity: MarketIdentity) {
  const response = await request<SaveResponse>('/api/save', identity);
  try {
    const pending = JSON.parse(localStorage.getItem(PENDING_PREFIX + identity.id) ?? 'null');
    if (pending?.revision === response.revision && pending.state?.playMode === 'online') response.save = { state: pending.state };
  } catch { /* A corrupt local retry snapshot never replaces the cloud save. */ }
  return response;
}

async function syncNow(identity: MarketIdentity): Promise<SaveResponse> {
  const state = useGameStore.getState();
  if (state.playMode !== 'online' || state.marketIdentity?.id !== identity.id) throw new Error('当前没有选中该联机存档');
  cacheOnlineProgress();
  const revision = Number(localStorage.getItem(REVISION_PREFIX + identity.id) ?? 0);
  let response: SaveResponse;
  try { response = await request<SaveResponse>('/api/save/sync', identity, { method: 'PUT', body: JSON.stringify({ mode: 'online', revision, saveVersion: 2, save: { state: { ...state, marketIdentity: null, onlineBusy: false, toasts: [], activeModal: null, phase2Panel: null } } }) }); }
  catch (error) {
    if ((error as { code?: string }).code === 'REVISION_CONFLICT') {
      const pending = localStorage.getItem(PENDING_PREFIX + identity.id);
      if (pending) localStorage.setItem(PENDING_PREFIX + identity.id + ':conflict:' + Date.now(), pending);
      const latest = await request<SaveResponse>('/api/save', identity);
      localStorage.removeItem(PENDING_PREFIX + identity.id);
      if (useGameStore.getState().marketIdentity?.id === identity.id) applyCloudSave(identity, latest);
      throw new Error('其他窗口已更新云档，已载入最新进度；本窗口操作另存本机备份。');
    }
    throw error;
  }
  localStorage.setItem(REVISION_PREFIX + identity.id, String(response.revision));
  localStorage.removeItem(PENDING_PREFIX + identity.id);
  if (useGameStore.getState().marketIdentity?.id === identity.id) useGameStore.setState((current) => ({
    serverClockOffsetMs: response.server.serverNow - Date.now(), serverPirateMode: response.server.pirateStage,
    survival: { ...current.survival, islandFoundedAt: response.server.islandFoundedAt, bestSurvivalSeconds: response.server.bestSurvivalSeconds, fallsCount: response.server.fallsCount },
  }));
  return response;
}

export function syncOnlineSave(identity: MarketIdentity): Promise<SaveResponse> { return serialize(() => syncNow(identity)); }

export async function refreshOnlineSave(identity: MarketIdentity) {
  const response = await loadOnlineSave(identity);
  const current = useGameStore.getState();
  if (current.playMode === 'online' && (!current.marketIdentity || current.marketIdentity.id === identity.id)) applyCloudSave(identity, response);
  return response;
}

export async function rebuildOnlineIsland(identity: MarketIdentity) {
  return serialize(async () => {
    await syncNow(identity);
    const response = await request<SaveResponse>('/api/island/rebuild', identity, { method: 'POST', body: '{}' });
    applyCloudSave(identity, response);
  });
}

export function subscribeOnlineEvents(identity: MarketIdentity, onEvent: (event: MarketEvent) => void, onStatus: (connected: boolean) => void = () => {}): () => void {
  let stopped = false;
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  const schedule = () => {
    if (stopped) return;
    onStatus(false);
    clearTimeout(retry);
    retry = setTimeout(() => void connect(), Math.min(30000, 1000 * 2 ** Math.min(attempts++, 5)));
  };
  const connect = async () => {
    try {
      const payload = await request<{ ticket: string }>('/api/ws-ticket', identity, { method: 'POST' });
      if (stopped) return;
      const url = new URL('/ws', window.location.href);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      url.searchParams.set('ticket', payload.ticket);
      socket = new WebSocket(url);
      socket.addEventListener('open', () => { attempts = 0; onStatus(true); });
      socket.addEventListener('close', schedule);
      socket.addEventListener('error', () => socket?.close());
      socket.addEventListener('message', (message) => {
        try {
          const event = JSON.parse(String(message.data)) as MarketEvent;
          if (event.type === 'mail_arrived' && event.playerId !== identity.id) return;
          onEvent(event);
        } catch { /* Ignore malformed event frames. */ }
      });
    } catch { schedule(); }
  };
  void connect();
  return () => { stopped = true; clearTimeout(retry); socket?.close(); };
}

export async function getOnlineLeaderboard(identity: MarketIdentity, board: 'coins' | 'level' | 'survival', tab?: 'current' | 'total' | 'best') {
  const query = tab ? '?tab=' + tab : '';
  return request<LeaderboardResponse>('/api/leaderboard/' + board + query, identity);
}

export async function getMarketListings(identity: MarketIdentity, category?: string) {
  return request<{ listings: MarketListing[] }>('/api/market/listings' + (category ? '?category=' + encodeURIComponent(category) : ''), identity);
}

async function transact<T>(identity: MarketIdentity, path: string, init: RequestInit): Promise<T> {
  return serialize(async () => {
    useGameStore.setState({onlineBusy:true});
    try {
      await syncNow(identity);
      const result = await request<T>(path, identity, init);
      await refreshOnlineSave(identity);
      return result;
    } finally { useGameStore.setState({onlineBusy:false}); }
  });
}

export async function createMarketListing(identity: MarketIdentity, listing: { category: string; itemId: string; quantity: number; unitPrice: number; itemPayload?: Record<string, unknown> }) {
  return transact<{ listing: MarketListing }>(identity, '/api/market/listings', { method: 'POST', body: JSON.stringify(listing) });
}

export async function buyMarketListing(identity: MarketIdentity, id: string) { return transact<{ gross: number; tax: number; net: number }>(identity, '/api/market/listings/' + encodeURIComponent(id) + '/buy', { method: 'POST', body: '{}' }); }
export async function cancelMarketListing(identity: MarketIdentity, id: string) { return transact<{ listing: MarketListing }>(identity, '/api/market/listings/' + encodeURIComponent(id), { method: 'DELETE' }); }
export async function getOnlineMail(identity: MarketIdentity) { return request<{ mail: OnlineMail[] }>('/api/mail', identity); }
export async function claimOnlineMail(identity: MarketIdentity, id: string) { return transact<{ id: string; coins: number }>(identity, '/api/mail/' + encodeURIComponent(id) + '/claim', { method: 'POST', body: '{}' }); }
