import { ASSETS } from './assets';
import type { BuildableType, IslandState, EquipRarity, EquipSlot, FruitType, IslandId, MarketTarget, OrchardTreeType, PirateDifficultyMode, ProduceType, Species, WorkerRarity, WorkerRole } from '../types/game';

export const LEVEL_XP = [0, 120, 380, 900, 1900, 3600, 6200, 10000];
export const SPECIES_CONFIG: Record<Species, {
  name: string; price: number; level: number; growthSeconds: number; produce: ProduceType; goldenProduce: ProduceType;
  babyRate: number; adultRate: number; producePrice: number; harvestXp: number; salePrice: number; babySalePrice: number;
  saleXp: number; maxAnimals: number; favoriteFruit: FruitType; icon: string;
}> = {
  chicken: { name: '走地小鸡', price: 45, level: 1, growthSeconds: 40, produce: 'egg', goldenProduce: 'golden_egg', babyRate: 12, adultRate: 9, producePrice: 14, harvestXp: 3, salePrice: 85, babySalePrice: 25, saleXp: 12, maxAnimals: 14, favoriteFruit: 'apple', icon: '/assets/icons/icon_egg.png' },
  sheep: { name: '绵羊', price: 80, level: 1, growthSeconds: 60, produce: 'wool', goldenProduce: 'golden_wool', babyRate: 18, adultRate: 14, producePrice: 25, harvestXp: 6, salePrice: 150, babySalePrice: 45, saleXp: 25, maxAnimals: 14, favoriteFruit: 'orange', icon: '/assets/icons/icon_wool.png' },
  cow: { name: '奶牛', price: 150, level: 1, growthSeconds: 90, produce: 'milk', goldenProduce: 'golden_milk', babyRate: 26, adultRate: 20, producePrice: 55, harvestXp: 10, salePrice: 280, babySalePrice: 85, saleXp: 40, maxAnimals: 14, favoriteFruit: 'apple', icon: '/assets/icons/icon_milk.png' },
  pig: { name: '松露小猪', price: 260, level: 2, growthSeconds: 100, produce: 'truffle', goldenProduce: 'golden_truffle', babyRate: 34, adultRate: 26, producePrice: 95, harvestXp: 15, salePrice: 460, babySalePrice: 140, saleXp: 65, maxAnimals: 16, favoriteFruit: 'coconut', icon: '/assets/icons/icon_truffle.png' },
  alpaca: { name: '云朵羊驼', price: 480, level: 3, growthSeconds: 120, produce: 'alpaca_wool', goldenProduce: 'golden_alpaca_wool', babyRate: 40, adultRate: 30, producePrice: 170, harvestXp: 22, salePrice: 860, babySalePrice: 260, saleXp: 110, maxAnimals: 18, favoriteFruit: 'peach', icon: '/assets/icons/icon_alpaca_wool.png' },
  deer: { name: '星光梅花鹿', price: 880, level: 4, growthSeconds: 150, produce: 'dewdrop', goldenProduce: 'golden_dewdrop', babyRate: 50, adultRate: 38, producePrice: 310, harvestXp: 32, salePrice: 1550, babySalePrice: 460, saleXp: 180, maxAnimals: 20, favoriteFruit: 'peach', icon: '/assets/icons/icon_dewdrop.png' },
};

