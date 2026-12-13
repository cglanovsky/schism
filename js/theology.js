import { createRng, hashSeed } from "./prng.js";
import { createConlang } from "./conlang.js";
import { TERRAIN_NAMES } from "./mapgen.js";
import { DOGMA_KEYS, FAITH_COLORS, DEFAULT_LANG_CONFIG } from "./state.js";

const EDGE_DIRS = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0]
];

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function clampSlider(v) {
  return clamp(Math.round(v), -5, 5);
}

function vectorDistance(a, b) {
  let sum = 0;
  for (let i = 0; i < DOGMA_KEYS.length; i++) {
    const k = DOGMA_KEYS[i];
    const d = (a[k] ?? 0) - (b[k] ?? 0);
    sum += d * d;
  }
  return Math.sqrt(sum);
}

function getTreasury(state, religionId) {
  const rel = state.religions[String(religionId)];
  if (!rel) return 0;
  return rel.isPlayer ? state.treasury : rel.treasury;
}

function setTreasury(state, religionId, value) {
  const next = Math.max(0, Math.floor(value));
  const rel = state.religions[String(religionId)];
  if (!rel) return;
  rel.treasury = next;
  if (rel.isPlayer) state.treasury = next;
}

function addCanon(state, eventType, tileId, religionId, unitId, text) {
  state.canon.push({
    turn: state.turn,
    eventType,
    tileId,
    religionId,
    unitId,
    text
  });
}

function makeScopedConlang(state, salt) {
  const rng = createRng(hashSeed(`${state.seed}:${salt}`));
  return createConlang(state.langConfig ?? DEFAULT_LANG_CONFIG, rng);
}

function countExtremism(dogma) {
  let count = 0;
  for (let i = 0; i < DOGMA_KEYS.length; i++) {
    if (Math.abs(dogma[DOGMA_KEYS[i]] ?? 0) >= 4) count++;
  }
  return count;
}

function findReligionTiles(state, religionId) {
  const out = [];
  const keys = Object.keys(state.tileStates);
  for (let i = 0; i < keys.length; i++) {
    const ts = state.tileStates[keys[i]];
    if (ts.dominantReligionId === religionId) out.push(ts);
  }
  return out;
}

function hasFaithStructure(state, religionId, structureKey) {
  const tiles = findReligionTiles(state, religionId);
  for (let i = 0; i < tiles.length; i++) {
    if (tiles[i].structures.includes(structureKey)) return true;
  }
  return false;
}

function findAnchorTileIndex(state, religionId) {
  const rel = state.religions[String(religionId)];
  const preferredSettlement =
    rel && rel.isPlayer && state.holyCitySettlementId !== null
      ? state.holyCitySettlementId
      : rel?.originSettlementId ?? null;
  if (preferredSettlement !== null) {
    const settle = state.settlements[String(preferredSettlement)];
    if (settle && settle.tiles.length > 0) return settle.tiles[0];
  }
  const owned = findReligionTiles(state, religionId);
  return owned.length > 0 ? owned[0].tileIndex : null;
}

export function registerMartyrdom(state, tileIndex, defender) {
  const ts = state.tileStates[String(tileIndex)];
  if (!ts) return null;
  ts.martyrBonus = 0.65;
  ts.martyrFloor = 0;
  ts.martyrTurnsLeft = 12;

  const settle = state.settlements[String(ts.settlementId)];
  const entry = {
    id: `martyr-${state.turn}-${tileIndex}-${(state.martyrdoms?.length ?? 0) + 1}`,
    tileIndex,
    settlementId: ts.settlementId,
    religionId: defender.religionId,
    turn: state.turn,
    turnsLeft: 12,
    codified: false,
    title: `Deeds of the Martyr (${settle?.name ?? "Field"})`
  };
  if (!state.martyrdoms) state.martyrdoms = [];
  state.martyrdoms.push(entry);
  addCanon(
    state,
    "martyrdom",
    tileIndex,
    defender.religionId,
    defender.id,
    `Unarmed proselytizer martyred at ${settle?.name ?? "the border"}.`
  );
  return entry;
}

