export type IslandId = 'island_meadow' | 'island_flower' | 'island_tropical' | 'island_snow';
export type PlayMode = 'offline' | 'online';
export type RenderMode = 'voxel3d' | 'billboard2d';
export type QualityTier = 'low' | 'balanced' | 'high';
export type PirateDifficultyMode = 'cozy' | 'normal' | 'danger';
export type RaidPhase = 'peace' | 'warning' | 'raiding' | 'victory' | 'defeated';
export type ToolMode = 'interact' | 'build' | 'livestock' | 'orchard' | 'harvest' | 'demolish' | 'buy-island' | 'herd';
export type Species = 'chicken' | 'sheep' | 'cow' | 'pig' | 'alpaca' | 'deer';
export type AnimalProduce = 'egg' | 'wool' | 'milk' | 'truffle' | 'alpaca_wool' | 'dewdrop';
export type FruitType = 'apple' | 'orange' | 'coconut' | 'peach';
export type GoldenProduceType = 'golden_egg' | 'golden_wool' | 'golden_milk' | 'golden_truffle' | 'golden_alpaca_wool' | 'golden_dewdrop' | 'golden_apple' | 'golden_orange' | 'golden_coconut' | 'golden_peach';
export type ProduceType = AnimalProduce | FruitType | GoldenProduceType | 'fertilizer';
export type OrchardTreeType = 'apple_tree' | 'orange_tree' | 'coconut_tree' | 'golden_peach_tree';
export type OrchardStage = 'seedling' | 'growing' | 'blooming' | 'fruiting';
export type WorkerRole = 'rancher' | 'gardener' | 'guard';
export type WorkerRarity = 'common' | 'rare' | 'master';
export type WorkerActivity = 'idle' | 'moving' | 'working' | 'fighting' | 'resting';
export type EquipSlot = 'weapon' | 'hat' | 'accessory';
export type EquipRarity = 'common' | 'uncommon' | 'rare' | 'epic';
export type BuildableType = 'fence' | 'fence_gate' | 'deco_golden_gate' | 'deco_lighthouse_mini' | 'hay_trough' | 'barn_shed' | 'tree_oak' | 'tree_palm' | 'bush_flower' | 'rock_mossy' | 'smithy' | 'watchtower' | 'ruin_damaged' | 'tree_stump_damaged';
export type MarketTarget = ProduceType | 'adult_chicken' | 'adult_sheep' | 'adult_cow' | 'adult_pig' | 'adult_alpaca' | 'adult_deer';
export type ModalName = 'merchant' | 'map' | 'level' | 'reset' | 'phase2' | 'online' | null;
export type Phase2Panel = 'inventory' | 'animals' | 'orchard' | 'workers' | 'island' | 'pirates' | 'settings' | null;

export type OnlineTab = 'overview' | 'market' | 'boards' | 'social' | 'chat' | 'mail' | 'account';

export type OrderTier = 'basic' | 'advanced' | 'featured';
export interface DailySpecialQuote {
  dateKey: string; target: ProduceType; multiplier: 1.5; limit: 20; sold: number;
}
export interface DailyOrderItem { itemId: ProduceType; required: number }
export interface DailyOrder {
  id: string; slot: 0 | 1 | 2; tier: OrderTier; title: string; requirements: DailyOrderItem[];
  rewardCoins: number; rewardXp: number; rewardItems?: Partial<Record<ProduceType, number>>;
  rewardMedals?: number; completed: boolean;
}
export interface DailyOrdersState {
  dateKey: string; orders: DailyOrder[]; freeRerollsLeft: number; paidRerollsUsed: number;
  bonusClaimed: boolean; special: DailySpecialQuote;
}
export type MedalItemId = 'worker_promote_scroll' | 'golden_feed_bag' | 'hearth_blessing'
  | 'deco_lighthouse_mini' | 'deco_golden_gate' | 'blueprint_master_bundle';
