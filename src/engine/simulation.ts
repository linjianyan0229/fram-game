import { compactManure, MAX_MANURE_DROPS, manureAmount } from './manure';
import { getEnclosedCells, getGoldenEnclosedCells } from './enclosure';
import { buildingLevel } from './buildings';
import { creditBarn, debitStock } from './economy';
import { EQUIPMENT_CONFIG, ISLAND_CONFIG, LEVEL_XP, ORCHARD_CONFIG, PIRATE_MODE_CONFIG, SPECIES_CONFIG, WORKER_CONFIG } from '../config/gameConfig';
import { damagePirate, PIRATE_CLEANUP_MS } from './pirates';
import { groundRoute } from './navigation';
import type { AnimalState, EquipmentInstance, GameState, IslandId, IslandState, OrchardPlotState, PirateDifficultyMode, PirateUnit, WorkerState } from '../types/game';

const DAY_MS = 86_400_000;
const RAID_WARNING_MS = 30_000;
const RAID_DURATION_MS = 45_000;
const MELEE_RANGE = 1;
const GUARD_TAUNT_RANGE = 2;
const EPSILON = 1e-9;
const TOWER_STATS = {
  1: { damage: 22, interval: 1.8, range: 2.5, stunMs: 600 },
  2: { damage: 34, interval: 1.6, range: 3, stunMs: 800 },
  3: { damage: 50, interval: 1.4, range: 3.5, stunMs: 1000 },
} as const;
const EFFECT_MS = 2_000;
const SOCIAL_COOLDOWN_MS = 15_000;
const DIG_COOLDOWN_MS = 30_000;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const keyOf = (x: number, z: number) => x + ',' + z;
const randomValue = (rng: () => number) => {
  const value = rng();
  return Number.isFinite(value) ? clamp(value, 0, 0.9999999999999999) : 0;
};
const randomInt = (rng: () => number, min: number, max: number) => min + Math.floor(randomValue(rng) * (max - min + 1));

export function stageForAge(foundedAt: number, at: number): PirateDifficultyMode {
  const age = Math.max(0, at - foundedAt);
  if (age < 7 * DAY_MS) return 'cozy';
  if (age < 30 * DAY_MS) return 'normal';
  return 'danger';
}

// Island subtrees are detached only at their mutation sites. The WeakMap is scoped
// to the short-lived draft objects, so unchanged terrain never enters React diff.
const islandSources = new WeakMap<IslandState, IslandState>();
type IslandCollection = 'structures' | 'orchardPlots' | 'enclosedCells' | 'damagedCells' | 'memorials' | 'manureDrops';
function writable<K extends IslandCollection>(island: IslandState, key: K): IslandState[K] {
  if (island[key] === islandSources.get(island)?.[key]) {
    island[key] = (Array.isArray(island[key]) ? [...island[key] as unknown[]] : { ...island[key] }) as IslandState[K];
  }
  return island[key];
}
function writablePlot(island: IslandState, key: string) {
  const plot = island.orchardPlots[key];
  if (plot && plot === islandSources.get(island)?.orchardPlots[key]) writable(island, 'orchardPlots')[key] = { ...plot };
  return island.orchardPlots[key];
}
const shallowEqual = (a: object, b: object) => {
  const keys = Object.keys(a) as (keyof typeof a)[];
  return keys.length === Object.keys(b).length && keys.every(key => Object.is(a[key], b[key]));
};
function finishIslands(next: GameState, source: GameState): GameState {
  let changed = false;
  for (const id of Object.keys(next.islands) as IslandId[]) {
    if (shallowEqual(next.islands[id], source.islands[id])) next.islands[id] = source.islands[id];
    else changed = true;
  }
  if (!changed) next.islands = source.islands;
  return next;
}
function cloneState(source: GameState): GameState {
  const islands = {} as GameState['islands'];
  for (const id of Object.keys(source.islands) as IslandId[]) {
    const island = source.islands[id];
    islands[id] = { ...island, manureDrops: compactManure(island.manureDrops) };
    islandSources.set(islands[id], island);
  }
  return {
    ...source,
    cameraFocusTarget: source.cameraFocusTarget,
    islands,
    animals: source.animals.map((animal) => ({ ...animal })),
    inventory: { ...source.inventory },
    bondPremiumInventory: source.bondPremiumInventory ? { ...source.bondPremiumInventory } : undefined,
    collection: source.collection ? {
      ...source.collection,
      discovered: [...source.collection.discovered],
      blueprints: [...source.collection.blueprints],
      ...(source.collection.claimedMilestones && { claimedMilestones: [...source.collection.claimedMilestones] }),
      ...(source.collection.unlockedPerks && { unlockedPerks: [...source.collection.unlockedPerks] }),
    } : undefined,
    barnInventory: { ...source.barnInventory },
    barnPremiumInventory: source.barnPremiumInventory ? { ...source.barnPremiumInventory } : undefined,
    stats: { ...source.stats },
    workers: source.workers.map((worker) => ({ ...worker, equipment: { ...worker.equipment } })),
    equipmentBag: source.equipmentBag.map(item => ({ ...item })),
    pirateRaid: {
      ...source.pirateRaid,
      towerTimers: source.pirateRaid.towerTimers ? { ...source.pirateRaid.towerTimers } : undefined,
      pirates: source.pirateRaid.pirates.map((pirate) => ({ ...pirate })),
      lastRaidReport: source.pirateRaid.lastRaidReport ? { ...source.pirateRaid.lastRaidReport } : undefined,
    },
    survival: { ...source.survival },
    toasts: source.toasts.map((toast) => ({ ...toast })),
  };
}

function addItem(state: GameState, item: string, amount: number) {
  if (amount <= 0) return;
  state.inventory[item] = (state.inventory[item] ?? 0) + amount;
}

function playerLevelForXp(xp: number) {
  let level = 1;
  for (let index = 1; index < LEVEL_XP.length; index += 1) {
    if (xp >= LEVEL_XP[index]) level = index + 1;
  }
  return Math.min(8, level);
}

function addPlayerXp(state: GameState, amount: number) {
  if (amount <= 0) return;
  state.xp += amount;
  const nextLevel = Math.max(state.level, playerLevelForXp(state.xp));
  if (nextLevel > state.level) {
    state.level = nextLevel;
    state.levelUpNotice = nextLevel;
    state.activeModal = 'level';
  }
}

function getIsland(state: GameState, id: IslandId) {
  return state.islands[id];
}

function animalIsNearOrchard(animal: AnimalState, island: IslandState) {
  const animalX = Math.floor(animal.x);
  const animalZ = Math.floor(animal.z);
  return Object.keys(island.orchardPlots).some((key) => {
    const [x, z] = key.split(',').map(Number);
    return Math.abs(animalX - x) <= 1 && Math.abs(animalZ - z) <= 1;
  });
}

function animalIsNearOak(animal: AnimalState, island: IslandState) {
  const animalX = Math.floor(animal.x);
  const animalZ = Math.floor(animal.z);
  return Object.entries(island.structures).some(([key, structure]) => {
    if (structure.type !== 'tree_oak') return false;
    const [x, z] = key.split(',').map(Number);
    return Math.abs(animalX - x) <= 1 && Math.abs(animalZ - z) <= 1;
  });
}

function nearbyCloverBonus(state: GameState, animal: AnimalState) {
  return state.workers.some((worker) => {
    if (worker.islandId !== animal.islandId || worker.role !== 'rancher') return false;
    const itemIds = Object.values(worker.equipment).filter((uid): uid is string => Boolean(uid));
    return itemIds.some((uid) => state.equipmentBag.some((item) => item.uid === uid && item.templateId === 'clover_charm'));
  });
}

// Island drafts change every tick, but the layout survives until a build, repair or raid.
const animalZones = new WeakMap<IslandState['structures'], {
  gridSize: number; golden: Set<string>; trough: Set<string>; lighthouse: Set<string>;
}>();
function zonesFor(island: IslandState) {
  const cached = animalZones.get(island.structures);
  if (cached?.gridSize === island.gridSize) return cached;
  const trough = new Set<string>();
  const lighthouse = new Set<string>();
  for (const [key, { type }] of Object.entries(island.structures)) {
    if (type !== 'hay_trough' && type !== 'deco_lighthouse_mini') continue;
    const [x, z] = key.split(',').map(Number);
    for (let dx = -2; dx <= 2; dx += 1) for (let dz = -2; dz <= 2; dz += 1) {
      if (type === 'deco_lighthouse_mini') lighthouse.add(keyOf(x + dx, z + dz));
      else if (Math.abs(dx) + Math.abs(dz) <= 2) trough.add(keyOf(x + dx, z + dz));
    }
  }
  const zones = { gridSize: island.gridSize, golden: new Set(getGoldenEnclosedCells(island)), trough, lighthouse };
  animalZones.set(island.structures, zones);
  return zones;
}

