import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import type { SaveResponse } from '../shared/protocol';

const values = new Map<string, string>();
const originalFetch = globalThis.fetch;
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => values.set(key, String(value)),
  removeItem: (key: string) => values.delete(key),
} });
let api: typeof import('../src/engine/onlineApi');
let store: typeof import('../src/store/useGameStore').useGameStore;
const identity = { id: 'phase4-player', username: 'test_player', nickname: '测试岛主', token: 'test-only-token' };
const unreadEmpty = { mail: 0, friendRequests: 0, dm: 0, friendsChat: 0 };
const cloud = (coins = 500): SaveResponse => ({ mode: 'online', revision: 1, saveVersion: 2, save: { coins, inventory: {} }, server: {
  mode: 'online', islandFoundedAt: Date.now(), currentSurvivalSeconds: 0, bestSurvivalSeconds: 0, fallsCount: 0, pirateStage: 'cozy', serverNow: Date.now(),
} });
before(async () => {
  api = await import('../src/engine/onlineApi');
  store = (await import('../src/store/useGameStore')).useGameStore;
});
beforeEach(() => {
  values.clear(); store.getState().resetGame();
  globalThis.fetch = originalFetch;
});
after(() => { globalThis.fetch = originalFetch; Reflect.deleteProperty(globalThis, 'localStorage'); });

function launchWindow(href: string) {
  const location = new URL(href, 'https://game.example.com');
  const history = { replaceState: (_state: unknown, _title: string, url: string) => { location.href = new URL(url, location).href; } };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location, history } });
  return location;
}

test('platform entry exchanges a query ticket and removes it from the browser address', async t => {
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  const location = launchWindow('/game?ly_ticket=gt_123&ly_game=game-1&ly_lang=zh-CN&sound=0#map');
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return String(url) === '/api/auth/linyan'
      ? Response.json({ token: 'platform-token', tokenType: 'Bearer', expiresIn: 3600, player: { id: identity.id, username: identity.username, nickname: identity.nickname, coins: 500 } })
      : Response.json(cloud());
  };
  const result = await api.authenticateLinyanEntry();
  assert.equal(result?.identity.token, 'platform-token');
  assert.equal(location.href, 'https://game.example.com/game?sound=0#map');
  assert.equal(calls[0].url, '/api/auth/linyan');
  assert.match(String(calls[0].init?.body), /gt_123/);
  assert.equal(JSON.parse(String(calls[0].init?.body)).source, 'query');
  assert.equal(calls[0].init?.redirect, 'error');
  assert.equal(await api.authenticateLinyanEntry(), null);
  assert.equal(calls.length, 2);
});

test('fragment launch stays separate from platform exchange and never restores an old account on failure', async t => {
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  api.persistOnlineIdentity(identity);
  const location = launchWindow('/game#ly_ticket=one-time&tab=hall');
  globalThis.fetch = async (_url, init) => {
    assert.equal(location.hash, '#tab=hall');
    assert.deepEqual(JSON.parse(String(init?.body)), { ticket: 'one-time', source: 'fragment' });
    return Response.json({ error: { code: 'GAME_TICKET_INVALID' } }, { status: 400 });
  };
  await assert.rejects(api.authenticateLinyanEntry(), /游戏中心/);
  assert.equal(api.readOnlineIdentity(), null);
  assert.equal(store.getState().playMode, 'offline');
});

test('empty, ambiguous and unscoped platform launches are scrubbed before any network call', async t => {
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  globalThis.fetch = async () => { throw new Error('unexpected request'); };
  for (const params of ['?ly_ticket=', '?ly_ticket=a', '?ly_ticket=a&ly_ticket=b&ly_game=id', '?ly_ticket=a&ly_game=id#ly_ticket=b']) {
    const location = launchWindow('/game' + params);
    await assert.rejects(api.authenticateLinyanEntry(), /游戏中心/);
    assert.equal(location.href, 'https://game.example.com/game');
  }
});

test('embedded sessions can use memory when browser storage is blocked', async () => {
  const { createGameStorage } = await import('../src/engine/gameStorage');
  const blocked = createGameStorage(() => { throw new Error('SecurityError'); });
  blocked.setItem('revision', '2');
  assert.equal(blocked.getItem('revision'), '2');
  blocked.removeItem('revision');
  assert.equal(blocked.getItem('revision'), null);
});

function startSession() {
  store.setState({ coins: 1234 });
  api.persistOnlineIdentity(identity);
  api.applyCloudSave(identity, cloud(600));
  store.setState({ onlineConnected: true });
}

