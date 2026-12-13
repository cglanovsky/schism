import { createRng, hashSeed } from "./prng.js";
import { TERRAIN_ID } from "./mapgen.js";

export const DOGMA_KEYS = [
  "explanatory_power",
  "righteousness",
  "code_of_ethics",
  "lifestyle_laws",
  "philosophy",
  "community_building",
  "theodicy",
  "teleology",
  "rites_of_passage",
  "authority",
  "social_pacification"
];

export const DEFAULT_LANG_CONFIG = {
  consonants: ["b", "ç", "d", "f", "g", "h", "j", "k", "l", "m", "n", "p", "r", "s", "ş", "t", "v", "w", "y", "z"],
  shortVowels: ["a", "e", "i", "o", "u"],
  longVowels: ["ā", "ē", "ī", "ō", "ū"],
  longVowelWeight: 0.25,
  templates: [
    { pattern: "CV", weight: 0.48 },
    { pattern: "CVC", weight: 0.40 },
    { pattern: "VC", weight: 0.12 }
  ],
  syllableWeights: [
    { count: 1, weight: 0.42 },
    { count: 2, weight: 0.46 },
    { count: 3, weight: 0.12 }
  ],
  placeJoiner: "'",
  saintJoiner: "-",
  forbiddenClusters: [
    "çş", "şç", "pb", "bp", "kg", "gk", "dt", "td",
    "jj", "çç", "şş", "sz", "zs", "fv", "vf", "cg",
    "gc", "şs", "sş", "ww", "yy", "hh"
  ],
  religionSuffix: "ism",
  adherentSuffix: "ite"
};

export const FAITH_COLORS = [
  "#2F6EA3",
  "#B4433B",
  "#7D4E96",
  "#C47B2B",
  "#2F7F6B",
  "#A6446E",
  "#586F35",
  "#3B8296",
  "#9E5B32",
  "#6B5CA5"
];

const EDGE_OFFSETS = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0]
];

function clampSlider(v) {
  return Math.max(-5, Math.min(5, Math.round(v)));
}

function makeDogmaVector(rng, spread = 3) {
  const vec = {};
  for (let i = 0; i < DOGMA_KEYS.length; i++) {
    vec[DOGMA_KEYS[i]] = clampSlider(rng.int(-spread, spread));
  }
  return vec;
}

