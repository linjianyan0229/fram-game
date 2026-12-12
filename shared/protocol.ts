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
