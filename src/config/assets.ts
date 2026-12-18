import type { BuildableType, ProduceType, Species } from '../types/game';

export const ASSETS = {
  textures: { grass: '/assets/textures/tile_grass.png', wood: '/assets/textures/tile_wood_plank.png', snow: '/assets/textures/tile_snow.png' },
  animals: {
    chicken: { babyIdle: '/assets/sprites/animals/chicken_baby_idle.png', babyWalk: '/assets/sprites/animals/chicken_baby_walk.png', adultIdle: '/assets/sprites/animals/chicken_adult_idle.png', adultEat: '/assets/sprites/animals/chicken_adult_eat.png' },
    sheep: { babyIdle: '/assets/sprites/animals/sheep_baby_idle.png', babyWalk: '/assets/sprites/animals/sheep_baby_walk.png', adultIdle: '/assets/sprites/animals/sheep_adult_idle.png', adultEat: '/assets/sprites/animals/sheep_adult_eat.png' },
    cow: { babyIdle: '/assets/sprites/animals/cow_baby_idle.png', babyWalk: '/assets/sprites/animals/cow_baby_walk.png', adultIdle: '/assets/sprites/animals/cow_adult_idle.png', adultEat: '/assets/sprites/animals/cow_adult_eat.png' },
    pig: { babyIdle: '/assets/sprites/animals/pig_baby_idle.png', babyWalk: '/assets/sprites/animals/pig_baby_walk.png', adultIdle: '/assets/sprites/animals/pig_adult_idle.png', adultEat: '/assets/sprites/animals/pig_adult_eat.png' },
    alpaca: { babyIdle: '/assets/sprites/animals/alpaca_baby_idle.png', babyWalk: '/assets/sprites/animals/alpaca_baby_walk.png', adultIdle: '/assets/sprites/animals/alpaca_adult_idle.png', adultEat: '/assets/sprites/animals/alpaca_adult_eat.png' },
    deer: { babyIdle: '/assets/sprites/animals/deer_baby_idle.png', babyWalk: '/assets/sprites/animals/deer_baby_walk.png', adultIdle: '/assets/sprites/animals/deer_adult_idle.png', adultEat: '/assets/sprites/animals/deer_adult_eat.png' },
  } satisfies Record<Species, Record<'babyIdle' | 'babyWalk' | 'adultIdle' | 'adultEat', string>>,
  orchard: {
    apple_tree: '/assets/sprites/orchard/tree_apple_fruiting.png', orange_tree: '/assets/sprites/orchard/tree_orange_fruiting.png', coconut_tree: '/assets/sprites/orchard/tree_coconut_fruiting.png', golden_peach_tree: '/assets/sprites/orchard/tree_peach_fruiting.png',
    sapling: '/assets/sprites/orchard/orchard_sapling.png', growing: '/assets/sprites/orchard/orchard_growing.png', blooming: '/assets/sprites/orchard/orchard_blooming.png',
  },
  props: {
    lighthouse_mini: '/assets/sprites/props/prop_lighthouse_mini.png', golden_gate: '/assets/sprites/props/prop_golden_gate.png',
    ship: '/assets/sprites/props/merchant_ship.png', fence: '/assets/sprites/props/fence_segment.png', trough: '/assets/sprites/props/hay_trough.png', barn: '/assets/sprites/props/barn_shed.png', oak: '/assets/sprites/props/tree_oak.png', palm: '/assets/sprites/props/tree_palm.png', flower: '/assets/sprites/props/bush_flower.png', rock: '/assets/sprites/props/rock_mossy.png', smithy: '/assets/sprites/props/smithy_forge.png', hearth: '/assets/sprites/props/island_hearth.png' },
  pirates: { ship: '/assets/sprites/pirates/pirate_ship.png', raider: '/assets/sprites/pirates/pirate_raider.png', boss: '/assets/sprites/pirates/pirate_boss.png', watchtower: '/assets/sprites/pirates/watchtower.png', ruin: '/assets/sprites/pirates/ruin_damaged.png', stump: '/assets/sprites/pirates/tree_stump_damaged.png', memorial: '/assets/sprites/pirates/memorial_marker.png' },
  workers: { rancher: '/assets/sprites/workers/rancher_idle.png', gardener: '/assets/sprites/workers/gardener_idle.png', guard: '/assets/sprites/workers/guard_idle.png' },
  captain: '/assets/sprites/npcs/merchant_captain.png',
  icons: {
    medal: '/assets/icons/icon_medal.png',
    order_board: '/assets/icons/icon_order_board.png',
    daily_chest: '/assets/icons/icon_daily_chest.png',
    promote_scroll: '/assets/icons/icon_promote_scroll.png',
    golden_feed: '/assets/icons/icon_golden_feed.png',
    hearth_rune: '/assets/icons/icon_hearth_rune.png',
    lighthouse_mini: '/assets/icons/icon_lighthouse_mini.png',
    golden_gate: '/assets/icons/icon_golden_gate.png',
    coin: '/assets/icons/icon_coin.png', map: '/assets/icons/icon_map.png', wool: '/assets/icons/icon_wool.png', milk: '/assets/icons/icon_milk.png', fence: '/assets/icons/icon_fence.png', hay: '/assets/icons/icon_hay.png',
    egg: '/assets/icons/icon_egg.png', truffle: '/assets/icons/icon_truffle.png', alpaca_wool: '/assets/icons/icon_alpaca_wool.png', dewdrop: '/assets/icons/icon_dewdrop.png', apple: '/assets/icons/icon_apple.png', orange: '/assets/icons/icon_orange.png', coconut: '/assets/icons/icon_coconut.png', peach: '/assets/icons/icon_peach.png', fertilizer: '/assets/icons/icon_fertilizer.png', brush: '/assets/icons/icon_brush.png', watercan: '/assets/icons/icon_watercan.png', sword: '/assets/icons/icon_sword.png', shield: '/assets/icons/icon_shield.png', hat: '/assets/icons/icon_hat.png', chest: '/assets/icons/icon_chest.png', crook: '/assets/icons/icon_crook.png', fence_gate: '/assets/icons/icon_fence_gate.png', harbor_chat: '/assets/icons/icon_harbor_chat.png',
    mode_cozy: '/assets/icons/icon_mode_cozy.png', mode_normal: '/assets/icons/icon_mode_normal.png', mode_danger: '/assets/icons/icon_mode_danger.png', hourglass: '/assets/icons/icon_hourglass.png', repair_hammer: '/assets/icons/icon_repair_hammer.png', warning_bell: '/assets/icons/icon_warning_bell.png', fire_damage: '/assets/icons/icon_fire_damage.png', skull_cross: '/assets/icons/icon_skull_cross.png',
  },
} as const;

