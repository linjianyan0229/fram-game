import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import { AVATAR_IDS, type ChatMessage, type OnlineRealtimeEvent } from '../../shared/protocol';
import { createTestDatabase, type TestDatabase } from '../../scripts/test-database';
import { createApp } from '../src/app';

interface Account { id: string; username: string; token: string }
type InjectPayload = NonNullable<InjectOptions['payload']>;

let app: FastifyInstance;
let database: TestDatabase;
let clock = 1_700_000_000_000;
let accountNumber = 0;
let address: string;
const sockets = new Set<WebSocket>();
const inboxes = new WeakMap<WebSocket, OnlineRealtimeEvent[]>();

const headers = (account: Account) => ({ authorization: 'Bearer ' + account.token });

async function request(account: Account, method: InjectOptions['method'], url: string, payload?: InjectPayload): Promise<LightMyRequestResponse> {
  return app.inject({ method, url, headers: headers(account), payload });
}

async function register(nickname?: string): Promise<Account> {
  const username = 'social_' + (++accountNumber).toString(36).padStart(4, '0');
  const response = await app.inject({
    method: 'POST', url: '/api/auth/register',
    payload: { username, password: 'social-test-password', nickname: nickname ?? username },
  });
  assert.equal(response.statusCode, 201, response.body);
  const body = response.json() as { token: string; player: { id: string } };
  return { id: body.player.id, username, token: body.token };
}

async function addFriendRequest(from: Account, to: Account) {
  return request(from, 'POST', '/api/friends/requests', { targetPlayerId: to.id });
}

async function makeFriends(first: Account, second: Account) {
  const sent = await addFriendRequest(first, second);
  assert.equal(sent.statusCode, 201, sent.body);
  if (sent.json().status === 'accepted') return;
  const requestId = sent.json().request.id as string;
  const accepted = await request(second, 'POST', '/api/friends/requests/' + requestId + '/respond', { action: 'accept' });
  assert.equal(accepted.statusCode, 200, accepted.body);
}

async function sendMessage(account: Account, channel: 'world' | 'friends' | 'dm', options: { recipientId?: string; content?: string; payload?: unknown } = {}) {
  return request(account, 'POST', '/api/chat/messages', {
    channel, ...(options.recipientId ? { recipientId: options.recipientId } : {}),
    content: options.content ?? 'hello from ' + account.username,
    ...(options.payload === undefined ? {} : { payload: options.payload }),
  });
}

function waitForSocketEvent(socket: WebSocket, predicate: (event: OnlineRealtimeEvent) => boolean, timeout = 2_000): Promise<OnlineRealtimeEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.removeEventListener('message', onMessage); reject(new Error('Timed out waiting for WebSocket event')); }, timeout);
    const onMessage = (message: MessageEvent) => {
      let event: OnlineRealtimeEvent;
      try { event = JSON.parse(String(message.data)) as OnlineRealtimeEvent; }
      catch { return; }
      if (!predicate(event)) return;
      clearTimeout(timer);
      socket.removeEventListener('message', onMessage);
      resolve(event);
    };
    socket.addEventListener('message', onMessage);
  });
}

function waitForInboxEvent(socket: WebSocket, predicate: (event: OnlineRealtimeEvent) => boolean): Promise<OnlineRealtimeEvent> {
  const existing = inboxes.get(socket)?.find(predicate);
  return existing ? Promise.resolve(existing) : waitForSocketEvent(socket, predicate);
}

async function connect(account: Account): Promise<WebSocket> {
  const ticket = await request(account, 'POST', '/api/ws-ticket');
  assert.equal(ticket.statusCode, 200, ticket.body);
  const socket = new WebSocket(address.replace('http:', 'ws:') + '/ws?ticket=' + ticket.json().ticket);
  sockets.add(socket);
  const inbox: OnlineRealtimeEvent[] = [];
  inboxes.set(socket, inbox);
  socket.addEventListener('message', message => { inbox.push(JSON.parse(String(message.data)) as OnlineRealtimeEvent); });
  socket.addEventListener('close', () => sockets.delete(socket), { once: true });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { socket.close(); reject(new Error('WebSocket connection timed out')); }, 3_000);
    socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('WebSocket connection failed')); }, { once: true });
  });
  return socket;
}