export function tickMartyrdoms(state) {
  const keys = Object.keys(state.tileStates);
  for (let i = 0; i < keys.length; i++) {
    const ts = state.tileStates[keys[i]];
    if ((ts.martyrTurnsLeft ?? 0) > 0) {
      ts.martyrTurnsLeft = Math.max(0, ts.martyrTurnsLeft - 1);
      const decayed = Number((0.65 * (ts.martyrTurnsLeft / 12)).toFixed(3));
      ts.martyrBonus = Math.max(ts.martyrFloor ?? 0, decayed);
    } else if ((ts.martyrFloor ?? 0) > 0) {
      ts.martyrBonus = Math.max(ts.martyrBonus ?? 0, ts.martyrFloor);
    } else {
      ts.martyrBonus = 0;
    }
  }
  const list = state.martyrdoms ?? [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const ts = state.tileStates[String(m.tileIndex)];
    m.turnsLeft = ts ? ts.martyrTurnsLeft : 0;
  }
}

export function codifyDeedsOfMartyr(state, martyrdomId = null, religionId = 0) {
  const list = state.martyrdoms ?? [];
  const target =
    (martyrdomId && list.find((m) => m.id === martyrdomId && m.religionId === religionId && !m.codified)) ||
    list.find((m) => m.religionId === religionId && !m.codified);
  if (!target) return { ok: false, reason: "no_uncodified_martyr" };

  const discount = hasFaithStructure(state, religionId, "scriptorium") ? 0.5 : 1.0;
  const cost = Math.round(30 * discount);
  const treasury = getTreasury(state, religionId);
  if (treasury < cost) return { ok: false, reason: "insufficient_treasury" };

  setTreasury(state, religionId, treasury - cost);
  target.codified = true;
  const ts = state.tileStates[String(target.tileIndex)];
  if (ts) {
    ts.martyrFloor = 0.2;
    ts.martyrBonus = Math.max(ts.martyrBonus ?? 0, 0.2);
  }

  state.scripture.chapters.push({
    id: `chap-${state.scripture.chapters.length + 1}`,
    kind: "deeds_of_the_martyr",
    title: target.title,
    turn: state.turn,
    tileIndex: target.tileIndex
  });
  state.scripture.lockStrength = (state.scripture.lockStrength ?? 0) + 1;

  addCanon(
    state,
    "deeds_of_martyr",
    target.tileIndex,
    religionId,
    null,
    `Codified ${target.title} into scripture (lock ${state.scripture.lockStrength}).`
  );
  return {
    ok: true,
    cost,
    title: target.title,
    lockStrength: state.scripture.lockStrength
  };
}

export function getSynodBudget(state) {
  return Math.max(1, 4 - (state.scripture?.lockStrength ?? 0));
}

