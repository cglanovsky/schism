import { TERRAIN_NAMES, SHORE_BITS, generateMap } from "./mapgen.js";
import {
  FOG_STATE,
  VISION_RADIUS,
  createSpriteRegistry,
  createChunkedRenderer,
  updateFogOfWar
} from "./renderer.js";
import { buildCampaignState } from "./state.js";
import {
  getReachableTiles,
  moveUnit,
  computeConversionPreview,
  convertTile,
  attackUnit,
  buildStructure,
  trainUnit,
  endTurn
} from "./simulation.js";

const sizeSelect = document.getElementById("size-select");
const seedInput = document.getElementById("seed-input");
const rerollBtn = document.getElementById("reroll-btn");
const generateBtn = document.getElementById("generate-btn");
const fogToggleBtn = document.getElementById("fog-toggle-btn");
const centerBtn = document.getElementById("center-btn");
const endTurnBtn = document.getElementById("end-turn-btn");
const statusLine = document.getElementById("status-line");
const hudSummary = document.getElementById("hud-summary");
const convertBtn = document.getElementById("convert-btn");
const structureSelect = document.getElementById("structure-select");
const buildBtn = document.getElementById("build-btn");
const trainProsBtn = document.getElementById("train-pros-btn");
const trainZealotBtn = document.getElementById("train-zealot-btn");
const spriteTargetSelect = document.getElementById("sprite-target");
const spriteFileInput = document.getElementById("sprite-file");
const spriteClearBtn = document.getElementById("sprite-clear");
const canvas = document.getElementById("map-canvas");
const tileBody = document.getElementById("tile-body");

let appConfig = null;
let langConfig = null;
let spriteRegistry = null;
let renderer = null;
let state = null;
let fogEnabled = true;
let activeUnitId = null;
let selectedTile = null;
let hoveredTile = null;

let dragging = false;
let movedDuringDrag = false;
let lastPointerX = 0;
let lastPointerY = 0;

function formatShoreBits(mask) {
  if (mask === 0) return "none (0)";
  const sides = [];
  if (mask & SHORE_BITS.NE) sides.push("NE");
  if (mask & SHORE_BITS.SE) sides.push("SE");
  if (mask & SHORE_BITS.SW) sides.push("SW");
  if (mask & SHORE_BITS.NW) sides.push("NW");
  return `${sides.join(" | ")} (${mask})`;
}

function getAllUnits() {
  return Object.values(state?.units ?? {});
}

function syncUnitsAndReachable() {
  if (!state) return;
  const list = getAllUnits();
  renderer.setUnits(list);
  const active = activeUnitId ? state.units[activeUnitId] : null;
  if (active && active.isPlayer) {
    const map = getReachableTiles(state, active.id, appConfig);
    renderer.setReachableTiles(new Set(map.keys()));
  } else {
    renderer.setReachableTiles(new Set());
  }
}

function buildVisionSources() {
  const sources = [];
  const units = getAllUnits();
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (!u.isPlayer) continue;
    sources.push({
      gx: u.gx,
      gy: u.gy,
      radius: VISION_RADIUS[u.type] ?? VISION_RADIUS.proselytizer
    });
  }
  const size = state.grid.size;
  const tileKeys = Object.keys(state.tileStates);
  for (let i = 0; i < tileKeys.length; i++) {
    const ts = state.tileStates[tileKeys[i]];
    if (ts.dominantReligionId === 0) {
      const gx = ts.tileIndex % size;
      const gy = (ts.tileIndex - gx) / size;
      sources.push({ gx, gy, radius: VISION_RADIUS.settlementTile });
    }
  }
  return sources;
}

function refreshFog() {
  const dirty = updateFogOfWar(state, buildVisionSources());
  renderer.markChunksDirty(dirty);
}

function refreshHud() {
  if (!state) return;
  const faith = state.religions["0"];
  const active = activeUnitId ? state.units[activeUnitId] : null;
  const mpText = active ? `${active.type} (${active.mp.toFixed(1)}/${active.maxMp.toFixed(1)} MP)` : "No unit selected";
  hudSummary.textContent = `Turn ${state.turn} · Treasury ${state.treasury} · ${faith.name} (${faith.adherentName}) · ${mpText}`;
}

