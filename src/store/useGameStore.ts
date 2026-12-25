import { gameStorage } from '../engine/gameStorage';
import { compactManure, manureAmount } from '../engine/manure';
import { create } from 'zustand';
import { rebuildWorld } from '../../shared/rebuild';
import { createJSONStorage, persist } from 'zustand/middleware';
import { BUILD_CONFIG, EQUIPMENT_CONFIG, ISLAND_CONFIG, ISLAND_TIER_REQUIREMENTS, ISLAND_UNLOCK_REQUIREMENTS, LEVEL_XP, MARKET_HEADLINES, ORCHARD_CONFIG, SPECIES_CONFIG, WORKER_CONFIG, WORKER_RARITY_NAMES } from '../config/gameConfig';
import { animalQuote, creditBarn, debitStock, produceQuote } from '../engine/economy';
import { currentDailyOrders, missingRequirement, reroll } from '../engine/dailyOrders';
import { MEDAL_SHOP, medalItemStatus, MILESTONES } from '../engine/medalShop';
import { buildingLevel, buildingUpgrade, craftPrice, structureRefund } from '../engine/buildings';
import { ITEM_NAMES } from '../engine/items';
import { damagePirate, sanitizePirateRaidOnRestore } from '../engine/pirates';
import { collectionFor, hasCraftBlueprint } from '../engine/collection';
import { getEnclosedCells, canReplaceFence, isFenceBoundary } from '../engine/enclosure';
import { simulateGame, settleRaid, harvestOrchard, syncWorkerLimits } from '../engine/simulation';
import { consumeGolden, islandCapacity, islandUnlockChecklist, islandUpgradeChecklist, upgradeCost } from '../engine/progression';
import type { AnimalState, EquipSlot, EquipmentInstance, GameActions, GameState, IslandId, IslandState, PirateDifficultyMode, ProduceType, Species, WorkerRarity, WorkerState } from '../types/game';

type Store = GameState & GameActions;
const now = () => Date.now();
let toastSequence = now();
const nextToastId = () => { toastSequence = Math.max(now(), toastSequence + 1); return toastSequence; };
const keyOf = (x: number, z: number) => x + ',' + z;
const inventorySeed = () => ({ wool: 0, milk: 0, egg: 0, truffle: 0, alpaca_wool: 0, dewdrop: 0, apple: 0, orange: 0, coconut: 0, peach: 0, fertilizer: 0, golden_egg: 0, golden_wool: 0, golden_milk: 0, golden_truffle: 0, golden_alpaca_wool: 0, golden_dewdrop: 0, golden_apple: 0, golden_orange: 0, golden_coconut: 0, golden_peach: 0 });
const blankIsland = (id: IslandId, unlocked = false): IslandState => ({ id, unlocked, tier: 1, gridSize: ISLAND_CONFIG[id].gridSize, structures: {}, enclosedCells: [], orchardPlots: {}, manureDrops: [], damagedCells: {}, memorials: [], securityRating: 0 });
const message = (text: string, tone: 'success' | 'info' | 'warning' = 'info') => ({ id: nextToastId(), message: text, tone });
let offlineSnapshot: GameState | null = null;
const addItem = (inventory: GameState['inventory'], item: string, amount: number) => ({ ...inventory, [item]: (inventory[item] ?? 0) + amount });
const amountOf = (state: GameState, item: string) => state.inventory[item] ?? 0;
const takeItems = (inventory: GameState['inventory'], items: Record<string, number>) => { const result = { ...inventory }; for (const [item, amount] of Object.entries(items)) result[item] = (result[item] ?? 0) - amount; return result; };
function initialState(): GameState {
  const founded = now();
  return {
    dailyOrders: currentDailyOrders({ level: 1, playMode: 'offline', serverClockOffsetMs: 0 }, founded),
    specialItems: {}, barnPremiumInventory: {}, onlineMarketItem: null,
    onlineTab: 'overview', onlineChatPeerId: null, onlineConnected: false, onlineUnread: { mail: 0, friendRequests: 0, dm: 0, friendsChat: 0 },
    coins: 500, level: 1, xp: 0, activeIslandId: 'island_meadow', cameraFocusTarget: [0, 0, 0], toolMode: 'interact', selectedBuildItem: null, selectedSpecies: null, selectedAnimalId: null, selectedStructure: null, selectedOrchardKey: null, selectedOrchardType: null,
    islands: { island_meadow: blankIsland('island_meadow', true), island_flower: blankIsland('island_flower'), island_tropical: blankIsland('island_tropical'), island_snow: blankIsland('island_snow') },
    animals: [], inventory: inventorySeed(), barnInventory: inventorySeed(), bondPremiumInventory: {}, marketBonus: { target: 'wool', multiplier: 1.3, headline: MARKET_HEADLINES[0].headline, expiresAt: founded + 180000 }, soundEnabled: true, qualityTier: 'balanced', tutorialStep: 0, tutorialDismissed: false,
    stats: { totalEarned: 0, totalSoldProduce: 0, totalSoldAnimals: 0, totalHarvested: 0, fencesBuilt: 0, hasBuiltEnclosure: false, piratesDefeated: 0 }, lastSavedAt: founded, activeModal: null, toasts: [], levelUpNotice: null, barnTimer: 0,
    workers: [], equipmentBag: [], collection: { discovered: [], blueprints: [], medals: 0 }, pirateRaid: { phase: 'peace', effectiveMode: 'cozy', targetIslandId: null, warningEndsAt: 0, raidEndsAt: 0, nextEligibleAt: founded, shipProgress: 0, pirates: [], difficultyTier: 1 }, offlinePirateMode: 'cozy', survival: { islandFoundedAt: founded, hearthHp: 200, hearthMaxHp: 200, currentSurvivalSeconds: 0, bestSurvivalSeconds: 0, fallsCount: 0, fallen: false }, renderMode: 'billboard2d', playMode: 'offline', phase2Panel: null, herdAnimalId: null, mockSurvivalOffsetDays: 0, marketIdentity: null, serverPirateMode: 'cozy', serverClockOffsetMs: 0,
  };
}
function levelForXp(xp: number) { let level = 1; for (let i = 1; i < LEVEL_XP.length; i++) if (xp >= LEVEL_XP[i]) level = i + 1; return Math.min(level, 8); }
function xpPatch(state: GameState, earned: number) { const xp = state.xp + earned; const level = Math.max(state.level, levelForXp(xp)); return { xp, level, collection: collectionFor({ ...state, level }), levelUpNotice: level > state.level ? level : state.levelUpNotice, activeModal: level > state.level ? 'level' as const : state.activeModal }; }
function rewardPatch(s: GameState, coins: number, xp: number, medals: number, fertilizer: number, title: string) {
  const growth = xpPatch(s, xp);
  return {
    ...growth, coins: s.coins + coins,
    inventory: addItem(s.inventory, 'fertilizer', fertilizer),
    collection: { ...growth.collection, medals: growth.collection.medals + medals },
    stats: { ...s.stats, totalEarned: s.stats.totalEarned + coins },
    toasts: [...s.toasts, message(title + ' +' + coins + ' 金币 · +' + xp + ' XP', 'success')],
  };
}

