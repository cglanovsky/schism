import { TERRAIN_NAMES } from "./mapgen.js";
import { DOGMA_KEYS } from "./state.js";
import {
  registerMartyrdom,
  tickMartyrdoms,
  codifyDeedsOfMartyr,
  getSynodBudget,
  conveneSynod,
  getUnboundShrineTiles,
  canonizeLivingSaint,
  toggleSaintRole,
  tickPilgrimages,
  tickHeresyDriftAndSchisms,
  performSyncretism,
  runInquisition,
  launchReformation
} from "./theology.js";

export {
  codifyDeedsOfMartyr,
  getSynodBudget,
  conveneSynod,
  getUnboundShrineTiles,
  canonizeLivingSaint,
  toggleSaintRole,
  performSyncretism,
  runInquisition,
  launchReformation
};

const MAX_DOGMA_DIST = Math.sqrt(DOGMA_KEYS.length * 100);
const EDGE_DIRS = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0]
];

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function euclideanDist(vecA, vecB) {
  let sum = 0;
  for (let i = 0; i < DOGMA_KEYS.length; i++) {
    const k = DOGMA_KEYS[i];
    const d = (vecA[k] ?? 0) - (vecB[k] ?? 0);
    sum += d * d;
  }
  return Math.sqrt(sum);
}

export function needAlignment(dogmaVec, needsVec) {
  return Math.max(0, 1 - euclideanDist(dogmaVec, needsVec) / MAX_DOGMA_DIST);
}

export function getUnitStats(unit, config) {
  const base = config.units[unit.type] ?? config.units.proselytizer;
  const effectiveRole = unit.type === "saint" ? unit.role || "proselytizer" : unit.type;
  return {
    ...base,
    canConvert: unit.type === "saint" ? effectiveRole === "proselytizer" : base.canConvert,
    canFight: unit.type === "saint" ? effectiveRole === "zealot" : base.canFight,
    mp: unit.type === "saint" ? 4.5 : base.mp
  };
}

function getReligionTreasury(state, religionId) {
  const rel = state.religions[String(religionId)];
  if (!rel) return 0;
  return rel.isPlayer ? state.treasury : rel.treasury;
}

function setReligionTreasury(state, religionId, value) {
  const next = Math.max(0, Math.floor(value));
  const rel = state.religions[String(religionId)];
  if (!rel) return;
  rel.treasury = next;
  if (rel.isPlayer) state.treasury = next;
}

function computeTileValue(tileState, config) {
  let structureBonus = 0;
  for (let i = 0; i < tileState.structures.length; i++) {
    const spec = config.structures[tileState.structures[i]];
    if (spec) structureBonus += spec.cost * 0.25;
  }
  return Math.max(1, Math.round(tileState.pop * 0.1 + structureBonus));
}

function computeTotalConvertedValue(state, religionId, config) {
  let total = 0;
  const keys = Object.keys(state.tileStates);
  for (let i = 0; i < keys.length; i++) {
    const ts = state.tileStates[keys[i]];
    if (ts.dominantReligionId === religionId) {
      total += computeTileValue(ts, config);
    }
  }
  return total;
}

function computeLocalInfluence(state, settlementId, religionId, config) {
  const settle = state.settlements[String(settlementId)];
  if (!settle || religionId === null) return config.simulation.folkBaseInfluence;
  let total = 0;
  for (let i = 0; i < settle.tiles.length; i++) {
    const ts = state.tileStates[String(settle.tiles[i])];
    if (ts && ts.dominantReligionId === religionId) {
      total += 12 + ts.pop * 0.05;
      for (let s = 0; s < ts.structures.length; s++) {
        const spec = config.structures[ts.structures[s]];
        if (spec) total += spec.influence;
      }
    }
  }
  return Math.max(10, total);
}

function appendCanon(state, eventType, tileId, religionId, unitId, text) {
  state.canon.push({
    turn: state.turn,
    eventType,
    tileId,
    religionId,
    unitId,
    text
  });
}

