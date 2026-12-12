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