function syncIslandWorkers(state: GameState, islandId: IslandId) {
  return state.workers.map(worker => {
    if (worker.islandId !== islandId) return worker;
    const next = { ...worker };
    syncWorkerLimits(state, next);
    return next;
  });
}

function migrateSave(value: Partial<GameState>, serverNow?: number): GameState {
  const base = initialState(); const islands = { ...base.islands } as GameState['islands'];
  // An earned level survives changes to the experience curve between save versions.
  const savedLevel = Number.isFinite(value.level) ? Math.max(1, Math.min(LEVEL_XP.length, Math.floor(value.level!))) : base.level;
  const xp = Math.max(Number.isFinite(value.xp) ? value.xp! : 0, LEVEL_XP[savedLevel - 1]);
  const level = Math.max(savedLevel, levelForXp(xp));
  for (const id of Object.keys(base.islands) as IslandId[]) { const old = value.islands?.[id] as IslandState | undefined; islands[id] = { ...base.islands[id], ...(old ?? {}), tier: old?.tier ?? 1, gridSize: old?.gridSize ?? base.islands[id].gridSize, orchardPlots: old?.orchardPlots ?? {}, manureDrops: compactManure(old?.manureDrops ?? []), damagedCells: old?.damagedCells ?? {}, memorials: old?.memorials ?? [], securityRating: old?.securityRating ?? 0 }; }
  const animals = (value.animals ?? []).map((a) => ({ ...a, hunger: a.hunger ?? 85, mood: a.mood ?? 80, cleanliness: a.cleanliness ?? 100, bond: a.bond ?? 0, scaredUntil: a.scaredUntil ?? 0 }));
  const dailyOrders = currentDailyOrders({ level, dailyOrders: value.dailyOrders,
    playMode: serverNow === undefined ? 'offline' : 'online', serverClockOffsetMs: 0 }, serverNow ?? now());
  return { ...base, ...value, level, xp, islands, animals, dailyOrders, onlineMarketItem: null, collection: collectionFor({ ...value, level }), inventory: { ...base.inventory, ...(value.inventory ?? {}) }, barnInventory: { ...base.barnInventory, ...(value.barnInventory ?? {}) }, stats: { ...base.stats, ...(value.stats ?? {}), piratesDefeated: value.stats?.piratesDefeated ?? 0 }, workers: value.workers ?? [], equipmentBag: value.equipmentBag ?? [], pirateRaid: sanitizePirateRaidOnRestore(value.pirateRaid ?? base.pirateRaid, now()), survival: { ...base.survival, ...(value.survival ?? {}) }, offlinePirateMode: value.offlinePirateMode ?? 'cozy', renderMode: value.renderMode ?? 'billboard2d', qualityTier: ['low', 'balanced', 'high'].includes(value.qualityTier ?? '') ? value.qualityTier! : 'balanced', playMode: value.playMode ?? 'offline', phase2Panel: null, selectedOrchardKey: value.selectedOrchardKey ?? null, selectedOrchardType: value.selectedOrchardType ?? null, herdAnimalId: null, mockSurvivalOffsetDays: value.mockSurvivalOffsetDays ?? 0, marketIdentity: null, serverPirateMode: value.serverPirateMode ?? 'cozy', serverClockOffsetMs: value.serverClockOffsetMs ?? 0 };
}
function restoredOffline(state: GameState): GameState {
  const interrupted = state.pirateRaid.phase === 'warning' || state.pirateRaid.phase === 'raiding';
  return { ...state, pirateRaid: sanitizePirateRaidOnRestore(state.pirateRaid, now()), playMode: 'offline', onlineConnected: false, onlineUnread: { mail: 0, friendRequests: 0, dm: 0, friendsChat: 0 }, onlineChatPeerId: null, phase2Panel: null, activeModal: null, marketIdentity: null, onlineBusy: false, serverClockOffsetMs: 0, toolMode: 'interact', selectedAnimalId: null, selectedStructure: null, selectedOrchardKey: null, herdAnimalId: null, toasts: interrupted ? [...state.toasts, message('切换模式期间，海盗船已暂时退回外海', 'info')] : state.toasts };
}
function effectiveMode(state: GameState, _at = now()): PirateDifficultyMode { return state.playMode === 'offline' ? state.offlinePirateMode : state.serverPirateMode; }
function withFences(state: GameState, islandId: IslandId, structures: IslandState['structures']) { const island = state.islands[islandId]; const enclosedCells = getEnclosedCells({ gridSize: island.gridSize, structures }); return { islands: { ...state.islands, [islandId]: { ...island, structures, enclosedCells } }, animals: state.animals.map((a) => a.islandId === islandId ? { ...a, inEnclosure: enclosedCells.includes(keyOf(Math.floor(a.x), Math.floor(a.z))) } : a) }; }
function newAnimal(species: Species, islandId: IslandId, x: number, z: number): AnimalState { return { id: crypto.randomUUID(), species, islandId, x, z, facing: 1, ageSeconds: 0, isAdult: false, produceTimer: 0, readyProduceCount: 0, inEnclosure: false, nearTrough: false, createdAt: now(), hunger: 85, mood: 80, cleanliness: 100, bond: 0, scaredUntil: 0 }; }
function upgradeRequirements(state: GameState, id: IslandId) { const tier = state.islands[id].tier + 1; return tier in ISLAND_TIER_REQUIREMENTS ? ISLAND_TIER_REQUIREMENTS[tier as 2 | 3 | 4] : null; }
const compatibleStorage = { getItem: (key: string) => gameStorage.getItem(key) ?? (key === 'create-world-save-v2' ? gameStorage.getItem('create-world-save-v1') : null), setItem: (key: string, value: string) => { try { if (JSON.parse(value)?.state?.playMode === 'online') return; } catch { /* Ignore malformed storage payloads here. */ } gameStorage.setItem(key, value); gameStorage.setItem('create-world-save-v1', value); }, removeItem: (key: string) => { gameStorage.removeItem(key); if (key === 'create-world-save-v2') gameStorage.removeItem('create-world-save-v1'); } };