function assertReturnedToLocal(login: boolean) {
  const state = store.getState();
  assert.equal(values.has('create-world-online-auth-v1'), false);
  assert.equal(values.get('create-world-last-play-mode'), 'offline');
  assert.equal(state.playMode, 'offline');
  assert.equal(state.marketIdentity, null);
  assert.equal(state.onlineConnected, false);
  assert.equal(state.onlineBusy, false);
  assert.equal(state.coins, 1234);
  assert.equal(state.activeModal, login ? 'online' : null);
}

const playerMissing = () => Response.json({ error: { code: 'PLAYER_NOT_FOUND', message: 'player was not found' } }, { status: 404 });

for (const failure of ['401', '404', 'offline']) {
  test('sign-out restores the offline snapshot despite a failed cloud sync: ' + failure, async () => {
    startSession();
    const requests: string[] = [];
    globalThis.fetch = async (url, init) => {
      requests.push(init?.method + ' ' + url);
      if (failure === 'offline') throw new TypeError('Failed to fetch');
      return failure === '401' ? new Response(null, { status: 401 }) : playerMissing();
    };
    await api.signOutOnline(identity);
    assert.deepEqual(requests, ['PUT /api/save/sync']);
    assertReturnedToLocal(false);
    const toast = store.getState().toasts.at(-1)!;
    assert.equal(toast.tone, 'warning');
    assert.match(toast.message, /云端同步失败.*返回本机存档/);
    const pending = JSON.parse(values.get('create-world-online-pending-v1:' + identity.id)!);
    assert.equal(pending.state.coins, 600);
    assert.equal(pending.state.marketIdentity, null);
  });
}

test('sign-out cancels a stalled cloud sync and drains the queue', async t => {
  startSession();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let started!: () => void;
  const syncing = new Promise<void>(resolve => { started = resolve; });
  globalThis.fetch = async (_, init) => new Promise<Response>((_, reject) => {
    init!.signal!.addEventListener('abort', reject);
    started();
  });
  const leaving = api.signOutOnline(identity);
  await syncing;
  t.mock.timers.tick(5000);
  await leaving;
  assertReturnedToLocal(false);
  assert.match(store.getState().toasts.at(-1)!.message, /强制退出/);
});

test('successful sign-out syncs once and closes the hall without a warning', async () => {
  startSession();
  let synced = 0;
  globalThis.fetch = async () => { synced++; return Response.json(cloud(600)); };
  await Promise.all([api.signOutOnline(identity), api.signOutOnline(identity)]);
  assert.equal(synced, 1);
  assertReturnedToLocal(false);
  assert.equal(store.getState().toasts.at(-1)!.tone, 'success');
  assert.equal(values.has('create-world-online-pending-v1:' + identity.id), false);
});

test('401 loading a cached cloud save clears credentials before any cloud state was applied', async () => {
  store.setState({ coins: 1234 });
  api.persistOnlineIdentity(identity);
  store.getState().setPlayMode('online');
  globalThis.fetch = async () => new Response('Unauthorized', { status: 401 });
  await assert.rejects(api.refreshOnlineSave(identity), { status: 401 });
  assertReturnedToLocal(true);
  assert.match(store.getState().toasts.at(-1)!.message, /重新登录/);
});

test('a missing own profile opens login, while a missing friend or transient error keeps the session', async () => {
  startSession();
  globalThis.fetch = async () => new Response('unavailable', { status: 503 });
  await assert.rejects(api.getOnlineProfile(identity), { status: 503 });
  globalThis.fetch = async () => playerMissing();
  await assert.rejects(api.sendFriendRequest(identity, 'deleted-peer'), { code: 'PLAYER_NOT_FOUND' });
  assert.deepEqual(api.readOnlineIdentity(), identity);
  assert.equal(store.getState().playMode, 'online');
  await assert.rejects(api.getOnlineProfile(identity), { code: 'PLAYER_NOT_FOUND' });
  assertReturnedToLocal(true);
});

test('a late profile failure cannot log out the same player after reauthentication', async () => {
  startSession();
  let resolve!: (value: Response) => void;
  globalThis.fetch = async () => new Promise<Response>(done => { resolve = done; });
  const profile = api.getOnlineProfile(identity);
  const fresh = { ...identity, token: 'next-session' };
  api.persistOnlineIdentity(fresh);
  api.applyCloudSave(fresh, cloud(700));
  resolve(playerMissing());
  await assert.rejects(profile, { status: 404 });
  assert.deepEqual(api.readOnlineIdentity(), fresh);
  assert.deepEqual(store.getState().marketIdentity, fresh);
  assert.equal(store.getState().coins, 700);
  store.getState().restoreOfflineSave();
});