function updateAnimal(state: GameState, animal: AnimalState, dt: number, startAt: number, at: number, rng: () => number) {
  const island = getIsland(state, animal.islandId);
  const config = SPECIES_CONFIG[animal.species];
  const oldHunger = animal.hunger;
  const oldMood = animal.mood;
  const oldCleanliness = animal.cleanliness;
  const cell = keyOf(Math.floor(animal.x), Math.floor(animal.z));
  const zones = zonesFor(island);
  animal.inEnclosure = island.enclosedCells.includes(cell);
  animal.nearTrough = zones.trough.has(cell);

  const hungerChange = animal.nearTrough ? Math.max(0, Math.max(70, oldHunger) - oldHunger) : 0;
  animal.hunger = clamp(oldHunger - dt * 0.1 + hungerChange, 0, 100);
  const cleanlinessLoss = dt * 0.1;
  animal.cleanliness = clamp(oldCleanliness - cleanlinessLoss, 0, 100);
  const scared = animal.scaredUntil > startAt;
  const islandConfig = ISLAND_CONFIG[animal.islandId];
  const recovery = 0.02 * (islandConfig.theme === 'flower' ? 1.3 : 1) * (zones.lighthouse.has(cell) ? 1.5 : 1);
  const baseMood = animal.inEnclosure ? recovery : -0.01;
  const dirtyPenalty = oldCleanliness < 35 ? 0.03 : 0;
  const scaredPenalty = scared ? 0.12 : 0;
  const alpacaPenaltyScale = animal.species === 'alpaca' ? 0.5 : 1;
  animal.mood = clamp(oldMood + dt * (baseMood - dirtyPenalty - scaredPenalty * alpacaPenaltyScale), 0, 100);
  animal.bond = clamp(animal.bond, 0, 500);

  const ageMultiplier = (oldHunger >= 80 ? 1.2 : 1) * (animal.nearTrough ? 1.4 : 1) * (state.level >= 5 ? 1.15 : 1);
  animal.ageSeconds += dt * ageMultiplier;
  animal.isAdult = animal.isAdult || animal.ageSeconds >= config.growthSeconds;

  let productionMultiplier = animal.inEnclosure ? (zones.golden.has(cell) ? 1.35 : 1.25) : 1;
  if (animal.nearTrough) productionMultiplier *= 1.2;
  if (animal.hunger < 30) productionMultiplier *= 0.8;
  if (animal.mood >= 80) productionMultiplier *= 1.2;
  if (animal.species === 'pig' && (animalIsNearOrchard(animal, island) || animalIsNearOak(animal, island))) productionMultiplier *= 1.3;
  if (islandConfig.theme === 'tropical') productionMultiplier *= 1.15;
  if (islandConfig.theme === 'snow' && (animal.species === 'alpaca' || animal.species === 'deer')) productionMultiplier *= 1.3;
  productionMultiplier *= 1 + Math.floor(animal.bond / 100) * 0.05;

  const scaredSeconds = scared ? Math.max(0, Math.min(at, animal.scaredUntil) - startAt) / 1000 : 0;
  const productiveSeconds = Math.max(0, dt - scaredSeconds);
  const rate = config[animal.isAdult ? 'adultRate' : 'babyRate'] / productionMultiplier;
  const accumulated = Math.max(0, animal.produceTimer) + productiveSeconds;
  const available = Math.max(0, 3 - animal.readyProduceCount);
  const produced = rate > 0 ? Math.min(available, Math.floor(accumulated / rate)) : 0;
  animal.readyGoldenCount = clamp(animal.readyGoldenCount ?? 0, 0, animal.readyProduceCount);
  if (produced > 0) {
    const goldenChance = animal.mood >= 80 ? 0.15 + (state.level >= 8 ? 0.08 : 0) + (nearbyCloverBonus(state, animal) ? 0.08 : 0) : 0;
    let nextProduceIsGolden = animal.goldenNextProduce === true;
    for (let index = 0; index < produced; index += 1) {
      const golden = nextProduceIsGolden || (goldenChance > 0 && randomValue(rng) < goldenChance);
      if (golden) animal.readyGoldenCount += 1;
      if (nextProduceIsGolden) {
        nextProduceIsGolden = false;
        animal.goldenNextProduce = false;
      }
    }
    animal.readyProduceCount += produced;
    animal.produceTimer = animal.readyProduceCount >= 3 ? 0 : accumulated % rate;
  } else if (available === 0) {
    animal.produceTimer = 0;
  } else {
    animal.produceTimer = accumulated;
  }

  if (animal.species === 'cow' || animal.species === 'sheep') {
    const previousTimer = Math.max(0, animal.manureTimer ?? 0);
    const total = previousTimer + dt;
    const dropsDue = Math.floor(total / 90);
    animal.manureTimer = total % 90;
    for (let index = 0; index < dropsDue; index += 1) {
      const elapsedAtDrop = 90 - previousTimer + index * 90;
      const createdAt = startAt + elapsedAtDrop * 1000;
      const dropCount = animal.species === 'cow' ? 2 : 1;
      for (let dropIndex = 0; dropIndex < dropCount; dropIndex += 1) {
        const id = animal.id + '-manure-' + Math.floor(createdAt / 90_000) + '-' + dropIndex;
        if (!island.manureDrops.some((drop) => drop.id === id)) {
          const drops = writable(island, 'manureDrops');
          if (drops.length < MAX_MANURE_DROPS) drops.push({ id, x: animal.x, z: animal.z, createdAt });
          else {
            const stack = drops.length - 1;
            drops[stack] = { ...drops[stack], amount: (drops[stack].amount ?? 1) + 1 };
          }
        }
      }
    }
  }
}

function orchardStage(plot: OrchardPlotState, totalGrowth: number) {
  if (plot.readyFruits > 0) return 'fruiting' as const;
  const ratio = totalGrowth > 0 ? plot.growthSeconds / totalGrowth : 1;
  if (ratio < 0.3) return 'seedling' as const;
  if (ratio < 0.7) return 'growing' as const;
  return 'blooming' as const;
}

function animalIsIdle(state: GameState, animal: AnimalState, at: number) {
  return animal.scaredUntil <= at && (animal.socialUntil ?? 0) <= at && (animal.careEffectUntil ?? 0) <= at
    && state.herdAnimalId !== animal.id
    && !state.workers.some((worker) => worker.role === 'rancher' && worker.islandId === animal.islandId && worker.state === 'working'
      && worker.targetX === Math.floor(animal.x) + 0.5 && worker.targetZ === Math.floor(animal.z) + 0.5);
}

function setAnimalEffect(animal: AnimalState, effect: NonNullable<AnimalState['careEffect']>, at: number) {
  animal.careEffect = effect;
  animal.careEffectUntil = at + EFFECT_MS;
}

function updateAnimalInteractions(state: GameState, at: number, rng: () => number) {
  // Record failed attempts too, so frame rate and herd density cannot reroll the chance.
  const canSocialize = (animal: AnimalState) => animalIsIdle(state, animal, at)
    && at - (animal.lastSocialAt ?? animal.createdAt) >= SOCIAL_COOLDOWN_MS;
  for (const animal of state.animals) {
    if (!canSocialize(animal)) continue;
    const partner = state.animals.find((other) => other !== animal && other.islandId === animal.islandId && canSocialize(other)
      && Math.hypot(other.x - animal.x, other.z - animal.z) < 1.2);
    if (!partner) continue;
    animal.lastSocialAt = at;
    partner.lastSocialAt = at;
    if (randomValue(rng) >= 0.2) continue;
    animal.facing = partner.x < animal.x ? -1 : 1;
    partner.facing = animal.x < partner.x ? -1 : 1;
    for (const member of [animal, partner]) {
      member.mood = clamp(member.mood + 3, 0, 100);
      member.socialUntil = at + EFFECT_MS;
      setAnimalEffect(member, 'music', at);
    }
  }

  for (const animal of state.animals) {
    if (animal.species !== 'pig' || !animalIsIdle(state, animal, at)
      || at - (animal.lastDigAt ?? animal.createdAt) < DIG_COOLDOWN_MS) continue;
    const nearby = Object.entries(state.islands[animal.islandId].orchardPlots).find(([key]) => {
      const [x, z] = key.split(',').map(Number);
      return Math.abs(Math.floor(animal.x) - x) <= 1 && Math.abs(Math.floor(animal.z) - z) <= 1;
    });
    if (!nearby) continue;
    animal.lastDigAt = at;
    if (randomValue(rng) >= 0.2) continue;
    const plot = nearby[1];
    const config = ORCHARD_CONFIG[plot.treeType];
    const mature = plot.hasMatured || plot.growthSeconds >= config.growthSeconds || plot.readyFruits > 0;
    addItem(state, randomValue(rng) < 0.5 || !mature ? 'fertilizer' : config.fruit, 1);
    animal.socialUntil = at + EFFECT_MS;
    setAnimalEffect(animal, 'dig', at);
  }
}

