export type PlayMode = 'offline' | 'online';
export type PirateStage = 'cozy' | 'normal' | 'danger';
export type MarketCategory = 'produce' | 'fruit' | 'golden' | 'equipment';

export interface ApiErrorResponse {
  error: { code: string; message: string; details?: Record<string, unknown> };
}

export interface AuthResponse {
  token: string;
  tokenType: 'Bearer';
  expiresIn: number;
  player: { id: string; username: string; nickname: string; coins: number };
}

export interface SaveSyncRequest {
  mode: 'online';
  revision: number;
  saveVersion: number;
  save: Record<string, unknown>;
}

export interface ServerIslandState {
  mode: 'online';
  islandFoundedAt: number;
  currentSurvivalSeconds: number;
  bestSurvivalSeconds: number;
  fallsCount: number;
  pirateStage: PirateStage;
  serverNow: number;
}

export interface SaveResponse {
  mode: 'online';
  revision: number;
  saveVersion: number;
  save: Record<string, unknown>;
  server: ServerIslandState;
}

export interface LeaderboardEntry {
  rank: number;
  playerId: string;
  nickname: string;
  avatarId?: string;
  level: number;
  islandsOwned: number;
  coins?: number;
  totalEarned?: number;
  xp?: number;
  maxIslandTier?: number;
  piratesDefeated?: number;
  survivalSeconds?: number;
  pirateStage?: PirateStage;
}

export interface LeaderboardResponse {
  tab?: 'current' | 'total' | 'best';
  page: number;
  pageSize: 50;
  total: number;
  entries: LeaderboardEntry[];
  me: { rank: number; score: number; differenceToPrevious: number } | null;
}

export interface MarketListingCreateRequest {
  category: MarketCategory;
  itemId: string;
  quantity: number;
  unitPrice: number;
  itemPayload?: Record<string, unknown>;
}

export interface MarketListing {
  id: string;
  sellerId: string;
  sellerNickname: string;
  category: MarketCategory;
  itemId: string;
  itemPayload: Record<string, unknown> | null;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  status: 'active' | 'sold' | 'cancelled' | 'expired';
  createdAt: number;
  expiresAt: number;
}

export interface MarketEvent {
  type: 'listing_created' | 'listing_sold' | 'mail_arrived';
  listingId?: string;
  playerId?: string;
  mailId?: string;
  category?: MarketCategory;
  itemId?: string;
  quantity?: number;
  gross?: number;
  tax?: number;
  net?: number;
}

export const AVATAR_IDS = ['merchant_captain', 'rancher', 'gardener', 'guard', 'sheep', 'cow', 'alpaca', 'deer'] as const;
export type AvatarId = typeof AVATAR_IDS[number];
export type ChatChannel = 'world' | 'friends' | 'dm';
export interface PlayerProfile {
  id: string; username: string; nickname: string; avatarId: AvatarId;
  level: number; islandsOwned: number; online: boolean;
}
export interface FriendSummary extends PlayerProfile { relation: 'none' | 'friend' | 'outgoing' | 'incoming' | 'blocked' }
export interface FriendRequestItem { id: string; fromPlayerId: string; toPlayerId: string; message: string; createdAt: number; player: PlayerProfile }
export interface FriendsResponse { friends: FriendSummary[]; incomingRequests: FriendRequestItem[]; outgoingRequests: FriendRequestItem[]; blocked: PlayerProfile[] }
export interface ListingCard {
  type: 'listing_card'; listingId: string; itemId: string; category: MarketCategory;
  quantity: number; unitPrice: number; totalPrice: number;
}
export interface ChatMessage {
  id: number; channel: ChatChannel; senderId: string; senderNickname: string; senderAvatar: AvatarId;
  senderLevel: number; recipientId: string | null; content: string; payload: ListingCard | null; createdAt: number;
}
export interface DmConversation { peer: PlayerProfile; lastMessage: ChatMessage; unread: number }
export interface ConversationsResponse { conversations: DmConversation[]; unread: { world: number; friends: number; dmTotal: number; byPeer: Record<string, number> } }
export type OnlineRealtimeEvent = MarketEvent
  | { type: 'chat_message'; message: ChatMessage }
  | { type: 'friend_request'; request: FriendRequestItem }
  | { type: 'friend_updated'; action: 'accepted' | 'removed'; peerId: string; peer?: FriendSummary }
  | { type: 'presence_update'; playerId: string; online: boolean };
