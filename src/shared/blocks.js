/**
 * Block metadata shared by the parser (main process) and the renderer.
 * Kept free of Node APIs so it can be bundled by Vite.
 */

const AIR_NAMES = new Set(['air', 'cave_air', 'void_air', 'structure_void', 'light']);
const TRANSPARENT_NAMES = new Set([
  'glass', 'glass_pane', 'tinted_glass', 'water', 'lava', 'ice', 'frosted_ice',
  'slime_block', 'honey_block', 'beacon', 'barrier', 'moving_piston',
]);
const WATERLOGGED_TRANSPARENT = new Set([
  'water', 'bubble_column', 'seagrass', 'tall_seagrass', 'kelp', 'kelp_plant',
  'bubble_column', 'coral', 'coral_fan', 'coral_wall_fan', 'tube_coral',
]);
const FOLIAGE = new Set(['leaves', 'vine', 'glow_lichen', 'sculk_vein', 'cave_vines', 'cave_vines_plant']);

export function shortName(name) {
  if (!name) return '';
  const i = name.indexOf(':');
  return i === -1 ? name : name.slice(i + 1);
}

export function isAirBlock(name) {
  return AIR_NAMES.has(shortName(name));
}

/** Blocks that are drawn (everything that is not air / structure marker). */
export function isRenderableBlock(name) {
  return !isAirBlock(name);
}

export function isTransparentBlock(name) {
  const n = shortName(name);
  if (TRANSPARENT_NAMES.has(n)) return true;
  if (n.endsWith('_glass') || n.endsWith('_glass_pane')) return true;
  if (n.startsWith('potted_')) return true;
  return FOLIAGE.has(n);
}

/** Whether a block hides the faces of its neighbours (used for mesh culling). */
export function isOpaqueBlock(name, properties = {}) {
  const n = shortName(name);
  if (isAirBlock(name)) return false;
  if (isTransparentBlock(name)) return false;
  if (n === 'water' || n === 'lava') return false;
  if (properties.waterlogged === 'true') return false;
  if (n.endsWith('_slab') && properties.type === 'top') return false;
  if (n.endsWith('_slab') && properties.type === 'bottom') return false;
  return true;
}

export function isWaterlogged(properties = {}) {
  return properties.waterlogged === 'true' || WATERLOGGED_TRANSPARENT.has(shortName(properties.name ?? ''));
}

/* ------------------------------------------------------------------ */
/* Shape classification                                                */
/* ------------------------------------------------------------------ */

/** Coarse geometry class used by the renderer to pick a box footprint. */
export function blockShape(name, properties = {}) {
  const n = shortName(name);
  if (n.endsWith('_slab')) return properties.type === 'top' ? 'slab_top' : properties.type === 'double' ? 'cube' : 'slab';
  if (n.endsWith('_stairs')) {
    return 'stairs';
  }
  if (n.endsWith('_fence') || n === 'fence') return 'fence';
  if (n.endsWith('_fence_gate')) return 'low';
  if (n.endsWith('_wall')) return 'wall';
  if (n.endsWith('_door')) return 'tall_thin';
  if (n.endsWith('_trapdoor')) return 'slab';
  if (n.endsWith('_pane')) return 'pane';
  if (n.endsWith('_carpet') || n === 'moss_carpet' || n === 'snow') return 'slab';
  if (n.endsWith('_button') || n.endsWith('_pressure_plate')) return 'slab';
  if (n.endsWith('_torch') || n === 'torch' || n === 'soul_torch') return 'plant';
  if (n.endsWith('_sign') || n === 'sign') return 'tall_thin';
  if (n.endsWith('_bed')) return 'slab';
  if (n.endsWith('_candle') || n === 'candle') return 'low';
  if (n === 'cactus') return 'cactus';
  if (n === 'chest' || n === 'trapped_chest' || n === 'ender_chest') return 'low';
  if (n === 'hopper' || n === 'cauldron' || n === 'composter') return 'low';
  if (n === 'anvil' || n === 'chipped_anvil' || n === 'damaged_anvil') return 'low';
  if (n === 'soul_sand' || n === 'honey_block') return 'slab';
  if (n === 'snow_layer' || n === 'snow') return 'slab';
  if (n === 'enchanting_table' || n === 'brewing_stand') return 'low';
  if (n.endsWith('_head') || n.endsWith('_skull') || n === 'head' || n === 'skull') return 'low';
  if (n === 'flower_pot' || n.endsWith('_flower_pot')) return 'plant';
  if (n.endsWith('_sapling') || n === 'sapling') return 'plant';
  if (n.endsWith('_grass') || n.endsWith('_fern') || n === 'grass' || n === 'fern') return 'plant';
  if (n === 'cobweb') return 'plant';
  if (n.endsWith('_rail') || n === 'rail') return 'plant';
  if (n === 'ladder' || n === 'lever' || n === 'tripwire_hook') return 'plant';
  if (n.endsWith('_chain')) return 'fence';
  if (n.endsWith('_bars') || n === 'iron_bars') return 'pane';
  if (n === 'end_rod' || n === 'lightning_rod') return 'fence';
  if (n === 'sea_pickle' || n === 'turtle_egg' || n === 'conduit') return 'low';
  if (n === 'cake' || n === 'farmland' || n === 'dirt_path') return 'slab';
  return 'cube';
}

/** Face occlusion "fullness" per shape: 0..1 multiplier of the cube. */
export const SHAPE_FILL = Object.freeze({
  cube: 1,
  slab: 0.5,
  slab_top: 0.5,
  stairs: 0.75,
  fence: 0.3,
  low: 0.4,
  wall: 0.8,
  tall_thin: 0.25,
  pane: 0.2,
  plant: 0.18,
  cactus: 0.9,
});