function hasNearbyDeer(state: GameState, islandId: IslandId, key: string) {
  const [x, z] = key.split(',').map(Number);
  return state.animals.some((animal) => animal.islandId === islandId && animal.species === 'deer' && Math.abs(Math.floor(animal.x) - x) <= 1 && Math.abs(Math.floor(animal.z) - z) <= 1);
}

function updateOrchards(state: GameState, dt: number, startAt: number, at: number, rng: () => number) {
  for (const islandId of Object.keys(state.islands) as IslandId[]) {
    const island = state.islands[islandId];
    for (const [key, previous] of Object.entries(island.orchardPlots)) {
      const plot = { ...previous };
      const config = ORCHARD_CONFIG[plot.treeType];
      if (plot.readyFruits <= 0) plot.readyGoldenFruits = 0;
      const islandBonus = ISLAND_CONFIG[islandId].fruitGrowthBonus[config.fruit] ?? 0;
      const deerBonus = hasNearbyDeer(state, islandId, key) ? 0.2 : 0;
      const ecologicalRate = (1 + islandBonus) * (1 + deerBonus);
      const wetStart = Math.max(startAt, 0);
      const wetEnd = Math.min(at, plot.wateredUntil);
      const wetSeconds = Math.max(0, wetEnd - wetStart) / 1000;
      const drySeconds = Math.max(0, dt - wetSeconds);
      const waterBonus = plot.waterBoost ?? 0.5;
      const effectiveSeconds = drySeconds * ecologicalRate + wetSeconds * ecologicalRate * (1 + waterBonus);
      const alreadyMatured = plot.hasMatured ?? plot.growthSeconds >= config.growthSeconds;
      let cycleSeconds = effectiveSeconds;

      if (!alreadyMatured) {
        const remainingGrowth = Math.max(0, config.growthSeconds - plot.growthSeconds);
        if (effectiveSeconds < remainingGrowth) {
          plot.growthSeconds += effectiveSeconds;
          cycleSeconds = 0;
        } else {
          plot.growthSeconds = config.growthSeconds;
          plot.hasMatured = true;
          cycleSeconds = effectiveSeconds - remainingGrowth;
        }
      } else {
        plot.growthSeconds = config.growthSeconds;
        plot.hasMatured = true;
      }

      if (plot.readyFruits >= 4) {
        plot.readyFruits = 4;
        plot.cycleTimer = 0;
      } else if (plot.hasMatured && cycleSeconds > 0) {
        const totalCycle = Math.max(0, plot.cycleTimer ?? 0) + cycleSeconds;
        let timer = totalCycle;
        while (timer >= config.cycleSeconds && plot.readyFruits < 4) {
          timer -= config.cycleSeconds;
          const fertilized = plot.fertilized;
          const baseYield = plot.treeType === 'golden_peach_tree' ? randomInt(rng, 1, 2) : 2;
          const yieldCount = baseYield * (fertilized ? 2 : 1);
          plot.fertilized = false;
          for (let fruit = 0; fruit < yieldCount && plot.readyFruits < 4; fruit += 1) {
            plot.readyFruits += 1;
            if (fertilized && randomValue(rng) < 0.2) plot.readyGoldenFruits = (plot.readyGoldenFruits ?? 0) + 1;
          }
        }
        plot.cycleTimer = plot.readyFruits >= 4 ? 0 : timer;
      }

      plot.readyGoldenFruits = clamp(plot.readyGoldenFruits ?? 0, 0, plot.readyFruits);
      plot.stage = orchardStage(plot, config.growthSeconds);
      if (!shallowEqual(previous, plot)) writable(island, 'orchardPlots')[key] = plot;
    }
  }
}

function hasEquipment(state: GameState, worker: WorkerState, templateId: string) {
  return Object.values(worker.equipment).some((uid) => uid && state.equipmentBag.some((item) => item.uid === uid && item.templateId === templateId));
}

function workerEquipment(state: GameState, worker: WorkerState) {
  return Object.values(worker.equipment)
    .filter((uid): uid is string => Boolean(uid))
    .map((uid) => state.equipmentBag.find((item) => item.uid === uid))
    .filter((item): item is EquipmentInstance => Boolean(item))
    .map((item) => EQUIPMENT_CONFIG[item.templateId])
    .filter((item): item is (typeof EQUIPMENT_CONFIG)[string] => Boolean(item));
}

function workerQuality(worker: WorkerState) {
  return worker.rarity === 'master' ? 1.5 : worker.rarity === 'rare' ? 1.25 : 1;
}

function workerLevelMultiplier(worker: WorkerState) {
  return 1 + Math.max(0, worker.level - 1) * 0.1;
}

function workerBaseMultiplier(state: GameState, worker: WorkerState) {
  return workerQuality(worker) * workerLevelMultiplier(worker) * (hasEquipment(state, worker, 'captain_hat') ? 1.15 : 1);
}

function workerAttributeMultiplier(state: GameState, worker: WorkerState) {
  const smithyBonus = buildingLevel(state.islands[worker.islandId], 'smithy') === 3 ? 1.08 : 1;
  return workerBaseMultiplier(state, worker) * smithyBonus;
}

function workerStat(state: GameState, worker: WorkerState, stat: 'attack' | 'defense' | 'efficiency') {
  // The captain hat stores percentages; only other equipment contributes flat stats.
  const bonus = workerEquipment(state, worker)
    .filter((item) => item !== EQUIPMENT_CONFIG.captain_hat)
    .reduce((total, item) => total + (item[stat] ?? 0), 0);
  return (WORKER_CONFIG[worker.role][stat] + bonus) * workerAttributeMultiplier(state, worker);
}

export function syncWorkerLimits(state: GameState, worker: WorkerState) {
  // Recompute from canonical bases, never from the previously boosted limits.
  const maximum = Math.round(WORKER_CONFIG[worker.role].stamina * workerAttributeMultiplier(state, worker));
  worker.maxStamina = maximum;
  worker.maxHp = maximum;
  worker.stamina = clamp(worker.stamina, 0, maximum);
  worker.hp = clamp(worker.hp ?? maximum, 0, maximum);
}

function workerMoveSpeed(state: GameState, worker: WorkerState, at: number) {
  return 2 * workerBaseMultiplier(state, worker)
    * (hasEquipment(state, worker, 'straw_hat') ? 1.1 : 1)
    * (hasEquipment(state, worker, 'copper_can') ? 1.15 : 1)
    * ((worker.vigorUntil ?? 0) > at ? 1.3 : 1);
}

function setWorkerEffect(worker: WorkerState, effect: NonNullable<WorkerState['actionEffect']>, at: number) {
  worker.actionEffect = effect;
  worker.actionEffectUntil = at + EFFECT_MS;
}

function getWorkerMaxHp(worker: WorkerState) {
  return worker.maxHp ?? (worker.role === 'guard' ? 120 : 100);
}

type WorkerTask = {
  kind: 'animal-harvest' | 'animal-groom' | 'animal-feed' | 'animal-calm' | 'manure' | 'orchard-harvest' | 'orchard-water' | 'orchard-fertilize';
  x: number;
  z: number;
  priority: number;
  animalId?: string;
  dropId?: string;
  plotKey?: string;
};

function chooseTask(state: GameState, worker: WorkerState, at: number): WorkerTask | null {
  const island = state.islands[worker.islandId];
  const tasks: WorkerTask[] = [];
  if (worker.role === 'rancher') {
    for (const animal of state.animals) {
      if (animal.islandId !== worker.islandId) continue;
      const x = Math.floor(animal.x) + 0.5;
      const z = Math.floor(animal.z) + 0.5;
      if (animal.readyProduceCount > 0) tasks.push({ kind: 'animal-harvest', x, z, priority: animal.readyGoldenCount ? 0 : 1, animalId: animal.id });
      if (animal.scaredUntil > at) tasks.push({ kind: 'animal-calm', x, z, priority: 2, animalId: animal.id });
      if (animal.hunger < 50) tasks.push({ kind: 'animal-feed', x, z, priority: 3, animalId: animal.id });
      if (animal.cleanliness < 50) tasks.push({ kind: 'animal-groom', x, z, priority: 4, animalId: animal.id });
    }
    for (const drop of island.manureDrops) tasks.push({ kind: 'manure', x: drop.x, z: drop.z, priority: 2, dropId: drop.id });
  } else if (worker.role === 'gardener') {
    for (const [key, plot] of Object.entries(island.orchardPlots)) {
      const [x, z] = key.split(',').map(Number);
      if (plot.readyFruits > 0) tasks.push({ kind: 'orchard-harvest', x: x + 0.5, z: z + 0.5, priority: 0, plotKey: key });
      if (plot.wateredUntil <= at) tasks.push({ kind: 'orchard-water', x: x + 0.5, z: z + 0.5, priority: 1, plotKey: key });
      if (plot.fertilized === false && (state.inventory.fertilizer ?? 0) > 0) {
        const level = ORCHARD_CONFIG[plot.treeType].level;
        tasks.push({ kind: 'orchard-fertilize', x: x + 0.5, z: z + 0.5, priority: 2 - level * 0.01, plotKey: key });
      }
    }
  }
  tasks.sort((left, right) => left.priority - right.priority || Math.hypot(left.x - worker.x, left.z - worker.z) - Math.hypot(right.x - worker.x, right.z - worker.z));
  // Legacy saves can leave staff beyond a former island edge. Check their tasks
  // from the arrival edge while moveWorker brings them back onto the island.
  const from = [clamp(worker.x, .25, island.gridSize - .25), clamp(worker.z, .25, island.gridSize - .25)] as const;
  return tasks.find(task => Math.hypot(task.x - worker.x, task.z - worker.z) <= 0.25
    || groundRoute(island, from, [task.x, task.z], { passGates: true }).length > 0) ?? null;
}

