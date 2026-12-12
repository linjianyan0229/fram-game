import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { AVATAR_IDS, type AvatarId, type ChatChannel, type ChatMessage, type ConversationsResponse, type FriendRequestItem, type FriendSummary, type ListingCard, type OnlineRealtimeEvent, type PlayerProfile } from '../../shared/protocol';
import { transaction, type ListingRow, type PlayerRow } from './db';
import { ApiError, isRecord } from './domain';
import { moderateText } from './moderation';

interface SocialOptions {
  app: FastifyInstance;
  db: Pool;
  now: () => number;
  sockets: ReadonlySet<{ socket: { send(value: string): void; close(code?: number, reason?: string): void }; playerId: string }>;
  broadcast: (event: OnlineRealtimeEvent, recipientId?: string) => void;
}

const json = (value: unknown): Record<string, unknown> => isRecord(value) ? value : {};
const integer = (value: unknown, name: string): number => {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new ApiError(400, 'INVALID_' + name.toUpperCase(), name + ' must be a non-negative integer');
  return value as number;
};
const safeAmount = (value: number): number => {
  if (!Number.isSafeInteger(value) || value < 0) throw new ApiError(409, 'AMOUNT_OUT_OF_RANGE', 'amount exceeds the safe integer range');
  return value;
};