function computeEdgeDepths(size, tiles) {
  const member = new Set(tiles);
  const depth = new Map();
  const queue = [];

  for (let i = 0; i < tiles.length; i++) {
    const idx = tiles[i];
    const x = idx % size;
    const y = (idx - x) / size;
    let onBorder = false;
    for (let d = 0; d < 4; d++) {
      const nx = x + EDGE_OFFSETS[d][0];
      const ny = y + EDGE_OFFSETS[d][1];
      if (nx < 0 || ny < 0 || nx >= size || ny >= size || !member.has(ny * size + nx)) {
        onBorder = true;
        break;
      }
    }
    if (onBorder) {
      depth.set(idx, 0);
      queue.push(idx);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const x = cur % size;
    const y = (cur - x) / size;
    const nextDepth = depth.get(cur) + 1;
    for (let d = 0; d < 4; d++) {
      const nx = x + EDGE_OFFSETS[d][0];
      const ny = y + EDGE_OFFSETS[d][1];
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const ni = ny * size + nx;
      if (member.has(ni) && !depth.has(ni)) {
        depth.set(ni, nextDepth);
        queue.push(ni);
      }
    }
  }

  return depth;
}

export function createEmptyState(sizeKey, seed) {
  return {
    schemaVersion: 2,
    seed,
    sizeKey,
    turn: 1,
    treasury: 120,
    holyCitySettlementId: null,
    activeSynod: null,
    scripture: { chapters: [], lockStrength: 0 },
    grid: { size: 60, terrain: [], shoreEdges: [], fog: [], settlementId: [] },
    settlements: {},
    tileStates: {},
    religions: {},
    units: {},
    martyrdoms: [],
    pilgrimages: [],
    canon: [],
    langConfig: DEFAULT_LANG_CONFIG,
    extensions: { activeCrusades: [], excommunicatedIds: [], secularIndexBySettlement: {} }
  };
}

export function buildCampaignState(world, config, langConfig = null) {
  const sim = config.simulation;
  const rng = createRng(hashSeed(`${world.seedText}:state`));
  const state = createEmptyState(world.sizeKey, world.seedText);
  state.treasury = sim.startingTreasury;
  state.playerStartTile = world.playerStartTile;
  state.startHamletId = world.startHamletId;
  state.diagnostics = world.diagnostics;
  state.langConfig = langConfig ?? DEFAULT_LANG_CONFIG;
  state.grid = {
    size: world.grid.size,
    terrain: world.grid.terrain,
    shoreEdges: world.grid.shoreEdges,
    fog: world.grid.fog,
    settlementId: world.grid.settlementId
  };

  for (let i = 0; i < world.religions.length; i++) {
    const rel = world.religions[i];
    const idKey = String(rel.id);
    const dogma = rel.isPlayer
      ? DOGMA_KEYS.reduce((acc, k) => {
          acc[k] = 0;
          return acc;
        }, {})
      : makeDogmaVector(rng, 4);
    if (rel.isPlayer) {
      dogma.philosophy = 2;
      dogma.community_building = 1;
    }
    state.religions[idKey] = {
      id: rel.id,
      isPlayer: rel.isPlayer,
      parentReligionId: null,
      name: rel.name,
      adherentName: rel.adherentName,
      color: FAITH_COLORS[rel.id % FAITH_COLORS.length],
      originSettlementId: rel.originSettlementId,
      treasury: sim.startingTreasury,
      dogma,
      extremism: 0
    };
  }

  const size = world.grid.size;
  for (let i = 0; i < world.settlements.length; i++) {
    const raw = world.settlements[i];
    const sidKey = String(raw.id);
    const depths = computeEdgeDepths(size, raw.tiles);
    const needs = makeDogmaVector(rng, 3);
    let desertCount = 0;
    let maxDepth = 0;

    for (let t = 0; t < raw.tiles.length; t++) {
      const idx = raw.tiles[t];
      if (world.grid.terrain[idx] === TERRAIN_ID.desert) desertCount++;
      const d = depths.get(idx) ?? 0;
      if (d > maxDepth) maxDepth = d;
    }

    if (desertCount > raw.tiles.length * 0.4) {
      needs.lifestyle_laws = clampSlider(needs.lifestyle_laws - 2);
      needs.theodicy = clampSlider(needs.theodicy - 1);
    }
    if (maxDepth >= 1) {
      needs.philosophy = clampSlider(needs.philosophy + 2);
    }

    state.settlements[sidKey] = {
      id: raw.id,
      name: raw.name,
      tier: raw.tier,
      tiles: raw.tiles.slice(),
      needs,
      unrest: 0,
      excommunicated: false,
      governanceMode: "plural",
      secularIndex: 0
    };

    const ownerKey = raw.religionId !== null ? String(raw.religionId) : null;
    const baseDogma = ownerKey !== null ? { ...state.religions[ownerKey].dogma } : makeDogmaVector(rng, 2);

    for (let t = 0; t < raw.tiles.length; t++) {
      const idx = raw.tiles[t];
      const d = depths.get(idx) ?? 0;
      const pop = Math.round(sim.baseTilePop * (1 + 0.85 * d));
      state.tileStates[String(idx)] = {
        tileIndex: idx,
        settlementId: raw.id,
        edgeDepth: d,
        pop,
        dominantReligionId: raw.religionId,
        progress: raw.religionId !== null ? 100 : 0,
        candidateReligionId: null,
        dogma: { ...baseDogma },
        structures: [],
        drift: 0,
        syncretic: false,
        martyrBonus: 0,
        martyrFloor: 0,
        martyrTurnsLeft: 0
      };
    }

    if (raw.tier === "rival_major" && ownerKey !== null && raw.tiles.length > 0) {
      const spawnTile = raw.tiles[0];
      state.tileStates[String(spawnTile)].structures.push("temple");
      const sx = spawnTile % size;
      const sy = (spawnTile - sx) / size;
      const uid = `u-rival-${raw.religionId}-0`;
      state.units[uid] = {
        id: uid,
        religionId: raw.religionId,
        isPlayer: false,
        type: "proselytizer",
        role: "proselytizer",
        gx: sx,
        gy: sy,
        mp: config.units.proselytizer.mp,
        maxMp: config.units.proselytizer.mp,
        hp: config.units.proselytizer.hp,
        maxHp: config.units.proselytizer.hp,
        originSettlementId: raw.id,
        saintName: null,
        shrineTiles: null
      };
    }
  }

  const px = world.playerStartTile % size;
  const py = (world.playerStartTile - px) / size;
  state.units["u-player-0"] = {
    id: "u-player-0",
    religionId: 0,
    isPlayer: true,
    type: "proselytizer",
    role: "proselytizer",
    gx: px,
    gy: py,
    mp: config.units.proselytizer.mp,
    maxMp: config.units.proselytizer.mp,
    hp: config.units.proselytizer.hp,
    maxHp: config.units.proselytizer.hp,
    originSettlementId: world.startHamletId,
    saintName: null,
    shrineTiles: null
  };

  return state;
}

export function serializeState(state) {
  return JSON.stringify({
    ...state,
    grid: {
      size: state.grid.size,
      terrain: Array.from(state.grid.terrain),
      shoreEdges: Array.from(state.grid.shoreEdges),
      fog: Array.from(state.grid.fog),
      settlementId: Array.from(state.grid.settlementId)
    }
  });
}

export function hydrateState(rawText) {
  const parsed = typeof rawText === "string" ? JSON.parse(rawText) : rawText;
  return {
    ...parsed,
    martyrdoms: parsed.martyrdoms ?? [],
    pilgrimages: parsed.pilgrimages ?? [],
    langConfig: parsed.langConfig ?? DEFAULT_LANG_CONFIG,
    grid: {
      size: parsed.grid.size,
      terrain: Uint8Array.from(parsed.grid.terrain),
      shoreEdges: Uint8Array.from(parsed.grid.shoreEdges),
      fog: Uint8Array.from(parsed.grid.fog),
      settlementId: Int16Array.from(parsed.grid.settlementId)
    }
  };
}