before(async () => {
  database = await createTestDatabase('social');
  try {
    app = createApp({ pool: database.pool, jwtSecret: 'phase4-social-integration-tests-secret', now: () => clock, enableRateLimit: false });
    database.cleanup(() => app.close());
    database.cleanup(async () => { for (const socket of sockets) socket.close(); });
    address = await app.listen({ host: '127.0.0.1', port: 0 });
    const migrations = await database.pool.query<{ version: string }>('SELECT version FROM schema_migrations');
    assert.ok(migrations.rows.some(row => row.version === '002_social_and_chat.sql'), 'ensureSchema should automatically apply the social/chat migration');
  } catch (error) {
    await database.close();
    throw error;
  }
});

after(async () => { await database?.close(); });

test('player search matches username and nickname, caps results, and profile avatars use the eight-id allowlist', async () => {
  const account = await register('Sunny Harbor');
  const observer = await register();
  const match = await request(observer, 'GET', '/api/players/search?q=Sunny%20Harbor');
  assert.equal(match.statusCode, 200, match.body);
  assert.equal(match.json().players.find((player: { id: string }) => player.id === account.id).nickname, 'Sunny Harbor');

  const usernameMatch = await request(observer, 'GET', '/api/players/search?q=' + account.username);
  assert.equal(usernameMatch.statusCode, 200, usernameMatch.body);
  assert.ok(usernameMatch.json().players.some((player: { id: string }) => player.id === account.id));

  assert.equal(AVATAR_IDS.length, 8);
  for (const avatarId of AVATAR_IDS) {
    const updated = await request(account, 'PATCH', '/api/account/profile', { avatarId });
    assert.equal(updated.statusCode, 200, updated.body);
    assert.equal(updated.json().player.avatarId, avatarId);
    const persisted = await request(account, 'GET', '/api/account/profile');
    assert.equal(persisted.statusCode, 200, persisted.body);
    assert.equal(persisted.json().player.avatarId, avatarId);
  }
  const invalidAvatar = await request(account, 'PATCH', '/api/account/profile', { avatarId: 'not-an-avatar' });
  assert.equal(invalidAvatar.statusCode, 400, invalidAvatar.body);

  const moderated = await register('Friendly fuck Captain');
  const profile = await request(account, 'GET', '/api/players/search?q=' + encodeURIComponent(moderated.username));
  assert.equal(profile.statusCode, 200, profile.body);
  const result = profile.json().players.find((player: { id: string }) => player.id === moderated.id);
  assert.ok(result);
  assert.doesNotMatch(result.nickname, /fuck/i);
  assert.equal(result.nickname, 'Friendly ＊＊＊＊ Captain');

  const matches = await Promise.all(Array.from({ length: 21 }, async (_, index) => {
    const other = await register('Search Harbor ' + index);
    return other;
  }));
  assert.equal(matches.length, 21);
  const capped = await request(observer, 'GET', '/api/players/search?q=Search%20Harbor');
  assert.equal(capped.statusCode, 200, capped.body);
  assert.equal(capped.json().players.length, 20);
});

test('simultaneous reciprocal friend requests auto-accept into one friendship', async () => {
  const first = await register();
  const second = await register();
  const results = await Promise.all([addFriendRequest(first, second), addFriendRequest(second, first)]);
  // The serialized first request is pending; only its reciprocal can auto-accept.
  assert.deepEqual(results.map(result => result.statusCode), [201, 201], results.map(result => result.body).join('\n'));
  assert.deepEqual(results.map(result => result.json().status).sort(), ['accepted', 'pending']);

  const [firstFriends, secondFriends, rows] = await Promise.all([
    request(first, 'GET', '/api/friends'),
    request(second, 'GET', '/api/friends'),
    database.pool.query('SELECT player_a_id, player_b_id FROM friendships WHERE player_a_id = $1 OR player_b_id = $1', [first.id]),
  ]);
  assert.equal(firstFriends.json().friends.filter((friend: { id: string }) => friend.id === second.id).length, 1);
  assert.equal(secondFriends.json().friends.filter((friend: { id: string }) => friend.id === first.id).length, 1);
  assert.equal(rows.rowCount, 1);
  assert.equal(firstFriends.json().outgoingRequests.length + firstFriends.json().incomingRequests.length, 0);
});