function awardWorkerExp(worker: WorkerState, amount: number) {
  worker.exp += amount;
  worker.level = Math.max(worker.level, Math.min(5, 1 + Math.floor(worker.exp / 20)));
}

function harvestAnimal(state: GameState, animal: AnimalState, worker: WorkerState | null, rng: () => number) {
  if (animal.readyProduceCount <= 0) return 0;
  const config = SPECIES_CONFIG[animal.species];
  const isGolden = (animal.readyGoldenCount ?? 0) > 0;
  const item = isGolden ? config.goldenProduce : config.produce;
  const doubleHarvest = worker ? hasEquipment(state, worker, 'golden_shears') && randomValue(rng) < 0.15 : false;
  const count = doubleHarvest ? 2 : 1;
  animal.readyProduceCount -= 1;
  if (isGolden) animal.readyGoldenCount = (animal.readyGoldenCount ?? 0) - 1;
  const barnLevel = buildingLevel(state.islands[animal.islandId], 'barn_shed');
  addItem(state, item, count);
  const bondPremium = clamp(Math.floor(animal.bond / 100) * 0.05, 0, 0.25);
  if (bondPremium > 0) {
    state.bondPremiumInventory ??= {};
    state.bondPremiumInventory[item] = (state.bondPremiumInventory[item] ?? 0) + bondPremium * count;
  }
  if (barnLevel) creditBarn(state, item, count, barnLevel);
  state.stats.totalHarvested += count;
  addPlayerXp(state, config.harvestXp * count);
  return count;
}

/** Mutates the supplied draft and plot. Manual and barn harvests pass a null worker. */
export function harvestOrchard(state: GameState, plot: OrchardPlotState, worker: WorkerState | null, rng: () => number, island: IslandState) {
  if (plot.readyFruits <= 0) return 0;
  const { fruit, harvestXp } = ORCHARD_CONFIG[plot.treeType];
  const count = plot.readyFruits;
  let golden = clamp(plot.readyGoldenFruits ?? 0, 0, count);
  let normal = count - golden;
  if (worker && hasEquipment(state, worker, 'spirit_can')) {
    while (normal > 0 && randomValue(rng) < 0.15) {
      golden += 1;
      normal -= 1;
    }
  }
  addItem(state, fruit, normal);
  addItem(state, 'golden_' + fruit, golden);
  const barnLevel = buildingLevel(island, 'barn_shed');
  if (barnLevel === 3) {
    if (normal > 0) creditBarn(state, fruit, normal, barnLevel);
    if (golden > 0) creditBarn(state, 'golden_' + fruit, golden, barnLevel);
  }
  state.stats.totalHarvested += count;
  addPlayerXp(state, normal * harvestXp + golden * Math.floor(harvestXp * 1.5));
  plot.readyFruits = 0;
  plot.readyGoldenFruits = 0;
  plot.stage = 'blooming';
  return count;
}

function completeWorkerTask(state: GameState, worker: WorkerState, task: WorkerTask, actionAt: number, rng: () => number) {
  const island = state.islands[worker.islandId];
  let completed = false;
  let effect: NonNullable<WorkerState['actionEffect']> = 'harvest';
  let caredAnimal: AnimalState | undefined;
  switch (task.kind) {
    case 'animal-harvest': {
      const animal = state.animals.find((candidate) => candidate.id === task.animalId);
      if (animal) {
        completed = harvestAnimal(state, animal, worker, rng) > 0;
        caredAnimal = animal;
      }
      break;
    }
    case 'animal-groom': {
      const animal = state.animals.find((candidate) => candidate.id === task.animalId);
      if (animal) {
        completed = true;
        effect = 'groom';
        caredAnimal = animal;
        animal.cleanliness = 100;
        animal.mood = clamp(animal.mood + 10, 0, 100);
        animal.bond = clamp(animal.bond + (hasEquipment(state, worker, 'clover_charm') ? 15 : 10), 0, 500);
        addItem(state, 'fertilizer', 1);
      }
      break;
    }
    case 'animal-feed': {
      const animal = state.animals.find((candidate) => candidate.id === task.animalId);
      if (animal) {
        animal.hunger = clamp(animal.hunger + 30, 0, 100);
        completed = true;
        effect = 'feed';
        caredAnimal = animal;
      }
      break;
    }
    case 'animal-calm': {
      const animal = state.animals.find((candidate) => candidate.id === task.animalId);
      if (animal) {
        animal.scaredUntil = 0;
        animal.mood = clamp(animal.mood + 15, 0, 100);
        completed = true;
        effect = 'calm';
        caredAnimal = animal;
      }
      break;
    }
    case 'manure': {
      const index = island.manureDrops.findIndex((drop) => drop.id === task.dropId);
      if (index >= 0) {
        const [drop] = writable(island, 'manureDrops').splice(index, 1);
        addItem(state, 'fertilizer', manureAmount(drop));
        completed = true;
      }
      break;
    }
    case 'orchard-harvest': {
      const plot = task.plotKey && island.orchardPlots[task.plotKey]?.readyFruits > 0 ? writablePlot(island, task.plotKey) : undefined;
      if (plot) completed = harvestOrchard(state, plot, worker, rng, island) > 0;
      break;
    }
    case 'orchard-water': {
      const plot = task.plotKey ? writablePlot(island, task.plotKey) : undefined;
      if (plot) {
        const equipment = workerEquipment(state, worker);
        const spiritCan = hasEquipment(state, worker, 'spirit_can');
        const copperCan = hasEquipment(state, worker, 'copper_can');
        const efficiency = equipment.reduce((total, item) => total + (item.efficiency ?? 0), 0);
        plot.wateredUntil = actionAt + 60_000 * (copperCan ? 1.5 : 1 + Math.max(0, efficiency));
        plot.waterBoost = spiritCan ? 0.75 : 0.5;
        completed = true;
        effect = 'water';
      }
      break;
    }
    case 'orchard-fertilize': {
      const plot = task.plotKey && island.orchardPlots[task.plotKey]?.fertilized === false && (state.inventory.fertilizer ?? 0) > 0 ? writablePlot(island, task.plotKey) : undefined;
      if (plot && !plot.fertilized && (state.inventory.fertilizer ?? 0) > 0) {
        state.inventory.fertilizer -= 1;
        plot.fertilized = true;
        completed = true;
        effect = 'fertilize';
      }
      break;
    }
  }
  if (!completed) return;
  setWorkerEffect(worker, effect, actionAt);
  if (caredAnimal) {
    setAnimalEffect(caredAnimal, effect === 'groom' ? 'bubbles' : effect === 'harvest' ? 'harvest' : 'heart', actionAt);
  }
  const hatBonus = hasEquipment(state, worker, 'captain_hat') ? 1.3 : 1;
  awardWorkerExp(worker, hatBonus);
  syncWorkerLimits(state, worker);
  const staminaCost = 3 + Math.floor(randomValue(rng) * 4);
  worker.stamina = Math.max(0, worker.stamina - staminaCost * (hasEquipment(state, worker, 'straw_hat') ? 0.8 : 1));
}