export const BUILD_CONFIG: Record<BuildableType, { name: string; price: number; refund: number; xp: number; level: number; icon: string; footprint: number }> = {
  fence: { name: '木栅栏', price: 10, refund: 5, xp: 2, level: 1, icon: '/assets/icons/icon_fence.png', footprint: 1 },
  fence_gate: { name: '木栅栏门', price: 25, refund: 12, xp: 4, level: 1, icon: '/assets/icons/icon_fence_gate.png', footprint: 1 },
  deco_golden_gate: { name: '鎏金荣誉栅栏门', price: 120, refund: 60, xp: 15, level: 1, icon: ASSETS.icons.golden_gate, footprint: 1 },
  deco_lighthouse_mini: { name: '海港迷你灯塔', price: 450, refund: 225, xp: 35, level: 1, icon: ASSETS.icons.lighthouse_mini, footprint: 1 },
  hay_trough: { name: '干草饲料槽', price: 120, refund: 60, xp: 15, level: 2, icon: '/assets/icons/icon_hay.png', footprint: 1 },
  barn_shed: { name: '海岛木谷仓', price: 600, refund: 300, xp: 45, level: 3, icon: '/assets/sprites/props/barn_shed.png', footprint: 1 },
  tree_oak: { name: '草原橡树', price: 40, refund: 20, xp: 5, level: 2, icon: '/assets/sprites/props/tree_oak.png', footprint: 1 },
  tree_palm: { name: '热带椰子树', price: 60, refund: 30, xp: 6, level: 3, icon: '/assets/sprites/props/tree_palm.png', footprint: 1 },
  bush_flower: { name: '繁花灌木', price: 30, refund: 15, xp: 4, level: 2, icon: '/assets/sprites/props/bush_flower.png', footprint: 1 },
  rock_mossy: { name: '苔藓礁石', price: 25, refund: 12, xp: 3, level: 2, icon: '/assets/sprites/props/rock_mossy.png', footprint: 1 },
  smithy: { name: '海岛铁匠工坊', price: 260, refund: 130, xp: 25, level: 2, icon: '/assets/sprites/props/smithy_forge.png', footprint: 1 },
  watchtower: { name: '椰子炮哨塔', price: 350, refund: 175, xp: 30, level: 2, icon: '/assets/sprites/pirates/watchtower.png', footprint: 1 },
  ruin_damaged: { name: '冒烟的废墟', price: 0, refund: 0, xp: 0, level: 1, icon: '/assets/sprites/pirates/ruin_damaged.png', footprint: 1 },
  tree_stump_damaged: { name: '焦黑树桩', price: 0, refund: 0, xp: 0, level: 1, icon: '/assets/sprites/pirates/tree_stump_damaged.png', footprint: 1 },
};

export const ISLAND_CONFIG: Record<IslandId, {
  name: string; price: number; level: number; gridSize: number; center: [number, number, number];
  theme: 'meadow' | 'flower' | 'tropical' | 'snow'; capacity: number; fruitGrowthBonus: Partial<Record<FruitType, number>>;
}> = {
  island_meadow: { name: '青草初始岛', price: 0, level: 1, gridSize: 8, center: [0, 0, 0], theme: 'meadow', capacity: 10, fruitGrowthBonus: { apple: 0.15 } },
  island_flower: { name: '繁花副岛', price: 1200, level: 2, gridSize: 8, center: [-13.5, 0, -3.5], theme: 'flower', capacity: 10, fruitGrowthBonus: { apple: 0.15, orange: 0.25 } },
  island_tropical: { name: '椰风热岛', price: 4500, level: 3, gridSize: 10, center: [5, 0, -15.5], theme: 'tropical', capacity: 14, fruitGrowthBonus: { coconut: 0.3 } },
  island_snow: { name: '雪松冰原岛', price: 12000, level: 5, gridSize: 8, center: [17.5, 0, -5], theme: 'snow', capacity: 14, fruitGrowthBonus: {} },
};

export const ORCHARD_CONFIG: Record<OrchardTreeType, { name: string; fruit: FruitType; harvestXp: number; price: number; level: number; growthSeconds: number; cycleSeconds: number; salePrice: number; icon: string }> = {
  apple_tree: { name: '红苹果树', fruit: 'apple', harvestXp: 4, price: 120, level: 2, growthSeconds: 75, cycleSeconds: 35, salePrice: 24, icon: '/assets/icons/icon_apple.png' },
  orange_tree: { name: '甜香橙树', fruit: 'orange', harvestXp: 6, price: 180, level: 2, growthSeconds: 90, cycleSeconds: 40, salePrice: 36, icon: '/assets/icons/icon_orange.png' },
  coconut_tree: { name: '金椰果树', fruit: 'coconut', harvestXp: 10, price: 320, level: 3, growthSeconds: 120, cycleSeconds: 48, salePrice: 62, icon: '/assets/icons/icon_coconut.png' },
  golden_peach_tree: { name: '黄金桃树', fruit: 'peach', harvestXp: 18, price: 650, level: 4, growthSeconds: 180, cycleSeconds: 65, salePrice: 145, icon: '/assets/icons/icon_peach.png' },
};