test('friend and pending-request caps are enforced against persisted PostgreSQL relationships', async () => {
  const owner = await register();
  const requester = await register();
  const receiver = await register();
  const timestamp = clock;
  const friends: string[] = [];
  const pending: string[] = [];
  for (let index = 0; index < 100; index++) friends.push('friend-fixture-' + index);
  for (let index = 0; index < 50; index++) pending.push('request-fixture-' + index);
  const fixtureIds = [...friends, ...pending];

  await database.pool.query(
    `INSERT INTO players (id, username, password_hash, nickname, island_founded_at, created_at, updated_at)
     SELECT id, id, 'fixture', id, $2, $2, $2 FROM unnest($1::text[]) AS id`,
    [fixtureIds, timestamp],
  );
  await database.pool.query(
    `INSERT INTO friendships (player_a_id, player_b_id, created_at)
     SELECT LEAST($1, fixture), GREATEST($1, fixture), $3 FROM unnest($2::text[]) AS fixture`,
    [owner.id, friends, timestamp],
  );
  await database.pool.query(
    `INSERT INTO friend_requests (id, from_player_id, to_player_id, status, created_at, updated_at)
     SELECT 'request-' || fixture, $1, fixture, 'pending', $3, $3 FROM unnest($2::text[]) AS fixture`,
    [requester.id, pending, timestamp],
  );

  const extraFriend = await register();
  const atFriendLimit = await addFriendRequest(owner, extraFriend);
  assert.equal(atFriendLimit.statusCode, 409, atFriendLimit.body);
  assert.equal(atFriendLimit.json().error.code, 'FRIEND_LIMIT');
  const targetAtLimit = await addFriendRequest(extraFriend, owner);
  assert.equal(targetAtLimit.statusCode, 409, targetAtLimit.body);

  const extraRequestTarget = await register();
  const atRequestLimit = await addFriendRequest(requester, extraRequestTarget);
  assert.equal(atRequestLimit.statusCode, 409, atRequestLimit.body);
  assert.equal(atRequestLimit.json().error.code, 'REQUEST_LIMIT');
  await database.pool.query(
    `INSERT INTO friend_requests (id, from_player_id, to_player_id, status, created_at, updated_at)
     SELECT 'incoming-' || fixture, fixture, $1, 'pending', $3, $3 FROM unnest($2::text[]) AS fixture`,
    [receiver.id, pending, timestamp],
  );
  const atIncomingLimit = await addFriendRequest(extraRequestTarget, receiver);
  assert.equal(atIncomingLimit.statusCode, 409, atIncomingLimit.body);
  assert.equal(atIncomingLimit.json().error.code, 'REQUEST_LIMIT');
});