function moveWorker(worker: WorkerState, targetX: number, targetZ: number, seconds: number, speed: number, island: IslandState) {
  const directDistance = Math.hypot(targetX - worker.x, targetZ - worker.z);
  if (directDistance <= .2) return { arrived: true, used: 0 };
  // Older saves may place staff beyond the former island edge; let them walk home.
  if (worker.x < .25 || worker.z < .25 || worker.x > island.gridSize - .25 || worker.z > island.gridSize - .25) {
    const used = Math.min(seconds, directDistance / speed);
    const travel = Math.min(directDistance, used * speed);
    worker.x += (targetX - worker.x) / directDistance * travel;
    worker.z += (targetZ - worker.z) / directDistance * travel;
    return { arrived: travel >= directDistance - .0001, used };
  }
  const route = groundRoute(island, [worker.x, worker.z], [targetX, targetZ], { passGates: true });
  if (!route.length) return { arrived: false, used: seconds };
  let remaining = seconds;
  for (const [x, z] of route) {
    const dx = x - worker.x, dz = z - worker.z;
    const distance = Math.hypot(dx, dz);
    if (distance <= 0.0001) continue;
    if (route.length === 1 && distance <= .2) return { arrived: true, used: seconds - remaining };
    const used = Math.min(remaining, distance / speed);
    const travel = Math.min(distance, used * speed);
    worker.x += dx / distance * travel; worker.z += dz / distance * travel;
    remaining -= used;
    if (travel < distance - .0001) return { arrived: false, used: seconds - remaining };
  }
  return { arrived: true, used: seconds - remaining };
}

function rallyGuard(worker: WorkerState, island: IslandState, at: number) {
  worker.targetX = island.gridSize / 2;
  worker.targetZ = 0.5;
  worker.state = Math.hypot(worker.x - worker.targetX, worker.z - worker.targetZ) <= 0.2 ? 'idle' : 'moving';
  setWorkerEffect(worker, 'rally', at);
}

function updateWorkers(state: GameState, dt: number, at: number, rng: () => number) {
  for (const worker of state.workers) {
    if (worker.role === 'guard' && state.pirateRaid.phase === 'raiding' && worker.islandId === state.pirateRaid.targetIslandId) continue;
    if (worker.hp === undefined) worker.hp = getWorkerMaxHp(worker);
    if (worker.maxHp === undefined) worker.maxHp = getWorkerMaxHp(worker);
    let remaining = dt;
    let operations = 0;
    while (remaining > 0.0001 && operations < 128) {
      operations += 1;
      const island = state.islands[worker.islandId];
      const moveSpeed = workerMoveSpeed(state, worker, at);
      if (worker.stamina < 15 || (worker.hp ?? 1) <= 0) {
        const restX = island.gridSize / 2;
        const restZ = island.gridSize - 1;
        worker.targetX = restX;
        worker.targetZ = restZ;
        const movement = moveWorker(worker, restX, restZ, remaining, moveSpeed, island);
        worker.state = 'resting';
        setWorkerEffect(worker, 'rest', at);
        remaining -= movement.used;
        if (!movement.arrived) break;
        worker.stamina = Math.min(worker.maxStamina, worker.stamina + remaining * 5);
        worker.hp = Math.min(worker.maxHp, (worker.hp ?? 0) + remaining * 2);
        break;
      }

      if (worker.role === 'guard' && state.pirateRaid.phase === 'warning') {
        rallyGuard(worker, island, at);
        const movement = moveWorker(worker, island.gridSize / 2, 0.5, remaining, moveSpeed, island);
        worker.state = movement.arrived ? 'idle' : 'moving';
        break;
      }

      const task = chooseTask(state, worker, at);
      if (!task) {
        if (worker.role === 'guard') {
          const corner = Math.floor(at / 8000) % 4;
          const size = island.gridSize - 1;
          const targets = [[1, 1], [size, 1], [size, size], [1, size]];
          const [x, z] = targets[corner];
          worker.targetX = x;
          worker.targetZ = z;
          const movement = moveWorker(worker, x, z, remaining, moveSpeed, island);
          worker.state = movement.arrived ? 'idle' : 'moving';
          const nearCell = (key: string) => {
            const [cellX, cellZ] = key.split(',').map(Number);
            return Math.hypot(worker.x - cellX - 0.5, worker.z - cellZ - 0.5) <= 2;
          };
          const peaceful = state.pirateRaid.phase !== 'warning' && state.pirateRaid.phase !== 'raiding';
          if (peaceful && (Object.entries(island.structures).some(([key, structure]) => structure.type === 'fence' && nearCell(key))
            || Object.keys(island.orchardPlots).some(nearCell)) && (worker.actionEffectUntil ?? 0) <= at) {
            setWorkerEffect(worker, 'safe', at);
          }
          break;
        }
        worker.state = 'idle';
        worker.targetX = undefined;
        worker.targetZ = undefined;
        worker.actionTimer = 0;
        break;
      }
      if (worker.targetX !== task.x || worker.targetZ !== task.z) worker.actionTimer = 0;
      worker.targetX = task.x;
      worker.targetZ = task.z;
      const movement = moveWorker(worker, task.x, task.z, remaining, moveSpeed, island);
      if (!movement.arrived) {
        worker.state = 'moving';
        worker.actionTimer = 0;
        remaining -= movement.used;
        break;
      }
      remaining -= movement.used;
      const vigor = (worker.vigorUntil ?? 0) > at ? 1.3 : 1;
      const actionDuration = Math.max(0.5, 4 / (workerStat(state, worker, 'efficiency') * vigor));
      const progress = worker.actionTimer ?? 0;
      const needed = Math.max(0, actionDuration - progress);
      if (remaining < needed) {
        worker.state = 'working';
        worker.actionTimer = progress + remaining;
        remaining = 0;
        break;
      }
      const actionAt = at - remaining * 1000 + needed * 1000;
      worker.state = 'working';
      worker.actionTimer = 0;
      completeWorkerTask(state, worker, task, actionAt, rng);
      remaining -= needed;
    }
    if (worker.role === 'guard' && worker.state === 'fighting' && state.pirateRaid.phase !== 'raiding') worker.state = 'idle';
  }
}

function autoHarvestBarns(state: GameState, dt: number, rng: () => number) {
  // Seed existing barns once from saves that used one shared clock.
  const legacyTimer = state.barnTimer ?? 0;
  state.barnTimer = 0;
  for (const island of Object.values(state.islands)) {
    const level = buildingLevel(island, 'barn_shed');
    if (!level) {
      if (island.barnTimer) island.barnTimer = 0;
      continue;
    }
    const period = level === 3 ? 5.6 : 8;
    const timer = (island.barnTimer ?? legacyTimer) + dt;
    const cycles = Math.floor((timer + EPSILON) / period);
    island.barnTimer = Math.max(0, timer - cycles * period);
    if (!cycles) continue;
    for (const animal of state.animals) {
      if (animal.islandId !== island.id) continue;
      while (animal.readyProduceCount > 0) harvestAnimal(state, animal, null, rng);
    }
    if (level < 2) continue;
    for (const [key, plot] of Object.entries(island.orchardPlots)) {
      if (plot.readyFruits > 0) harvestOrchard(state, writablePlot(island, key), null, rng, island);
    }
  }
}

function modeForState(state: GameState, at: number): PirateDifficultyMode {
  return state.playMode === 'online' ? stageForAge(state.survival.islandFoundedAt, at) : state.offlinePirateMode;
}

function raidDifficulty(state: GameState, mode: PirateDifficultyMode, islandId: IslandId) {
  const modeFloor = mode === 'danger' ? 3 : mode === 'normal' ? 2 : 1;
  return clamp(Math.max(modeFloor, state.islands[islandId].tier, Math.ceil(state.level / 2)), 1, 4);
}

function beginRaid(state: GameState, mode: PirateDifficultyMode, startAt: number) {
  const islandId = state.activeIslandId;
  const difficultyTier = raidDifficulty(state, mode, islandId);
  const count = mode === 'danger' ? 5 : mode === 'normal' ? 3 : 2;
  const bossRequired = mode === 'danger' || difficultyTier >= 3;
  const pirates: PirateUnit[] = Array.from({ length: count }, (_, index) => {
    const boss = bossRequired && index === count - 1;
    const hp = boss ? 300 + (difficultyTier - 1) * 15 : 90 + (difficultyTier - 1) * 10;
    return {
      id: 'raid-' + Math.floor(startAt) + '-pirate-' + index,
      kind: boss ? 'boss' : 'raider',
      islandId,
      x: state.islands[islandId].gridSize / 2,
      z: -1,
      hp,
      maxHp: hp,
      attack: boss ? 20 : 10,
      targetType: 'hearth',
      stolenValue: 0,
      stunUntil: 0,
    };
  });
  const warningEndsAt = startAt + RAID_WARNING_MS;
  state.pirateRaid = {
    ...state.pirateRaid,
    phase: 'warning',
    effectiveMode: mode,
    targetIslandId: islandId,
    warningEndsAt,
    raidEndsAt: warningEndsAt + RAID_DURATION_MS,
    shipProgress: 0,
    pirates,
    difficultyTier,
    combatTimer: 0,
    towerTimer: 0,
    towerTimers: {},
    lastAttackAt: warningEndsAt,
    lastRaidReport: undefined,
  };
  for (const worker of state.workers) {
    if (worker.role === 'guard' && worker.stamina >= 15 && (worker.hp ?? getWorkerMaxHp(worker)) > 0) {
      rallyGuard(worker, state.islands[worker.islandId], startAt);
    }
  }
}

