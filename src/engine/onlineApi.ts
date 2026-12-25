import { gameStorage } from './gameStorage';
import type { AuthResponse, AvatarId, ChatChannel, ChatMessage, ConversationsResponse, FriendRequestItem, FriendsResponse, FriendSummary, LeaderboardResponse, ListingCard, MarketListing, OnlineRealtimeEvent, PlayerProfile, SaveResponse } from '../../shared/protocol';
import { useGameStore } from '../store/useGameStore';
import type { GameState, MarketIdentity } from '../types/game';

const AUTH_KEY = 'create-world-online-auth-v1';
export const SESSION_EXPIRED_NOTICE = '联机会话已失效，请重新登录。';
const PENDING_PREFIX = 'create-world-online-pending-v1:';
const REVISION_PREFIX = 'create-world-online-revision-v1:';
let signingOut: MarketIdentity | null = null;
let onlineQueue: Promise<unknown> = Promise.resolve();
const serialize = <T,>(work: () => Promise<T>): Promise<T> => {
  const task = onlineQueue.then(work, work);
  onlineQueue = task.catch(() => undefined);
  return task;
};

export interface OnlineMail { id: string; kind: string; title: string; coins: number; items: Array<{ itemId: string; quantity: number; itemPayload?: Record<string, unknown> | null }>; claimed: boolean; createdAt: number }
export interface OnlineLeaderboard { coins: LeaderboardResponse; totalCoins: LeaderboardResponse; level: LeaderboardResponse; currentSurvival: LeaderboardResponse; bestSurvival: LeaderboardResponse }
export interface ChatHistory { messages: ChatMessage[]; hasMore: boolean }
let unreadRefresh: ReturnType<typeof setTimeout> | undefined;

export function readOnlineIdentity(): MarketIdentity | null {
  try {
    const value = JSON.parse(gameStorage.getItem(AUTH_KEY) ?? 'null') as (MarketIdentity & { playerId?: string }) | null;
    if (value && typeof value.id === 'string' && typeof value.token === 'string') return value;
  } catch { /* Ignore invalid browser auth data. */ }
  return null;
}

export function persistOnlineIdentity(identity: MarketIdentity | null) {
  if (identity) gameStorage.setItem(AUTH_KEY, JSON.stringify(identity));
  else gameStorage.removeItem(AUTH_KEY);
}

export class PlatformLaunchError extends Error {}
const launchInvalid = '入口已失效，请从游戏中心重新启动。';
const launchErrors: Record<string, string> = {
  GAME_TICKET_INVALID: launchInvalid,
  GAME_MAINTENANCE: '游戏正在维护，请稍后从游戏中心重新启动。',
  GAME_NOT_VERIFIED: '平台登录尚未开通，请稍后再试。',
  GAME_PROVIDER_UNAUTHORIZED: '平台认证失败，请联系游戏管理员。',
};

export async function authenticateLinyanEntry(): Promise<{ identity: MarketIdentity; save: SaveResponse } | null> {
  const url = new URL(window.location.href);
  const fragment = new URLSearchParams(url.hash.slice(1));
  const tickets = [...url.searchParams.getAll('ly_ticket'), ...fragment.getAll('ly_ticket')];
  if (!tickets.length) return null;
  const source = fragment.has('ly_ticket') ? 'fragment' : 'query';
  const games = [...url.searchParams.getAll('ly_game'), ...fragment.getAll('ly_game')];
  const cleanFragment = source === 'fragment' || fragment.has('ly_game');
  for (const key of ['ly_ticket', 'ly_game', 'ly_lang']) {
    url.searchParams.delete(key);
    fragment.delete(key);
  }
  if (cleanFragment) url.hash = fragment.toString();
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  persistOnlineIdentity(null);
  if (tickets.length !== 1 || !tickets[0] || games.length > 1 || (source === 'query' && !games[0])) throw new PlatformLaunchError(launchInvalid);
  const response = await fetch('/api/auth/linyan', {
    method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12_000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticket: tickets[0], gameId: games[0], source }),
  });
  const result = await response.json().catch(() => null) as AuthResponse | { error?: { code?: string } } | null;
  if (!response.ok || !result || !('token' in result)) {
    const code = result && 'error' in result ? result.error?.code : undefined;
    throw new PlatformLaunchError((code && launchErrors[code]) || '平台连接失败，请从游戏中心重新启动。');
  }
  const identity: MarketIdentity = { id: result.player.id, token: result.token, username: result.player.username, nickname: result.player.nickname };
  const save = await loadOnlineSave(identity, AbortSignal.timeout(15_000));
  persistOnlineIdentity(identity);
  return { identity, save };
}