export function getReachableTiles(state, unitId, config) {
  const unit = state.units[unitId];
  const reachable = new Map();
  if (!unit || unit.mp <= 0) return reachable;

  const size = state.grid.size;
  const startIdx = unit.gy * size + unit.gx;
  const bestRemaining = new Map([[startIdx, unit.mp]]);
  const queue = [{ idx: startIdx, rem: unit.mp, path: [startIdx] }];

  while (queue.length > 0) {
    queue.sort((a, b) => b.rem - a.rem);
    const cur = queue.shift();
    const x = cur.idx % size;
    const y = (cur.idx - x) / size;

    for (let d = 0; d < 4; d++) {
      const nx = x + EDGE_DIRS[d][0];
      const ny = y + EDGE_DIRS[d][1];
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const ni = ny * size + nx;
      const tName = TERRAIN_NAMES[state.grid.terrain[ni]];
      const tSpec = config.terrain[tName];
      if (!tSpec || !tSpec.passable) continue;
      const stepCost = tSpec.mpCost;
      if (cur.rem < stepCost && cur.rem < stepCost * 0.5) continue;

      const nextRem = cur.rem >= stepCost ? Number((cur.rem - stepCost).toFixed(4)) : 0;
      const prev = bestRemaining.get(ni);
      if (prev !== undefined && prev >= nextRem) continue;

      const nextPath = cur.path.concat(ni);
      bestRemaining.set(ni, nextRem);
      reachable.set(ni, { remainingMp: nextRem, path: nextPath });
      if (nextRem > 0) {
        queue.push({ idx: ni, rem: nextRem, path: nextPath });
      }
    }
  }

  return reachable;
}

export function moveUnit(state, unitId, targetTileIndex, config) {
  const unit = state.units[unitId];
  if (!unit) return { ok: false, reason: "missing_unit" };
  const reachable = getReachableTiles(state, unitId, config);
  const route = reachable.get(targetTileIndex);
  if (!route) return { ok: false, reason: "unreachable" };

  const size = state.grid.size;
  unit.gx = targetTileIndex % size;
  unit.gy = (targetTileIndex - unit.gx) / size;
  unit.mp = route.remainingMp;
  return { ok: true, remainingMp: unit.mp, path: route.path };
}

export function recalculateSettlementUnrest(state, settlementId, config) {
  const settle = state.settlements[String(settlementId)];
  if (!settle || settle.tiles.length === 0) return 0;

  const counts = new Map();
  const groupDogmas = new Map();
  let pacSum = 0;
  let burialRelief = 0;
  let maxRighteousness = -5;

  for (let i = 0; i < settle.tiles.length; i++) {
    const ts = state.tileStates[String(settle.tiles[i])];
    if (!ts) continue;
    const key = ts.dominantReligionId === null ? "folk" : String(ts.dominantReligionId);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (!groupDogmas.has(key)) groupDogmas.set(key, ts.dogma);
    pacSum += Math.max(0, ts.dogma.social_pacification ?? 0);
    if ((ts.dogma.righteousness ?? 0) > maxRighteousness) {
      maxRighteousness = ts.dogma.righteousness ?? 0;
    }
    if (ts.structures.includes("burial_ground")) {
      burialRelief += 1.5;
    }
  }

  let sumSq = 0;
  counts.forEach((c) => {
    const share = c / settle.tiles.length;
    sumSq += share * share;
  });
  const fragmentation = Math.max(0, 1 - sumSq);

  const keys = Array.from(groupDogmas.keys());
  let pairCount = 0;
  let pairDistSum = 0;
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      pairDistSum += euclideanDist(groupDogmas.get(keys[i]), groupDogmas.get(keys[j]));
      pairCount++;
    }
  }
  const meanDogmaDistance = pairCount > 0 ? pairDistSum / pairCount : 0;
  const pacificationRelief = (pacSum / settle.tiles.length) * 0.14 + burialRelief * 0.25;
  const mutualRighteousness = Math.max(0, maxRighteousness);
  const delta =
    fragmentation * (1 + 0.12 * meanDogmaDistance) * (1 + 0.08 * mutualRighteousness) * 8 -
    pacificationRelief;

  settle.unrest = clamp(Number((settle.unrest + (fragmentation > 0 ? delta : -3.5)).toFixed(1)), 0, 100);
  return settle.unrest;
}