test('block removes friendship and requests, blocks DM, and unblock restores eligibility', async () => {
  const blocker = await register();
  const peer = await register();
  await makeFriends(blocker, peer);
  assert.equal((await sendMessage(peer, 'world', { content: 'world before block' })).statusCode, 201);
  assert.equal((await sendMessage(peer, 'friends', { content: 'friends before block' })).statusCode, 201);
  assert.equal((await sendMessage(peer, 'dm', { recipientId: blocker.id, content: 'dm before block' })).statusCode, 201);
  const unreadBeforeBlock = (await request(blocker, 'GET', '/api/chat/conversations')).json().unread;
  assert.equal(unreadBeforeBlock.friends, 1);
  assert.equal(unreadBeforeBlock.dmTotal, 1);
  clock += 1_000; // The peer's pre-block DM used its legitimate one-second send slot.
  const pendingTarget = await register();
  const pending = await addFriendRequest(blocker, pendingTarget);
  assert.equal(pending.statusCode, 201, pending.body);

  const blocked = await request(blocker, 'POST', '/api/friends/block', { targetPlayerId: peer.id });
  assert.equal(blocked.statusCode, 200, blocked.body);
  const unreadAfterBlock = (await request(blocker, 'GET', '/api/chat/conversations')).json().unread;
  assert.equal(unreadAfterBlock.world, unreadBeforeBlock.world - 1, 'blocking filters that sender from world unread immediately');
  assert.equal(unreadAfterBlock.friends, 0, 'blocking filters that sender from friends unread immediately');
  assert.equal(unreadAfterBlock.dmTotal, 0, 'blocking filters that peer from DM unread immediately');
  assert.equal(unreadAfterBlock.byPeer[peer.id], undefined);
  const friends = await request(blocker, 'GET', '/api/friends');
  assert.equal(friends.json().friends.some((friend: { id: string }) => friend.id === peer.id), false);
  assert.equal(friends.json().outgoingRequests.some((entry: { toPlayerId: string }) => entry.toPlayerId === pendingTarget.id), true, 'blocking a different player must preserve unrelated requests');
  assert.ok(friends.json().blocked.some((entry: { id: string }) => entry.id === peer.id));
  const cancelled = await request(blocker, 'POST', '/api/friends/block', { targetPlayerId: pendingTarget.id });
  assert.equal(cancelled.statusCode, 200, cancelled.body);
  const afterCancellation = await request(blocker, 'GET', '/api/friends');
  assert.equal(afterCancellation.json().outgoingRequests.some((entry: { toPlayerId: string }) => entry.toPlayerId === pendingTarget.id), false);
  const blockedRequest = await addFriendRequest(peer, blocker);
  assert.equal(blockedRequest.statusCode, 403, blockedRequest.body);

  const dm = await sendMessage(blocker, 'dm', { recipientId: peer.id, content: 'blocked message' });
  assert.equal(dm.statusCode, 403, dm.body);
  assert.equal(dm.json().error.code, 'BLOCKED_BY_USER');
  const reverseDm = await sendMessage(peer, 'dm', { recipientId: blocker.id, content: 'blocked in reverse' });
  assert.equal(reverseDm.statusCode, 403, reverseDm.body);

  const unblocked = await request(blocker, 'DELETE', '/api/friends/block/' + peer.id);
  assert.equal(unblocked.statusCode, 200, unblocked.body);
  assert.equal(unblocked.json().blocked, false);
  const freshRequest = await addFriendRequest(blocker, peer);
  assert.equal(freshRequest.statusCode, 201, freshRequest.body);
  const accepted = await request(peer, 'POST', '/api/friends/requests/' + freshRequest.json().request.id + '/respond', { action: 'accept' });
  assert.equal(accepted.statusCode, 200, accepted.body);
  // Blocked DM authorization failures do not consume the sender's chat interval;
  // leave one full slot here so the restored, authorized DM is deterministic.
  clock += 1_000;
  const restoredDm = await sendMessage(blocker, 'dm', { recipientId: peer.id, content: 'unblocked message' });
  assert.equal(restoredDm.statusCode, 201, restoredDm.body);
});

test('world, friends, and DM histories enforce participant, friendship, and block isolation', async () => {
  const first = await register('First Harbor');
  const second = await register('Second Harbor');
  const outsider = await register('Outside Harbor');
  await makeFriends(first, second);

  const world = await sendMessage(first, 'world', { content: 'public harbor message' });
  assert.equal(world.statusCode, 201, world.body);
  const worldHistory = await request(second, 'GET', '/api/chat/messages?channel=world');
  assert.equal(worldHistory.statusCode, 200, worldHistory.body);
  assert.ok(worldHistory.json().messages.some((message: ChatMessage) => message.id === world.json().message.id));

  const friendsMessage = await sendMessage(first, 'friends', { content: 'friends harbor message' });
  assert.equal(friendsMessage.statusCode, 201, friendsMessage.body);
  const friendHistory = await request(second, 'GET', '/api/chat/messages?channel=friends');
  assert.equal(friendHistory.statusCode, 200, friendHistory.body);
  assert.ok(friendHistory.json().messages.some((message: ChatMessage) => message.id === friendsMessage.json().message.id));
  const outsiderHistory = await request(outsider, 'GET', '/api/chat/messages?channel=friends');
  assert.equal(outsiderHistory.statusCode, 200, outsiderHistory.body);
  assert.equal(outsiderHistory.json().messages.some((message: ChatMessage) => message.id === friendsMessage.json().message.id), false);
  const outsiderSend = await sendMessage(outsider, 'friends', { content: 'should not join' });
  assert.equal(outsiderSend.statusCode, 403, outsiderSend.body);

  const dm = await sendMessage(first, 'dm', { recipientId: second.id, content: 'private harbor message' });
  assert.equal(dm.statusCode, 201, dm.body);
  for (const viewer of [first, second]) {
    const history = await request(viewer, 'GET', '/api/chat/messages?channel=dm&peerId=' + (viewer.id === first.id ? second.id : first.id));
    assert.equal(history.statusCode, 200, history.body);
    assert.ok(history.json().messages.some((message: ChatMessage) => message.id === dm.json().message.id));
  }
  const thirdPartyHistory = await request(outsider, 'GET', '/api/chat/messages?channel=dm&peerId=' + first.id);
  assert.equal(thirdPartyHistory.statusCode, 403, thirdPartyHistory.body);

  const blocked = await request(first, 'POST', '/api/friends/block', { targetPlayerId: second.id });
  assert.equal(blocked.statusCode, 200, blocked.body);
  const hiddenFriends = await request(second, 'GET', '/api/chat/messages?channel=friends');
  assert.equal(hiddenFriends.json().messages.some((message: ChatMessage) => message.id === friendsMessage.json().message.id), false);
  const blockedHistory = await request(first, 'GET', '/api/chat/messages?channel=dm&peerId=' + second.id);
  assert.equal(blockedHistory.statusCode, 403, blockedHistory.body);
});