export const SPRITE_META = {
  chicken: { scale: 1.05, padding: 8, size: 256 }, sheep: { scale: 1.35, padding: 8, size: 256 }, cow: { scale: 1.55, padding: 8, size: 256 }, pig: { scale: 1.35, padding: 8, size: 256 }, alpaca: { scale: 1.55, padding: 8, size: 256 }, deer: { scale: 1.55, padding: 8, size: 256 },
  ship: { scale: 4.2, padding: 12, size: 512 }, pirate: { scale: 2.2, padding: 8, size: 512 }, fence: { scale: 1.15, padding: 8, size: 256 }, trough: { scale: 1.2, padding: 8, size: 256 }, barn: { scale: 2.4, padding: 10, size: 384 }, oak: { scale: 2.4, padding: 10, size: 384 }, palm: { scale: 2.5, padding: 10, size: 384 }, flower: { scale: 1.15, padding: 8, size: 256 }, rock: { scale: 1.15, padding: 8, size: 256 }, smithy: { scale: 2.4, padding: 10, size: 384 }, hearth: { scale: 2.6, padding: 10, size: 384 }, worker: { scale: 1.2, padding: 8, size: 256 }, orchard: { scale: 2.2, padding: 8, size: 384 },
} as const;

export const PRODUCE_ICON: Record<ProduceType, string> = {
  wool: ASSETS.icons.wool, milk: ASSETS.icons.milk, egg: ASSETS.icons.egg, truffle: ASSETS.icons.truffle, alpaca_wool: ASSETS.icons.alpaca_wool, dewdrop: ASSETS.icons.dewdrop,
  apple: ASSETS.icons.apple, orange: ASSETS.icons.orange, coconut: ASSETS.icons.coconut, peach: ASSETS.icons.peach, fertilizer: ASSETS.icons.fertilizer,
  golden_egg: ASSETS.icons.egg, golden_wool: ASSETS.icons.wool, golden_milk: ASSETS.icons.milk, golden_truffle: ASSETS.icons.truffle, golden_alpaca_wool: ASSETS.icons.alpaca_wool, golden_dewdrop: ASSETS.icons.dewdrop, golden_apple: ASSETS.icons.apple, golden_orange: ASSETS.icons.orange, golden_coconut: ASSETS.icons.coconut, golden_peach: ASSETS.icons.peach,
};

export const EQUIPMENT_ICON: Record<string, string> = {
  oak_crook: '/assets/icons/equip_oak_crook.png', golden_shears: '/assets/icons/equip_golden_shears.png',
  copper_can: '/assets/icons/equip_copper_can.png', spirit_can: '/assets/icons/equip_spirit_can.png',
  iron_sword: '/assets/icons/equip_iron_sword.png', pirate_cutlass: '/assets/icons/equip_pirate_cutlass.png',
  straw_hat: '/assets/icons/equip_straw_hat.png', captain_hat: '/assets/icons/equip_captain_hat.png',
  oak_shield: '/assets/icons/equip_oak_shield.png', clover_charm: '/assets/icons/equip_clover_charm.png',
};

export const BUILD_ICON: Record<BuildableType, string> = {
  deco_lighthouse_mini: ASSETS.icons.lighthouse_mini, deco_golden_gate: ASSETS.icons.golden_gate,
  fence_gate: ASSETS.icons.fence_gate, fence: ASSETS.props.fence, hay_trough: ASSETS.props.trough, barn_shed: ASSETS.props.barn, tree_oak: ASSETS.props.oak, tree_palm: ASSETS.props.palm, bush_flower: ASSETS.props.flower, rock_mossy: ASSETS.props.rock, smithy: ASSETS.props.smithy, watchtower: ASSETS.pirates.watchtower, ruin_damaged: ASSETS.pirates.ruin, tree_stump_damaged: ASSETS.pirates.stump };