export function conveneSynod(state, sliderDeltas, config) {
  if (state.activeSynod && state.turn < state.activeSynod.nextAllowedTurn) {
    return { ok: false, reason: "synod_cooldown", nextTurn: state.activeSynod.nextAllowedTurn };
  }

  const budget = getSynodBudget(state);
  let shiftMagnitude = 0;
  const applied = {};

  for (let i = 0; i < DOGMA_KEYS.length; i++) {
    const k = DOGMA_KEYS[i];
    const delta = Math.round(Number(sliderDeltas?.[k] ?? 0));
    if (delta !== 0) {
      shiftMagnitude += Math.abs(delta);
      applied[k] = delta;
    }
  }

  if (shiftMagnitude === 0) return { ok: false, reason: "empty_shift" };
  if (shiftMagnitude > budget) return { ok: false, reason: "exceeds_lock_budget", budget };

  const discount =
    hasFaithStructure(state, 0, "seminary") || hasFaithStructure(state, 0, "ecclesiastical_court")
      ? 32
      : 45;
  if (state.treasury < discount) return { ok: false, reason: "insufficient_treasury" };

  setTreasury(state, 0, state.treasury - discount);
  const playerFaith = state.religions["0"];
  for (let i = 0; i < DOGMA_KEYS.length; i++) {
    const k = DOGMA_KEYS[i];
    if (applied[k]) {
      playerFaith.dogma[k] = clampSlider((playerFaith.dogma[k] ?? 0) + applied[k]);
    }
  }
  playerFaith.extremism = countExtremism(playerFaith.dogma);

  const playerTiles = findReligionTiles(state, 0);
  for (let i = 0; i < playerTiles.length; i++) {
    const ts = playerTiles[i];
    const hasScriptorium = ts.structures.includes("scriptorium") || ts.structures.includes("monastery");
    const shock = shiftMagnitude * (hasScriptorium ? 3.5 : 6.5);
    ts.drift = clamp(Number(((ts.drift ?? 0) + shock).toFixed(1)), 0, 100);
  }

  const parts = Object.keys(applied).map((k) => `${k} ${applied[k] > 0 ? "+" : ""}${applied[k]}`);
  const summary = parts.join(", ");
  state.activeSynod = {
    convenedTurn: state.turn,
    nextAllowedTurn: state.turn + 3,
    shiftMagnitude,
    summary
  };

  addCanon(state, "synod", null, 0, null, `Synod adjusted dogma: ${summary}.`);
  return { ok: true, cost: discount, shiftMagnitude, summary, configUsed: Boolean(config) };
}

export function getUnboundShrineTiles(state, religionId = 0) {
  const bound = new Set();
  const circuits = state.pilgrimages ?? [];
  for (let i = 0; i < circuits.length; i++) {
    if (circuits[i].religionId !== religionId) continue;
    for (let j = 0; j < circuits[i].shrineTiles.length; j++) {
      bound.add(circuits[i].shrineTiles[j]);
    }
  }
  const tiles = findReligionTiles(state, religionId);
  const free = [];
  for (let i = 0; i < tiles.length; i++) {
    if (tiles[i].structures.includes("shrine") && !bound.has(tiles[i].tileIndex)) {
      free.push(tiles[i].tileIndex);
    }
  }
  return free;
}

export function canonizeLivingSaint(state, religionId = 0, config) {
  const freeShrines = getUnboundShrineTiles(state, religionId);
  if (freeShrines.length < 3) return { ok: false, reason: "needs_three_shrines", have: freeShrines.length };

  const trio = freeShrines.slice(0, 3);
  const conlang = makeScopedConlang(state, `saint:${religionId}:${state.turn}:${trio[0]}`);
  const saintName = conlang.nextSaintName();
  const size = state.grid.size;
  const gx = trio[0] % size;
  const gy = (trio[0] - gx) / size;
  const spec = config?.units?.saint ?? { mp: 4.5, hp: 30 };
  const unitId = `u-saint-${religionId}-${state.turn}-${Object.keys(state.units).length + 1}`;
  const rel = state.religions[String(religionId)];

  state.units[unitId] = {
    id: unitId,
    religionId,
    isPlayer: Boolean(rel?.isPlayer),
    type: "saint",
    role: "proselytizer",
    gx,
    gy,
    mp: spec.mp,
    maxMp: spec.mp,
    hp: spec.hp,
    maxHp: spec.hp,
    originSettlementId: state.tileStates[String(trio[0])]?.settlementId ?? null,
    saintName,
    shrineTiles: trio
  };

  if (!state.pilgrimages) state.pilgrimages = [];
  const circuit = {
    id: `pilg-${religionId}-${state.turn}-${state.pilgrimages.length + 1}`,
    religionId,
    saintId: unitId,
    saintName,
    shrineTiles: trio,
    period: 3,
    lastPulseTurn: state.turn
  };
  state.pilgrimages.push(circuit);

  addCanon(
    state,
    "saint_canonized",
    trio[0],
    religionId,
    unitId,
    `Living Saint ${saintName} arose across three consecrated shrines.`
  );
  return { ok: true, unitId, saintName, shrineTiles: trio };
}