export const ISLAND_TIER_REQUIREMENTS = {
  2: { level: 2, coins: 800, items: { wool: 15, milk: 10, egg: 12 }, enclosure: true, workers: 0, pirates: 0, buildings: [] as string[] },
  3: { level: 3, coins: 2800, items: { apple: 18, orange: 12, truffle: 10 }, enclosure: true, workers: 2, pirates: 2, buildings: [] as string[] },
  4: { level: 5, coins: 9000, items: { alpaca_wool: 20, peach: 12, dewdrop: 8 }, goldenItems: 5, enclosure: true, workers: 0, pirates: 6, buildings: ['barn_shed', 'watchtower'] as string[] },
} as const;
export const ISLAND_UNLOCK_REQUIREMENTS: Record<Exclude<IslandId, 'island_meadow'>, { level: number; coins: number; prerequisite?: IslandId; prerequisiteTier: number; items?: Partial<Record<ProduceType, number>>; soldProduce?: number; pirates?: number; goldenItems?: number }> = {
  island_flower: { level: 2, coins: 1200, prerequisite: 'island_meadow', prerequisiteTier: 2, soldProduce: 25 },
  island_tropical: { level: 3, coins: 4500, prerequisite: 'island_flower', prerequisiteTier: 2, items: { apple: 15, orange: 15 }, pirates: 2 },
  island_snow: { level: 5, coins: 12000, prerequisite: 'island_tropical', prerequisiteTier: 3, items: { alpaca_wool: 15, peach: 10 }, goldenItems: 5, pirates: 5 },
};

export const WORKER_RARITY_NAMES: Record<WorkerRarity, string> = { common: '普通', rare: '精良', master: '大师' };
export const WORKER_CONFIG: Record<WorkerRole, { name: string; price: number; level: number; efficiency: number; attack: number; defense: number; stamina: number; asset: string }> = {
  rancher: { name: '牧场牧工', price: 280, level: 2, efficiency: 1, attack: 6, defense: 6, stamina: 100, asset: '/assets/sprites/workers/rancher_idle.png' },
  gardener: { name: '果园园丁', price: 300, level: 2, efficiency: 1, attack: 5, defense: 5, stamina: 100, asset: '/assets/sprites/workers/gardener_idle.png' },
  guard: { name: '护岛卫兵', price: 360, level: 2, efficiency: 1, attack: 16, defense: 14, stamina: 120, asset: '/assets/sprites/workers/guard_idle.png' },
};
export const EQUIPMENT_CONFIG: Record<string, { name: string; slot: EquipSlot; rarity: EquipRarity; role: WorkerRole | 'any'; price: number; materials: Partial<Record<ProduceType, number>>; attack?: number; defense?: number; efficiency?: number; bonus?: string }> = {
  oak_crook: { name: '橡木牧羊杖', slot: 'weapon', rarity: 'common', role: 'rancher', price: 120, materials: { wool: 5 }, efficiency: 0.25 },
  golden_shears: { name: '黄金牧剪', slot: 'weapon', rarity: 'rare', role: 'rancher', price: 550, materials: { golden_wool: 3 }, efficiency: 0.4, bonus: '15% 双倍收获' },
  copper_can: { name: '铜制洒水壶', slot: 'weapon', rarity: 'uncommon', role: 'gardener', price: 220, materials: { apple: 8 }, efficiency: 0.5 },
  spirit_can: { name: '灵露浇花壶', slot: 'weapon', rarity: 'epic', role: 'gardener', price: 900, materials: { peach: 4, dewdrop: 2 }, efficiency: 0.75, bonus: '15% 黄金水果' },
  iron_sword: { name: '精铁长剑', slot: 'weapon', rarity: 'uncommon', role: 'guard', price: 260, materials: { milk: 10 }, attack: 18, bonus: '10% 暴击' },
  pirate_cutlass: { name: '海盗王弯刀', slot: 'weapon', rarity: 'epic', role: 'guard', price: 1200, materials: { golden_truffle: 2 }, attack: 42, bonus: '额外金币 25%' },
  straw_hat: { name: '遮阳草帽', slot: 'hat', rarity: 'common', role: 'any', price: 90, materials: { wool: 4 }, efficiency: 0.1, bonus: '体力消耗 -20%' },
  captain_hat: { name: '航海船长帽', slot: 'hat', rarity: 'rare', role: 'any', price: 600, materials: { dewdrop: 3 }, attack: 0.15, defense: 0.15, bonus: '经验 +30%' },
  oak_shield: { name: '橡木圆盾', slot: 'accessory', rarity: 'uncommon', role: 'guard', price: 200, materials: { egg: 6 }, defense: 16, bonus: '嘲讽范围翻倍' },
  clover_charm: { name: '幸运四叶护符', slot: 'accessory', rarity: 'rare', role: 'any', price: 420, materials: { dewdrop: 5 }, bonus: '亲密 +50%，黄金率 +8%' },
};

