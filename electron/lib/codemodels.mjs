/**
 * Code-defined geometry for blocks whose real shape comes from the game's block
 * entity renderer rather than from a model JSON.
 *
 * Chests, beds, banners, signs, shulker boxes and heads ship an *empty shell*
 * model in the client jar (no elements, only a particle texture). Without this
 * table they would render as a plain cube of that one texture.
 *
 * Textures are taken from the user's own jar (`entity/...`); nothing is bundled.
 * Geometry and UV packing follow vanilla's CubeListBuilder layout.
 */

/** Faces in vanilla's cube UV order. */
const UV_FACES = ['up', 'down', 'east', 'north', 'west', 'south'];

/** Six regions of a box unwrapped on the texture, in pixels. */
function boxRegions([ox, oy], [dx, dy, dz]) {
  const x1 = ox + dz;
  const x2 = ox + dz + dx;
  const x3 = ox + dz + dx + dz;
  const x4 = ox + dz + dx + dz + dx;
  const y1 = oy + dz;
  const y2 = oy + dz + dy;
  return [
    [x2, oy, x2 + dx, oy + dz], // up
    [x1, oy, x2, oy + dz], // down
    [ox, y1, x1, y2], // east (+x)
    [x1, y1, x2, y2], // north (-z)
    [x2, y1, x3, y2], // west (-x)
    [x3, y1, x4, y2], // south (+z)
  ];
}

/**
 * Build one element from six explicit texture regions (pixels).
 * `texPx` is the texture size, so UVs end up in the 0..16 model space.
 */
function paintedElement(from, to, texPx, texture, regions) {
  const [sx, sy] = [16 / texPx[0], 16 / texPx[1]];
  const faces = {};
  UV_FACES.forEach((name, i) => {
    const r = regions[i];
    faces[name] = {
      texture,
      uv: [r[0] * sx, r[1] * sy, r[2] * sx, r[3] * sy],
    };
  });
  return { from, to, faces };
}

/** Vanilla box unwrap: body/lid region derived from the box size. */
function boxElement(from, to, texOff, texPx, texture) {
  const size = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  return paintedElement(from, to, texPx, texture, boxRegions(texOff, size));
}

const DYE_COLORS = [
  'white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray',
  'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black',
];

/* ------------------------------------------------------------------ */
/* Chest                                                               */
/* ------------------------------------------------------------------ */

/**
 * Chest texture.
 *
 * Half sprites leave the **seam face blank** because that face is covered by the
 * other half. Note the crossover: the left half's seam sits on -x, and only the
 * `_right` sprite has that face blank — so left uses `_right`.
 */
function chestTexture(short, half) {
  if (short === 'ender_chest') return 'entity/chest/ender';
  if (short === 'trapped_chest') {
    if (half === 'single') return 'entity/chest/trapped';
    return half === 'left' ? 'entity/chest/trapped_right' : 'entity/chest/trapped_left';
  }
  if (half === 'single') return 'entity/chest/normal';
  return half === 'left' ? 'entity/chest/normal_right' : 'entity/chest/normal_left';
}

/**
 * Chest geometry.
 *
 * A double chest is one 30-wide piece of furniture in vanilla. Each half is
 * 15 wide with the seam flush to the block edge and its lock on the seam side,
 * so two correctly ordered halves join into a single box that spans
 * 0.0625…1.9375 across the two cells. The renderer culls the seam faces.
 */
function chestElements(texture, half) {
  const px = [64, 64];
  const [x0, x1, lockX, lockW] =
    half === 'single'
      ? [1, 15, 7, 2]
      : half === 'left'
        ? [0, 15, 0, 1]
        : [1, 16, 15, 1];
  return [
    boxElement([x0, 0, 1], [x1, 10, 15], [0, 19], px, texture),
    boxElement([x0, 9, 1], [x1, 14, 15], [0, 0], px, texture),
    boxElement([lockX, 7, 14], [lockX + lockW, 11, 15], [0, 0], px, texture),
  ];
}

/* ------------------------------------------------------------------ */
/* Shulker box                                                         */
/* ------------------------------------------------------------------ */

function shulkerElements(texture) {
  const px = [64, 64];
  return [
    boxElement([0, 0, 0], [16, 8, 16], [0, 28], px, texture),
    boxElement([0, 4, 0], [16, 16, 16], [0, 0], px, texture),
  ];
}

/* ------------------------------------------------------------------ */
/* Sign                                                                */
/* ------------------------------------------------------------------ */

function signElements(texture, wall) {
  const px = [64, 32];
  if (wall) return [boxElement([-4, 2, 0], [20, 14, 2], [0, 0], px, texture)];
  return [
    boxElement([-4, 6, 7], [20, 18, 9], [0, 0], px, texture),
    boxElement([7, 0, 7], [9, 14, 9], [0, 14], px, texture),
  ];
}

/* ------------------------------------------------------------------ */
/* Bed                                                                 */
/* ------------------------------------------------------------------ */