export function createSocialModule({ app, db, now, sockets, broadcast }: SocialOptions) {
  const chatRate = new Map<string, number[]>();
  const profiles = async (ids: string[]): Promise<Map<string, PlayerProfile>> => {
    if (!ids.length) return new Map();
    const rows = await db.query<PlayerRow & { avatar_id: string }>('SELECT id, username, nickname, avatar_id, level, islands_owned FROM players WHERE id = ANY($1::text[])', [ids]);
    return new Map(rows.rows.map(row => [row.id, { id: row.id, username: row.username, nickname: row.nickname, avatarId: row.avatar_id as AvatarId, level: row.level, islandsOwned: row.islands_owned, online: [...sockets].some(socket => socket.playerId === row.id) }]));
  };
  const profileFromRow = (row: PlayerRow): PlayerProfile => ({
    id: row.id,
    username: row.username,
    nickname: row.nickname,
    avatarId: row.avatar_id as AvatarId,
    level: row.level,
    islandsOwned: row.islands_owned,
    online: [...sockets].some(socket => socket.playerId === row.id),
  });
  const friendIds = async (playerId: string): Promise<string[]> => (await db.query<{ peer_id: string }>('SELECT CASE WHEN player_a_id = $1 THEN player_b_id ELSE player_a_id END AS peer_id FROM friendships WHERE player_a_id = $1 OR player_b_id = $1', [playerId])).rows.map(row => row.peer_id);
  const lockPlayers = async (client: PoolClient, ids: string[]): Promise<boolean> => {
    const rows = await client.query<{ id: string }>('SELECT id FROM players WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE', [ids]);
    return rows.rowCount === new Set(ids).size;
  };
  const presence = async (playerId: string, online: boolean, existingRecipients?: ReadonlySet<string>): Promise<void> => {
    try {
      const ids = await friendIds(playerId);
      for (const peer of ids) {
        if (!existingRecipients || existingRecipients.has(peer)) broadcast({ type: 'presence_update', playerId, online }, peer);
      }
    } catch { app.log.error('Presence update failed'); }
  };
  const unreadCounts = async (playerId: string): Promise<ConversationsResponse['unread']> => {
    const friends = await friendIds(playerId);
    const rows = await db.query<{ channel: ChatChannel; peer_id: string | null; unread: number }>(`
      SELECT m.channel, CASE WHEN m.channel = 'dm' THEN m.sender_id ELSE NULL END AS peer_id,
        COUNT(*)::int AS unread
      FROM chat_messages m
      LEFT JOIN chat_read_cursors c ON c.player_id = $1 AND c.conversation_key =
        CASE WHEN m.channel = 'dm' THEN 'dm:' || CASE WHEN m.sender_id = $1 THEN m.recipient_id ELSE m.sender_id END ELSE m.channel END
      WHERE m.sender_id <> $1 AND m.id > COALESCE(c.last_read_message_id, 0)
        AND NOT EXISTS (SELECT 1 FROM player_blocks b WHERE (b.blocker_id = $1 AND b.blocked_id = m.sender_id) OR (b.blocker_id = m.sender_id AND b.blocked_id = $1))
        AND (m.channel = 'world'
          OR m.channel = 'dm' AND m.recipient_id = $1 AND m.sender_id = ANY($2::text[])
          OR m.channel = 'friends' AND m.sender_id = ANY($2::text[]))
      GROUP BY m.channel, peer_id`, [playerId, friends]);
    const result = { world: 0, friends: 0, dmTotal: 0, byPeer: {} as Record<string, number> };
    for (const row of rows.rows) {
      if (row.channel === 'world') result.world += row.unread;
      else if (row.channel === 'friends') result.friends += row.unread;
      else if (row.peer_id) { result.byPeer[row.peer_id] = row.unread; result.dmTotal += row.unread; }
    }
    return result;
  };
  const mapMessage = (row: Record<string, unknown>): ChatMessage => ({
    id: Number(row.id), channel: row.channel as ChatChannel, senderId: String(row.sender_id), senderNickname: String(row.sender_nickname),
    senderAvatar: row.sender_avatar as AvatarId, senderLevel: Number(row.sender_level), recipientId: row.recipient_id ? String(row.recipient_id) : null,
    content: String(row.content), payload: row.payload as ListingCard | null, createdAt: Number(row.created_at),
  });
  const serializePair = (left: string, right: string): [string, string] => left < right ? [left, right] : [right, left];
  const registerRoutes = (auth: (request: FastifyRequest) => Promise<string>): void => {
    app.patch('/api/account/profile', async request => {
      const playerId = await auth(request);
      const body = json(request.body);
      if (!AVATAR_IDS.includes(body.avatarId as typeof AVATAR_IDS[number])) throw new ApiError(400, 'INVALID_AVATAR', 'avatar id is not supported');
      const result = await db.query<PlayerRow & { avatar_id: string }>('UPDATE players SET avatar_id = $1, updated_at = $2 WHERE id = $3 RETURNING *', [body.avatarId, now(), playerId]);
      const account = result.rows[0];
      return { player: { id: account.id, username: account.username, nickname: account.nickname, avatarId: account.avatar_id, level: account.level, islandsOwned: account.islands_owned, online: [...sockets].some(socket => socket.playerId === playerId) } };
    });
    app.get('/api/account/profile', async request => {
      const playerId = await auth(request);
      const profile = (await profiles([playerId])).get(playerId);
      if (!profile) throw new ApiError(404, 'PLAYER_NOT_FOUND', 'player was not found');
      return { player: profile };
    });
    app.get('/api/players/search', async request => {
      const playerId = await auth(request);
      const q = String((request.query as { q?: unknown }).q ?? '').trim().slice(0, 48);
      if (q.length < 2) return { players: [] };
      const rows = await db.query<PlayerRow & { avatar_id: string; relation: string }>(`
        SELECT p.id, p.username, p.nickname, p.avatar_id, p.level, p.islands_owned,
          CASE WHEN f.player_a_id IS NOT NULL THEN 'friend'
            WHEN b.blocker_id IS NOT NULL OR b2.blocked_id IS NOT NULL THEN 'blocked'
            WHEN r.from_player_id = $1 THEN 'outgoing'
            WHEN r.to_player_id = $1 THEN 'incoming' ELSE 'none' END AS relation
        FROM players p
        LEFT JOIN friendships f ON f.player_a_id = LEAST($1,p.id) AND f.player_b_id = GREATEST($1,p.id) AND p.id<>$1
        LEFT JOIN player_blocks b ON b.blocker_id = $1 AND b.blocked_id = p.id
        LEFT JOIN player_blocks b2 ON b2.blocker_id = p.id AND b2.blocked_id = $1
        LEFT JOIN LATERAL (SELECT from_player_id,to_player_id FROM friend_requests WHERE status='pending'
          AND ((from_player_id=$1 AND to_player_id=p.id) OR (from_player_id=p.id AND to_player_id=$1)) LIMIT 1) r ON TRUE
        WHERE p.id <> $1 AND (p.id NOT IN (SELECT blocked_id FROM player_blocks WHERE blocker_id=$1)
          AND p.id NOT IN (SELECT blocker_id FROM player_blocks WHERE blocked_id=$1))
          AND (p.username ILIKE '%' || $2 || '%' OR p.nickname ILIKE '%' || $2 || '%')
        ORDER BY CASE WHEN p.username ILIKE $2 || '%' THEN 0 ELSE 1 END, p.nickname, p.id LIMIT 20`, [playerId, q]);
      return { players: rows.rows.map(row => ({ id: row.id, username: row.username, nickname: row.nickname, avatarId: row.avatar_id as AvatarId, level: row.level, islandsOwned: row.islands_owned, online: [...sockets].some(socket => socket.playerId === row.id), relation: row.relation as FriendSummary['relation'] })) };
    });
    app.get('/api/friends', async request => {
      const playerId = await auth(request);
      const friends = await friendIds(playerId);
      const incoming = await db.query<Record<string, unknown>>(`SELECT r.*, p.id AS pid, p.username, p.nickname, p.avatar_id, p.level, p.islands_owned FROM friend_requests r JOIN players p ON p.id=r.from_player_id WHERE r.to_player_id=$1 AND r.status='pending' ORDER BY r.created_at DESC LIMIT 50`, [playerId]);
      const outgoing = await db.query<Record<string, unknown>>(`SELECT r.*, p.id AS pid, p.username, p.nickname, p.avatar_id, p.level, p.islands_owned FROM friend_requests r JOIN players p ON p.id=r.to_player_id WHERE r.from_player_id=$1 AND r.status='pending' ORDER BY r.created_at DESC LIMIT 50`, [playerId]);
      const blockedIds = (await db.query<{ blocked_id: string }>('SELECT blocked_id FROM player_blocks WHERE blocker_id=$1', [playerId])).rows.map(row => row.blocked_id);
      const [friendProfiles, blockedProfiles] = await Promise.all([profiles(friends), profiles(blockedIds)]);
      const mapRequests = (rows: Record<string, unknown>[]): FriendRequestItem[] => rows.map(row => ({
        id: String(row.id), fromPlayerId: String(row.from_player_id), toPlayerId: String(row.to_player_id), message: String(row.message),
        createdAt: Number(row.created_at), player: { id: String(row.pid), username: String(row.username), nickname: String(row.nickname), avatarId: String(row.avatar_id) as AvatarId, level: Number(row.level), islandsOwned: Number(row.islands_owned), online: [...sockets].some(socket => socket.playerId === row.pid) },
      }));
      return { friends: friends.map(id => ({ ...friendProfiles.get(id)!, relation: 'friend' as const })), incomingRequests: mapRequests(incoming.rows), outgoingRequests: mapRequests(outgoing.rows), blocked: blockedIds.map(id => blockedProfiles.get(id)!).filter(Boolean) };
    });
    app.post('/api/friends/requests', async (request, reply) => {
      const playerId = await auth(request); const body = json(request.body); const target = typeof body.targetPlayerId === 'string' ? body.targetPlayerId : '';
      if (!target || target === playerId) throw new ApiError(400, 'INVALID_TARGET', 'target player is invalid');
      const note = moderateText(typeof body.message === 'string' ? body.message : '').slice(0, 60);
      let event: OnlineRealtimeEvent | undefined;
      const result = await transaction(db, async client => {
        const accounts = (await client.query<PlayerRow>('SELECT * FROM players WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE', [[playerId, target]])).rows;
        if (accounts.length !== 2) throw new ApiError(404, 'PLAYER_NOT_FOUND', 'player was not found');
        const [me, peer] = [accounts.find(row => row.id === playerId)!, accounts.find(row => row.id === target)!];
        const blocked = await client.query('SELECT 1 FROM player_blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1)', [playerId, target]);
        if (blocked.rowCount) throw new ApiError(403, 'BLOCKED_BY_USER', 'friend requests are unavailable');
        const existing = await client.query('SELECT 1 FROM friendships WHERE player_a_id=LEAST($1,$2) AND player_b_id=GREATEST($1,$2)', [playerId, target]);
        if (existing.rowCount) return { status: 'accepted' as const, friend: { id: peer.id, username: peer.username, nickname: peer.nickname, avatarId: peer.avatar_id as AvatarId, level: peer.level, islandsOwned: peer.islands_owned, online: [...sockets].some(socket => socket.playerId === target), relation: 'friend' as const } };
        const counts = await client.query<{player_id:string;count:number}>(`SELECT requested.player_id, COUNT(f.player_a_id)::int AS count FROM UNNEST($1::text[]) requested(player_id)
          LEFT JOIN friendships f ON f.player_a_id=requested.player_id OR f.player_b_id=requested.player_id GROUP BY requested.player_id`,[[playerId,target]]);
        if(counts.rows.some(row=>row.count>=100))throw new ApiError(409,'FRIEND_LIMIT','friend limit reached');
        const outgoing = await client.query<{ id: string }>("SELECT id FROM friend_requests WHERE from_player_id=$1 AND to_player_id=$2 AND status='pending' FOR UPDATE", [playerId, target]);
        if (outgoing.rowCount) throw new ApiError(409, 'REQUEST_PENDING', 'friend request is already pending');
        const reverse = await client.query<{ id: string }>("SELECT id FROM friend_requests WHERE from_player_id=$2 AND to_player_id=$1 AND status='pending' FOR UPDATE", [playerId, target]);
        if (reverse.rowCount) {
          const timestamp = now();
          await client.query("UPDATE friend_requests SET status='accepted', updated_at=$1 WHERE id=$2", [timestamp, reverse.rows[0].id]);
          const [a,b] = serializePair(playerId, target);
          await client.query('INSERT INTO friendships (player_a_id,player_b_id,created_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [a,b,timestamp]);
          event = { type: 'friend_updated', action: 'accepted', peerId: playerId };
          return { status: 'accepted' as const, friend: { id: peer.id, username: peer.username, nickname: peer.nickname, avatarId: peer.avatar_id as AvatarId, level: peer.level, islandsOwned: peer.islands_owned, online: [...sockets].some(socket => socket.playerId === target), relation: 'friend' as const } };
        }
        const count = await client.query<{ count: number }>("SELECT COUNT(*)::int AS count FROM friend_requests WHERE from_player_id=$1 AND status='pending'", [playerId]);
        if (count.rows[0].count >= 50) throw new ApiError(409, 'REQUEST_LIMIT', 'too many pending friend requests');
        const receiving = await client.query<{ count: number }>("SELECT COUNT(*)::int AS count FROM friend_requests WHERE to_player_id=$1 AND status='pending'", [target]);
        if (receiving.rows[0].count >= 50) throw new ApiError(409, 'REQUEST_LIMIT', 'target has too many pending friend requests');
        const id = randomUUID(), timestamp = now();
        await client.query("INSERT INTO friend_requests (id,from_player_id,to_player_id,message,status,created_at,updated_at) VALUES ($1,$2,$3,$4,'pending',$5,$5)", [id,playerId,target,note,timestamp]);
        const player = { id: me.id, username: me.username, nickname: me.nickname, avatarId: me.avatar_id as AvatarId, level: me.level, islandsOwned: me.islands_owned, online: [...sockets].some(socket => socket.playerId === playerId) };
        const requestItem = { id, fromPlayerId: playerId, toPlayerId: target, message: note, createdAt: timestamp, player };
        event = { type: 'friend_request', request: requestItem };
        return { status: 'pending' as const, request: requestItem };
      });
      if (event) {
        if (event.type === 'friend_request') broadcast(event, target);
        else if (event.type === 'friend_updated') { broadcast(event, target); broadcast({ ...event, peerId: target }, playerId); }
      }
      return reply.code(201).send(result);
    });
    app.post('/api/friends/requests/:id/respond', async request => {
      const playerId=await auth(request), id=String((request.params as {id:string}).id), action=json(request.body).action;
      if (action !== 'accept' && action !== 'reject') throw new ApiError(400,'INVALID_ACTION','action must be accept or reject');
      const outcome = await transaction(db, async client => {
        const pending=(await client.query<{ from_player_id: string }>("SELECT from_player_id FROM friend_requests WHERE id=$1 AND to_player_id=$2 AND status='pending'",[id,playerId])).rows[0];
        if (!pending) throw new ApiError(404,'REQUEST_NOT_FOUND','friend request not found');
        const peerId = pending.from_player_id;
        if (!await lockPlayers(client, [playerId, peerId])) throw new ApiError(404,'REQUEST_NOT_FOUND','friend request not found');
        const row=(await client.query<Record<string,unknown>>("SELECT * FROM friend_requests WHERE id=$1 AND to_player_id=$2 AND status='pending' FOR UPDATE",[id,playerId])).rows[0];
        if (!row) throw new ApiError(404,'REQUEST_NOT_FOUND','friend request not found');
        const actualPeerId = String(row.from_player_id);
        const [a,b]=serializePair(playerId,actualPeerId);
        if (action === 'reject') {
          await client.query("UPDATE friend_requests SET status='rejected',updated_at=$1 WHERE id=$2",[now(),id]);
          return { peerId: actualPeerId, accepted: false };
        }
        const blocked=await client.query('SELECT 1 FROM player_blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1)',[playerId,actualPeerId]);
        if (blocked.rowCount) throw new ApiError(403,'BLOCKED_BY_USER','friend requests are unavailable');
        const existing=await client.query('SELECT 1 FROM friendships WHERE player_a_id=$1 AND player_b_id=$2',[a,b]);
        if (!existing.rowCount) {
          const counts=await client.query<{ player_id: string; count: number }>(`SELECT requested.player_id, COUNT(f.player_a_id)::int AS count
            FROM UNNEST($1::text[]) requested(player_id)
            LEFT JOIN friendships f ON f.player_a_id=requested.player_id OR f.player_b_id=requested.player_id
            GROUP BY requested.player_id`,[[playerId,actualPeerId]]);
          if (counts.rows.some(item => item.count >= 100)) throw new ApiError(409,'FRIEND_LIMIT','friend limit reached');
        }
        await client.query("UPDATE friend_requests SET status='accepted',updated_at=$1 WHERE id=$2",[now(),id]);
        await client.query('INSERT INTO friendships (player_a_id,player_b_id,created_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',[a,b,now()]);
        const accounts = (await client.query<PlayerRow>('SELECT * FROM players WHERE id = ANY($1::text[])',[[playerId,actualPeerId]])).rows;
        const me = accounts.find(account => account.id === playerId);
        const peer = accounts.find(account => account.id === actualPeerId);
        if (!me || !peer) throw new ApiError(404,'PLAYER_NOT_FOUND','player was not found');
        return { peerId:actualPeerId, accepted: true, me:profileFromRow(me), friend:profileFromRow(peer) };
      });
      if (action === 'accept') {
        const friend = outcome.friend!;
        const me = outcome.me!;
        broadcast({type:'friend_updated',action:'accepted',peerId:outcome.peerId,peer:{...friend,relation:'friend'}},playerId);
        broadcast({type:'friend_updated',action:'accepted',peerId:playerId,peer:{...me,relation:'friend'}},outcome.peerId);
        if (friend.online) broadcast({type:'presence_update',playerId:outcome.peerId,online:true},playerId);
        if (me.online) broadcast({type:'presence_update',playerId,online:true},outcome.peerId);
      }
      return { status: action === 'accept' ? 'accepted' : 'rejected', ...(action === 'accept' ? { friend: { ...outcome.friend!, relation: 'friend' as const } } : {}) };
    });
    app.delete('/api/friends/:playerId', async request => {
      const playerId=await auth(request), peerId=String((request.params as {playerId:string}).playerId);
      if (!peerId || peerId === playerId) throw new ApiError(400,'INVALID_TARGET','target player is invalid');
      const [a,b]=serializePair(playerId,peerId);
      await transaction(db,async client=>{
        if (!await lockPlayers(client,[playerId,peerId])) throw new ApiError(404,'PLAYER_NOT_FOUND','player was not found');
        await client.query('DELETE FROM friendships WHERE player_a_id=$1 AND player_b_id=$2',[a,b]);
      });
      broadcast({type:'friend_updated',action:'removed',peerId},playerId);broadcast({type:'friend_updated',action:'removed',peerId:playerId},peerId);
      return {removed:true};
    });
    app.post('/api/friends/block', async request => {
      const playerId=await auth(request), peerId=String(json(request.body).targetPlayerId ?? '');
      if(!peerId||peerId===playerId) throw new ApiError(400,'INVALID_TARGET','target player is invalid');
      await transaction(db,async client=>{
        if (!await lockPlayers(client,[playerId,peerId])) throw new ApiError(404,'PLAYER_NOT_FOUND','player was not found');
        const [a,b]=serializePair(playerId,peerId);
        await client.query('INSERT INTO player_blocks (blocker_id,blocked_id,created_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',[playerId,peerId,now()]);
        await client.query('DELETE FROM friendships WHERE player_a_id=$1 AND player_b_id=$2',[a,b]);
        await client.query("UPDATE friend_requests SET status='cancelled',updated_at=$1 WHERE status='pending' AND ((from_player_id=$2 AND to_player_id=$3) OR (from_player_id=$3 AND to_player_id=$2))",[now(),playerId,peerId]);
      });
      broadcast({type:'friend_updated',action:'removed',peerId},playerId);broadcast({type:'friend_updated',action:'removed',peerId:playerId},peerId);
      return {blocked:true};
    });
    app.delete('/api/friends/block/:playerId', async request => {
      const playerId=await auth(request),peerId=String((request.params as {playerId:string}).playerId);
      if (!peerId || peerId === playerId) throw new ApiError(400,'INVALID_TARGET','target player is invalid');
      await transaction(db,async client=>{
        if (!await lockPlayers(client,[playerId,peerId])) throw new ApiError(404,'PLAYER_NOT_FOUND','player was not found');
        await client.query('DELETE FROM player_blocks WHERE blocker_id=$1 AND blocked_id=$2',[playerId,peerId]);
      });
      return {blocked:false};
    });
    app.get('/api/chat/conversations', async request => {
      const playerId=await auth(request);
      const rows=await db.query<Record<string,unknown>>(`
        SELECT DISTINCT ON (peer.id) peer.id AS peer_id,peer.username,peer.nickname,peer.avatar_id,peer.level,peer.islands_owned,m.id,m.channel,m.sender_id,m.sender_nickname,m.sender_avatar,m.sender_level,m.recipient_id,m.content,m.payload,m.created_at
        FROM chat_messages m JOIN players peer ON peer.id=CASE WHEN m.sender_id=$1 THEN m.recipient_id ELSE m.sender_id END
        WHERE m.channel='dm' AND (m.sender_id=$1 OR m.recipient_id=$1)
          AND EXISTS (SELECT 1 FROM friendships f WHERE f.player_a_id=LEAST($1,peer.id) AND f.player_b_id=GREATEST($1,peer.id))
          AND NOT EXISTS (SELECT 1 FROM player_blocks b WHERE (b.blocker_id=$1 AND b.blocked_id=peer.id) OR (b.blocker_id=peer.id AND b.blocked_id=$1))
        ORDER BY peer.id,m.id DESC LIMIT 100`,[playerId]);
      const unread=await unreadCounts(playerId);
      return {conversations:rows.rows.map(row=>({peer:{id:String(row.peer_id),username:String(row.username),nickname:String(row.nickname),avatarId:row.avatar_id as AvatarId,level:Number(row.level),islandsOwned:Number(row.islands_owned),online:[...sockets].some(socket=>socket.playerId===row.peer_id)},lastMessage:mapMessage(row),unread:unread.byPeer[String(row.peer_id)]??0})),unread};
    });
    app.get('/api/chat/messages', async request => {
      const playerId=await auth(request),query=request.query as {channel?:string;peerId?:string;beforeId?:string;limit?:string};
      const channel=query.channel as ChatChannel;
      if(!['world','friends','dm'].includes(channel)) throw new ApiError(400,'INVALID_CHANNEL','channel is invalid');
      const requestedLimit=query.limit===undefined?50:Number(query.limit);
      if(!Number.isSafeInteger(requestedLimit)||requestedLimit<1) throw new ApiError(400,'INVALID_LIMIT','limit is invalid');
      const limit=Math.min(50,requestedLimit);
      const before=query.beforeId===undefined?Number.MAX_SAFE_INTEGER:Number(query.beforeId);
      if(!Number.isSafeInteger(before)||before<1) throw new ApiError(400,'INVALID_CURSOR','beforeId is invalid');
      let rows;
      if(channel==='world') rows=await db.query<Record<string,unknown>>(`SELECT * FROM chat_messages m WHERE channel=$1 AND id<$2
        AND NOT EXISTS (SELECT 1 FROM player_blocks b WHERE (b.blocker_id=$3 AND b.blocked_id=m.sender_id) OR (b.blocker_id=m.sender_id AND b.blocked_id=$3))
        ORDER BY id DESC LIMIT $4`,[channel,before,playerId,limit+1]);
      else if(channel==='friends'){
        const ids=await friendIds(playerId);
        rows=await db.query<Record<string,unknown>>(`SELECT m.* FROM chat_messages m WHERE m.channel='friends' AND m.id<$1 AND (m.sender_id=$2 OR m.sender_id=ANY($3::text[]))
          AND NOT EXISTS (SELECT 1 FROM player_blocks b WHERE (b.blocker_id=$2 AND b.blocked_id=m.sender_id) OR (b.blocker_id=m.sender_id AND b.blocked_id=$2))
          ORDER BY m.id DESC LIMIT $4`,[before,playerId,ids,limit+1]);
      } else {
        const peer=query.peerId??'';
        if(!peer||peer===playerId) throw new ApiError(400,'INVALID_PEER','peerId is required for private messages');
        const blocked=await db.query('SELECT 1 FROM player_blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1)',[playerId,peer]);
        if(blocked.rowCount) throw new ApiError(403,'BLOCKED_BY_USER','private conversation is unavailable');
        const friends=await db.query('SELECT 1 FROM friendships WHERE player_a_id=LEAST($1,$2) AND player_b_id=GREATEST($1,$2)',[playerId,peer]);
        if(!friends.rowCount) throw new ApiError(403,'FRIENDS_REQUIRED','private messages require a friendship');
        rows=await db.query<Record<string,unknown>>(`SELECT * FROM chat_messages WHERE channel='dm' AND id<$1 AND ((sender_id=$2 AND recipient_id=$3) OR (sender_id=$3 AND recipient_id=$2)) ORDER BY id DESC LIMIT $4`,[before,playerId,peer,limit+1]);
      }
      const hasMore=rows.rows.length>limit;
      return {messages:rows.rows.slice(0,limit).reverse().map(mapMessage),hasMore};
    });
    app.post('/api/chat/messages',async(request,reply)=>{
      const playerId=await auth(request),body=json(request.body),channel=body.channel as ChatChannel;
      if(!['world','friends','dm'].includes(channel)) throw new ApiError(400,'INVALID_CHANNEL','channel is invalid');
      const content=moderateText(typeof body.content==='string'?body.content:'');
      if(!content||[...content].length>300) throw new ApiError(400,'INVALID_CONTENT','message must contain 1-300 characters');
      const recipient=channel==='dm'&&typeof body.recipientId==='string'?body.recipientId:null;
      if(channel==='dm'&&!recipient||channel!=='dm'&&body.recipientId!==undefined) throw new ApiError(400,'INVALID_RECIPIENT','recipientId is required only for private messages');
      const nowMs=now(),limits=channel==='world'?{interval:3000,count:15}:{interval:1000,count:30};
      const key=playerId+':'+channel;
      const bucket=chatRate.get(key)??[];
      const recent=bucket.filter(timestamp=>nowMs-timestamp<60_000);
      if(recent.length>=limits.count||recent.at(-1)!==undefined&&nowMs-recent.at(-1)!<limits.interval) throw new ApiError(429,'CHAT_RATE_LIMITED','messages are being sent too quickly');
      let recipientId=recipient;
      if(channel==='friends'){
        const ids=await friendIds(playerId);
        if(!ids.length) throw new ApiError(403,'FRIENDS_REQUIRED','friends channel requires at least one friend');
      }
      if(channel==='dm'){
        const blocked=await db.query('SELECT 1 FROM player_blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1)',[playerId,recipientId]);
        if(blocked.rowCount) throw new ApiError(403,'BLOCKED_BY_USER','private messages are unavailable');
        const friendship=await db.query('SELECT 1 FROM friendships WHERE player_a_id=LEAST($1,$2) AND player_b_id=GREATEST($1,$2)',[playerId,recipientId]);
        if(!friendship.rowCount) throw new ApiError(403,'FRIENDS_REQUIRED','private messages require a friendship');
      }
      let payload:ListingCard|null=null;
      if(body.payload!==undefined&&body.payload!==null){
        const requested=body.payload;
        if(!isRecord(requested)||requested.type!=='listing_card'||typeof requested.listingId!=='string') throw new ApiError(400,'INVALID_PAYLOAD','listing card payload is invalid');
        const listing=(await db.query<ListingRow>("SELECT * FROM market_listings WHERE id=$1 AND status='active' AND expires_at>$2",[requested.listingId,nowMs])).rows[0];
        if(!listing) throw new ApiError(404,'LISTING_NOT_FOUND','shared listing is unavailable');
        payload={type:'listing_card',listingId:listing.id,itemId:listing.item_id,category:listing.category as ListingCard['category'],quantity:listing.quantity,unitPrice:listing.unit_price,totalPrice:safeAmount(listing.quantity*listing.unit_price)};
      }
      // Invalid/blocked messages do not consume the sender's legitimate chat slot.
      // Reserve synchronously after all awaited authorization checks so concurrent sends
      // still cannot bypass the interval or rolling-minute quota.
      const latest = (chatRate.get(key) ?? []).filter(timestamp => nowMs - timestamp < 60_000);
      if (latest.length >= limits.count || latest.at(-1) !== undefined && nowMs - latest.at(-1)! < limits.interval)
        throw new ApiError(429,'CHAT_RATE_LIMITED','messages are being sent too quickly');
      latest.push(nowMs);
      chatRate.set(key, latest);
      const result=await db.query<Record<string,unknown>>(`INSERT INTO chat_messages(channel,sender_id,sender_nickname,sender_avatar,sender_level,recipient_id,content,payload,created_at)
        SELECT $1,p.id,p.nickname,p.avatar_id,p.level,$2,$3,$4::jsonb,$5 FROM players p WHERE p.id=$6 RETURNING *`,
        [channel,recipientId,content,payload?JSON.stringify(payload):null,nowMs,playerId]);
      if(!result.rowCount) throw new ApiError(401,'AUTH_REQUIRED','player account no longer exists');
      const message=mapMessage(result.rows[0]);
      if(channel==='world'){
        const blocks=(await db.query<{peer_id:string}>(`SELECT CASE WHEN blocker_id=$1 THEN blocked_id ELSE blocker_id END AS peer_id FROM player_blocks WHERE blocker_id=$1 OR blocked_id=$1`,[playerId])).rows.map(row=>row.peer_id);
        const hidden=new Set(blocks);
        for(const connection of sockets)if(!hidden.has(connection.playerId))try{connection.socket.send(JSON.stringify({type:'chat_message',message}));}catch{connection.socket.close(1011,'send failed');}
      }
      else if(channel==='dm'){broadcast({type:'chat_message',message},playerId);broadcast({type:'chat_message',message},recipientId!);}
      else {
        const peers=await friendIds(playerId);
        broadcast({type:'chat_message',message},playerId);
        for(const peerId of peers){
          const blocked=await db.query('SELECT 1 FROM player_blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1)',[playerId,peerId]);
          if(!blocked.rowCount)broadcast({type:'chat_message',message},peerId);
        }
      }
      return reply.code(201).send({message});
    });
    app.post('/api/chat/read',async request=>{
      const playerId=await auth(request),body=json(request.body),key=typeof body.conversationKey==='string'?body.conversationKey:'',cursor=integer(body.lastReadMessageId,'lastReadMessageId');
      let allowed=false;
      if(key==='world') allowed=true;
      else if(key==='friends') allowed=true;
      else if(key.startsWith('dm:')){
        const peer=key.slice(3);
        if(!peer||peer===playerId)throw new ApiError(400,'INVALID_CONVERSATION','conversation key is invalid');
        const blocked=await db.query('SELECT 1 FROM player_blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1)',[playerId,peer]);
        const friendship=await db.query('SELECT 1 FROM friendships WHERE player_a_id=LEAST($1,$2) AND player_b_id=GREATEST($1,$2)',[playerId,peer]);
        allowed=!blocked.rowCount&&Boolean(friendship.rowCount);
      }
      if(!allowed)throw new ApiError(403,'INVALID_CONVERSATION','conversation is unavailable');
      const channel:ChatChannel=key==='world'?'world':key==='friends'?'friends':'dm';
      const peer=key.startsWith('dm:')?key.slice(3):null;
      const friends=await friendIds(playerId);
      const blocks=(await db.query<{peer_id:string}>(`SELECT CASE WHEN blocker_id=$1 THEN blocked_id ELSE blocker_id END AS peer_id FROM player_blocks WHERE blocker_id=$1 OR blocked_id=$1`,[playerId])).rows.map(row=>row.peer_id);
      const visible=await db.query<{max_id:number}>(`SELECT COALESCE(MAX(id),0)::bigint AS max_id FROM chat_messages WHERE channel=$1 AND
        ($1<>'dm' OR ((sender_id=$2 AND recipient_id=$3) OR (sender_id=$3 AND recipient_id=$2))) AND
        ($1<>'friends' OR sender_id=ANY($4::text[])) AND ($1<>'world' OR NOT(sender_id=ANY($5::text[])))`,
        [channel,playerId,peer,[playerId,...friends.filter(id=>!blocks.includes(id))],blocks]);
      if(cursor>visible.rows[0].max_id)throw new ApiError(400,'INVALID_CURSOR','read cursor cannot advance beyond visible messages');
      await db.query(`INSERT INTO chat_read_cursors(player_id,conversation_key,last_read_message_id,updated_at) VALUES($1,$2,$3,$4)
        ON CONFLICT(player_id,conversation_key) DO UPDATE SET last_read_message_id=GREATEST(chat_read_cursors.last_read_message_id,EXCLUDED.last_read_message_id),updated_at=EXCLUDED.updated_at`,[playerId,key,cursor,now()]);
      return {ok:true};
    });
  };
  const pruneRateLimits = (timestamp: number): void => {
    for (const [key, timestamps] of chatRate) {
      const active = timestamps.filter(sentAt => timestamp - sentAt < 60_000);
      if (active.length) chatRate.set(key, active);
      else chatRate.delete(key);
    }
  };
  return { registerRoutes, friendIds, presence, pruneRateLimits };
}