export function computeConversionPreview(state, unitId, tileIndex, config) {
  const unit = state.units[unitId];
  const ts = state.tileStates[String(tileIndex)];
  if (!unit || !ts) return { ok: false, reason: "invalid_target" };

  const stats = getUnitStats(unit, config);
  if (!stats.canConvert) return { ok: false, reason: "cannot_convert" };
  if (ts.dominantReligionId === unit.religionId) return { ok: false, reason: "already_converted" };

  const actorFaith = state.religions[String(unit.religionId)];
  const settle = state.settlements[String(ts.settlementId)];
  const actorDogma = actorFaith.dogma;
  const tileDogma = ts.dogma;
  const tileNeeds = settle.needs;

  const similarity = Math.max(0, 1 - euclideanDist(actorDogma, tileDogma) / MAX_DOGMA_DIST);
  const unmetFit = Math.max(0, needAlignment(actorDogma, tileNeeds) - needAlignment(tileDogma, tileNeeds));
  const resonancePath = 0.45 * similarity + 0.55 * unmetFit;

  const actorInfluence = computeLocalInfluence(state, ts.settlementId, unit.religionId, config);
  const rivalInfluence = computeLocalInfluence(state, ts.settlementId, ts.dominantReligionId, config);
  const prestigePath = clamp(actorInfluence / Math.max(1, rivalInfluence), 0, 2.2) * 0.52;

  const saintMult = unit.type === "saint" ? 1.45 : 1.0;
  const martyrBonus = ts.martyrBonus ?? 0;
  const ethicsEase = 1 + Math.max(0, -(actorDogma.code_of_ethics ?? 0)) * 0.03;
  const gain = Number(
    (
      config.simulation.baseConvertPower *
      saintMult *
      ethicsEase *
      (1 + martyrBonus) *
      Math.max(resonancePath, prestigePath)
    ).toFixed(1)
  );

  return {
    ok: true,
    similarity,
    unmetFit,
    resonancePath,
    prestigePath,
    gain: Math.max(8, gain)
  };
}

export function convertTile(state, unitId, tileIndex, config) {
  const unit = state.units[unitId];
  if (!unit) return { ok: false, reason: "missing_unit" };
  const size = state.grid.size;
  const unitTile = unit.gy * size + unit.gx;
  if (unitTile !== tileIndex) return { ok: false, reason: "not_on_tile" };
  if (unit.mp < 0.5) return { ok: false, reason: "no_mp" };

  const preview = computeConversionPreview(state, unitId, tileIndex, config);
  if (!preview.ok) return preview;

  const ts = state.tileStates[String(tileIndex)];
  if (ts.candidateReligionId !== unit.religionId) {
    ts.candidateReligionId = unit.religionId;
    ts.progress = 0;
  }

  ts.progress = clamp(Number((ts.progress + preview.gain).toFixed(1)), 0, 100);
  unit.mp = 0;

  let flipped = false;
  let penalty = 0;
  const previousOwnerId = ts.dominantReligionId;

  if (ts.progress >= 100) {
    flipped = true;
    if (previousOwnerId !== null && previousOwnerId !== unit.religionId) {
      const prevTreasury = getReligionTreasury(state, previousOwnerId);
      const totalVal = Math.max(1, computeTotalConvertedValue(state, previousOwnerId, config));
      const lostVal = computeTileValue(ts, config);
      const prevEthics = state.religions[String(previousOwnerId)]?.dogma?.code_of_ethics ?? 0;
      const ethicsMitigation = 1 - Math.max(0, prevEthics) * 0.05;
      penalty = Math.min(
        prevTreasury,
        Math.max(
          prevTreasury > 0 ? 1 : 0,
          Math.floor(prevTreasury * (lostVal / totalVal) * ethicsMitigation)
        )
      );
      setReligionTreasury(state, previousOwnerId, prevTreasury - penalty);
    }

    const hadPriorFaithTile = Object.values(state.tileStates).some(
      (entry) => entry.dominantReligionId === unit.religionId
    );
    ts.dominantReligionId = unit.religionId;
    ts.candidateReligionId = null;
    ts.progress = 100;
    ts.drift = 0;
    ts.dogma = { ...state.religions[String(unit.religionId)].dogma };

    const settle = state.settlements[String(ts.settlementId)];
    const faithName = state.religions[String(unit.religionId)].name;
    if (!hadPriorFaithTile && unit.religionId === 0 && state.holyCitySettlementId === null) {
      state.holyCitySettlementId = ts.settlementId;
    }
    appendCanon(
      state,
      hadPriorFaithTile ? "tile_converted" : "first_conversion",
      tileIndex,
      unit.religionId,
      unit.id,
      `${faithName} converted a tile in ${settle.name}.`
    );
  }

  recalculateSettlementUnrest(state, ts.settlementId, config);
  return { ok: true, flipped, progress: ts.progress, gain: preview.gain, penalty, previousOwnerId };
}