export function toggleSaintRole(state, unitId, config) {
  const unit = state.units[unitId];
  if (!unit || unit.type !== "saint") return { ok: false, reason: "not_saint" };
  unit.role = unit.role === "zealot" ? "proselytizer" : "zealot";
  const mp = config?.units?.saint?.mp ?? 4.5;
  unit.maxMp = mp;
  return { ok: true, role: unit.role, saintName: unit.saintName };
}

export function tickPilgrimages(state) {
  const circuits = state.pilgrimages ?? [];
  const pulses = [];
  for (let i = 0; i < circuits.length; i++) {
    const p = circuits[i];
    if (state.turn - p.lastPulseTurn < p.period) continue;
    p.lastPulseTurn = state.turn;
    setTreasury(state, p.religionId, getTreasury(state, p.religionId) + 12);

    const touchedSettlements = new Set();
    for (let s = 0; s < p.shrineTiles.length; s++) {
      const ts = state.tileStates[String(p.shrineTiles[s])];
      if (ts) touchedSettlements.add(ts.settlementId);
    }

    touchedSettlements.forEach((sid) => {
      const settle = state.settlements[String(sid)];
      if (!settle) return;
      settle.unrest = clamp(Number((settle.unrest - 6).toFixed(1)), 0, 100);
      for (let t = 0; t < settle.tiles.length; t++) {
        const ts = state.tileStates[String(settle.tiles[t])];
        if (!ts) continue;
        if (ts.dominantReligionId === p.religionId) {
          ts.drift = clamp(Number(((ts.drift ?? 0) - 18).toFixed(1)), 0, 100);
        } else if (ts.candidateReligionId === p.religionId) {
          ts.progress = clamp(Number((ts.progress + 12).toFixed(1)), 0, 100);
        }
      }
    });

    pulses.push({ saintName: p.saintName, religionId: p.religionId });
    addCanon(
      state,
      "pilgrimage_pulse",
      p.shrineTiles[0],
      p.religionId,
      p.saintId,
      `Pilgrimage pulse honored ${p.saintName} (+12 offerings, drift eased).`
    );
  }
  return pulses;
}

