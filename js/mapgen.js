import { createRng, hashSeed } from "./prng.js";
import { createConlang } from "./conlang.js";

export const TERRAIN_ID = {
  shallows: 0,
  sea: 1,
  ocean: 2,
  grassland: 3,
  savannah: 4,
  desert: 5,
  forest: 6,
  mountain: 7
};

export const TERRAIN_NAMES = [
  "shallows",
  "sea",
  "ocean",
  "grassland",
  "savannah",
  "desert",
  "forest",
  "mountain"
];

export const SHORE_BITS = {
  NE: 1,
  SE: 2,
  SW: 4,
  NW: 8
};

const EDGE_DIRS = [
  [0, -1, SHORE_BITS.NE],
  [1, 0, SHORE_BITS.SE],
  [0, 1, SHORE_BITS.SW],
  [-1, 0, SHORE_BITS.NW]
];

function isWater(code) {
  return code <= TERRAIN_ID.ocean;
}

function isPassable(code) {
  return code >= TERRAIN_ID.grassland && code <= TERRAIN_ID.forest;
}

function createValueNoise(size, scale, rng) {
  const gw = Math.max(2, Math.ceil(size / scale) + 2);
  const lattice = new Float32Array(gw * gw);
  for (let i = 0; i < lattice.length; i++) lattice[i] = rng.next();

  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const fy = y / scale;
    const y0 = Math.floor(fy);
    const ty = fy - y0;
    const sy = ty * ty * (3 - 2 * ty);
    const row0 = y0 * gw;
    const row1 = (y0 + 1) * gw;
    for (let x = 0; x < size; x++) {
      const fx = x / scale;
      const x0 = Math.floor(fx);
      const tx = fx - x0;
      const sx = tx * tx * (3 - 2 * tx);
      const a = lattice[row0 + x0] + (lattice[row0 + x0 + 1] - lattice[row0 + x0]) * sx;
      const b = lattice[row1 + x0] + (lattice[row1 + x0 + 1] - lattice[row1 + x0]) * sx;
      out[y * size + x] = a + (b - a) * sy;
    }
  }
  return out;
}

function createFbm(size, baseScale, rng) {
  const n1 = createValueNoise(size, baseScale, rng);
  const n2 = createValueNoise(size, Math.max(2, baseScale * 0.5), rng);
  const n3 = createValueNoise(size, Math.max(1.5, baseScale * 0.25), rng);
  const out = new Float32Array(size * size);
  for (let i = 0; i < out.length; i++) {
    out[i] = 0.58 * n1[i] + 0.28 * n2[i] + 0.14 * n3[i];
  }
  return out;
}

function computeBfsDistances(size, isSource) {
  const total = size * size;
  const dist = new Int16Array(total);
  dist.fill(-1);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  for (let i = 0; i < total; i++) {
    if (isSource(i)) {
      dist[i] = 0;
      queue[tail++] = i;
    }
  }

  while (head < tail) {
    const cur = queue[head++];
    const x = cur % size;
    const y = (cur - x) / size;
    const nextDist = dist[cur] + 1;
    for (let d = 0; d < 4; d++) {
      const nx = x + EDGE_DIRS[d][0];
      const ny = y + EDGE_DIRS[d][1];
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const ni = ny * size + nx;
      if (dist[ni] === -1) {
        dist[ni] = nextDist;
        queue[tail++] = ni;
      }
    }
  }
  return dist;
}

function findConnectedPassableComponents(size, terrain) {
  const total = size * size;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const components = [];

  for (let i = 0; i < total; i++) {
    if (!isPassable(terrain[i]) || visited[i]) continue;
    const comp = [];
    let head = 0;
    let tail = 0;
    visited[i] = 1;
    queue[tail++] = i;
    while (head < tail) {
      const cur = queue[head++];
      comp.push(cur);
      const x = cur % size;
      const y = (cur - x) / size;
      for (let d = 0; d < 4; d++) {
        const nx = x + EDGE_DIRS[d][0];
        const ny = y + EDGE_DIRS[d][1];
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        const ni = ny * size + nx;
        if (!visited[ni] && isPassable(terrain[ni])) {
          visited[ni] = 1;
          queue[tail++] = ni;
        }
      }
    }
    components.push(comp);
  }
  return components;
}