export function attackUnit(state, attackerId, defenderId, config) {
  const attacker = state.units[attackerId];
  const defender = state.units[defenderId];
  if (!attacker || !defender || attacker.religionId === defender.religionId) {
    return { ok: false, reason: "invalid_combat" };
  }
  const aStats = getUnitStats(attacker, config);
  if (!aStats.canFight || attacker.mp <= 0) return { ok: false, reason: "cannot_fight" };

  const dist = Math.abs(attacker.gx - defender.gx) + Math.abs(attacker.gy - defender.gy);
  if (dist !== 1) return { ok: false, reason: "not_adjacent" };

  const morale = 1 + Math.max(0, state.religions[String(attacker.religionId)]?.dogma?.righteousness ?? 0) * 0.06;
  const damage = Math.round(aStats.attack * morale);
  defender.hp -= damage;
  attacker.mp = 0;

  let defeated = false;
  let martyrTriggered = false;
  if (defender.hp <= 0) {
    defeated = true;
    const defTile = defender.gy * state.grid.size + defender.gx;
    if (defender.type === "proselytizer" && state.tileStates[String(defTile)]) {
      registerMartyrdom(state, defTile, defender);
      martyrTriggered = true;
    }
    delete state.units[defenderId];
  }

  return { ok: true, damage, defeated, martyrTriggered };
}

export function buildStructure(state, tileIndex, structureKey, config, religionId = 0) {
  const ts = state.tileStates[String(tileIndex)];
  const spec = config.structures[structureKey];
  if (!ts || !spec) return { ok: false, reason: "invalid_structure" };
  if (ts.dominantReligionId !== religionId) return { ok: false, reason: "not_converted" };
  if (ts.structures.includes(structureKey)) return { ok: false, reason: "already_built" };

  const treasury = getReligionTreasury(state, religionId);
  if (treasury < spec.cost) return { ok: false, reason: "insufficient_treasury" };

  setReligionTreasury(state, religionId, treasury - spec.cost);
  ts.structures.push(structureKey);

  const settle = state.settlements[String(ts.settlementId)];
  appendCanon(
    state,
    "structure_built",
    tileIndex,
    religionId,
    null,
    `Constructed ${spec.label} in ${settle.name}.`
  );

  let saintSpawned = null;
  if (structureKey === "shrine" && getUnboundShrineTiles(state, religionId).length >= 3) {
    const res = canonizeLivingSaint(state, religionId, config);
    if (res.ok) saintSpawned = res;
  }

  return { ok: true, treasury: getReligionTreasury(state, religionId), saintSpawned };
}

export function trainUnit(state, tileIndex, unitType, config, religionId = 0) {
  const ts = state.tileStates[String(tileIndex)];
  const spec = config.units[unitType];
  if (!ts || !spec || spec.cost === null) return { ok: false, reason: "invalid_unit" };
  if (ts.dominantReligionId !== religionId) return { ok: false, reason: "not_converted" };
  if (spec.requiresStructure && !ts.structures.includes(spec.requiresStructure)) {
    return { ok: false, reason: "missing_required_structure" };
  }

  const seminaryDiscount = unitType === "proselytizer" && ts.structures.includes("seminary") ? 0.8 : 1.0;
  const cost = Math.round(spec.cost * seminaryDiscount);
  const treasury = getReligionTreasury(state, religionId);
  if (treasury < cost) return { ok: false, reason: "insufficient_treasury" };

  setReligionTreasury(state, religionId, treasury - cost);
  const size = state.grid.size;
  const gx = tileIndex % size;
  const gy = (tileIndex - gx) / size;
  const id = `u-${religionId}-${state.turn}-${Object.keys(state.units).length + 1}`;

  state.units[id] = {
    id,
    religionId,
    isPlayer: Boolean(state.religions[String(religionId)]?.isPlayer),
    type: unitType,
    role: unitType,
    gx,
    gy,
    mp: spec.mp,
    maxMp: spec.mp,
    hp: spec.hp,
    maxHp: spec.hp,
    originSettlementId: ts.settlementId,
    saintName: null,
    shrineTiles: null
  };

  return { ok: true, unitId: id, cost };
}