const sameSession = (a: MarketIdentity | null, b: MarketIdentity) => a?.id === b.id && a.token === b.token;

// During startup the cached identity is available before the cloud save is applied.
function currentSession(identity: MarketIdentity) {
  const state = useGameStore.getState();
  return state.playMode === 'online' && sameSession(state.marketIdentity ?? readOnlineIdentity(), identity);
}

function leaveSession(identity: MarketIdentity, reason: 'expired' | 'failed' | 'saved') {
  if (!currentSession(identity)) return;
  if (sameSession(readOnlineIdentity(), identity)) persistOnlineIdentity(null);
  const state = useGameStore.getState();
  state.restoreOfflineSave();
  if (reason === 'expired') {
    state.openOnlineModal();
    state.addToast(SESSION_EXPIRED_NOTICE, 'warning');
  } else if (reason === 'failed') {
    state.addToast('云端同步失败，已强制退出联机并返回本机存档。', 'warning');
  } else {
    state.addToast('已退出联机并返回本机存档。', 'success');
  }
}

async function request<T>(path: string, identity: MarketIdentity, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...init, redirect: 'error', headers: { Authorization: 'Bearer ' + identity.token, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers } });
  if (response.ok) return response.json() as Promise<T>;
  const payload = await response.json().catch(() => null) as { error?: { code?: string; message?: string } } | null;
  const { code, message } = payload?.error ?? {};
  // A missing friend, listing or mail must never invalidate the current account.
  const ownAccount = path === '/api/account/profile' || path === '/api/save' || path === '/api/save/sync';
  const expired = ownAccount && (response.status === 401 || (response.status === 404 && (code === 'PLAYER_NOT_FOUND' || message === 'player was not found')));
  if (expired && !sameSession(signingOut, identity)) leaveSession(identity, 'expired');
  const description = expired ? SESSION_EXPIRED_NOTICE : message ?? '联机服务请求失败 (' + response.status + ')';
  throw Object.assign(new Error(description), { code, status: response.status });
}