function guardAttackPower(state: GameState, worker: WorkerState, rng: () => number) {
  let damage = Math.round(workerStat(state, worker, 'attack'));
  if (hasEquipment(state, worker, 'iron_sword') && randomValue(rng) < 0.1) damage *= 2;
  return damage;
}

function alivePirates(state: GameState) {
  return state.pirateRaid.pirates.filter((pirate) => pirate.hp > 0);
}

function nearestPirate(pirates: PirateUnit[], x: number, z: number) {
  return pirates.filter((pirate) => pirate.hp > 0).sort((left, right) => Math.hypot(left.x - x, left.z - z) - Math.hypot(right.x - x, right.z - z))[0];
}

function nearestTauntingGuard(state: GameState, pirate: PirateUnit) {
  return state.workers.filter((guard) => {
    if (guard.role !== 'guard' || guard.islandId !== pirate.islandId || (guard.hp ?? getWorkerMaxHp(guard)) <= 0) return false;
    const range = GUARD_TAUNT_RANGE * (hasEquipment(state, guard, 'oak_shield') ? 2 : 1);
    return Math.hypot(guard.x - pirate.x, guard.z - pirate.z) <= range;
  }).sort((left, right) => Math.hypot(left.x - pirate.x, left.z - pirate.z) - Math.hypot(right.x - pirate.x, right.z - pirate.z))[0];
}

function fireTower(pirates: PirateUnit[], x: number, z: number, level: 1 | 2 | 3, at: number) {
  const { damage, range, stunMs } = TOWER_STATS[level];
  // Filter the square firing area first, so a closer pirate just outside cannot mask a corner target.
  const inRange = pirates.filter(p => Math.abs(p.x - x) <= range && Math.abs(p.z - z) <= range);
  const target = nearestPirate(inRange, x, z);
  if (!target) return;
  damagePirate(target, damage, at);
  target.stunUntil = Math.max(target.stunUntil, at + stunMs);
  if (level === 3) {
    for (const pirate of pirates) {
      if (pirate !== target && pirate.hp > 0 && Math.hypot(pirate.x - target.x, pirate.z - target.z) <= 1.2 + EPSILON) {
        damagePirate(pirate, damage / 2, at);
      }
    }
  }
}

function resolveRaidCombat(state: GameState, activeSeconds: number, activeStartAt: number, rng: () => number) {
  const raid = state.pirateRaid;
  const islandId = raid.targetIslandId;
  if (!islandId || activeSeconds <= 0) return;
  const island = state.islands[islandId];
  let guardTimer = Math.max(0, (raid.combatTimer ?? 0) % 1);
  let pirateTimer = Math.max(0, (raid.combatTimer ?? 0) % 2);
  const towers = Object.entries(island.structures).filter(([, structure]) => structure.type === 'watchtower').map(([key, structure]) => {
    const [x, z] = key.split(',').map(Number);
    const level = structure.level ?? 1;
    const { interval } = TOWER_STATS[level];
    const savedTimer = raid.towerTimers?.[key] ?? raid.towerTimer ?? 0;
    const timer = Number.isFinite(savedTimer) ? clamp(savedTimer, 0, interval) : 0;
    return { key, x: x + 0.5, z: z + 0.5, level, interval, timer };
  });
  let elapsed = 0;

  while (elapsed + EPSILON < activeSeconds && alivePirates(state).length > 0) {
    // End a movement step on the actual shot, including after a partial frame.
    let step = Math.min(0.2, activeSeconds - elapsed, 1 - guardTimer);
    for (const tower of towers) step = Math.min(step, tower.interval - tower.timer);
    elapsed += step;
    const eventAt = activeStartAt + elapsed * 1000;
    for (const pirate of alivePirates(state)) {
      const movingSeconds = pirate.stunUntil > 0 ? Math.min(step, (eventAt - pirate.stunUntil) / 1000) : step;
      if (movingSeconds <= 0) continue;
      const center = island.gridSize / 2;
      const guard = nearestTauntingGuard(state, pirate);
      pirate.targetType = guard ? 'guard' : 'hearth';
      const goal: [number, number] = [guard?.x ?? center, guard?.z ?? center];
      const inside = pirate.x >= .25 && pirate.z >= .25 && pirate.x <= island.gridSize - .25 && pirate.z <= island.gridSize - .25;
      const waypoint = inside ? groundRoute(island, [pirate.x, pirate.z], goal)[0] : goal;
      if (!waypoint) continue;
      const dx = waypoint[0] - pirate.x;
      const dz = waypoint[1] - pirate.z;
      const distance = Math.hypot(dx, dz);
      const finalApproach = waypoint[0] === goal[0] && waypoint[1] === goal[1];
      const travel = Math.min(Math.max(0, distance - (guard && finalApproach ? MELEE_RANGE : 0)), movingSeconds * 0.8);
      if (distance > 0) {
        pirate.x += (dx / distance) * travel;
        pirate.z += (dz / distance) * travel;
      }
    }

    guardTimer += step;
    pirateTimer += step;
    while (guardTimer + EPSILON >= 1) {
      guardTimer = Math.max(0, guardTimer - 1);
      const pirates = alivePirates(state);
      if (pirates.length === 0) break;
      for (const guard of state.workers) {
        if (guard.role !== 'guard' || guard.islandId !== islandId || guard.stamina <= 0 || (guard.hp ?? getWorkerMaxHp(guard)) <= 0) continue;
        guard.hp ??= getWorkerMaxHp(guard);
        guard.maxHp ??= getWorkerMaxHp(guard);
        const target = nearestPirate(pirates, guard.x, guard.z);
        if (!target) break;
        guard.targetX = target.x;
        guard.targetZ = target.z;
        moveWorker(guard, target.x, target.z, 1, workerMoveSpeed(state, guard, eventAt), island);
        if (Math.hypot(guard.x - target.x, guard.z - target.z) > MELEE_RANGE) {
          guard.state = 'moving';
          continue;
        }
        damagePirate(target, guardAttackPower(state, guard, rng), eventAt);
        guard.state = 'fighting';
        guard.stamina = Math.max(0, guard.stamina - randomInt(rng, 3, 6));
      }
    }
    for (const tower of towers) {
      tower.timer += step;
      if (tower.timer + EPSILON < tower.interval) continue;
      tower.timer = Math.max(0, tower.timer - tower.interval);
      fireTower(raid.pirates, tower.x, tower.z, tower.level, eventAt);
    }
    while (pirateTimer + EPSILON >= 2) {
      pirateTimer = Math.max(0, pirateTimer - 2);
      if (raid.effectiveMode === 'cozy') continue;
      for (const pirate of alivePirates(state)) {
        if (pirate.stunUntil > eventAt) continue;
        const guard = nearestTauntingGuard(state, pirate);
        if (!guard || Math.hypot(guard.x - pirate.x, guard.z - pirate.z) > MELEE_RANGE) continue;
        const defense = workerStat(state, guard, 'defense');
        guard.hp = Math.max(0, (guard.hp ?? getWorkerMaxHp(guard)) - Math.max(1, pirate.attack - Math.floor(defense * 0.2)));
        if (guard.hp <= 0) guard.state = 'resting';
      }
      raid.lastAttackAt = eventAt;
    }
  }
  // A hit at 0.9999999999999999s already counted. Resume the next tick at its new period.
  const total = (raid.combatTimer ?? 0) + activeSeconds;
  raid.combatTimer = Math.abs(total - Math.round(total)) <= EPSILON ? Math.round(total) : total;
  raid.towerTimer = 0;
  raid.towerTimers = Object.fromEntries(towers.map(tower => [tower.key, tower.timer]));
  raid.lastAttackAt = raid.lastAttackAt ?? activeStartAt;
}

function cooldownAt(mode: PirateDifficultyMode, at: number, rng: () => number) {
  const config = PIRATE_MODE_CONFIG[mode];
  return at + randomInt(rng, config.cooldownMin, config.cooldownMax) * 1000;
}

function candidateDamageTargets(island: IslandState) {
  const candidates: Array<{ key: string; kind: 'structure' | 'orchard' }> = [];
  for (const [key, structure] of Object.entries(island.structures)) {
    if (structure.type === 'ruin_damaged' || structure.type === 'tree_stump_damaged') continue;
    candidates.push({ key, kind: 'structure' });
  }
  for (const key of Object.keys(island.orchardPlots)) candidates.push({ key, kind: 'orchard' });
  return candidates;
}