function bedElements(texture, head) {
  const px = [64, 64];
  const v = head ? 0 : 22;
  const r = boxRegions([0, v], [16, 16, 6]);
  // Re-map the upright board's faces onto the flattened mattress.
  const mattress = [r[3], r[5], r[2], r[1], r[4], r[0]];
  const out = [paintedElement([0, 3, 0], [16, 9, 16], px, texture, mattress)];
  for (const [x, z] of [
    [0, 0],
    [13, 0],
    [0, 13],
    [13, 13],
  ]) {
    out.push(boxElement([x, 0, z], [x + 3, 3, z + 3], [50, 6], px, texture));
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Head / skull                                                        */
/* ------------------------------------------------------------------ */

const SKULL_TEXTURES = {
  player: ['entity/player/wide/steve', [64, 64]],
  zombie: ['entity/zombie/zombie', [64, 64]],
  skeleton: ['entity/skeleton/skeleton', [64, 32]],
  wither_skeleton: ['entity/skeleton/wither_skeleton', [64, 32]],
  creeper: ['entity/creeper/creeper', [64, 32]],
};

function skullElement(texture, texPx, wall) {
  const y = wall ? 4 : 0;
  return [boxElement([4, y, 4], [12, y + 8, 12], [0, 0], texPx, texture)];
}

/* ------------------------------------------------------------------ */
/* Variants                                                            */
/* ------------------------------------------------------------------ */

/** Attach a 22.5° step rotation, used by the 16-way floor blocks. */
function withYRotation(elements, degrees) {
  return elements.map((e) => ({
    ...e,
    rotation: { origin: [8, 0, 8], axis: 'y', angle: degrees },
  }));
}

function floorRotations(elements) {
  return Array.from({ length: 16 }, (_, n) => ({
    when: { rotation: String(n) },
    rotX: 0,
    rotY: 0,
    elements: withYRotation(elements, 22.5 * n),
  }));
}

/**
 * Geometry for one block name, or null when the block is not a code model.
 * Each variant carries `when` (blockstate properties it matches), `rotX`/`rotY`
 * in 90° steps, and the element list.
 */
export function codeModelVariants(blockName) {
  const short = String(blockName).replace(/^minecraft:/, '');

  // Beds: 16 colours × head/foot × 4 facings.
  const bedColor = short.endsWith('_bed') ? short.slice(0, -4) : null;
  if (bedColor && DYE_COLORS.includes(bedColor)) {
    const texture = `entity/bed/${bedColor}`;
    const out = [];
    for (const head of [false, true]) {
      const part = head ? 'head' : 'foot';
      ['north', 'east', 'south', 'west'].forEach((facing, i) => {
        out.push({
          when: { facing, part },
          rotX: 0,
          rotY: i,
          elements: bedElements(texture, head),
        });
      });
    }
    return out;
  }

  // Shulker boxes: 17 colours, six facings.
  const isShulker = short === 'shulker_box' || short.endsWith('_shulker_box');
  if (isShulker) {
    const color = short === 'shulker_box' ? '' : short.slice(0, -'_shulker_box'.length);
    if (color && !DYE_COLORS.includes(color)) return null;
    const texture = color ? `entity/shulker/shulker_${color}` : 'entity/shulker/shulker';
    const elements = shulkerElements(texture);
    const dirs = [
      ['up', 0, 0],
      ['down', 2, 0],
      ['north', 1, 0],
      ['south', 3, 0],
      ['east', 1, 1],
      ['west', 1, 3],
    ];
    return dirs.map(([facing, rotX, rotY]) => ({
      when: { facing },
      rotX,
      rotY,
      elements,
    }));
  }

  // Signs.
  if (short.endsWith('_wall_sign')) {
    const wood = short.slice(0, -'_wall_sign'.length);
    const texture = `entity/signs/${wood}`;
    return ['north', 'east', 'south', 'west'].map((facing, i) => ({
      when: { facing },
      rotX: 0,
      rotY: i,
      elements: signElements(texture, true),
    }));
  }
  if (short.endsWith('_sign')) {
    const wood = short.slice(0, -'_sign'.length);
    return floorRotations(signElements(`entity/signs/${wood}`, false));
  }

  // Heads / skulls.
  const headKind = short.endsWith('_head')
    ? short.slice(0, -'_head'.length)
    : short.endsWith('_skull')
      ? short.slice(0, -'_skull'.length)
      : null;
  if (headKind && SKULL_TEXTURES[headKind]) {
    const [texture, px] = SKULL_TEXTURES[headKind];
    const out = floorRotations(skullElement(texture, px, false));
    ['north', 'east', 'south', 'west'].forEach((facing, i) => {
      out.push({ when: { facing }, rotX: 0, rotY: i, elements: skullElement(texture, px, true) });
    });
    return out;
  }

  // Chests.
  if (short === 'chest' || short === 'trapped_chest' || short === 'ender_chest') {
    const halves = short === 'ender_chest' ? ['single'] : ['single', 'left', 'right'];
    const out = [];
    ['north', 'east', 'south', 'west'].forEach((facing, i) => {
      for (const half of halves) {
        out.push({
          when: short === 'ender_chest' ? { facing } : { facing, type: half },
          // Vanilla's chest model faces +z, block JSON models face north.
          rotX: 0,
          rotY: (i + 2) % 4,
          elements: chestElements(chestTexture(short, half), half),
        });
      }
    });
    return out;
  }

  return null;
}

/** Does this block have code-defined geometry? */
export function isCodeModel(blockName) {
  return codeModelVariants(blockName) !== null;
}