function stepRivalUnits(state, config) {
  const size = state.grid.size;
  const unitIds = Object.keys(state.units);

  for (let i = 0; i < unitIds.length; i++) {
    const unit = state.units[unitIds[i]];
    if (!unit || unit.isPlayer || unit.type !== "proselytizer") continue;
    const curTile = unit.gy * size + unit.gx;
    const curState = state.tileStates[String(curTile)];
    if (curState && curState.dominantReligionId !== unit.religionId) {
      convertTile(state, unit.id, curTile, config);
      continue;
    }

    const reachable = getReachableTiles(state, unit.id, config);
    let target = null;
    reachable.forEach((_route, idx) => {
      const ts = state.tileStates[String(idx)];
      if (ts && ts.dominantReligionId !== unit.religionId && target === null) {
        target = idx;
      }
    });

    if (target !== null) {
      moveUnit(state, unit.id, target, config);
      convertTile(state, unit.id, target, config);
    } else {
      const keys = Array.from(reachable.keys());
      if (keys.length > 0) {
        const pickIdx = keys[(state.turn * 7 + i * 13) % keys.length];
        moveUnit(state, unit.id, pickIdx, config);
      }
    }
  }
}

export function endTurn(state, config) {
  stepRivalUnits(state, config);
  state.turn += 1;

  tickMartyrdoms(state);

  const unitKeys = Object.keys(state.units);
  for (let i = 0; i < unitKeys.length; i++) {
    const u = state.units[unitKeys[i]];
    const stats = getUnitStats(u, config);
    u.maxMp = stats.mp;
    u.mp = stats.mp;
  }

  const incomeByReligion = new Map();
  const tileKeys = Object.keys(state.tileStates);
  for (let i = 0; i < tileKeys.length; i++) {
    const ts = state.tileStates[tileKeys[i]];
    if (ts.dominantReligionId === null) continue;
    const rel = state.religions[String(ts.dominantReligionId)];
    const settle = state.settlements[String(ts.settlementId)];
    const communityMult = 1 + (rel?.dogma?.community_building ?? 0) * 0.06;
    const unrestFactor = Math.max(0.35, 1 - (settle?.unrest ?? 0) / 140);
    let structureYield = 0;
    for (let s = 0; s < ts.structures.length; s++) {
      structureYield += config.structures[ts.structures[s]]?.treasuryBonus ?? 0;
    }
    const yieldVal =
      (config.simulation.tileOfferingBase * (ts.pop / config.simulation.baseTilePop) + structureYield) *
      communityMult *
      unrestFactor;
    incomeByReligion.set(
      ts.dominantReligionId,
      (incomeByReligion.get(ts.dominantReligionId) ?? 0) + yieldVal
    );
  }

  incomeByReligion.forEach((amount, relId) => {
    setReligionTreasury(state, relId, getReligionTreasury(state, relId) + Math.round(amount));
  });

  const settleKeys = Object.keys(state.settlements);
  for (let i = 0; i < settleKeys.length; i++) {
    recalculateSettlementUnrest(state, settleKeys[i], config);
  }

  const pilgrimagePulses = tickPilgrimages(state);
  const schisms = tickHeresyDriftAndSchisms(state, config);

  return {
    turn: state.turn,
    treasury: state.treasury,
    playerIncome: Math.round(incomeByReligion.get(0) ?? 0),
    pilgrimagePulses,
    schisms
  };
}