function spawnSchismFromTile(state, parentReligionId, originTile, config) {
  const parentTiles = findReligionTiles(state, parentReligionId);
  if (parentTiles.length < 2) return null;

  const size = state.grid.size;
  const breakaway = [originTile];
  const seen = new Set([originTile.tileIndex]);
  const queue = [originTile];

  while (queue.length > 0 && breakaway.length < parentTiles.length - 1) {
    const cur = queue.shift();
    const cx = cur.tileIndex % size;
    const cy = (cur.tileIndex - cx) / size;
    for (let d = 0; d < 4; d++) {
      const nx = cx + EDGE_DIRS[d][0];
      const ny = cy + EDGE_DIRS[d][1];
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const ni = ny * size + nx;
      if (seen.has(ni)) continue;
      const nts = state.tileStates[String(ni)];
      if (nts && nts.dominantReligionId === parentReligionId && (nts.drift ?? 0) >= 65) {
        seen.add(ni);
        breakaway.push(nts);
        queue.push(nts);
        if (breakaway.length >= parentTiles.length - 1) break;
      }
    }
  }

  const nextId =
    Math.max(
      0,
      ...Object.keys(state.religions).map((k) => Number(k))
    ) + 1;
  const conlang = makeScopedConlang(state, `schism:${parentReligionId}:${state.turn}:${originTile.tileIndex}`);
  const names = conlang.nextReligionNames();
  const parentRel = state.religions[String(parentReligionId)];
  const settle = state.settlements[String(originTile.settlementId)];
  const sectDogma = { ...parentRel.dogma };

  const ranked = DOGMA_KEYS.slice().sort(
    (a, b) =>
      Math.abs((settle?.needs?.[b] ?? 0) - (sectDogma[b] ?? 0)) -
      Math.abs((settle?.needs?.[a] ?? 0) - (sectDogma[a] ?? 0))
  );
  for (let i = 0; i < 3; i++) {
    const k = ranked[i];
    const target = settle?.needs?.[k] ?? 0;
    const step = target >= sectDogma[k] ? 2 : -2;
    sectDogma[k] = clampSlider(sectDogma[k] + step);
  }

  state.religions[String(nextId)] = {
    id: nextId,
    isPlayer: false,
    parentReligionId,
    name: names.religionName,
    adherentName: names.adherentName,
    color: FAITH_COLORS[nextId % FAITH_COLORS.length],
    originSettlementId: originTile.settlementId,
    treasury: 55,
    dogma: sectDogma,
    extremism: countExtremism(sectDogma)
  };

  for (let i = 0; i < breakaway.length; i++) {
    const ts = breakaway[i];
    ts.dominantReligionId = nextId;
    ts.progress = 100;
    ts.candidateReligionId = null;
    ts.drift = 0;
    ts.dogma = { ...sectDogma };
  }

  const gx = originTile.tileIndex % size;
  const gy = (originTile.tileIndex - gx) / size;
  const uid = `u-schism-${nextId}-${state.turn}`;
  const spec = config?.units?.proselytizer ?? { mp: 3.0, hp: 12 };
  state.units[uid] = {
    id: uid,
    religionId: nextId,
    isPlayer: false,
    type: "proselytizer",
    role: "proselytizer",
    gx,
    gy,
    mp: spec.mp,
    maxMp: spec.mp,
    hp: spec.hp,
    maxHp: spec.hp,
    originSettlementId: originTile.settlementId,
    saintName: null,
    shrineTiles: null
  };

  addCanon(
    state,
    "schism",
    originTile.tileIndex,
    nextId,
    uid,
    `Schism in ${settle?.name ?? "province"}: ${names.religionName} split from ${parentRel.name}.`
  );
  return { religionId: nextId, name: names.religionName, tileCount: breakaway.length };
}

export function tickHeresyDriftAndSchisms(state, config) {
  const size = state.grid.size;
  const anchors = new Map();
  const relKeys = Object.keys(state.religions);
  for (let i = 0; i < relKeys.length; i++) {
    const rid = Number(relKeys[i]);
    anchors.set(rid, findAnchorTileIndex(state, rid));
  }

  const triggered = [];
  const tileKeys = Object.keys(state.tileStates);
  for (let i = 0; i < tileKeys.length; i++) {
    const ts = state.tileStates[tileKeys[i]];
    if (ts.dominantReligionId === null) {
      ts.drift = 0;
      continue;
    }
    const rel = state.religions[String(ts.dominantReligionId)];
    const settle = state.settlements[String(ts.settlementId)];
    if (!rel || !settle) continue;

    const anchorIdx = anchors.get(ts.dominantReligionId) ?? ts.tileIndex;
    const ax = anchorIdx % size;
    const ay = (anchorIdx - ax) / size;
    const tx = ts.tileIndex % size;
    const ty = (ts.tileIndex - tx) / size;
    const normDist = (Math.abs(tx - ax) + Math.abs(ty - ay)) / Math.max(8, size * 0.45);
    const dogmaGap = vectorDistance(ts.dogma, rel.dogma);
    const needGap = vectorDistance(ts.dogma, settle.needs);

    let mult = 1.0;
    for (let s = 0; s < ts.structures.length; s++) {
      mult *= config?.structures?.[ts.structures[s]]?.driftMultiplier ?? 1.0;
    }

    let neighborRetention = 0;
    for (let d = 0; d < 4; d++) {
      const nx = tx + EDGE_DIRS[d][0];
      const ny = ty + EDGE_DIRS[d][1];
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const nts = state.tileStates[String(ny * size + nx)];
      if (nts && nts.dominantReligionId === ts.dominantReligionId) {
        for (let s = 0; s < nts.structures.length; s++) {
          neighborRetention += config?.structures?.[nts.structures[s]]?.retentionBonus ?? 0;
        }
      }
    }
    mult *= Math.max(0.45, 1 - Math.min(0.55, neighborRetention));

    if (rel.isPlayer) {
      mult *= Math.max(0.45, 1 - (state.scripture?.lockStrength ?? 0) * 0.12);
    }

    const rawDelta =
      normDist * 4.2 +
      dogmaGap * 0.55 +
      Math.max(0, needGap - 4.5) * 0.45 +
      (settle.unrest ?? 0) * 0.14 -
      2.4;
    const delta = rawDelta > 0 ? rawDelta * mult : rawDelta;
    ts.drift = clamp(Number(((ts.drift ?? 0) + delta).toFixed(1)), 0, 100);

    if (ts.drift >= 100) {
      const schism = spawnSchismFromTile(state, ts.dominantReligionId, ts, config);
      if (schism) triggered.push(schism);
    }
  }
  return triggered;
}