function damageTargets(state: GameState, islandId: IslandId, requested: number, at: number, rng: () => number) {
  const island = state.islands[islandId];
  let destroyed = 0;
  let smithyDestroyed = false;
  for (let index = 0; index < requested; index += 1) {
    const candidates = candidateDamageTargets(island);
    if (candidates.length === 0) break;
    const selected = candidates[Math.floor(randomValue(rng) * candidates.length)];
    writable(island, 'structures');
    writable(island, 'damagedCells');
    if (selected.kind === 'orchard') {
      writable(island, 'orchardPlots');
      const orchard = { ...island.orchardPlots[selected.key] };
      delete island.orchardPlots[selected.key];
      island.structures[selected.key] = { type: 'tree_stump_damaged', placedAt: at, originalType: 'tree_stump_damaged' };
      island.damagedCells[selected.key] = { originalType: 'tree_stump_damaged', damagedAt: at, orchard };
    } else {
      const structure = island.structures[selected.key];
      if (!structure) continue;
      const originalType = structure.type;
      if (originalType === 'smithy') smithyDestroyed = true;
      if (originalType === 'barn_shed') island.barnTimer = 0;
      const stump = originalType === 'tree_oak' || originalType === 'tree_palm';
      island.structures[selected.key] = { type: stump ? 'tree_stump_damaged' : 'ruin_damaged', placedAt: at, originalType };
      island.damagedCells[selected.key] = { originalType, originalLevel: structure.level ?? 1, damagedAt: at };
    }
    destroyed += 1;
  }
  if (destroyed) {
    if (smithyDestroyed) {
      for (const worker of state.workers) if (worker.islandId === islandId) syncWorkerLimits(state, worker);
    }
    const enclosed = getEnclosedCells({ gridSize: island.gridSize, structures: island.structures });
    if (enclosed.length !== island.enclosedCells.length || enclosed.some((cell, index) => cell !== island.enclosedCells[index])) island.enclosedCells = enclosed;
    for (const animal of state.animals.filter(a=>a.islandId===islandId)) animal.inEnclosure=island.enclosedCells.includes(keyOf(Math.floor(animal.x),Math.floor(animal.z)));
  }
  return destroyed;
}

function memorialId(prefix: string, id: string, at: number) {
  return prefix + '-' + id + '-' + Math.floor(at);
}

function killRaidAnimals(state: GameState, islandId: IslandId, count: number, at: number, rng: () => number) {
  const guards = state.workers.filter((worker) => worker.role === 'guard' && worker.islandId === islandId && (worker.hp ?? getWorkerMaxHp(worker)) > 0);
  const animals = state.animals.filter((animal) => animal.islandId === islandId);
  const unprotected = animals.filter((animal) => !guards.some((guard) => Math.hypot(guard.x - animal.x, guard.z - animal.z) <= 2));
  const candidates = unprotected.length > 0 ? [...unprotected] : [...animals];
  const killed = Math.min(count, candidates.length);
  for (let index = 0; index < killed; index += 1) {
    const chosenIndex = Math.floor(randomValue(rng) * candidates.length);
    const [animal] = candidates.splice(chosenIndex, 1);
    if (!animal) continue;
    state.animals = state.animals.filter((candidate) => candidate.id !== animal.id);
    writable(state.islands[islandId], 'memorials').push({
      id: memorialId('animal-memorial', animal.id, at),
      x: animal.x,
      z: animal.z,
      createdAt: at,
      name: SPECIES_CONFIG[animal.species].name + '纪念木牌',
    });
  }
  return killed;
}

function returnWorkerEquipment(state: GameState, worker: WorkerState) {
  const equipmentIds = new Set(Object.values(worker.equipment).filter((uid): uid is string => Boolean(uid)));
  state.equipmentBag = state.equipmentBag.map((item) => equipmentIds.has(item.uid) || item.equippedByWorkerId === worker.id ? { ...item, equippedByWorkerId: null } : item);
}

function settleDownedGuards(state: GameState, islandId: IslandId, mode: PirateDifficultyMode, at: number, rng: () => number) {
  let killed = 0;
  const survivors: WorkerState[] = [];
  for (const worker of state.workers) {
    const downed = worker.role === 'guard' && worker.islandId === islandId && (worker.hp ?? getWorkerMaxHp(worker)) <= 0;
    if (!downed) {
      survivors.push(worker);
      continue;
    }
    const dies = mode === 'danger' || (mode === 'normal' && randomValue(rng) < 0.3);
    if (dies) {
      returnWorkerEquipment(state, worker);
      writable(state.islands[islandId], 'memorials').push({ id: memorialId('guard-memorial', worker.id, at), x: worker.x, z: worker.z, createdAt: at, name: worker.name + '纪念木牌' });
      killed += 1;
    } else {
      worker.hp = 1;
      worker.stamina = 0;
      worker.state = 'resting';
      survivors.push(worker);
    }
  }
  state.workers = survivors;
  return killed;
}

function inventoryValue(state: GameState) {
  let value = 0;
  for (const [item, count] of Object.entries(state.inventory)) {
    if (count <= 0 || item === 'fertilizer') continue;
    const animal = Object.values(SPECIES_CONFIG).find((config) => config.produce === item || config.goldenProduce === item);
    const fruit = Object.values(ORCHARD_CONFIG).find((config) => config.fruit === item || 'golden_' + config.fruit === item);
    const price = animal ? animal.producePrice * (item.startsWith('golden_') ? 2 : 1) : fruit?.salePrice ? fruit.salePrice * (item.startsWith('golden_') ? 2 : 1) : 0;
    value += count * price;
  }
  for (const [item, count] of Object.entries(state.barnInventory)) {
    if (count <= 0 || item === 'fertilizer') continue;
    const animal = Object.values(SPECIES_CONFIG).find((config) => config.produce === item || config.goldenProduce === item);
    const fruit = Object.values(ORCHARD_CONFIG).find((config) => config.fruit === item || 'golden_' + config.fruit === item);
    const price = animal ? animal.producePrice * (item.startsWith('golden_') ? 2 : 1) : fruit?.salePrice ? fruit.salePrice * (item.startsWith('golden_') ? 2 : 1) : 0;
    value += count * price;
  }
  value += state.equipmentBag.length * 100;
  return value;
}

function shouldIslandFall(state: GameState, mode: PirateDifficultyMode) {
  if (mode === 'cozy') return false;
  if (state.survival.hearthHp <= 0) return true;
  const hasAnimals = state.animals.length > 0;
  const hasProducingOrchard = Object.values(state.islands).some((island) => Object.values(island.orchardPlots).some((plot) => plot.hasMatured || plot.readyFruits > 0));
  return !hasAnimals && !hasProducingOrchard && state.coins + inventoryValue(state) < 45;
}

function dropEquipment(state: GameState, mode: PirateDifficultyMode, islandId: IslandId, at: number, rng: () => number) {
  const snowBonus = ISLAND_CONFIG[islandId].theme === 'snow' ? 2 : 1;
  const chance = mode === 'danger' ? 1 : Math.min(1, (mode === 'normal' ? 0.25 : 0.1) * snowBonus);
  if (randomValue(rng) >= chance) return false;
  const templates = Object.keys(EQUIPMENT_CONFIG);
  const templateId = templates[Math.floor(randomValue(rng) * templates.length)];
  const config = EQUIPMENT_CONFIG[templateId];
  const baseId = 'raid-loot-' + Math.floor(at);
  let uid = baseId;
  let suffix = 1;
  while (state.equipmentBag.some((item) => item.uid === uid)) {
    uid = baseId + '-' + suffix;
    suffix += 1;
  }
  state.equipmentBag.push({ uid, templateId, slot: config.slot, rarity: config.rarity, equippedByWorkerId: null });
  return true;
}