test('unread cursors are monotonic, reject future or unauthorized message ids, and clear DM unread counts', async () => {
  const sender = await register();
  const recipient = await register();
  const stranger = await register();
  await makeFriends(sender, recipient);
  const message = await sendMessage(sender, 'dm', { recipientId: recipient.id, content: 'cursor target' });
  assert.equal(message.statusCode, 201, message.body);
  const messageId = message.json().message.id as number;

  const conversations = await request(recipient, 'GET', '/api/chat/conversations');
  assert.equal(conversations.statusCode, 200, conversations.body);
  assert.equal(conversations.json().unread.byPeer[sender.id], 1);
  const marked = await request(recipient, 'POST', '/api/chat/read', { conversationKey: 'dm:' + sender.id, lastReadMessageId: messageId });
  assert.equal(marked.statusCode, 200, marked.body);
  const lowered = await request(recipient, 'POST', '/api/chat/read', { conversationKey: 'dm:' + sender.id, lastReadMessageId: 0 });
  assert.equal(lowered.statusCode, 200, lowered.body);
  const unreadAfter = await request(recipient, 'GET', '/api/chat/conversations');
  assert.equal(unreadAfter.json().unread.byPeer[sender.id] ?? 0, 0);

  const future = await request(recipient, 'POST', '/api/chat/read', { conversationKey: 'dm:' + sender.id, lastReadMessageId: messageId + 1_000_000 });
  assert.ok(future.statusCode === 400 || future.statusCode === 409, future.body);
  const unauthorized = await request(stranger, 'POST', '/api/chat/read', { conversationKey: 'dm:' + sender.id, lastReadMessageId: messageId });
  assert.ok(unauthorized.statusCode === 403 || unauthorized.statusCode === 404, unauthorized.body);
  const unchanged = await database.pool.query('SELECT last_read_message_id FROM chat_read_cursors WHERE player_id = $1 AND conversation_key = $2', [recipient.id, 'dm:' + sender.id]);
  assert.equal(unchanged.rows[0].last_read_message_id, messageId);
});