function refreshActionButtons() {
  if (!state || !selectedTile) {
    convertBtn.disabled = true;
    buildBtn.disabled = true;
    trainProsBtn.disabled = true;
    trainZealotBtn.disabled = true;
    return;
  }
  const active = activeUnitId ? state.units[activeUnitId] : null;
  const activeOnSelected =
    active &&
    active.isPlayer &&
    active.gy * state.grid.size + active.gx === selectedTile.index;
  const preview =
    activeOnSelected && active.mp >= 0.5
      ? computeConversionPreview(state, active.id, selectedTile.index, appConfig)
      : { ok: false };
  convertBtn.disabled = !preview.ok;
  convertBtn.textContent = preview.ok ? `Convert Tile (+${preview.gain}%)` : "Convert Tile";

  const ts = state.tileStates[String(selectedTile.index)];
  const ownedByPlayer = Boolean(ts && ts.dominantReligionId === 0);
  const chosenStructure = structureSelect.value;
  const sSpec = appConfig.structures[chosenStructure];
  buildBtn.disabled =
    !ownedByPlayer ||
    !sSpec ||
    ts.structures.includes(chosenStructure) ||
    state.treasury < sSpec.cost;
  buildBtn.textContent = sSpec ? `Build ${sSpec.label} (${sSpec.cost})` : "Build Structure";

  const prosDiscount = ownedByPlayer && ts.structures.includes("seminary") ? 0.8 : 1.0;
  const prosCost = Math.round(appConfig.units.proselytizer.cost * prosDiscount);
  trainProsBtn.disabled = !ownedByPlayer || state.treasury < prosCost;
  trainProsBtn.textContent = `Train Proselytizer (${prosCost})`;

  const hasOrder = ownedByPlayer && ts.structures.includes("militant_order");
  trainZealotBtn.disabled = !hasOrder || state.treasury < appConfig.units.zealot.cost;
  trainZealotBtn.textContent = `Train Zealot (${appConfig.units.zealot.cost})`;
}

function renderTileInspector(tile) {
  tileBody.replaceChildren();
  if (!tile || !state) return;

  const { size, terrain, shoreEdges, fog, settlementId } = state.grid;
  const idx = tile.gy * size + tile.gx;
  const hidden = fogEnabled && fog[idx] === FOG_STATE.UNEXPLORED;
  const terrainName = TERRAIN_NAMES[terrain[idx]];
  const terrainInfo = appConfig.terrain[terrainName];
  const sid = settlementId[idx];
  const settle = sid !== -1 ? state.settlements[String(sid)] : null;
  const ts = sid !== -1 ? state.tileStates[String(idx)] : null;
  const domFaith =
    ts && ts.dominantReligionId !== null ? state.religions[String(ts.dominantReligionId)] : null;

  const rows = [
    ["Coords", `(${tile.gx}, ${tile.gy})`],
    ["Terrain", hidden ? "Unexplored" : terrainName],
    ["Move Cost", hidden ? "—" : terrainInfo.passable ? `${terrainInfo.mpCost.toFixed(1)} MP` : "Impassable"],
    ["shoreEdges", hidden ? "—" : formatShoreBits(shoreEdges[idx])],
    [
      "Settlement",
      hidden || !settle ? "Wilderness" : `${settle.name} (${settle.tier}, ${settle.tiles.length} tiles)`
    ],
    ["Tile Pop / Depth", hidden || !ts ? "—" : `${ts.pop} (d=${ts.edgeDepth})`],
    ["Tile Faith", hidden || !ts ? "—" : domFaith ? `${domFaith.name}` : `Folk (${ts.progress.toFixed(0)}%)`],
    ["Unrest", hidden || !settle ? "—" : `${settle.unrest.toFixed(1)} / 100`],
    [
      "Structures",
      hidden || !ts || ts.structures.length === 0
        ? "None"
        : ts.structures.map((k) => appConfig.structures[k]?.label ?? k).join(", ")
    ]
  ];

  for (let i = 0; i < rows.length; i++) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    const td = document.createElement("td");
    th.textContent = rows[i][0];
    td.textContent = rows[i][1];
    tr.append(th, td);
    tileBody.append(tr);
  }
  refreshActionButtons();
}

function populateStructureOptions() {
  structureSelect.replaceChildren();
  const keys = Object.keys(appConfig.structures);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const opt = document.createElement("option");
    opt.value = k;
    opt.textContent = `${appConfig.structures[k].label} (${appConfig.structures[k].cost})`;
    structureSelect.append(opt);
  }
}