test('signing in never persists a token rejected by the first cloud load', async () => {
  globalThis.fetch = async url => url === '/api/auth/login'
    ? Response.json({ player: identity, token: identity.token }) : playerMissing();
  await assert.rejects(api.authenticateOnline(identity.username, 'test-only', '', false), { status: 404 });
  assert.equal(api.readOnlineIdentity(), null);
  assert.equal(store.getState().playMode, 'offline');
});

test('opening the independent online hall keeps offline progress and never requests social unread data', async () => {
  let requests = 0;
  globalThis.fetch = async () => { requests++; throw new Error('offline must not request'); };
  store.setState({ coins: 1234 });
  store.getState().openOnlineModal('chat', 'peer');
  assert.equal(store.getState().activeModal, 'online');
  assert.equal(store.getState().phase2Panel, null);
  assert.equal(store.getState().onlineTab, 'chat');
  assert.equal(store.getState().onlineChatPeerId, 'peer');
  await api.refreshOnlineUnread(identity);
  assert.equal(requests, 0);
  assert.equal(store.getState().coins, 1234);
  assert.equal(store.getState().playMode, 'offline');
});

test('the first cloud save is isolated and repeat refreshes preserve the active hall tab and private peer', () => {
  store.setState({ coins: 1234 });
  api.applyCloudSave(identity, cloud(600));
  assert.equal(store.getState().coins, 600);
  assert.equal(store.getState().onlineTab, 'overview');
  store.getState().openOnlineModal('chat', 'friend');
  store.setState({ onlineConnected: true, onlineUnread: { mail: 1, friendRequests: 2, dm: 3, friendsChat: 4 } });
  api.applyCloudSave(identity, cloud(650));
  assert.equal(store.getState().onlineTab, 'chat');
  assert.equal(store.getState().onlineChatPeerId, 'friend');
  assert.equal(store.getState().onlineConnected, true);
  assert.equal(store.getState().onlineUnread.dm, 3);
  store.getState().setModal(null);
  api.applyCloudSave(identity, cloud(700));
  assert.equal(store.getState().activeModal, null, 'background transactions never force the hall open');
  store.getState().restoreOfflineSave();
  assert.equal(store.getState().coins, 1234);
  assert.equal(store.getState().playMode, 'offline');
  assert.equal(store.getState().marketIdentity, null);
  assert.equal(store.getState().onlineConnected, false);
  assert.deepEqual(store.getState().onlineUnread, unreadEmpty);
});

test('late unread responses cannot repopulate offline state or another signed-in account', async () => {
  api.applyCloudSave(identity, cloud());
  const pending: Array<() => void> = [];
  let requests = 0;
  globalThis.fetch = async input => {
    requests++;
    await new Promise<void>(resolve => pending.push(resolve));
    const url = String(input);
    const data = url === '/api/mail' ? { mail: [{ claimed: false }] }
      : url === '/api/friends' ? { incomingRequests: [{ id: 'pending' }] }
      : { unread: { dmTotal: 7, friends: 8 } };
    return new Response(JSON.stringify(data), { status: 200 });
  };
  const response = api.refreshOnlineUnread(identity);
  assert.equal(requests, 3);
  store.getState().restoreOfflineSave();
  pending.splice(0).forEach(resolve => resolve());
  await response;
  assert.deepEqual(store.getState().onlineUnread, unreadEmpty);
  await api.refreshOnlineUnread(identity);
  assert.equal(requests, 3);
});

test('late cloud refresh cannot switch offline mode back into online', async () => {
  api.applyCloudSave(identity, cloud());
  let resolve!: (value: Response) => void;
  globalThis.fetch = async () => new Promise<Response>(done => { resolve = done; });
  const loading = api.refreshOnlineSave(identity);
  store.getState().restoreOfflineSave();
  const offlineCoins = store.getState().coins;
  resolve(new Response(JSON.stringify(cloud(999)), { status: 200 }));
  await loading;
  assert.equal(store.getState().playMode, 'offline');
  assert.equal(store.getState().coins, offlineCoins);
});

test('social API calls serialize encoded conversation parameters and preserve bearer authentication', async () => {
  let captured: { url: string; options?: RequestInit } | undefined;
  globalThis.fetch = async (input, options) => {
    captured = { url: String(input), options };
    return new Response(JSON.stringify({ messages: [], hasMore: false }), { status: 200 });
  };
  await api.getChatMessages(identity, 'dm', { peerId: 'peer & id', beforeId: 42, limit: 20 });
  const url = new URL(captured!.url, 'http://local.test');
  assert.equal(url.searchParams.get('peerId'), 'peer & id');
  assert.equal(url.searchParams.get('beforeId'), '42');
  assert.equal(new Headers(captured!.options?.headers).get('authorization'), 'Bearer ' + identity.token);
});