export async function authenticateOnline(username: string, password: string, nickname: string, register: boolean): Promise<{ identity: MarketIdentity; save: SaveResponse }> {
  const auth = await fetch(register ? '/api/auth/register' : '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(register ? { username, password, nickname } : { username, password }) });
  const result = await auth.json() as AuthResponse | { error?: { message?: string } };
  if (!auth.ok) throw new Error((result as { error?: { message?: string } }).error?.message ?? '账号验证失败');
  const data = result as AuthResponse;
  const identity: MarketIdentity = { id: data.player.id, token: data.token, username: data.player.username, nickname: data.player.nickname };
  const save = await loadOnlineSave(identity);
  persistOnlineIdentity(identity);
  return { identity, save };
}

export function applyCloudSave(identity: MarketIdentity, response: SaveResponse) {
  gameStorage.setItem(REVISION_PREFIX + identity.id, String(response.revision));
  const saveState = (response.save.state && typeof response.save.state === 'object' ? response.save.state : response.save) as Partial<GameState>;
  useGameStore.getState().applyOnlineSave(saveState, response.server, identity);
}

export function cacheOnlineProgress() {
  const state = useGameStore.getState();
  if (state.playMode !== 'online' || !state.marketIdentity) return;
  const id = state.marketIdentity.id;
  const revision = Number(gameStorage.getItem(REVISION_PREFIX + id) ?? 0);
  gameStorage.setItem(PENDING_PREFIX + id, JSON.stringify({ revision, state: { ...state, marketIdentity: null, onlineBusy: false, toasts: [], activeModal: null, phase2Panel: null } }));
}

export async function loadOnlineSave(identity: MarketIdentity, signal?: AbortSignal) {
  const response = await request<SaveResponse>('/api/save', identity, { signal });
  try {
    const pending = JSON.parse(gameStorage.getItem(PENDING_PREFIX + identity.id) ?? 'null');
    if (pending?.revision === response.revision && pending.state?.playMode === 'online') response.save = { state: pending.state };
  } catch { /* A corrupt local retry snapshot never replaces the cloud save. */ }
  return response;
}

async function syncNow(identity: MarketIdentity, signal?: AbortSignal): Promise<SaveResponse> {
  signal?.throwIfAborted();
  const state = useGameStore.getState();
  if (state.playMode !== 'online' || !sameSession(state.marketIdentity, identity)) throw new Error('当前没有选中该联机存档');
  cacheOnlineProgress();
  const revision = Number(gameStorage.getItem(REVISION_PREFIX + identity.id) ?? 0);
  let response: SaveResponse;
  try { response = await request<SaveResponse>('/api/save/sync', identity, { signal, method: 'PUT', body: JSON.stringify({ mode: 'online', revision, saveVersion: 2, save: { state: { ...state, marketIdentity: null, onlineBusy: false, toasts: [], activeModal: null, phase2Panel: null } } }) }); }
  catch (error) {
    if (currentSession(identity) && (error as { code?: string }).code === 'REVISION_CONFLICT') {
      const pending = gameStorage.getItem(PENDING_PREFIX + identity.id);
      if (pending) gameStorage.setItem(PENDING_PREFIX + identity.id + ':conflict:' + Date.now(), pending);
      const latest = await request<SaveResponse>('/api/save', identity, { signal });
      if (currentSession(identity)) {
        gameStorage.removeItem(PENDING_PREFIX + identity.id);
        applyCloudSave(identity, latest);
      }
      throw new Error('其他窗口已更新云档，已载入最新进度；本窗口操作另存本机备份。');
    }
    throw error;
  }
  if (!currentSession(identity)) return response;
  gameStorage.setItem(REVISION_PREFIX + identity.id, String(response.revision));
  gameStorage.removeItem(PENDING_PREFIX + identity.id);
  useGameStore.setState((current) => ({
    serverClockOffsetMs: response.server.serverNow - Date.now(), serverPirateMode: response.server.pirateStage,
    survival: { ...current.survival, islandFoundedAt: response.server.islandFoundedAt, bestSurvivalSeconds: response.server.bestSurvivalSeconds, fallsCount: response.server.fallsCount },
  }));
  return response;
}

export function syncOnlineSave(identity: MarketIdentity, signal?: AbortSignal): Promise<SaveResponse> { return serialize(() => syncNow(identity, signal)); }

export async function signOutOnline(identity: MarketIdentity) {
  if (!currentSession(identity) || sameSession(signingOut, identity)) return;
  signingOut = identity;
  const controller = new AbortController();
  // Bound the entire wait, including time behind a stalled request in the save queue.
  const timeout = setTimeout(() => controller.abort(), 5000);
  let saved = false;
  try {
    await Promise.race([
      syncOnlineSave(identity, controller.signal),
      new Promise<never>((_, reject) => controller.signal.addEventListener('abort', reject, { once: true })),
    ]);
    saved = true;
  } catch { /* Keep the per-player pending snapshot for the next successful login. */ }
  finally {
    clearTimeout(timeout);
    if (signingOut === identity) signingOut = null;
    leaveSession(identity, saved ? 'saved' : 'failed');
  }
}

export async function refreshOnlineSave(identity: MarketIdentity) {
  const response = await loadOnlineSave(identity);
  if (currentSession(identity)) applyCloudSave(identity, response);
  return response;
}

export async function rebuildOnlineIsland(identity: MarketIdentity) {
  return serialize(async () => {
    await syncNow(identity);
    const response = await request<SaveResponse>('/api/island/rebuild', identity, { method: 'POST', body: '{}' });
    if (currentSession(identity)) applyCloudSave(identity, response);
  });
}

export function subscribeOnlineEvents(identity: MarketIdentity, onEvent: (event: OnlineRealtimeEvent) => void, onStatus: (connected: boolean) => void = () => {}): () => void {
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
      socket.addEventListener('open', () => { if (stopped) return; attempts = 0; onStatus(true); void refreshOnlineUnread(identity); });
      socket.addEventListener('close', schedule);
      socket.addEventListener('error', () => socket?.close());
      socket.addEventListener('message', (message) => {
        try {
          const event = JSON.parse(String(message.data)) as OnlineRealtimeEvent;
          if (event.type === 'mail_arrived' && event.playerId !== identity.id) return;
          onEvent(event);
          clearTimeout(unreadRefresh);
          unreadRefresh = setTimeout(() => void refreshOnlineUnread(identity), 180);
        } catch { /* Ignore malformed event frames. */ }
      });
    } catch { schedule(); }
  };
  void connect();
  return () => { stopped = true; clearTimeout(retry); clearTimeout(unreadRefresh); socket?.close(); };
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