function startNewCampaign() {
  const seed = seedInput.value.trim() || "schism-1042";
  const world = generateMap(sizeSelect.value, seed, appConfig, langConfig);
  state = buildCampaignState(world, appConfig);
  activeUnitId = "u-player-0";
  const startUnit = state.units[activeUnitId];
  selectedTile = {
    gx: startUnit.gx,
    gy: startUnit.gy,
    index: startUnit.gy * state.grid.size + startUnit.gx
  };
  hoveredTile = selectedTile;

  renderer.setWorld(state);
  renderer.setTileOverlayProvider((tileIdx) => {
    const ts = state.tileStates[String(tileIdx)];
    if (!ts) return null;
    return {
      faithColor:
        ts.dominantReligionId !== null
          ? state.religions[String(ts.dominantReligionId)]?.color ?? null
          : null,
      structureCount: ts.structures.length
    };
  });
  renderer.setSelectedTile(selectedTile);
  renderer.setHoveredTile(hoveredTile);
  refreshFog();
  syncUnitsAndReachable();
  renderer.centerOnTile(startUnit.gx, startUnit.gy);
  refreshHud();
  renderTileInspector(selectedTile);
  statusLine.textContent = "Select a highlighted tile to move your proselytizer onto the neighboring hamlet.";
  window.schismState = state;
}

function findUnitAt(gx, gy) {
  const units = getAllUnits();
  for (let i = 0; i < units.length; i++) {
    if (units[i].gx === gx && units[i].gy === gy) return units[i];
  }
  return null;
}

function handleTileClick(tile) {
  selectedTile = tile;
  renderer.setSelectedTile(tile);

  const unitHere = findUnitAt(tile.gx, tile.gy);
  if (unitHere && unitHere.isPlayer) {
    activeUnitId = unitHere.id;
    syncUnitsAndReachable();
    refreshHud();
    renderTileInspector(tile);
    statusLine.textContent = `Selected ${unitHere.type} (${unitHere.mp.toFixed(1)} MP left).`;
    return;
  }

  const active = activeUnitId ? state.units[activeUnitId] : null;
  if (active && active.isPlayer && unitHere && !unitHere.isPlayer) {
    const atk = attackUnit(state, active.id, unitHere.id, appConfig);
    if (atk.ok) {
      syncUnitsAndReachable();
      refreshHud();
      renderTileInspector(tile);
      statusLine.textContent = atk.defeated
        ? `Defeated rival unit (${atk.damage} dmg).`
        : `Struck rival unit for ${atk.damage} damage.`;
      return;
    }
  }

  if (active && active.isPlayer) {
    const moved = moveUnit(state, active.id, tile.index, appConfig);
    if (moved.ok) {
      refreshFog();
      syncUnitsAndReachable();
      refreshHud();
      renderTileInspector(tile);
      statusLine.textContent = `Moved ${active.type} (${moved.remainingMp.toFixed(1)} MP remaining).`;
      return;
    }
  }

  renderTileInspector(tile);
}