test('all channels enforce their minimum intervals, rolling-minute quotas, and quota recovery', async () => {
  const worldSender = await register();
  const invalidLength = await sendMessage(worldSender, 'world', { content: 'x'.repeat(301) });
  assert.equal(invalidLength.statusCode, 400, invalidLength.body);
  const firstWorld = await sendMessage(worldSender, 'world', { content: 'world 1' });
  assert.equal(firstWorld.statusCode, 201, firstWorld.body);
  const immediateWorld = await sendMessage(worldSender, 'world', { content: 'too soon' });
  assert.equal(immediateWorld.statusCode, 429, immediateWorld.body);
  for (let index = 1; index < 15; index++) {
    clock += 3_000;
    const sent = await sendMessage(worldSender, 'world', { content: 'world ' + (index + 1) });
    assert.equal(sent.statusCode, 201, sent.body);
  }
  clock += 3_000;
  const worldMinuteLimit = await sendMessage(worldSender, 'world', { content: 'world 16' });
  assert.equal(worldMinuteLimit.statusCode, 429, worldMinuteLimit.body);
  clock += 60_000;
  const recoveredWorld = await sendMessage(worldSender, 'world');
  assert.equal(recoveredWorld.statusCode, 201, recoveredWorld.body);

  const friendsSender = await register();
  const friend = await register();
  await makeFriends(friendsSender, friend);
  assert.equal((await sendMessage(friendsSender, 'friends', { content: 'friends 1' })).statusCode, 201);
  assert.equal((await sendMessage(friendsSender, 'friends', { content: 'friends too soon' })).statusCode, 429);
  for (let index = 1; index < 30; index++) {
    clock += 1_000;
    const sent = await sendMessage(friendsSender, 'friends', { content: 'friends ' + (index + 1) });
    assert.equal(sent.statusCode, 201, sent.body);
  }
  clock += 1_000;
  const friendsMinuteLimit = await sendMessage(friendsSender, 'friends', { content: 'friends 31' });
  assert.equal(friendsMinuteLimit.statusCode, 429, friendsMinuteLimit.body);
  clock += 60_000;
  assert.equal((await sendMessage(friendsSender, 'friends')).statusCode, 201);

  const dmSender = await register();
  const dmPeer = await register();
  await makeFriends(dmSender, dmPeer);
  const dm = () => sendMessage(dmSender, 'dm', { recipientId: dmPeer.id });
  assert.equal((await dm()).statusCode, 201);
  assert.equal((await dm()).statusCode, 429);
  for (let index = 1; index < 30; index++) {
    clock += 1_000;
    const sent = await dm();
    assert.equal(sent.statusCode, 201, sent.body);
  }
  clock += 1_000;
  assert.equal((await dm()).statusCode, 429);
  clock += 60_000;
  assert.equal((await dm()).statusCode, 201);

  const concurrentSender = await register();
  const simultaneous = await Promise.all([
    sendMessage(concurrentSender, 'world', { content: 'concurrent one' }),
    sendMessage(concurrentSender, 'world', { content: 'concurrent two' }),
  ]);
  assert.deepEqual(simultaneous.map(response => response.statusCode).sort(), [201, 429]);
});

test('listing-card payload is canonicalized from the active server listing', async () => {
  const seller = await register();
  const buyer = await register();
  const synced = await request(seller, 'PUT', '/api/save/sync', {
    mode: 'online', revision: 0, saveVersion: 1,
    save: { coins: 500, xp: 0, inventory: { wool: 2 }, stats: { totalEarned: 0 }, animals: [] },
  });
  assert.equal(synced.statusCode, 200, synced.body);
  const created = await request(seller, 'POST', '/api/market/listings', { category: 'produce', itemId: 'wool', quantity: 2, unitPrice: 25 });
  assert.equal(created.statusCode, 201, created.body);
  const listing = created.json().listing;

  const shared = await sendMessage(buyer, 'world', { content: 'See this listing', payload: {
    type: 'listing_card', listingId: listing.id, itemId: 'milk', category: 'produce',
    quantity: 999, unitPrice: 1, totalPrice: 1, ignored: 'client field',
  } });
  assert.equal(shared.statusCode, 201, shared.body);
  assert.deepEqual(shared.json().message.payload, {
    type: 'listing_card', listingId: listing.id, itemId: 'wool', category: 'produce',
    quantity: 2, unitPrice: 25, totalPrice: 50,
  });

  clock += 3_000;
  const invalid = await sendMessage(buyer, 'world', { content: 'Bad listing', payload: { type: 'listing_card', listingId: 'missing-listing' } });
  assert.equal(invalid.statusCode, 404, invalid.body);
});

test('history pagination rejects non-positive limits and cursors', async () => {
  const account = await register();
  for (const query of ['limit=0', 'limit=-1', 'limit=1.5', 'beforeId=0', 'beforeId=-1', 'beforeId=1.5', 'beforeId=9007199254740992']) {
    const response = await request(account, 'GET', '/api/chat/messages?channel=world&' + query);
    assert.equal(response.statusCode, 400, `${query}: ${response.body}`);
  }
});