export const PIRATE_MODE_CONFIG: Record<PirateDifficultyMode, { label: string; reward: number; cooldownMin: number; cooldownMax: number; icon: string }> = {
  cozy: { label: '治愈', reward: 1, cooldownMin: 360, cooldownMax: 480, icon: '/assets/icons/icon_mode_cozy.png' },
  normal: { label: '普通', reward: 1.35, cooldownMin: 300, cooldownMax: 420, icon: '/assets/icons/icon_mode_normal.png' },
  danger: { label: '危险', reward: 1.8, cooldownMin: 240, cooldownMax: 360, icon: '/assets/icons/icon_mode_danger.png' },
};

export const MARKET_HEADLINES: { target: MarketTarget; headline: string; minLevel: number }[] = [
  { target: 'wool', minLevel: 1, headline: '北方港口急需保暖羊毛，今天羊毛按 1.3 倍高价收！' },
  { target: 'milk', minLevel: 1, headline: '海湾旅店正在备货，今日鲜奶可卖出 1.3 倍价格！' },
  { target: 'egg', minLevel: 1, headline: '海港旅店征集鲜蛋，今日鸡蛋高价收购！' },
  { target: 'truffle', minLevel: 2, headline: '船长晚宴开席，厨房急购黑松露！' },
  { target: 'alpaca_wool', minLevel: 3, headline: '海风裁缝铺赶制礼服，高价收购彩云绒！' },
  { target: 'dewdrop', minLevel: 4, headline: '群岛灯会征集晨露结晶，今日高价收购！' },
  { target: 'apple', minLevel: 2, headline: '远洋船队补给，急需新鲜红苹果！' },
  { target: 'orange', minLevel: 2, headline: '海边果汁摊生意兴隆，高价收购甜香橙！' },
  { target: 'coconut', minLevel: 3, headline: '热岛消暑季，冰椰子供不应求！' },
  { target: 'peach', minLevel: 4, headline: '商会备办节礼，高价收购金桃！' },
  { target: 'adult_sheep', minLevel: 1, headline: '远航船队需要绵羊，成年绵羊今日溢价收购！' },
  { target: 'adult_cow', minLevel: 1, headline: '新牧场招募奶牛，成年奶牛今日溢价收购！' },
  { target: 'adult_pig', minLevel: 2, headline: '松林丰收在即，高价收购成年松露小猪！' },
  { target: 'adult_deer', minLevel: 4, headline: '星光谷迎来新居民，高价收购成年梅花鹿！' },
];

export type CoreBuilding = 'barn_shed' | 'smithy' | 'watchtower';
interface UpgradeStep {
  level: number; coins: number; items: Partial<Record<ProduceType, number>>;
  goldenItems?: number; medals?: number; effect: string;
}
export const BUILDING_UPGRADE_CONFIG: Record<CoreBuilding, Record<2 | 3, UpgradeStep>> = {
  barn_shed: {
    2: { level: 4, coins: 1200, items: { wool: 15, apple: 10 }, effect: '自动采收本岛果园 · 溢价 1.20× → 1.28×' },
    3: { level: 6, coins: 3500, items: { alpaca_wool: 12, peach: 8 }, goldenItems: 3, effect: '周期缩短 30% · 溢价 1.28× → 1.35×，水果也享溢价' },
  },
  smithy: {
    2: { level: 4, coins: 900, items: { milk: 12, truffle: 6 }, effect: '锻造费 −15% · 20% 概率返还 1 份主材料' },
    3: { level: 6, coins: 2800, items: { dewdrop: 6 }, goldenItems: 3, effect: '锻造费 −25% · 本岛雇员攻防、效率与体力上限 +8%' },
  },
  watchtower: {
    2: { level: 4, coins: 1000, items: { coconut: 10, truffle: 5 }, effect: '伤害 22 → 34 · 间隔 1.6 秒 · 射程 3 格 · 眩晕 0.8 秒' },
    3: { level: 6, coins: 2600, items: { peach: 8 }, medals: 1, effect: '伤害 34 → 50 · 间隔 1.4 秒 · 射程 3.5 格 · 眩晕 1 秒 · 1.2 格内溅射 50%' },
  },
};

export function buildingLevel(island: IslandState, type: CoreBuilding) {
  let best: 0 | 1 | 2 | 3 = 0;
  for (const structure of Object.values(island.structures)) {
    if (structure.type === type && (structure.level ?? 1) > best) best = structure.level ?? 1;
  }
  return best;
}