function attachEvents() {
  canvas.addEventListener("pointerdown", (event) => {
    dragging = true;
    movedDuringDrag = false;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    canvas.setPointerCapture(event.pointerId);
  });

  canvas.addEventListener("pointermove", (event) => {
    if (dragging) {
      const dx = event.clientX - lastPointerX;
      const dy = event.clientY - lastPointerY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) movedDuringDrag = true;
      lastPointerX = event.clientX;
      lastPointerY = event.clientY;
      renderer.panByScreenDelta(dx, dy);
    }
    const picked = renderer.pickTile(event.clientX, event.clientY);
    if (picked?.gx !== hoveredTile?.gx || picked?.gy !== hoveredTile?.gy) {
      hoveredTile = picked;
      renderer.setHoveredTile(picked);
    }
  });

  canvas.addEventListener("pointerup", (event) => {
    if (!dragging) return;
    dragging = false;
    if (!movedDuringDrag) {
      const picked = renderer.pickTile(event.clientX, event.clientY);
      if (picked) handleTileClick(picked);
    }
  });

  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      renderer.zoomAt(event.clientX, event.clientY, event.deltaY < 0 ? 1.14 : 1 / 1.14);
    },
    { passive: false }
  );

  rerollBtn.addEventListener("click", () => {
    seedInput.value = `schism-${Math.floor(100000 + Math.random() * 900000)}`;
    startNewCampaign();
  });
  generateBtn.addEventListener("click", startNewCampaign);
  sizeSelect.addEventListener("change", startNewCampaign);

  fogToggleBtn.addEventListener("click", () => {
    fogEnabled = !fogEnabled;
    fogToggleBtn.textContent = fogEnabled ? "Fog: Active" : "Fog: Revealed";
    renderer.setFogEnabled(fogEnabled);
    if (selectedTile) renderTileInspector(selectedTile);
  });

  centerBtn.addEventListener("click", () => {
    const active = (activeUnitId && state.units[activeUnitId]) || state.units["u-player-0"];
    if (active) renderer.centerOnTile(active.gx, active.gy);
  });

  convertBtn.addEventListener("click", () => {
    if (!activeUnitId || !selectedTile) return;
    const res = convertTile(state, activeUnitId, selectedTile.index, appConfig);
    if (res.ok) {
      renderer.markTileDirty(selectedTile.index);
      refreshFog();
      syncUnitsAndReachable();
      refreshHud();
      renderTileInspector(selectedTile);
      statusLine.textContent = res.flipped
        ? `Tile converted (${res.penalty > 0 ? `rival treasury -${res.penalty}` : "folk joined fold"}).`
        : `Conversion progress ${res.progress.toFixed(0)}% (+${res.gain}%).`;
    }
  });

  structureSelect.addEventListener("change", refreshActionButtons);

  buildBtn.addEventListener("click", () => {
    if (!selectedTile) return;
    const key = structureSelect.value;
    const res = buildStructure(state, selectedTile.index, key, appConfig, 0);
    if (res.ok) {
      renderer.markTileDirty(selectedTile.index);
      refreshHud();
      renderTileInspector(selectedTile);
      statusLine.textContent = `Built ${appConfig.structures[key].label}.`;
    }
  });

  trainProsBtn.addEventListener("click", () => {
    if (!selectedTile) return;
    const res = trainUnit(state, selectedTile.index, "proselytizer", appConfig, 0);
    if (res.ok) {
      activeUnitId = res.unitId;
      syncUnitsAndReachable();
      refreshHud();
      renderTileInspector(selectedTile);
      statusLine.textContent = `Trained Proselytizer (-${res.cost} treasury).`;
    }
  });

  trainZealotBtn.addEventListener("click", () => {
    if (!selectedTile) return;
    const res = trainUnit(state, selectedTile.index, "zealot", appConfig, 0);
    if (res.ok) {
      activeUnitId = res.unitId;
      syncUnitsAndReachable();
      refreshHud();
      renderTileInspector(selectedTile);
      statusLine.textContent = `Trained Zealot (-${res.cost} treasury; escort/combat only).`;
    }
  });

  endTurnBtn.addEventListener("click", () => {
    const summary = endTurn(state, appConfig);
    renderer.markAllChunksDirty();
    refreshFog();
    syncUnitsAndReachable();
    refreshHud();
    if (selectedTile) renderTileInspector(selectedTile);
    statusLine.textContent = `Turn ${summary.turn} begun (+${summary.playerIncome} offerings collected).`;
  });

  spriteFileInput.addEventListener("change", async () => {
    const file = spriteFileInput.files?.[0];
    if (!file) return;
    const [category, name] = spriteTargetSelect.value.split(":");
    await spriteRegistry.setLocalFile(category, name, file);
    spriteFileInput.value = "";
  });

  spriteClearBtn.addEventListener("click", () => {
    const [category, name] = spriteTargetSelect.value.split(":");
    spriteRegistry.clearKey(category, name);
  });
}

function frameLoop() {
  renderer.render();
  requestAnimationFrame(frameLoop);
}

async function boot() {
  const [cfgRes, langRes, spriteRes] = await Promise.all([
    fetch("./data/config.json"),
    fetch("./data/language.json"),
    fetch("./data/sprites.json")
  ]);
  appConfig = await cfgRes.json();
  langConfig = await langRes.json();
  const spriteManifest = await spriteRes.json();

  populateStructureOptions();
  spriteRegistry = createSpriteRegistry(spriteManifest, () => {
    renderer.markAllChunksDirty();
  });
  renderer = createChunkedRenderer(canvas, appConfig, spriteRegistry);

  seedInput.value = "schism-1042";
  attachEvents();
  startNewCampaign();
  await spriteRegistry.loadAll();
  requestAnimationFrame(frameLoop);
}

boot();