test('presence reports first and last WebSocket connections while retaining multi-socket online state', async () => {
  const peer = await register();
  const onlinePlayer = await register();
  await makeFriends(peer, onlinePlayer);

  const peerSocket = await connect(peer);
  const onlineEvent = waitForSocketEvent(peerSocket, event => event.type === 'presence_update' && event.playerId === onlinePlayer.id && event.online);
  const firstSocket = await connect(onlinePlayer);
  await onlineEvent;

  const unexpectedPresence = new Promise<OnlineRealtimeEvent | null>(resolve => {
    const onMessage = (message: MessageEvent) => {
      const event = JSON.parse(String(message.data)) as OnlineRealtimeEvent;
      if (event.type === 'presence_update' && event.playerId === onlinePlayer.id) {
        peerSocket.removeEventListener('message', onMessage);
        resolve(event);
      }
    };
    peerSocket.addEventListener('message', onMessage);
    setTimeout(() => { peerSocket.removeEventListener('message', onMessage); resolve(null); }, 100);
  });
  const secondSocket = await connect(onlinePlayer);
  assert.equal(await unexpectedPresence, null);

  const offlineEvent = waitForSocketEvent(peerSocket, event => event.type === 'presence_update' && event.playerId === onlinePlayer.id && !event.online);
  firstSocket.close();
  await delay(30);
  secondSocket.close();
  await offlineEvent;
  peerSocket.close();
});

test('simultaneous first connections exchange each online presence exactly once', async () => {
  const first = await register();
  const second = await register();
  await makeFriends(first, second);
  const [firstSocket, secondSocket] = await Promise.all([connect(first), connect(second)]);
  await Promise.all([
    waitForInboxEvent(firstSocket, event => event.type === 'presence_update' && event.playerId === second.id && event.online),
    waitForInboxEvent(secondSocket, event => event.type === 'presence_update' && event.playerId === first.id && event.online),
  ]);
  await delay(100);
  assert.equal(inboxes.get(firstSocket)!.filter(event => event.type === 'presence_update' && event.playerId === second.id && event.online).length, 1);
  assert.equal(inboxes.get(secondSocket)!.filter(event => event.type === 'presence_update' && event.playerId === first.id && event.online).length, 1);
  firstSocket.close();
  secondSocket.close();
  await delay(30);
});

test('block immediately filters realtime world, friends, and DM delivery without faking offline presence', async () => {
  const sender = await register();
  const blocked = await register();
  const remainingFriend = await register();
  await makeFriends(sender, blocked);
  await makeFriends(sender, remainingFriend);
  const senderSocket = await connect(sender);
  const senderTab = await connect(sender);
  const blockedSocket = await connect(blocked);
  const friendSocket = await connect(remainingFriend);
  await delay(50);
  for (const socket of [senderSocket, senderTab, blockedSocket, friendSocket]) inboxes.get(socket)!.length = 0;

  const response = await request(sender, 'POST', '/api/friends/block', { targetPlayerId: blocked.id });
  assert.equal(response.statusCode, 200, response.body);
  await delay(50);
  for (const event of inboxes.get(friendSocket)!) {
    assert.equal(event.type === 'presence_update' && event.online === false && [sender.id, blocked.id].includes(event.playerId), false,
      'blocking a friend must not imply either player went offline');
  }
  for (const socket of [senderSocket, senderTab, blockedSocket, friendSocket]) inboxes.get(socket)!.length = 0;

  const world = await sendMessage(sender, 'world', { content: 'filtered blocked recipient' });
  assert.equal(world.statusCode, 201, world.body);
  const friends = await sendMessage(sender, 'friends', { content: 'filtered former friend' });
  assert.equal(friends.statusCode, 201, friends.body);
  const dm = await sendMessage(sender, 'dm', { recipientId: blocked.id, content: 'blocked private message' });
  assert.equal(dm.statusCode, 403, dm.body);
  await delay(50);

  for (const socket of [senderSocket, senderTab]) {
    const delivered = inboxes.get(socket)!.filter(event => event.type === 'chat_message');
    assert.deepEqual(delivered.map(event => event.message.id), [world.json().message.id, friends.json().message.id]);
  }
  assert.deepEqual(inboxes.get(blockedSocket)!.filter(event => event.type === 'chat_message'), []);
  assert.deepEqual(inboxes.get(friendSocket)!.filter(event => event.type === 'chat_message').map(event => event.message.id),
    [world.json().message.id, friends.json().message.id]);

  for (const socket of [senderSocket, senderTab, blockedSocket, friendSocket]) socket.close();
  await delay(30);
});