export function generateMap(sizeKey, seedText, config, langConfig) {
  const preset = config.mapPresets[sizeKey] ?? config.mapPresets.small;
  const size = preset.size;
  const rivalCount = preset.rivalCount;
  const gen = config.generation;

  const numericSeed = hashSeed(seedText);
  const rootRng = createRng(numericSeed);
  const terrainRng = rootRng.fork("terrain");
  const settlementRng = rootRng.fork("settlements");
  const nameRng = rootRng.fork("names");
  const conlang = createConlang(langConfig, nameRng);

  const total = size * size;
  const terrain = new Uint8Array(total);
  const shoreEdges = new Uint8Array(total);
  const fog = new Uint8Array(total);
  const settlementId = new Int16Array(total);
  settlementId.fill(-1);
  terrain.fill(TERRAIN_ID.grassland);

  const borderNoise = createFbm(size, Math.max(9, size * 0.18), terrainRng);
  const waterField = createFbm(size, Math.max(9, size * 0.15), terrainRng);
  const moistureField = createFbm(size, Math.max(10, size * 0.16), terrainRng);
  const jitterField = createFbm(size, Math.max(5, size * 0.08), terrainRng);

  const isBorder = new Uint8Array(total);
  const interior = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const edgeDist = Math.min(x, y, size - 1 - x, size - 1 - y);
      const borderWidth = borderNoise[i] > 0.49 ? 2 : 1;
      if (edgeDist < borderWidth) {
        isBorder[i] = 1;
        terrain[i] = borderNoise[i] >= 0.5 ? TERRAIN_ID.mountain : TERRAIN_ID.shallows;
      } else {
        interior.push(i);
      }
    }
  }

  const chainCount = size <= 60 ? 3 : size <= 120 ? 5 : 7;
  for (let c = 0; c < chainCount; c++) {
    let px = terrainRng.int(Math.floor(size * 0.14), Math.floor(size * 0.86));
    let py = terrainRng.int(Math.floor(size * 0.14), Math.floor(size * 0.86));
    let angle = terrainRng.next() * Math.PI * 2;
    const steps = terrainRng.int(Math.floor(size * 0.24), Math.floor(size * 0.42));
    for (let s = 0; s < steps; s++) {
      angle += (terrainRng.next() - 0.5) * 0.45;
      px += Math.cos(angle);
      py += Math.sin(angle);
      const ix = Math.round(px);
      const iy = Math.round(py);
      if (ix >= 2 && iy >= 2 && ix < size - 2 && iy < size - 2) {
        terrain[iy * size + ix] = TERRAIN_ID.mountain;
        if (terrainRng.next() < 0.52) {
          const ox = ix + terrainRng.int(-1, 1);
          const oy = iy + terrainRng.int(-1, 1);
          if (ox >= 2 && oy >= 2 && ox < size - 2 && oy < size - 2) {
            terrain[oy * size + ox] = TERRAIN_ID.mountain;
          }
        }
      }
    }
  }

  const targetWaterCount = Math.round(interior.length * gen.targetInteriorWaterRatio);
  const waterCandidates = interior.filter((idx) => terrain[idx] !== TERRAIN_ID.mountain);
  waterCandidates.sort((a, b) => waterField[a] - waterField[b]);
  for (let i = 0; i < Math.min(targetWaterCount, waterCandidates.length); i++) {
    terrain[waterCandidates[i]] = TERRAIN_ID.shallows;
  }

  const rawComponents = findConnectedPassableComponents(size, terrain);
  rawComponents.sort((a, b) => b.length - a.length);
  const mainLand = new Set(rawComponents[0] ?? []);
  for (let i = 0; i < interior.length; i++) {
    const idx = interior[i];
    if (isPassable(terrain[idx]) && !mainLand.has(idx)) {
      terrain[idx] = TERRAIN_ID.mountain;
    }
  }

  const waterDepth = computeBfsDistances(size, (i) => !isWater(terrain[i]));
  for (let i = 0; i < total; i++) {
    if (!isWater(terrain[i])) continue;
    const d = waterDepth[i];
    terrain[i] = d <= 1 ? TERRAIN_ID.shallows : d <= 3 ? TERRAIN_ID.sea : TERRAIN_ID.ocean;
  }

  const distFromWater = computeBfsDistances(size, (i) => isWater(terrain[i]));
  const windDir = terrainRng.next() < 0.5 ? 1 : -1;
  const shadow = new Float32Array(total);
  const shadowDecay = Math.pow(0.25, 1 / Math.max(6, size * 0.14));

  for (let y = 0; y < size; y++) {
    let shade = 0;
    for (let step = 0; step < size; step++) {
      const x = windDir === 1 ? step : size - 1 - step;
      const i = y * size + x;
      if (terrain[i] === TERRAIN_ID.mountain && !isBorder[i]) {
        shade = Math.min(1, shade + 0.58);
      } else {
        shade *= shadowDecay;
      }
      shadow[i] = shade;
    }
  }

  let maxWaterDist = 1;
  for (const idx of mainLand) {
    if (distFromWater[idx] > maxWaterDist) maxWaterDist = distFromWater[idx];
  }

  for (const idx of mainLand) {
    const farFromWater = Math.min(1, distFromWater[idx] / Math.max(5, maxWaterDist * 0.72));
    const aridity =
      0.44 * farFromWater +
      0.36 * shadow[idx] +
      0.20 * (1 - moistureField[idx]) +
      0.08 * (jitterField[idx] - 0.5);
    if (aridity >= 0.44) {
      terrain[idx] = TERRAIN_ID.desert;
    } else if (moistureField[idx] >= 0.55 && shadow[idx] < 0.24) {
      terrain[idx] = TERRAIN_ID.forest;
    } else {
      terrain[idx] = TERRAIN_ID.grassland;
    }
  }

  const desertDist = computeBfsDistances(size, (i) => terrain[i] === TERRAIN_ID.desert);
  const savannahBand = size <= 60 ? 1 : 2;
  for (const idx of mainLand) {
    if (terrain[idx] === TERRAIN_ID.grassland && desertDist[idx] >= 1 && desertDist[idx] <= savannahBand) {
      terrain[idx] = TERRAIN_ID.savannah;
    }
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      if (isWater(terrain[i])) continue;
      let mask = 0;
      for (let d = 0; d < 4; d++) {
        const nx = x + EDGE_DIRS[d][0];
        const ny = y + EDGE_DIRS[d][1];
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        if (isWater(terrain[ny * size + nx])) mask |= EDGE_DIRS[d][2];
      }
      shoreEdges[i] = mask;
    }
  }

  function touchesOtherSettlement(idx, ownId) {
    const x = idx % size;
    const y = (idx - x) / size;
    for (let d = 0; d < 4; d++) {
      const nx = x + EDGE_DIRS[d][0];
      const ny = y + EDGE_DIRS[d][1];
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const other = settlementId[ny * size + nx];
      if (other !== -1 && other !== ownId) return true;
    }
    return false;
  }

  function growSettlementCluster(seedTile, targetSize, sid) {
    if (seedTile < 0 || !isPassable(terrain[seedTile])) return [];
    if (settlementId[seedTile] !== -1 || touchesOtherSettlement(seedTile, sid)) return [];

    settlementId[seedTile] = sid;
    const tiles = [seedTile];
    const frontier = [seedTile];

    while (tiles.length < targetSize && frontier.length > 0) {
      const pickIndex = Math.floor(settlementRng.next() * frontier.length);
      const cur = frontier.splice(pickIndex, 1)[0];
      const x = cur % size;
      const y = (cur - x) / size;
      const candidates = [];

      for (let d = 0; d < 4; d++) {
        const nx = x + EDGE_DIRS[d][0];
        const ny = y + EDGE_DIRS[d][1];
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        const ni = ny * size + nx;
        if (isPassable(terrain[ni]) && settlementId[ni] === -1 && !touchesOtherSettlement(ni, sid)) {
          const bias =
            terrain[ni] === TERRAIN_ID.grassland || terrain[ni] === TERRAIN_ID.savannah ? 2.2 : 1.0;
          candidates.push({ tile: ni, score: bias * settlementRng.next() });
        }
      }

      candidates.sort((a, b) => b.score - a.score);
      for (let k = 0; k < candidates.length && tiles.length < targetSize; k++) {
        const ni = candidates[k].tile;
        if (settlementId[ni] === -1 && !touchesOtherSettlement(ni, sid)) {
          settlementId[ni] = sid;
          tiles.push(ni);
          frontier.push(ni);
        }
      }
    }
    return tiles;
  }

  const passableList = Array.from(mainLand);
  const settlements = [];
  const religions = [];
  const playerFaith = conlang.nextReligionNames();
  religions.push({
    id: 0,
    isPlayer: true,
    name: playerFaith.religionName,
    adherentName: playerFaith.adherentName,
    originSettlementId: null
  });

  const rivalCenters = [];
  const mid = size * 0.5;
  for (let r = 0; r < rivalCount; r++) {
    let bestTile = -1;
    let bestScore = -1;
    for (let attempt = 0; attempt < 220; attempt++) {
      const cand = settlementRng.pick(passableList);
      if (settlementId[cand] !== -1 || touchesOtherSettlement(cand, 30000)) continue;
      const cx = cand % size;
      const cy = (cand - cx) / size;
      const centerDist = Math.hypot(cx - mid, cy - mid);
      let rivalDist = size;
      for (let j = 0; j < rivalCenters.length; j++) {
        const rx = rivalCenters[j] % size;
        const ry = (rivalCenters[j] - rx) / size;
        rivalDist = Math.min(rivalDist, Math.hypot(cx - rx, cy - ry));
      }
      const score = Math.min(centerDist * 1.15, rivalDist);
      if (score > bestScore) {
        bestScore = score;
        bestTile = cand;
      }
    }

    const sid = settlements.length;
    const targetSize = settlementRng.int(gen.rivalTilesMin, gen.rivalTilesMax);
    const tiles = growSettlementCluster(bestTile, targetSize, sid);
    const faithNames = conlang.nextReligionNames();
    const religionId = religions.length;
    religions.push({
      id: religionId,
      isPlayer: false,
      name: faithNames.religionName,
      adherentName: faithNames.adherentName,
      originSettlementId: sid
    });
    settlements.push({
      id: sid,
      name: conlang.nextPlaceName(),
      tier: "rival_major",
      religionId,
      tiles
    });
    rivalCenters.push(bestTile);
  }

  let startHamletTile = -1;
  let bestHamletScore = -1;
  for (let attempt = 0; attempt < 320; attempt++) {
    const cand = settlementRng.pick(passableList);
    if (settlementId[cand] !== -1 || touchesOtherSettlement(cand, 30000)) continue;
    const cx = cand % size;
    const cy = (cand - cx) / size;
    let hasOpenNeighbor = false;
    for (let d = 0; d < 4; d++) {
      const nx = cx + EDGE_DIRS[d][0];
      const ny = cy + EDGE_DIRS[d][1];
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const ni = ny * size + nx;
      if (isPassable(terrain[ni]) && settlementId[ni] === -1) {
        hasOpenNeighbor = true;
        break;
      }
    }
    if (!hasOpenNeighbor) continue;
    let minRivalDist = Infinity;
    for (let j = 0; j < rivalCenters.length; j++) {
      const rx = rivalCenters[j] % size;
      const ry = (rivalCenters[j] - rx) / size;
      minRivalDist = Math.min(minRivalDist, Math.hypot(cx - rx, cy - ry));
    }
    const fertileBonus =
      terrain[cand] === TERRAIN_ID.grassland || terrain[cand] === TERRAIN_ID.savannah ? 4 : 0;
    if (minRivalDist + fertileBonus > bestHamletScore) {
      bestHamletScore = minRivalDist + fertileBonus;
      startHamletTile = cand;
    }
  }

  const startHamletId = settlements.length;
  const startHamletTiles = growSettlementCluster(startHamletTile, 1, startHamletId);
  settlements.push({
    id: startHamletId,
    name: conlang.nextPlaceName(),
    tier: "hamlet",
    religionId: null,
    tiles: startHamletTiles
  });

  let playerStartTile = startHamletTile;
  const hx = startHamletTile % size;
  const hy = (startHamletTile - hx) / size;
  for (let d = 0; d < 4; d++) {
    const nx = hx + EDGE_DIRS[d][0];
    const ny = hy + EDGE_DIRS[d][1];
    if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
    const ni = ny * size + nx;
    if (isPassable(terrain[ni]) && settlementId[ni] === -1) {
      playerStartTile = ni;
      break;
    }
  }

  let usedSettlementTiles = 0;
  for (let i = 0; i < settlements.length; i++) usedSettlementTiles += settlements[i].tiles.length;
  const targetSettlementTiles = Math.round(total * gen.targetSettlementRatio);

  for (let attempt = 0; attempt < 5000 && usedSettlementTiles < targetSettlementTiles; attempt++) {
    const cand = settlementRng.pick(passableList);
    if (settlementId[cand] !== -1 || touchesOtherSettlement(cand, 30000)) continue;
    const remaining = targetSettlementTiles - usedSettlementTiles;
    const desiredSize =
      remaining < gen.townTilesMin || settlementRng.next() < gen.hamletChance
        ? 1
        : Math.min(settlementRng.int(gen.townTilesMin, gen.townTilesMax), remaining);
    const sid = settlements.length;
    const tiles = growSettlementCluster(cand, desiredSize, sid);
    if (tiles.length === 0) continue;
    settlements.push({
      id: sid,
      name: conlang.nextPlaceName(),
      tier: tiles.length === 1 ? "hamlet" : "town",
      religionId: null,
      tiles
    });
    usedSettlementTiles += tiles.length;
  }

  const sampleSaints = [
    conlang.nextSaintName(),
    conlang.nextSaintName(),
    conlang.nextSaintName(),
    conlang.nextSaintName()
  ];

  let borderPassableCount = 0;
  for (let i = 0; i < total; i++) {
    if (isBorder[i] && isPassable(terrain[i])) borderPassableCount++;
  }

  let interiorWaterCount = 0;
  const biomeCounts = {
    grassland: 0,
    savannah: 0,
    desert: 0,
    forest: 0,
    mountain: 0,
    shallows: 0,
    sea: 0,
    ocean: 0
  };
  for (let i = 0; i < interior.length; i++) {
    const code = terrain[interior[i]];
    biomeCounts[TERRAIN_NAMES[code]]++;
    if (isWater(code)) interiorWaterCount++;
  }

  const finalComponents = findConnectedPassableComponents(size, terrain);
  const px0 = playerStartTile % size;
  const py0 = (playerStartTile - px0) / size;
  let minRivalDistanceFromPlayer = Infinity;
  for (let i = 0; i < rivalCenters.length; i++) {
    const rx = rivalCenters[i] % size;
    const ry = (rivalCenters[i] - rx) / size;
    minRivalDistanceFromPlayer = Math.min(minRivalDistanceFromPlayer, Math.hypot(px0 - rx, py0 - ry));
  }

  const allNames = [];
  for (let i = 0; i < settlements.length; i++) allNames.push(settlements[i].name);
  for (let i = 0; i < religions.length; i++) {
    allNames.push(religions[i].name, religions[i].adherentName);
  }
  for (let i = 0; i < sampleSaints.length; i++) allNames.push(sampleSaints[i]);
  const duplicateNameCount = allNames.length - new Set(allNames).size;

  return {
    sizeKey,
    seedText: String(seedText),
    numericSeed,
    grid: { size, terrain, shoreEdges, fog, settlementId },
    playerStartTile,
    startHamletId,
    settlements,
    religions,
    diagnostics: {
      size,
      totalTiles: total,
      interiorTiles: interior.length,
      borderPassableCount,
      passableComponents: finalComponents.length,
      interiorWaterCount,
      interiorWaterRatio: interiorWaterCount / interior.length,
      settlementCount: settlements.length,
      settlementTileCount: usedSettlementTiles,
      settlementTileRatio: usedSettlementTiles / total,
      rivalMajorCount: rivalCount,
      playerToHamletDistance: Math.abs(px0 - hx) + Math.abs(py0 - hy),
      minRivalDistanceFromPlayer: Number(minRivalDistanceFromPlayer.toFixed(1)),
      biomeCounts,
      duplicateNameCount,
      sampleSaints
    }
  };
}