export function performSyncretism(state, tileIndex, religionId = 0) {
  const ts = state.tileStates[String(tileIndex)];
  if (!ts) return { ok: false, reason: "invalid_tile" };
  if (ts.dominantReligionId === religionId) return { ok: false, reason: "already_owned" };

  const settle = state.settlements[String(ts.settlementId)];
  const hasPresenceInSettlement = settle.tiles.some(
    (idx) => state.tileStates[String(idx)]?.dominantReligionId === religionId
  );
  const size = state.grid.size;
  const tx = tileIndex % size;
  const ty = (tileIndex - tx) / size;
  const hasUnitHere = Object.values(state.units).some(
    (u) => u.religionId === religionId && u.gx === tx && u.gy === ty
  );
  if (!hasPresenceInSettlement && !hasUnitHere) {
    return { ok: false, reason: "no_local_presence" };
  }

  const cost = 35;
  const treasury = getTreasury(state, religionId);
  if (treasury < cost) return { ok: false, reason: "insufficient_treasury" };

  setTreasury(state, religionId, treasury - cost);
  const faith = state.religions[String(religionId)];
  const blended = {};
  for (let i = 0; i < DOGMA_KEYS.length; i++) {
    const k = DOGMA_KEYS[i];
    const own = faith.dogma[k] ?? 0;
    const local = ts.dogma[k] ?? 0;
    blended[k] = clampSlider(own + (local - own) * 0.35);
    faith.dogma[k] = blended[k];
  }
  faith.extremism = countExtremism(faith.dogma);

  ts.dominantReligionId = religionId;
  ts.progress = 100;
  ts.candidateReligionId = null;
  ts.drift = 0;
  ts.syncretic = true;
  ts.dogma = { ...blended };
  settle.unrest = clamp(Number((settle.unrest - 12).toFixed(1)), 0, 100);

  addCanon(
    state,
    "syncretism",
    tileIndex,
    religionId,
    null,
    `Syncretic synthesis integrated a quarter of ${settle.name}.`
  );
  return { ok: true, cost, settlementName: settle.name };
}