export const useGameStore = create<Store>()(persist((set, get) => ({
  ...initialState(),
  openOnlineModal: (onlineTab = 'overview', onlineChatPeerId = null, onlineMarketItem = null) => set({ activeModal: 'online', phase2Panel: null, onlineTab, onlineChatPeerId, onlineMarketItem }),
  setMode: (toolMode) => set({ toolMode, selectedBuildItem: null, selectedSpecies: null, selectedOrchardType: null, selectedAnimalId: null, selectedStructure: null }),
  selectBuildItem: (selectedBuildItem) => set({ selectedBuildItem, selectedSpecies: null, selectedOrchardType: null, toolMode: selectedBuildItem ? 'build' : 'interact' }),
  selectSpecies: (selectedSpecies) => set({ selectedSpecies, selectedBuildItem: null, selectedOrchardType: null, toolMode: selectedSpecies ? 'livestock' : 'interact' }),
  selectOrchard: (selectedOrchardType) => set({ selectedOrchardType, selectedBuildItem: null, selectedSpecies: null, toolMode: selectedOrchardType ? 'orchard' : 'interact' }),
  deliverOrder: (id) => {
    const s = get();
    const daily = currentDailyOrders(s, now());
    const order = daily.orders.find(entry => entry.id === id);
    if (!order || order.completed || missingRequirement(order, s.inventory)) return false;
    const required = Object.fromEntries(order.requirements.map(item => [item.itemId, item.required]));
    const stock = debitStock(s, takeItems(s.inventory, required));
    const reward = rewardPatch({ ...s, ...stock }, order.rewardCoins, order.rewardXp,
      order.rewardMedals ?? 0, order.rewardItems?.fertilizer ?? 0, '委托已交付');
    set({ ...stock, ...reward, dailyOrders: { ...daily,
      orders: daily.orders.map(entry => entry.id === id ? { ...entry, completed: true } : entry) } });
    return true;
  },
  rerollOrder: (id) => {
    const s = get();
    const result = reroll(currentDailyOrders(s, now()), id, s.level, s.coins);
    if (!result) return false;
    set(result);
    return true;
  },
  claimDailyBonus: () => {
    const s = get();
    const daily = currentDailyOrders(s, now());
    if (daily.bonusClaimed || daily.orders.some(order => !order.completed)) return false;
    set({ ...rewardPatch(s, 250 * s.level, 100, 1, 5, '全清宝箱已领取'), dailyOrders: { ...daily, bonusClaimed: true } });
    return true;
  },
  claimMilestone: (count) => {
    const s = get();
    const milestone = MILESTONES.find(entry => entry.count === count);
    const collection = collectionFor(s);
    const claimed = collection.claimedMilestones ?? [];
    if (!milestone || collection.discovered.length < count || claimed.includes(count)) return false;
    set({ coins: s.coins + milestone.coins, stats: { ...s.stats, totalEarned: s.stats.totalEarned + milestone.coins },
      collection: { ...collection, medals: collection.medals + milestone.medals, claimedMilestones: [...claimed, count] },
      toasts: [...s.toasts, message(milestone.name + ' · 获得 ' + milestone.coins + ' 金币和 ' + milestone.medals + ' 枚勋章', 'success')] });
    return true;
  },
  buyMedalItem: (id) => {
    const s = get();
    const item = MEDAL_SHOP.find(entry => entry.id === id);
    if (!item || medalItemStatus(s, id)) return false;
    const collection = collectionFor(s);
    collection.medals -= item.medals;
    const consumable = id === 'worker_promote_scroll' || id === 'golden_feed_bag';
    const specialItems = { ...s.specialItems };
    if (consumable) specialItems[id] = (specialItems[id] ?? 0) + 1;
    else collection.unlockedPerks = [...(collection.unlockedPerks ?? []), id];
    const survival = { ...s.survival };
    if (id === 'hearth_blessing') {
      survival.hearthMaxHp = Math.round(s.survival.hearthMaxHp * 1.25);
      survival.hearthHp = Math.round(s.survival.hearthHp * 1.25);
    }
    set({ coins: s.coins - item.coins, collection: collectionFor({ ...s, collection }), specialItems, survival,
      toasts: [...s.toasts, message('已兑换' + item.name, 'success')] });
    return true;
  },
  useGoldenFeed: () => {
    const s = get();
    const count = s.specialItems?.golden_feed_bag ?? 0;
    if (!count || !s.animals.some(animal => animal.islandId === s.activeIslandId)) return false;
    set({ specialItems: { ...s.specialItems, golden_feed_bag: count - 1 },
      animals: s.animals.map(animal => animal.islandId === s.activeIslandId ? {
        ...animal, hunger: 100, mood: 100, goldenNextProduce: true, careEffect: 'heart', careEffectUntil: now() + 1800,
      } : animal), toasts: [...s.toasts, message('本岛已投喂星辉饲料，下次必出黄金产物。', 'success')] });
    return true;
  },
  promoteWorker: (id) => {
    const s = get();
    const count = s.specialItems?.worker_promote_scroll ?? 0;
    const worker = s.workers.find(entry => entry.id === id);
    if (!count || !worker || worker.rarity === 'master') return false;
    const promoted: WorkerState = { ...worker, rarity: worker.rarity === 'common' ? 'rare' : 'master' };
    syncWorkerLimits(s, promoted);
    set({ workers: s.workers.map(entry => entry.id === id ? promoted : entry),
      specialItems: { ...s.specialItems, worker_promote_scroll: count - 1 },
      toasts: [...s.toasts, message(worker.name + '进修成功，已晋升' + WORKER_RARITY_NAMES[promoted.rarity], 'success')] });
    return true;
  },
  upgradeStructure: (key, islandId = get().activeIslandId) => {
    const s = get();
    const island = s.islands[islandId];
    const structure = island?.structures[key];
    if (!island?.unlocked || !structure || island.damagedCells[key]) return false;
    const upgrade = buildingUpgrade(s, structure);
    if (!upgrade || upgrade.requirements.some(row => !row.met)) return false;
    const inventory = consumeGolden(takeItems(s.inventory, upgrade.items), upgrade.goldenItems ?? 0);
    const collection = collectionFor(s);
    collection.medals -= upgrade.medals ?? 0;
    const structures = { ...island.structures, [key]: { ...structure, level: upgrade.nextLevel } };
    const islands = { ...s.islands, [islandId]: { ...island, structures } };
    set({ ...debitStock(s, inventory), coins: s.coins - upgrade.coins, collection, islands,
      workers: structure.type === 'smithy' ? syncIslandWorkers({ ...s, islands }, islandId) : s.workers,
      toasts: [...s.toasts, message(BUILD_CONFIG[structure.type].name + ' 已升级至 Lv.' + upgrade.nextLevel, 'success')] });
    return true;
  },
  placeStructure: (gx, gz) => {
    const state = get();
    const island = state.islands[state.activeIslandId];
    const type = state.selectedBuildItem;
    if (!type || type === 'ruin_damaged' || type === 'tree_stump_damaged' || !island.unlocked) return false;
    if (!Number.isInteger(gx) || !Number.isInteger(gz) || gx < 0 || gz < 0 || gx >= island.gridSize || gz >= island.gridSize) return false;
    const config = BUILD_CONFIG[type];
    const key = keyOf(gx, gz);
    if (type.startsWith('deco_') && !state.collection?.unlockedPerks?.includes(type)) return false;
    const old = island.structures[key];
    const replacingFence = canReplaceFence(type, old?.type);
    const cost = config.price - (replacingFence ? BUILD_CONFIG[old.type].refund : 0);
    if (state.level < config.level || state.coins < cost || (island.structures[key] && !replacingFence)
      || island.orchardPlots[key] || island.damagedCells[key]
      || state.animals.some(animal => animal.islandId === island.id && Math.floor(animal.x) === gx && Math.floor(animal.z) === gz)) return false;
    if (type === 'barn_shed' && Object.values(island.structures).some(structure => structure.type === type)) return false;
    const result = withFences(state, island.id, { ...island.structures, [key]: { type, placedAt: now() } });
    set({ ...xpPatch(state, config.xp), coins: state.coins - cost, islands: result.islands, animals: result.animals,
      stats: { ...state.stats, fencesBuilt: state.stats.fencesBuilt + Number(isFenceBoundary(type) && !replacingFence),
        hasBuiltEnclosure: state.stats.hasBuiltEnclosure || result.islands[island.id].enclosedCells.length > 0 } });
    return true;
  },
  demolishStructure: (gx, gz) => { const s = get(); const island = s.islands[s.activeIslandId]; const key = keyOf(gx, gz); const old = island.structures[key]; if (!old || island.damagedCells[key]) return; const structures = { ...island.structures }; delete structures[key]; const result = withFences(s, island.id, structures); set({ coins: s.coins + structureRefund(old), ...result,
      workers: old.type === 'smithy' ? syncIslandWorkers({ ...s, ...result }, island.id) : s.workers }); },
  buyAnimal: (species) => { const s = get(); const island = s.islands[s.activeIslandId]; const cfg = SPECIES_CONFIG[species]; if (!island.unlocked || s.level < cfg.level || s.coins < cfg.price || s.animals.filter(a => a.species === species).length >= cfg.maxAnimals || s.animals.filter((a) => a.islandId === island.id).length >= islandCapacity(island).animals) return false; const used = new Set([...Object.keys(island.structures), ...Object.keys(island.orchardPlots), ...s.animals.filter((a) => a.islandId === island.id).map((a) => keyOf(Math.floor(a.x), Math.floor(a.z)))]); const cells: Array<[number, number]> = []; for (let x = 1; x < island.gridSize - 1; x++) for (let z = 1; z < island.gridSize - 1; z++) if (!used.has(keyOf(x, z))) cells.push([x, z]); if (!cells.length) return false; const [x, z] = cells[Math.floor(Math.random() * cells.length)]; const animal = newAnimal(species, island.id, x + .5, z + .5); animal.inEnclosure = island.enclosedCells.includes(keyOf(x, z)); set({ coins: s.coins - cfg.price, animals: [...s.animals, animal] }); return true; },
  moveAnimal: (id, x, z, facing) => set((s) => { const animal = s.animals.find((a) => a.id === id); if (!animal) return s; const island = s.islands[animal.islandId]; const gx = Math.floor(x); const gz = Math.floor(z); if (gx < 0 || gz < 0 || gx >= island.gridSize || gz >= island.gridSize || island.structures[keyOf(gx, gz)] || island.orchardPlots[keyOf(gx,gz)] || (animal.inEnclosure && !island.enclosedCells.includes(keyOf(gx, gz)))) return s; return { animals: s.animals.map((a) => a.id === id ? { ...a, x, z, facing } : a) }; }),
  harvestAnimal: (id) => set((s) => {
    const animal = s.animals.find(a => a.id === id); if (!animal?.readyProduceCount) return s;
    const cfg = SPECIES_CONFIG[animal.species]; const golden = (animal.readyGoldenCount ?? 0) > 0;
    const item = golden ? cfg.goldenProduce : cfg.produce;
    const barn = { barnInventory: { ...s.barnInventory }, barnPremiumInventory: { ...s.barnPremiumInventory } };
    creditBarn(barn, item, 1, buildingLevel(s.islands[animal.islandId], 'barn_shed'));
    return { ...xpPatch(s, cfg.harvestXp), inventory: addItem(s.inventory, item, 1), bondPremiumInventory: { ...s.bondPremiumInventory, [item]: (s.bondPremiumInventory?.[item] ?? 0) + Math.floor(Math.min(500,animal.bond)/100)*.05 }, ...barn,
      animals: s.animals.map(a => a.id === id ? { ...a, readyProduceCount: a.readyProduceCount - 1, readyGoldenCount: Math.max(0, (a.readyGoldenCount ?? 0) - Number(golden)) } : a), stats: { ...s.stats, totalHarvested: s.stats.totalHarvested + 1 } };
  }),
  harvestAll: () => {
    const current = get();
    const total = Object.values(current.islands).reduce((sum, island) => sum + island.manureDrops.reduce((n, drop) => n + manureAmount(drop), 0), 0);
    if (total) set({ inventory: addItem(current.inventory, 'fertilizer', total), islands: Object.fromEntries(Object.entries(current.islands).map(([id, island]) => [id, island.manureDrops.length ? { ...island, manureDrops: [] } : island])) as GameState['islands'] }); for (const animal of get().animals) for (let n = 0; n < animal.readyProduceCount; n++) get().harvestAnimal(animal.id); for(const [id,island] of Object.entries(get().islands))for(const [key,plot] of Object.entries(island.orchardPlots))if(plot.readyFruits>0)get().harvestOrchard(key,id as IslandId); },
  sellProduce: (type, requested) => set((s) => {
    if (!Number.isFinite(requested) || requested <= 0) return s;
    const count = Math.min(amountOf(s, type), Math.floor(requested));
    if (!count) return s;
    const at = now();
    const dailyOrders = currentDailyOrders(s, at);
    const { special } = dailyOrders;
    const quote = produceQuote({ ...s, dailyOrders }, type, count, at + s.serverClockOffsetMs);
    return { ...xpPatch(s, quote.xp), coins: s.coins + quote.coins,
      ...debitStock(s, addItem(s.inventory, type, -count), true),
      dailyOrders: { ...dailyOrders, special: { ...special, sold: special.sold + quote.specialCount } },
      stats: { ...s.stats, totalEarned: s.stats.totalEarned + quote.coins, totalSoldProduce: s.stats.totalSoldProduce + count },
      toasts: [...s.toasts, message('售出 ' + ITEM_NAMES[type] + ' ' + count + ' 份，获得 ' + quote.coins + ' 金币', 'success')] };
  }),
  sellAnimal: (id) => set((s) => { const animal = s.animals.find((a) => a.id === id); if (!animal) return s; const quote = animalQuote(s, animal, now() + s.serverClockOffsetMs); return { ...xpPatch(s, quote.xp), coins: s.coins + quote.coins, animals: s.animals.filter((a) => a.id !== id), selectedAnimalId: s.selectedAnimalId === id ? null : s.selectedAnimalId, stats: { ...s.stats, totalEarned: s.stats.totalEarned + quote.coins, totalSoldAnimals: s.stats.totalSoldAnimals + 1 } }; }),
  buyIsland: (id) => { const s = get(); const cfg = ISLAND_CONFIG[id]; const current = s.islands[id]; if (current.unlocked || s.level < cfg.level || s.coins < cfg.price) return false; const req = id === 'island_meadow' ? null : ISLAND_UNLOCK_REQUIREMENTS[id as Exclude<IslandId, 'island_meadow'>]; if (islandUnlockChecklist(s, id).some(row => !row.met)) return false; if (req?.items && Object.entries(req.items).some(([k, n]) => amountOf(s, k) < (n ?? 0))) return false; if ((req?.pirates ?? 0) > s.stats.piratesDefeated || (req?.soldProduce ?? 0) > s.stats.totalSoldProduce || (req?.goldenItems ?? 0) > Object.entries(s.inventory).filter(([k]) => k.startsWith('golden_')).reduce((sum, [, n]) => sum + n, 0)) return false; const structures = { ...current.structures }; if (id === 'island_flower') { for (const k of ['1,1', '6,2', '2,6']) structures[k] = { type: 'bush_flower', placedAt: now() }; structures['5,5'] = { type: 'tree_oak', placedAt: now() }; } if (id === 'island_tropical') for (const k of ['2,2', '7,3', '5,7']) structures[k] = { type: 'tree_palm', placedAt: now() }; set({ coins: s.coins - cfg.price, ...debitStock(s, consumeGolden(takeItems(s.inventory, req?.items ?? {}), req?.goldenItems ?? 0)), islands: { ...s.islands, [id]: { ...current, unlocked: true, unlockedAt: now(), structures } }, activeIslandId: id, cameraFocusTarget: cfg.center }); return true; },
  setActiveIsland: (id) => { if (get().islands[id]?.unlocked) set({ activeIslandId: id, cameraFocusTarget: ISLAND_CONFIG[id].center, toolMode: 'interact' }); }, setModal: (activeModal) => set(activeModal === 'merchant' ? { activeModal, dailyOrders: currentDailyOrders(get(), now()) } : { activeModal }), selectAnimal: (selectedAnimalId) => set({ selectedAnimalId, selectedStructure: null, selectedOrchardKey: null }), selectStructure: (selectedStructure) => set({ selectedStructure, selectedAnimalId: null }), setSoundEnabled: (soundEnabled) => set({ soundEnabled }), openPhase2Panel: (phase2Panel) => set({ phase2Panel, activeModal: phase2Panel ? 'phase2' : null }), setRenderMode: (renderMode) => set({ renderMode }), setQualityTier: (qualityTier) => set({ qualityTier }), setOfflinePirateMode: (offlinePirateMode) => set( { offlinePirateMode }), setPlayMode: (playMode) => { gameStorage.setItem('create-world-last-play-mode',playMode); const s = get(); if (playMode === 'online') { if (s.playMode === 'offline') offlineSnapshot = s; set({ playMode, phase2Panel: null, activeModal: 'online', onlineTab: 'overview', pirateRaid: sanitizePirateRaidOnRestore(s.pirateRaid, now()) }); return; } const restored = offlineSnapshot ?? migrateSave(JSON.parse(gameStorage.getItem('create-world-save-v2') ?? gameStorage.getItem('create-world-save-v1') ?? '{}').state ?? {}); offlineSnapshot = null; set(restoredOffline(restored)); }, setMockSurvivalOffsetDays: (mockSurvivalOffsetDays) => set({ mockSurvivalOffsetDays }), setMarketIdentity: (marketIdentity) => set({ marketIdentity }),
  applyOnlineSave: (save, server, identity) => { const current = get(); const sameSession = current.playMode === 'online' && current.marketIdentity?.id === identity.id; gameStorage.setItem('create-world-last-play-mode','online'); if (current.playMode === 'offline') offlineSnapshot = current; const restored = migrateSave(save, server.serverNow);
    restored.pirateRaid = sanitizePirateRaidOnRestore(save.pirateRaid ?? restored.pirateRaid, server.serverNow);
    set({ ...restored, survival: { ...restored.survival, islandFoundedAt: server.islandFoundedAt, currentSurvivalSeconds: server.currentSurvivalSeconds, bestSurvivalSeconds: server.bestSurvivalSeconds, fallsCount: server.fallsCount }, serverPirateMode: server.pirateStage, serverClockOffsetMs: server.serverNow - now(), playMode: 'online', marketIdentity: identity, onlineConnected: sameSession && current.onlineConnected, onlineUnread: sameSession ? current.onlineUnread : { mail: 0, friendRequests: 0, dm: 0, friendsChat: 0 }, phase2Panel: sameSession ? current.phase2Panel : null, activeModal: sameSession ? current.activeModal : 'online', onlineTab: sameSession ? current.onlineTab : 'overview', onlineChatPeerId: sameSession ? current.onlineChatPeerId : null, pirateRaid: { ...restored.pirateRaid, effectiveMode: server.pirateStage } }); },
  restoreOfflineSave: () => { gameStorage.setItem('create-world-last-play-mode','offline'); const restored = offlineSnapshot ?? migrateSave(JSON.parse(gameStorage.getItem('create-world-save-v2') ?? gameStorage.getItem('create-world-save-v1') ?? '{}').state ?? {}); offlineSnapshot = null; set(restoredOffline(restored)); },
  petAnimal: (id) => set((s) => { const a=s.animals.find(a=>a.id===id); if (!a || now()-(a.lastPetAt ?? 0)<15000) return s; return { animals: s.animals.map((a) => a.id === id ? { ...a, lastPetAt: now(), careEffect: 'heart' as const, careEffectUntil: now()+1800, mood: Math.min(100, a.mood + 18), bond: Math.min(500, a.bond + 8), scaredUntil: 0 } : a) }; }),
  feedAnimalFruit: (id, fruit) => { const s = get(); const animal = s.animals.find((a) => a.id === id); if (!animal || amountOf(s, fruit) <= 0) return false; const loved = SPECIES_CONFIG[animal.species].favoriteFruit === fruit; set({ ...debitStock(s, addItem(s.inventory, fruit, -1)), animals: s.animals.map((a) => a.id === id ? { ...a, careEffect: 'heart' as const, careEffectUntil: now()+1800, hunger: 100, mood: Math.min(100, a.mood + 15), bond: Math.min(500, a.bond + (loved ? 25 : 8)), goldenNextProduce: loved || a.goldenNextProduce } : a) }); return true; },
  groomAnimal: (id) => { const s = get(); const a=s.animals.find(a=>a.id===id); if (!a || now()-(a.lastGroomAt ?? 0)<15000) return false; set({ inventory: addItem(s.inventory, 'fertilizer', 1), animals: s.animals.map((a) => a.id === id ? { ...a, lastGroomAt: now(), careEffect: 'bubbles' as const, careEffectUntil: now()+1800, cleanliness: 100, mood: Math.min(100, a.mood + 10), bond: Math.min(500, a.bond + 10) } : a) }); return true; },
  herdAnimal: (id) => set({ herdAnimalId: id, toolMode: 'herd' }), herdAnimalTo: (id, gx, gz) => { const s = get(); const a = s.animals.find((v) => v.id === id); if (!a) return false; const island = s.islands[a.islandId]; if (!Number.isInteger(gx) || !Number.isInteger(gz) || gx < 0 || gz < 0 || gx >= island.gridSize || gz >= island.gridSize || island.structures[keyOf(gx, gz)] || island.orchardPlots[keyOf(gx,gz)]) return false; set({ animals: s.animals.map((v) => v.id === id ? { ...v, x: gx + .5, z: gz + .5, inEnclosure: island.enclosedCells.includes(keyOf(gx, gz)) } : v), herdAnimalId: null, toolMode: 'interact' }); return true; },
  plantOrchard: (treeType, gx, gz) => { const s = get(); const island = s.islands[s.activeIslandId]; const cfg = ORCHARD_CONFIG[treeType]; const key = keyOf(gx, gz); if (!island.unlocked || Object.keys(island.orchardPlots).length >= islandCapacity(island).orchards || s.level < cfg.level || s.coins < cfg.price || gx < 0 || gz < 0 || gx >= island.gridSize || gz >= island.gridSize || island.orchardPlots[key] || island.structures[key] || island.damagedCells[key] || s.animals.some(a=>a.islandId===island.id && Math.floor(a.x)===gx && Math.floor(a.z)===gz)) return false; set({ coins: s.coins - cfg.price, islands: { ...s.islands, [island.id]: { ...island, orchardPlots: { ...island.orchardPlots, [key]: { key, treeType, plantedAt: now(), growthSeconds: 0, stage: 'seedling', readyFruits: 0, wateredUntil: 0, fertilized: false } } } } }); return true; },
  waterOrchard: (key) => { const s = get(); const island = s.islands[s.activeIslandId]; if (!island.orchardPlots[key]) return false; set({ islands: { ...s.islands, [island.id]: { ...island, orchardPlots: { ...island.orchardPlots, [key]: { ...island.orchardPlots[key], wateredUntil: now() + 60000 } } } } }); return true; },
  fertilizeOrchard: (key) => { const s = get(); const island = s.islands[s.activeIslandId]; const plot = island.orchardPlots[key]; if (!plot || amountOf(s, 'fertilizer') <= 0) return false; set({ inventory: { ...s.inventory, fertilizer: amountOf(s, 'fertilizer') - 1 }, islands: { ...s.islands, [island.id]: { ...island, orchardPlots: { ...island.orchardPlots, [key]: { ...plot, fertilized: true } } } } }); return true; },
  harvestOrchard: (key, islandId = get().activeIslandId) => {
    const s = get();
    const island = s.islands[islandId];
    const plot = island.orchardPlots[key];
    if (!plot?.readyFruits) return false;
    const harvested = { ...plot };
    const next = { ...s, stats: { ...s.stats }, inventory: { ...s.inventory },
      barnInventory: { ...s.barnInventory }, barnPremiumInventory: { ...s.barnPremiumInventory } };
    harvestOrchard(next, harvested, null, Math.random, island);
    set({ ...next, collection: collectionFor(next), islands: { ...s.islands, [islandId]: {
      ...island, orchardPlots: { ...island.orchardPlots, [key]: harvested } } } });
    return true;
  },
  upgradeIsland: (id) => { const s = get(); const island = s.islands[id]; const req = upgradeRequirements(s, id); if (!req || islandUpgradeChecklist(s, id).some(row => !row.met)) return false;
    const tier = (island.tier + 1) as 2 | 3 | 4; const size = ISLAND_CONFIG[id].gridSize + (tier === 2 ? 1 : tier === 3 ? 2 : 4);
    const hearthMaxHp = Math.round([0, 200, 350, 550, 800][tier] * (s.collection?.unlockedPerks?.includes('hearth_blessing') ? 1.25 : 1));
    set({ coins: s.coins - upgradeCost(s, id),
      ...debitStock(s, consumeGolden(takeItems(s.inventory, req.items), 'goldenItems' in req ? req.goldenItems : 0)),
      islands: { ...s.islands, [id]: { ...island, tier, gridSize: size } },
      survival: id === 'island_meadow' ? { ...s.survival, hearthMaxHp, hearthHp: hearthMaxHp } : s.survival });
    return true;
  },
  recruitWorker: (role, rarity: WorkerRarity = 'common') => { const s = get(); const cfg = WORKER_CONFIG[role]; const multiplier = rarity === 'rare' ? 1.6 : rarity === 'master' ? 2.8 : 1; if (s.workers.filter(w => w.islandId === s.activeIslandId).length >= islandCapacity(s.islands[s.activeIslandId]).workers || s.level < cfg.level || rarity === 'master' && s.level < 4 || s.coins < Math.ceil(cfg.price * multiplier)) return false; const worker: WorkerState = { id: crypto.randomUUID(), name: cfg.name, role, rarity, level: 1, exp: 0, islandId: s.activeIslandId, x: 1.5, z: 1.5, stamina: cfg.stamina, maxStamina: cfg.stamina, state: 'idle', equipment: {} };
    syncWorkerLimits(s, worker);
    worker.stamina = worker.maxStamina;
    set({ coins: s.coins - Math.ceil(cfg.price * multiplier), workers: [...s.workers, worker] }); return true; },
  assignWorker: (id, islandId) => {
    const s = get();
    const island = s.islands[islandId];
    const worker = s.workers.find(w => w.id === id);
    if (!worker || !island.unlocked || s.workers.filter(w => w.islandId === islandId && w.id !== id).length >= islandCapacity(island).workers) return false;
    const moved = { ...worker, islandId };
    syncWorkerLimits(s, moved);
    set({ workers: s.workers.map(w => w.id === id ? moved : w) });
    return true;
  },
  feedWorker: (id, fruit) => { const s = get(); if (amountOf(s, fruit) <= 0 || !s.workers.some((w) => w.id === id)) return false; set({ ...debitStock(s, addItem(s.inventory, fruit, -1)), workers: s.workers.map((w) => w.id === id ? { ...w, stamina: Math.min(w.maxStamina, w.stamina + 45), vigorUntil: now() + 60000 } : w) }); return true; },
  craftEquipment: (templateId) => {
    const s = get();
    const cfg = EQUIPMENT_CONFIG[templateId];
    const island = s.islands[s.activeIslandId];
    const smithy = buildingLevel(island, 'smithy');
    if (!cfg || !smithy || !hasCraftBlueprint(s, templateId) || (s.level < 4 && cfg.rarity === 'epic')) return false;
    const price = craftPrice(island, cfg.price);
    if (s.coins < price || Object.entries(cfg.materials).some(([k, n]) => amountOf(s, k) < n)) return false;
    const item: EquipmentInstance = { uid: crypto.randomUUID(), templateId, slot: cfg.slot, rarity: cfg.rarity, equippedByWorkerId: null };
    const inventory = takeItems(s.inventory, cfg.materials);
    const equipmentBag = [...s.equipmentBag, item];
    const refund = smithy >= 2 && Math.random() < .2 ? Object.keys(cfg.materials)[0] as ProduceType : null;
    if (refund) inventory[refund] += 1;
    set({ coins: s.coins - price, ...debitStock(s, inventory), equipmentBag,
      collection: collectionFor({ ...s, equipmentBag }),
      toasts: refund ? [...s.toasts, message('工坊返还 ' + ITEM_NAMES[refund] + ' ×1', 'success')] : s.toasts });
    return true;
  },
  equipItem: (workerId, itemUid) => { const s = get(); const item = s.equipmentBag.find((i) => i.uid === itemUid); const worker = s.workers.find((w) => w.id === workerId); if (!item || !worker || item.equippedByWorkerId && item.equippedByWorkerId !== workerId) return false; const cfg = EQUIPMENT_CONFIG[item.templateId]; if (cfg.role !== 'any' && cfg.role !== worker.role) return false; const replaced = worker.equipment[item.slot]; set({ equipmentBag: s.equipmentBag.map((i) => i.uid === itemUid ? { ...i, equippedByWorkerId: workerId } : i).map((i) => i.uid === replaced ? { ...i, equippedByWorkerId: null } : i), workers: s.workers.map((w) => w.id === workerId ? { ...w, equipment: { ...w.equipment, [item.slot]: itemUid } } : w) }); return true; },
  unequipItem: (workerId, slot: EquipSlot) => { const s = get(); const worker = s.workers.find((w) => w.id === workerId); const uid = worker?.equipment[slot]; if (!worker || !uid) return false; set({ equipmentBag: s.equipmentBag.map((i) => i.uid === uid ? { ...i, equippedByWorkerId: null } : i), workers: s.workers.map((w) => { if (w.id !== workerId) return w; const equipment = { ...w.equipment }; delete equipment[slot]; return { ...w, equipment }; }) }); return true; },
  startPirateRaid: (requested) => { const s = get(); const mode = s.playMode === 'online' ? effectiveMode(s) : requested ?? effectiveMode(s); if (s.survival.fallen || s.level < 2 || s.pirateRaid.phase === 'warning' || s.pirateRaid.phase === 'raiding' || now() + (s.playMode === 'online' ? s.serverClockOffsetMs : 0) < s.pirateRaid.nextEligibleAt || s.playMode === 'online' && s.survival.currentSurvivalSeconds < 604800) return false; const count = mode === 'danger' ? 5 : mode === 'normal' ? 3 : 2; const pirates = Array.from({ length: count }, (_, i) => ({ id: crypto.randomUUID(), kind: mode !== 'cozy' && i === count - 1 ? 'boss' as const : 'raider' as const, islandId: s.activeIslandId, x: s.islands[s.activeIslandId].gridSize / 2, z: -1, hp: i === count - 1 && mode !== 'cozy' ? 300 : 90, maxHp: i === count - 1 && mode !== 'cozy' ? 300 : 90, attack: 10, targetType: 'hearth' as const, stolenValue: 0, stunUntil: 0 })); set({ pirateRaid: { ...s.pirateRaid, phase: 'warning', effectiveMode: mode, targetIslandId: s.activeIslandId, warningEndsAt: now() + (s.playMode === 'online' ? s.serverClockOffsetMs : 0) + 30000, raidEndsAt: now() + (s.playMode === 'online' ? s.serverClockOffsetMs : 0) + 75000, pirates, shipProgress: 0, difficultyTier: Math.max(1, s.level) }, phase2Panel: 'pirates' }); return true; },
  playerAttack: (pirateId) => set((s) => {
    const localTime = now();
    const at = localTime + (s.playMode === 'online' ? s.serverClockOffsetMs : 0); if (s.pirateRaid.phase !== 'raiding' || at - (s.pirateRaid.lastAttackAt ?? 0) < 350) return s;
    const pirates = s.pirateRaid.pirates.map(p => { if (p.id !== pirateId || p.hp <= 0) return p; const hit = { ...p, z: Math.max(-1, p.z - 0.25), stunUntil: at + 250 }; damagePirate(hit, 15 + s.level * 4, at); return hit; });
    const next = { ...s, pirateRaid: { ...s.pirateRaid, pirates, lastAttackAt: at } };
    return pirates.length && pirates.every(p => p.hp <= 0) ? settleRaid(next, 'victory', at) : next;
  }),
  payPirateToll: () => { const s = get(); const mode = s.pirateRaid.effectiveMode; if (s.pirateRaid.phase !== 'warning' || mode === 'danger') return false; const cost = Math.min(s.coins, mode === 'cozy' ? 300 : 800, Math.ceil(s.coins * (mode === 'cozy' ? .05 : .1))); set({ coins: s.coins - cost, pirateRaid: { ...s.pirateRaid, phase: 'victory', pirates: [], shipProgress: 0, nextEligibleAt: now() + 900000 } }); return true; },
  repairHearth: () => { const s = get(); const cost = Math.min(s.coins, Math.ceil((s.survival.hearthMaxHp - s.survival.hearthHp) / 2)); if (!cost) return false; set({ coins: s.coins - cost, survival: { ...s.survival, hearthHp: Math.min(s.survival.hearthMaxHp, s.survival.hearthHp + cost * 2) } }); return true; },
  repairStructure: (key, islandId = get().activeIslandId) => {
    const s=get(); const island=s.islands[islandId]; const damage=island.damagedCells[key]; if(!damage)return false;
    const price=damage.orchard ? ORCHARD_CONFIG[damage.orchard.treeType].price : BUILD_CONFIG[damage.originalType]?.price ?? 100;
    const cost=Math.ceil(price*.4);if(s.coins<cost)return false;
    const damagedCells={...island.damagedCells};delete damagedCells[key];
    const structures={...island.structures};delete structures[key];
    const orchardPlots={...island.orchardPlots};
    if(damage.orchard)orchardPlots[key]={...damage.orchard,readyFruits:0,readyGoldenFruits:0,stage:'seedling',growthSeconds:0,hasMatured:false,cycleTimer:0,wateredUntil:0,fertilized:false};
    else structures[key]={type:damage.originalType,placedAt:now(),level:damage.originalLevel ?? 1};
    const { islands, animals } = withFences(s, islandId, structures);
    islands[islandId] = { ...islands[islandId], orchardPlots, damagedCells };
    set({ coins: s.coins - cost, islands, animals,
      workers: damage.originalType === 'smithy' ? syncIslandWorkers({ ...s, islands }, islandId) : s.workers });
    return true;
  },
  clearTreeStump: (key, islandId = get().activeIslandId) => {
    const s = get(); const island = s.islands[islandId];
    if (island.structures[key]?.type !== 'tree_stump_damaged' || !island.damagedCells[key]) return false;
    const structures = { ...island.structures }; delete structures[key];
    const damagedCells = { ...island.damagedCells }; delete damagedCells[key];
    set({ islands: { ...s.islands, [islandId]: { ...island, structures, damagedCells } }, selectedStructure: null });
    return true;
  },
  clearMemorial: (id, islandId = get().activeIslandId) => { const s = get(); const island = s.islands[islandId]; if (!island.memorials.some((m) => m.id === id)) return false; set({ islands: { ...s.islands, [island.id]: { ...island, memorials: island.memorials.filter((m) => m.id !== id) } } }); return true; },
  rebuildIsland: () => { const state = get(); if (state.survival.fallen) set(rebuildWorld(state, now())); },
  tick: (dt) => set((s) => {
    if (s.onlineBusy || s.playMode === 'online' && !s.marketIdentity || s.survival.fallen) return s;
    const localTime = now();
    const at = localTime + (s.playMode === 'online' ? s.serverClockOffsetMs : 0);
    const next = simulateGame(s, Math.min(1.5, Math.max(0, dt)), at);
    next.dailyOrders = currentDailyOrders(next, localTime);
    if (at >= next.marketBonus.expiresAt) {
      const candidates = MARKET_HEADLINES.filter(entry => entry.minLevel <= next.level);
      const { target, headline } = candidates[Math.floor(Math.random() * candidates.length)];
      next.marketBonus = { target, headline, multiplier: 1.3, expiresAt: at + 180000 };
    }
    if (next.playMode === 'online') { next.serverPirateMode = next.pirateRaid.effectiveMode; if (next.serverPirateMode !== s.serverPirateMode) next.toasts.push(message('号角公告：海域已进入' + ({cozy:'治愈',normal:'普通',danger:'危险'}[next.serverPirateMode]) + '海盗阶段。', 'warning')); }
    next.collection = collectionFor(next);
    next.tutorialStep = Math.max(s.tutorialStep, next.islands.island_flower.unlocked ? 5 : next.stats.totalSoldProduce > 0 ? 4 : next.stats.totalHarvested > 0 ? 3 : next.animals.length ? 2 : next.stats.fencesBuilt >= 4 ? 1 : 0);
    if (next.pirateRaid.phase === 'warning' && s.pirateRaid.phase !== 'warning') next.toasts.push(message('海盗船正在靠近，30 秒后登陆！', 'warning'));
    return next;
  }),
  addToast: (text, tone = 'info') => set((s) => ({ toasts: [...s.toasts, message(text, tone)] })), dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), resetGame: () => set({ ...initialState(), toasts: [message('新海岛已准备就绪。', 'success')] }),
}), {
  name: 'create-world-save-v2', version: 2, storage: createJSONStorage(() => compatibleStorage),
  partialize: (s) => ({ ...s, pirateRaid: sanitizePirateRaidOnRestore(s.pirateRaid, now()), onlineBusy:false, onlineConnected: false, onlineUnread: { mail: 0, friendRequests: 0, dm: 0, friendsChat: 0 }, onlineTab: 'overview', onlineChatPeerId: null, onlineMarketItem: null, toasts: [], activeModal: null, phase2Panel: null, marketIdentity: null, serverPirateMode: 'cozy', serverClockOffsetMs: 0, toolMode: 'interact', selectedBuildItem: null, selectedSpecies: null, selectedAnimalId: null, selectedStructure: null, selectedOrchardKey: null, selectedOrchardType: null, herdAnimalId: null } as GameState),
  migrate: (persisted) => migrateSave(persisted as Partial<GameState>), merge: (persisted, current) => {
    const restored = migrateSave((persisted as Partial<GameState>) ?? {});
    if (restored.playMode !== 'offline') return { ...current, ...restored };
    const elapsedSeconds = Math.max(0, (now() - restored.lastSavedAt) / 1000);
    if (elapsedSeconds < 1) return { ...current, ...restored };
    const appliedSeconds = Math.min(1800, elapsedSeconds);
    const settled = simulateGame(restored, appliedSeconds, now(), Math.random, true);
    const extraPausedMs = Math.max(0, elapsedSeconds - appliedSeconds) * 1000;
    if (settled.pirateRaid.phase === 'warning' || settled.pirateRaid.phase === 'raiding') {
      settled.pirateRaid.warningEndsAt += extraPausedMs;
      settled.pirateRaid.raidEndsAt += extraPausedMs;
      if (settled.pirateRaid.lastAttackAt) settled.pirateRaid.lastAttackAt += extraPausedMs;
    }
    const inventoryProduced = Object.entries(settled.inventory).reduce((sum, [item, amount]) => sum + Math.max(0, amount - (restored.inventory[item] ?? 0)), 0);
    const pendingProduced = settled.animals.reduce((sum, animal) => {
      const previous = restored.animals.find((candidate) => candidate.id === animal.id);
      return sum + Math.max(0, animal.readyProduceCount - (previous?.readyProduceCount ?? 0));
    }, 0) + Object.values(settled.islands).reduce((sum, island) => sum + Object.entries(island.orchardPlots).reduce((plotSum, [key, plot]) => {
      const previous = restored.islands[island.id].orchardPlots[key];
      return plotSum + Math.max(0, plot.readyFruits - (previous?.readyFruits ?? 0));
    }, 0), 0);
    const produced = inventoryProduced + pendingProduced;
    if (produced > 0) settled.toasts = [...settled.toasts, message('离开期间牧场产出了 ' + produced + ' 份物品。', 'success')];
    return { ...current, ...settled };
  },
  onRehydrateStorage: () => (state) => { if (state && !state.toasts.length) state.addToast('欢迎回到创世界！你的海岛牧场已经恢复。', 'info'); },
}));