export const getOnlineProfile = (identity: MarketIdentity) => request<{ player: PlayerProfile }>('/api/account/profile', identity);
export const updateOnlineAvatar = (identity: MarketIdentity, avatarId: AvatarId) => request<{ player: PlayerProfile }>('/api/account/profile', identity, { method: 'PATCH', body: JSON.stringify({ avatarId }) });
export const searchOnlinePlayers = (identity: MarketIdentity, query: string) => request<{ players: FriendSummary[] }>('/api/players/search?q=' + encodeURIComponent(query), identity);
export const getOnlineFriends = (identity: MarketIdentity) => request<FriendsResponse>('/api/friends', identity);
export const sendFriendRequest = (identity: MarketIdentity, targetPlayerId: string, message = '') => request<{ status: 'pending' | 'accepted'; request?: FriendRequestItem; friend?: FriendSummary }>('/api/friends/requests', identity, { method: 'POST', body: JSON.stringify({ targetPlayerId, message }) });
export const respondFriendRequest = (identity: MarketIdentity, id: string, action: 'accept' | 'reject') => request<{ status: 'accepted' | 'rejected'; friend?: FriendSummary }>('/api/friends/requests/' + encodeURIComponent(id) + '/respond', identity, { method: 'POST', body: JSON.stringify({ action }) });
export const removeOnlineFriend = (identity: MarketIdentity, playerId: string) => request<{ removed: true }>('/api/friends/' + encodeURIComponent(playerId), identity, { method: 'DELETE' });
export const blockOnlinePlayer = (identity: MarketIdentity, targetPlayerId: string) => request<{ blocked: true }>('/api/friends/block', identity, { method: 'POST', body: JSON.stringify({ targetPlayerId }) });
export const unblockOnlinePlayer = (identity: MarketIdentity, playerId: string) => request<{ blocked: false }>('/api/friends/block/' + encodeURIComponent(playerId), identity, { method: 'DELETE' });
export const getChatConversations = (identity: MarketIdentity) => request<ConversationsResponse>('/api/chat/conversations', identity);
export function getChatMessages(identity: MarketIdentity, channel: ChatChannel, options: { peerId?: string; beforeId?: number; limit?: number } = {}) {
  const query = new URLSearchParams({ channel });
  for (const [key, value] of Object.entries(options)) if (value !== undefined) query.set(key, String(value));
  return request<ChatHistory>('/api/chat/messages?' + query, identity);
}
export const sendChatMessage = (identity: MarketIdentity, message: { channel: ChatChannel; recipientId?: string; content: string; payload?: ListingCard }) => request<{ message: ChatMessage }>('/api/chat/messages', identity, { method: 'POST', body: JSON.stringify(message) });
export const markChatRead = (identity: MarketIdentity, conversationKey: string, lastReadMessageId: number) => request<{ ok: true }>('/api/chat/read', identity, { method: 'POST', body: JSON.stringify({ conversationKey, lastReadMessageId }) });

/** Identity checks before AND after await prevent delayed online replies leaking into offline mode. */
export async function refreshOnlineUnread(identity: MarketIdentity): Promise<void> {
  const current = () => sameSession(useGameStore.getState().marketIdentity, identity) && currentSession(identity);
  if (!current()) return;
  const [mail, friends, chats] = await Promise.allSettled([getOnlineMail(identity), getOnlineFriends(identity), getChatConversations(identity)]);
  if (!current()) return;
  useGameStore.setState(state => ({ onlineUnread: {
    mail: mail.status === 'fulfilled' ? mail.value.mail.filter(entry => !entry.claimed).length : state.onlineUnread.mail,
    friendRequests: friends.status === 'fulfilled' ? friends.value.incomingRequests.length : state.onlineUnread.friendRequests,
    dm: chats.status === 'fulfilled' ? chats.value.unread.dmTotal : state.onlineUnread.dm,
    friendsChat: chats.status === 'fulfilled' ? chats.value.unread.friends : state.onlineUnread.friendsChat,
  } }));
}