function settleRaidMutable(state: GameState, outcome: 'victory' | 'defeated', at: number, rng: () => number) {
  const raid = state.pirateRaid;
  const mode = raid.effectiveMode;
  const islandId = raid.targetIslandId ?? state.activeIslandId;
  const difficulty = clamp(raid.difficultyTier || 1, 1, 4);
  const multiplier = PIRATE_MODE_CONFIG[mode].reward;
  let destroyedStructures = 0;
  let killedAnimals = 0;
  let killedWorkers = 0;
  let hearthDamage = 0;
  let coinsDelta = 0;

  if (outcome === 'victory') {
    const hasCutlass = state.workers.some((worker) => worker.role === 'guard' && worker.islandId === islandId && hasEquipment(state, worker, 'pirate_cutlass'));
    coinsDelta = Math.round(150 * difficulty * multiplier * (hasCutlass ? 1.25 : 1));
    state.coins += coinsDelta;
    addPlayerXp(state, Math.round(40 * difficulty * multiplier));
    state.stats.piratesDefeated += 1;
    state.collection ??= { discovered: [], blueprints: [], medals: 0 };
    state.collection.medals += mode === 'danger' ? 2 : 1;
    for (const worker of state.workers) {
      if (worker.role === 'guard' && worker.islandId === islandId && (worker.hp ?? getWorkerMaxHp(worker)) > 0) {
        awardWorkerExp(worker, hasEquipment(state, worker, 'captain_hat') ? 1.3 : 1);
        syncWorkerLimits(state, worker);
      }
    }
    for (const animal of state.animals) {
      if (animal.islandId === islandId) animal.bond = clamp(animal.bond + 15, 0, 500);
    }
    dropEquipment(state, mode, islandId, at, rng);
  } else {
    const lossRate = mode === 'cozy' ? 0.12 : 0.1;
    const lossCap = (mode === 'cozy' ? 400 : 800) * difficulty;
    const defended = state.workers.some(worker=>worker.role==='guard' && worker.islandId===islandId && (worker.hp??1)>0);
    const cashLoss = Math.min(state.coins, lossCap, Math.ceil(state.coins * lossRate * (defended ? .8 : 1)));
    coinsDelta = -cashLoss;
    state.coins -= cashLoss;
    const stock = Object.keys(state.inventory).filter((item) => item !== 'fertilizer' && state.inventory[item] > 0);
    if (stock.length > 0) {
      const item = stock[Math.floor(randomValue(rng) * stock.length)];
      const lost = Math.max(1, Math.floor(state.inventory[item] * 0.05));
      Object.assign(state, debitStock(state, { ...state.inventory, [item]: Math.max(0, state.inventory[item] - lost) }));
    }

    if (mode === 'cozy') {
      for (const animal of state.animals) {
        if (animal.islandId === islandId) animal.scaredUntil = Math.max(animal.scaredUntil, at + 20_000);
      }
    } else {
      if (mode === 'danger') destroyedStructures = damageTargets(state, islandId, randomInt(rng, 2, 4), at, rng);
      else if (randomValue(rng) < 0.35) destroyedStructures = damageTargets(state, islandId, randomInt(rng, 1, 2), at, rng);

      if (mode === 'danger') killedAnimals = killRaidAnimals(state, islandId, randomInt(rng, 1, 3), at, rng);
      else if (randomValue(rng) < 0.25) killedAnimals = killRaidAnimals(state, islandId, 1, at, rng);

      const hearthHit = mode === 'danger' || randomValue(rng) < 0.4;
      if (hearthHit && islandId === 'island_meadow') {
        const baseDamage = randomInt(rng, 15, 25);
        const bossHit = raid.pirates.some((pirate) => pirate.kind === 'boss' && pirate.hp > 0);
        hearthDamage = mode === 'danger' && bossHit ? baseDamage * 2 : baseDamage;
        if (state.collection?.unlockedPerks?.includes('hearth_blessing')) hearthDamage = Math.round(hearthDamage * 0.8);
        state.survival.hearthHp = Math.max(0, state.survival.hearthHp - hearthDamage);
      }
      killedWorkers = settleDownedGuards(state, islandId, mode, at, rng);
    }
  }

  const currentSurvivalSeconds = Math.max(state.survival.currentSurvivalSeconds, Math.max(0, Math.floor((at - state.survival.islandFoundedAt) / 1000)));
  const fallen = state.survival.fallen || shouldIslandFall(state, mode);
  state.survival = {
    ...state.survival,
    currentSurvivalSeconds,
    bestSurvivalSeconds: Math.max(state.survival.bestSurvivalSeconds, currentSurvivalSeconds),
    fallen,
  };
  state.pirateRaid = {
    ...raid,
    phase: outcome,
    towerTimer: 0, towerTimers: {},
    pirates: [], shipProgress: 0,
    nextEligibleAt: cooldownAt(mode, at, rng),
    lastRaidReport: { outcome, coinsDelta, destroyedStructures, killedAnimals, killedWorkers, hearthDamage },
  };
  for (const worker of state.workers) {
    if (worker.state === 'fighting') worker.state = worker.stamina < 15 ? 'resting' : 'idle';
  }
}

export function settleRaid(state: GameState, outcome: 'victory' | 'defeated', at: number, rng: () => number = Math.random): GameState {
  if (state.pirateRaid.phase === 'victory' || state.pirateRaid.phase === 'defeated') return state;
  const next = cloneState(state);
  settleRaidMutable(next, outcome, at, rng);
  return finishIslands(next, state);
}

function advanceRaid(state: GameState, dt: number, startAt: number, at: number, rng: () => number, offline: boolean) {
  const raid = state.pirateRaid;
  if (offline) {
    if (raid.phase === 'warning' || raid.phase === 'raiding') {
      raid.warningEndsAt += dt * 1000;
      raid.raidEndsAt += dt * 1000;
      if (raid.lastAttackAt) raid.lastAttackAt += dt * 1000;
    }
    return;
  }

  if (raid.phase === 'victory' || raid.phase === 'defeated') {
    raid.pirates = []; raid.shipProgress = 0;
    if (at < raid.nextEligibleAt || state.survival.fallen) return;
    state.pirateRaid = { ...raid, phase: 'peace', pirates: [], shipProgress: 0 };
  }

  const mode = modeForState(state, at);
  if (state.pirateRaid.phase === 'peace') {
    const onlineProtected = state.playMode === 'online' && at - state.survival.islandFoundedAt < 7 * DAY_MS;
    if (state.level < 2 || onlineProtected || at < state.pirateRaid.nextEligibleAt || state.survival.fallen) {
      state.pirateRaid.effectiveMode = mode;
      return;
    }
    const raidStart = Math.max(startAt, state.pirateRaid.nextEligibleAt);
    beginRaid(state, mode, raidStart);
  }

  const current = state.pirateRaid;
  if (current.phase === 'warning') {
    const warningStart = current.warningEndsAt - RAID_WARNING_MS;
    current.shipProgress = clamp((at - warningStart) / RAID_WARNING_MS, 0, 1);
    if (at < current.warningEndsAt) return;
    current.phase = 'raiding';
    current.towerTimers = {};
    current.towerTimer = 0;
  }
  if (current.phase !== 'raiding') return;
  current.pirates = current.pirates.filter(pirate => pirate.hp > 0 || (pirate.deadAt !== undefined && at - pirate.deadAt < PIRATE_CLEANUP_MS));
  if (current.pirates.length === 0 || current.pirates.every((pirate) => pirate.hp <= 0)) {
    settleRaidMutable(state, 'victory', at, rng);
    return;
  }

  const combatStartAt = Math.max(startAt, current.warningEndsAt);
  const combatEndAt = Math.min(at, current.raidEndsAt);
  const activeSeconds = Math.max(0, combatEndAt - combatStartAt) / 1000;
  resolveRaidCombat(state, activeSeconds, combatStartAt, rng);
  current.pirates = current.pirates.filter(pirate => pirate.hp > 0 || (pirate.deadAt !== undefined && at - pirate.deadAt < PIRATE_CLEANUP_MS));
  if (current.pirates.every((pirate) => pirate.hp <= 0)) {
    settleRaidMutable(state, 'victory', combatEndAt, rng);
  } else if (at >= current.raidEndsAt) {
    settleRaidMutable(state, 'defeated', current.raidEndsAt, rng);
  }
}

export function simulateGame(state: GameState, dt: number, at: number, rng: () => number = Math.random, offline = false): GameState {
  const elapsed = Number.isFinite(dt) ? Math.max(0, dt) : 0;
  const nowAt = Number.isFinite(at) ? at : state.lastSavedAt;
  const startAt = nowAt - elapsed * 1000;
  const next = cloneState(state);

  for (const worker of next.workers) syncWorkerLimits(next, worker);
  for (const animal of next.animals) updateAnimal(next, animal, elapsed, startAt, nowAt, rng);
  updateOrchards(next, elapsed, startAt, nowAt, rng);
  autoHarvestBarns(next, elapsed, rng);
  updateWorkers(next, elapsed, nowAt, rng);
  advanceRaid(next, elapsed, startAt, nowAt, rng, offline);
  if (!offline && elapsed > 0) updateAnimalInteractions(next, nowAt, rng);

  const mode = modeForState(next, nowAt);
  const currentSurvivalSeconds = Math.max(0, Math.floor((nowAt - next.survival.islandFoundedAt) / 1000));
  if (!state.survival.fallen) next.survival.currentSurvivalSeconds = Math.max(next.survival.currentSurvivalSeconds, currentSurvivalSeconds);
  next.survival.bestSurvivalSeconds = Math.max(next.survival.bestSurvivalSeconds, next.survival.currentSurvivalSeconds);
  if (!next.survival.fallen && shouldIslandFall(next, mode)) next.survival.fallen = true;
  next.lastSavedAt = nowAt;
  return finishIslands(next, state);
}