export interface StructureState { level?: 1 | 2 | 3; type: BuildableType; placedAt: number; originalType?: BuildableType; durability?: number }
export interface OrchardPlotState {
  key: string; treeType: OrchardTreeType; plantedAt: number; growthSeconds: number;
  stage: OrchardStage; readyFruits: number; wateredUntil: number; fertilized: boolean;
  cycleTimer?: number; hasMatured?: boolean; readyGoldenFruits?: number; waterBoost?: number;
}
export interface ManureDropState { id: string; x: number; z: number; createdAt: number; amount?: number }
export interface MemorialState { id: string; x: number; z: number; createdAt: number; name: string }
export interface IslandState {
  id: IslandId; unlocked: boolean; unlockedAt?: number; tier: 1 | 2 | 3 | 4; gridSize: number;
  barnTimer?: number;
  structures: Record<string, StructureState>; enclosedCells: string[];
  orchardPlots: Record<string, OrchardPlotState>; manureDrops: ManureDropState[];
  damagedCells: Record<string, { originalType: BuildableType; originalLevel?: 1 | 2 | 3; damagedAt: number; orchard?: OrchardPlotState }>;
  memorials: MemorialState[]; securityRating: number;
}
export interface AnimalState {
  id: string; species: Species; islandId: IslandId; x: number; z: number; facing: 1 | -1;
  ageSeconds: number; isAdult: boolean; produceTimer: number; readyProduceCount: number;
  inEnclosure: boolean; nearTrough: boolean; createdAt: number;
  hunger: number; mood: number; cleanliness: number; bond: number; scaredUntil: number;
  goldenNextProduce?: boolean;
  readyGoldenCount?: number; manureTimer?: number; lastPetAt?: number; lastGroomAt?: number;
  socialUntil?: number; lastSocialAt?: number; lastDigAt?: number;
  careEffect?: 'heart' | 'bubbles' | 'harvest' | 'music' | 'dig'; careEffectUntil?: number;
}
export interface MarketBonus { target: MarketTarget; multiplier: number; headline: string; expiresAt: number }
export interface GameStats {
  totalEarned: number; totalSoldProduce: number; totalSoldAnimals: number; totalHarvested: number;
  fencesBuilt: number; hasBuiltEnclosure: boolean; piratesDefeated: number;
}
export interface Inventory {
  [item: string]: number;
  wool: number; milk: number;
}
export interface EquipmentInstance { uid: string; templateId: string; slot: EquipSlot; rarity: EquipRarity; equippedByWorkerId: string | null }
export interface WorkerState {
  id: string; name: string; role: WorkerRole; rarity: WorkerRarity; level: number; exp: number;
  islandId: IslandId; x: number; z: number; stamina: number; maxStamina: number;
  state: WorkerActivity; equipment: Partial<Record<EquipSlot, string>>; busyUntil?: number; vigorUntil?: number;
  hp?: number; maxHp?: number; actionTimer?: number; targetX?: number; targetZ?: number;
  actionEffect?: 'groom' | 'feed' | 'calm' | 'harvest' | 'water' | 'fertilize' | 'safe' | 'rally' | 'rest'; actionEffectUntil?: number;
}
export interface PirateUnit {
  id: string; kind: 'raider' | 'boss'; islandId: IslandId; x: number; z: number;
  hp: number; maxHp: number; attack: number; targetType: 'hearth' | 'structure' | 'orchard' | 'animal' | 'guard';
  stolenValue: number; stunUntil: number; deadAt?: number;
}
export interface IslandSurvivalState {
  islandFoundedAt: number; hearthHp: number; hearthMaxHp: number; currentSurvivalSeconds: number;
  bestSurvivalSeconds: number; fallsCount: number; fallen: boolean;
}
export interface PirateRaidState {
  phase: RaidPhase; effectiveMode: PirateDifficultyMode; targetIslandId: IslandId | null;
  warningEndsAt: number; raidEndsAt: number; nextEligibleAt: number; shipProgress: number;
  pirates: PirateUnit[]; difficultyTier: number;
  combatTimer?: number; lastAttackAt?: number; lastTollAt?: number; towerTimer?: number; towerTimers?: Record<string, number>;
  lastRaidReport?: { outcome: 'victory' | 'defeated'; coinsDelta: number; destroyedStructures: number; killedAnimals: number; killedWorkers: number; hearthDamage: number };
}
export interface MarketIdentity { id: string; token: string; username: string; nickname: string }
export interface GameState {
  coins: number; level: number; xp: number; activeIslandId: IslandId; cameraFocusTarget: [number, number, number];
  toolMode: ToolMode; selectedBuildItem: BuildableType | null; selectedSpecies: Species | null; selectedAnimalId: string | null;
  selectedStructure: { islandId: IslandId; key: string } | null; selectedOrchardKey: string | null; selectedOrchardType: OrchardTreeType | null;
  islands: Record<IslandId, IslandState>; animals: AnimalState[]; inventory: Inventory; barnInventory: Inventory;
  bondPremiumInventory?: Record<string, number>;
  barnPremiumInventory?: Record<string, number>;
  dailyOrders: DailyOrdersState;
  specialItems?: { worker_promote_scroll?: number; golden_feed_bag?: number };
  collection?: { discovered: string[]; blueprints: string[]; medals: number; claimedMilestones?: number[]; unlockedPerks?: string[] };
  onlineMarketItem?: ProduceType | null;
  marketBonus: MarketBonus; soundEnabled: boolean; tutorialStep: number; tutorialDismissed: boolean; stats: GameStats;
  lastSavedAt: number; activeModal: ModalName; toasts: Array<{ id: number; message: string; tone: 'success' | 'info' | 'warning' }>;
  levelUpNotice: number | null; barnTimer: number;
  workers: WorkerState[]; equipmentBag: EquipmentInstance[]; pirateRaid: PirateRaidState;
  offlinePirateMode: PirateDifficultyMode; survival: IslandSurvivalState;
  renderMode: RenderMode; qualityTier: QualityTier; playMode: PlayMode; phase2Panel: Phase2Panel; herdAnimalId: string | null;
  onlineBusy?: boolean;
  onlineTab: OnlineTab; onlineChatPeerId: string | null; onlineConnected: boolean;
  onlineUnread: { mail: number; friendRequests: number; dm: number; friendsChat: number };
  mockSurvivalOffsetDays: number; marketIdentity: MarketIdentity | null;
  serverPirateMode: PirateDifficultyMode; serverClockOffsetMs: number;
}
export interface GameActions {
  setMode: (mode: ToolMode) => void; selectBuildItem: (item: BuildableType | null) => void;
  selectSpecies: (species: Species | null) => void;
  placeStructure: (gx: number, gz: number) => boolean; demolishStructure: (gx: number, gz: number) => void;
  buyAnimal: (species: Species) => boolean; moveAnimal: (id: string, x: number, z: number, facing: 1 | -1) => void;
  harvestAnimal: (id: string) => void; harvestAll: () => void;
  sellProduce: (type: ProduceType, count: number) => void; sellAnimal: (id: string) => void;
  buyIsland: (id: IslandId) => boolean; setActiveIsland: (id: IslandId) => void;
  setModal: (modal: ModalName) => void; selectAnimal: (id: string | null) => void;
  selectStructure: (selection: GameState['selectedStructure']) => void; setSoundEnabled: (enabled: boolean) => void;
  tick: (dt: number) => void; addToast: (message: string, tone?: 'success' | 'info' | 'warning') => void;
  dismissToast: (id: number) => void; resetGame: () => void;
  openOnlineModal: (tab?: OnlineTab, peerId?: string | null, marketItem?: ProduceType | null) => void;
  deliverOrder: (id: string) => boolean;
  rerollOrder: (id: string) => boolean;
  claimDailyBonus: () => boolean;
  claimMilestone: (count: number) => boolean;
  buyMedalItem: (id: MedalItemId) => boolean;
  useGoldenFeed: () => boolean;
  promoteWorker: (id: string) => boolean;
  upgradeStructure: (key: string, islandId?: IslandId) => boolean;
  openPhase2Panel: (panel: Phase2Panel) => void; setRenderMode: (mode: RenderMode) => void;
  setQualityTier: (tier: QualityTier) => void;
  setOfflinePirateMode: (mode: PirateDifficultyMode) => void; setPlayMode: (mode: PlayMode) => void;
  petAnimal: (id: string) => void; feedAnimalFruit: (id: string, fruit: FruitType) => boolean;
  groomAnimal: (id: string) => boolean; herdAnimal: (id: string) => void; herdAnimalTo: (id: string, gx: number, gz: number) => boolean;
  selectOrchard: (treeType: OrchardTreeType | null) => void;
  plantOrchard: (treeType: OrchardTreeType, gx: number, gz: number) => boolean;
  waterOrchard: (key: string) => boolean; fertilizeOrchard: (key: string) => boolean;
  harvestOrchard: (key: string, islandId?: IslandId) => boolean;
  upgradeIsland: (id: IslandId) => boolean; recruitWorker: (role: WorkerRole, rarity?: WorkerRarity) => boolean;
  assignWorker: (id: string, islandId: IslandId) => boolean; feedWorker: (id: string, fruit: FruitType) => boolean;
  craftEquipment: (templateId: string) => boolean; equipItem: (workerId: string, itemUid: string) => boolean;
  unequipItem: (workerId: string, slot: EquipSlot) => boolean;
  startPirateRaid: (mode?: PirateDifficultyMode) => boolean; playerAttack: (pirateId: string) => void;
  payPirateToll: () => boolean; repairHearth: () => boolean; repairStructure: (key: string, islandId?: IslandId) => boolean;
  clearMemorial: (id: string, islandId?: IslandId) => boolean; rebuildIsland: () => void;
  clearTreeStump: (key: string, islandId?: IslandId) => boolean;
  setMockSurvivalOffsetDays: (days: number) => void; setMarketIdentity: (identity: MarketIdentity | null) => void;
  applyOnlineSave: (save: Partial<GameState>, server: { islandFoundedAt: number; currentSurvivalSeconds: number; bestSurvivalSeconds: number; fallsCount: number; pirateStage: PirateDifficultyMode; serverNow: number }, identity: MarketIdentity) => void;
  restoreOfflineSave: () => void;
}