export function runInquisition(state, tileIndex, config, religionId = 0) {
  const ts = state.tileStates[String(tileIndex)];
  if (!ts || ts.dominantReligionId !== religionId) {
    return { ok: false, reason: "not_converted" };
  }
  const settle = state.settlements[String(ts.settlementId)];
  const hasCourt = settle.tiles.some((idx) =>
    state.tileStates[String(idx)]?.structures.includes("ecclesiastical_court")
  );
  if (!hasCourt) return { ok: false, reason: "missing_court" };

  const cost = 30;
  const treasury = getTreasury(state, religionId);
  if (treasury < cost) return { ok: false, reason: "insufficient_treasury" };

  setTreasury(state, religionId, treasury - cost);
  const faith = state.religions[String(religionId)];
  ts.drift = clamp(Number(((ts.drift ?? 0) - 55).toFixed(1)), 0, 100);
  ts.dogma = { ...faith.dogma };
  faith.extremism = (faith.extremism ?? 0) + 1;
  settle.unrest = clamp(Number((settle.unrest + 14).toFixed(1)), 0, 100);

  const size = state.grid.size;
  const tx = tileIndex % size;
  const ty = (tileIndex - tx) / size;
  let expelled = 0;
  const unitKeys = Object.keys(state.units);
  for (let i = 0; i < unitKeys.length; i++) {
    const u = state.units[unitKeys[i]];
    if (!u || u.religionId === religionId || u.gx !== tx || u.gy !== ty) continue;
    let moved = false;
    for (let d = 0; d < 4; d++) {
      const nx = tx + EDGE_DIRS[d][0];
      const ny = ty + EDGE_DIRS[d][1];
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const tName = TERRAIN_NAMES[state.grid.terrain[ny * size + nx]];
      if (config?.terrain?.[tName]?.passable) {
        u.gx = nx;
        u.gy = ny;
        moved = true;
        break;
      }
    }
    if (!moved) {
      u.hp -= 8;
      if (u.hp <= 0) delete state.units[unitKeys[i]];
    }
    expelled++;
  }

  addCanon(
    state,
    "inquisition",
    tileIndex,
    religionId,
    null,
    `Inquisition purged drift in ${settle.name} (unrest +14).`
  );
  return { ok: true, cost, drift: ts.drift, unrest: settle.unrest, expelled };
}

export function launchReformation(state, tileIndex, religionId = 0) {
  const ts = state.tileStates[String(tileIndex)];
  if (!ts || ts.dominantReligionId !== religionId) {
    return { ok: false, reason: "not_converted" };
  }
  const cost = 60;
  const treasury = getTreasury(state, religionId);
  if (treasury < cost) return { ok: false, reason: "insufficient_treasury" };

  setTreasury(state, religionId, treasury - cost);
  const faith = state.religions[String(religionId)];
  const settle = state.settlements[String(ts.settlementId)];

  if (faith.isPlayer) {
    state.holyCitySettlementId = ts.settlementId;
    state.scripture.lockStrength = Math.max(0, (state.scripture.lockStrength ?? 0) - 2);
  }
  faith.extremism = 0;

  const gaps = DOGMA_KEYS.slice().sort(
    (a, b) =>
      Math.abs((settle.needs[b] ?? 0) - (faith.dogma[b] ?? 0)) -
      Math.abs((settle.needs[a] ?? 0) - (faith.dogma[a] ?? 0))
  );
  for (let i = 0; i < 2; i++) {
    const k = gaps[i];
    const diff = (settle.needs[k] ?? 0) - (faith.dogma[k] ?? 0);
    if (diff !== 0) {
      faith.dogma[k] = clampSlider((faith.dogma[k] ?? 0) + (diff > 0 ? 1 : -1));
    }
  }

  const owned = findReligionTiles(state, religionId);
  for (let i = 0; i < owned.length; i++) {
    const tile = owned[i];
    if (tile.settlementId === ts.settlementId) {
      tile.drift = 0;
      tile.dogma = { ...faith.dogma };
    } else {
      tile.drift = clamp(Number(((tile.drift ?? 0) * 0.4).toFixed(1)), 0, 100);
    }
  }

  addCanon(
    state,
    "reformation",
    tileIndex,
    religionId,
    null,
    `Reformation proclaimed ${settle.name} the Holy City.`
  );
  return {
    ok: true,
    cost,
    holyCityName: settle.name,
    lockStrength: state.scripture.lockStrength
  };
}
