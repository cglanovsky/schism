import { TERRAIN_NAMES, SHORE_BITS, generateMap } from "./mapgen.js";
import {
  FOG_STATE,
  VISION_RADIUS,
  createSpriteRegistry,
  createChunkedRenderer,
  updateFogOfWar
} from "./renderer.js";
import { DOGMA_KEYS, buildCampaignState } from "./state.js";
import {
  getReachableTiles,
  moveUnit,
  computeConversionPreview,
  convertTile,
  attackUnit,
  buildStructure,
  trainUnit,
  codifyDeedsOfMartyr,
  getSynodBudget,
  conveneSynod,
  getUnboundShrineTiles,
  canonizeLivingSaint,
  toggleSaintRole,
  performSyncretism,
  runInquisition,
  launchReformation,
  endTurn
} from "./simulation.js";
import {
  AUTOSAVE_KEY,
  MANUAL_SAVE_KEY,
  saveToStorage,
  loadFromStorage,
  readSaveSummary,
  clearStorageSlot,
  parseImportedSaveText,
  downloadTextFile,
  exportSaveFile,
  formatCanonExport
} from "./storage.js";

const FOUNDER_PRESETS = {
  balanced: {
    explanatory_power: 1,
    righteousness: 0,
    code_of_ethics: 1,
    lifestyle_laws: 0,
    philosophy: 2,
    community_building: 1,
    theodicy: 0,
    teleology: 0,
    rites_of_passage: 1,
    authority: 0,
    social_pacification: 1
  },
  ascetic: {
    explanatory_power: 2,
    righteousness: 2,
    code_of_ethics: 4,
    lifestyle_laws: 4,
    philosophy: 3,
    community_building: 0,
    theodicy: 3,
    teleology: 2,
    rites_of_passage: 2,
    authority: 1,
    social_pacification: 2
  },
  militant: {
    explanatory_power: 1,
    righteousness: 4,
    code_of_ethics: -1,
    lifestyle_laws: 2,
    philosophy: -1,
    community_building: 2,
    theodicy: 1,
    teleology: 4,
    rites_of_passage: 2,
    authority: 4,
    social_pacification: -3
  }
};

const sizeSelect = document.getElementById("size-select");
const seedInput = document.getElementById("seed-input");
const rerollBtn = document.getElementById("reroll-btn");
const generateBtn = document.getElementById("generate-btn");
const founderOpenBtn = document.getElementById("founder-open-btn");
const chronicleOpenBtn = document.getElementById("chronicle-open-btn");
const fogToggleBtn = document.getElementById("fog-toggle-btn");
const overlayToggleBtn = document.getElementById("overlay-toggle-btn");
const centerBtn = document.getElementById("center-btn");
const endTurnBtn = document.getElementById("end-turn-btn");
const statusLine = document.getElementById("status-line");
const hudSummary = document.getElementById("hud-summary");
const convertBtn = document.getElementById("convert-btn");
const structureSelect = document.getElementById("structure-select");
const buildBtn = document.getElementById("build-btn");
const trainProsBtn = document.getElementById("train-pros-btn");
const trainZealotBtn = document.getElementById("train-zealot-btn");
const saintRoleBtn = document.getElementById("saint-role-btn");
const canonizeBtn = document.getElementById("canonize-btn");
const deedsBtn = document.getElementById("deeds-btn");
const syncretismBtn = document.getElementById("syncretism-btn");
const inquisitionBtn = document.getElementById("inquisition-btn");
const reformationBtn = document.getElementById("reformation-btn");
const synodBtn = document.getElementById("synod-btn");
const theologyMeta = document.getElementById("theology-meta");
const canonList = document.getElementById("canon-list");
const saveMeta = document.getElementById("save-meta");
const saveSlotBtn = document.getElementById("save-slot-btn");
const loadSlotBtn = document.getElementById("load-slot-btn");
const loadAutosaveBtn = document.getElementById("load-autosave-btn");
const clearSavesBtn = document.getElementById("clear-saves-btn");
const exportJsonBtn = document.getElementById("export-json-btn");
const importJsonInput = document.getElementById("import-json-input");
const spriteTargetSelect = document.getElementById("sprite-target");
const spriteFileInput = document.getElementById("sprite-file");
const spriteClearBtn = document.getElementById("sprite-clear");
const canvas = document.getElementById("map-canvas");
const tileBody = document.getElementById("tile-body");

const dogmaModal = document.getElementById("dogma-modal");
const dogmaModalTitle = document.getElementById("dogma-modal-title");
const dogmaModalMeta = document.getElementById("dogma-modal-meta");
const dogmaFounderFields = document.getElementById("dogma-founder-fields");
const founderFaithNameInput = document.getElementById("founder-faith-name");
const founderAdherentNameInput = document.getElementById("founder-adherent-name");
const presetBalancedBtn = document.getElementById("preset-balanced-btn");
const presetAsceticBtn = document.getElementById("preset-ascetic-btn");
const presetMilitantBtn = document.getElementById("preset-militant-btn");
const dogmaSliderList = document.getElementById("dogma-slider-list");
const dogmaCancelBtn = document.getElementById("dogma-cancel-btn");
const dogmaApplyBtn = document.getElementById("dogma-apply-btn");

const chronicleModal = document.getElementById("chronicle-modal");
const chronicleTypeFilter = document.getElementById("chronicle-type-filter");
const chronicleFaithFilter = document.getElementById("chronicle-faith-filter");
const chronicleSearchInput = document.getElementById("chronicle-search-input");
const chronicleSortBtn = document.getElementById("chronicle-sort-btn");
const chronicleExportBtn = document.getElementById("chronicle-export-btn");
const chronicleCloseBtn = document.getElementById("chronicle-close-btn");
const chronicleCountMeta = document.getElementById("chronicle-count-meta");
const chronicleEntries = document.getElementById("chronicle-entries");

let appConfig = null;
let langConfig = null;
let spriteRegistry = null;
let renderer = null;
let state = null;
let fogEnabled = true;
let overlayMode = "faith";
let activeUnitId = null;
let selectedTile = null;
let hoveredTile = null;

let dogmaModalMode = "synod";
let dogmaBaseline = {};
let dogmaDraft = {};
const dogmaControlMap = new Map();
let chronicleNewestFirst = true;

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

function getDogmaLabel(key) {
  const found = (appConfig?.dogmaAttributes ?? []).find((entry) => entry.key === key);
  return found ? found.label : key.replace(/_/g, " ");
}

function getAllUnits() {
  return Object.values(state?.units ?? {});
}

function getPlayerUnits() {
  return getAllUnits().filter((u) => u.isPlayer);
}

function countExtremism(dogma) {
  let count = 0;
  for (let i = 0; i < DOGMA_KEYS.length; i++) {
    if (Math.abs(dogma[DOGMA_KEYS[i]] ?? 0) >= 4) count++;
  }
  return count;
}

function makeOverlayProvider() {
  return (tileIdx) => {
    const ts = state.tileStates[String(tileIdx)];
    if (!ts) return null;
    return {
      hasFaith: ts.dominantReligionId !== null,
      drift: ts.drift ?? 0,
      hasMartyrAura: (ts.martyrBonus ?? 0) > 0,
      faithColor:
        ts.dominantReligionId !== null
          ? state.religions[String(ts.dominantReligionId)]?.color ?? null
          : null,
      structureCount: ts.structures.length
    };
  };
}

function persistAutosave() {
  if (!state) return;
  saveToStorage(AUTOSAVE_KEY, state);
  refreshSaveMeta();
}

function refreshSaveMeta() {
  const manual = readSaveSummary(MANUAL_SAVE_KEY);
  const auto = readSaveSummary(AUTOSAVE_KEY);
  const manualText = manual
    ? `Slot: ${manual.faithName} T${manual.turn} (${manual.seed})`
    : "Slot: empty";
  const autoText = auto
    ? `Autosave: T${auto.turn} (${auto.seed})`
    : "Autosave: empty";
  saveMeta.textContent = `${manualText} · ${autoText}`;
  loadSlotBtn.disabled = !manual;
  loadAutosaveBtn.disabled = !auto;
  clearSavesBtn.disabled = !manual && !auto;
}

function syncUnitsAndReachable() {
  if (!state) return;
  const list = getAllUnits();
  renderer.setUnits(list);
  renderer.setPilgrimages(state.pilgrimages);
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
  const unitLabel = active
    ? active.type === "saint"
      ? `${active.saintName} [${active.role}] (${active.mp.toFixed(1)} MP)`
      : `${active.type} (${active.mp.toFixed(1)}/${active.maxMp.toFixed(1)} MP)`
    : "No unit";
  hudSummary.textContent = `Turn ${state.turn} · Treasury ${state.treasury} · ${faith.name} (${faith.adherentName}) · ${unitLabel}`;
}

function refreshCanonAndTheologyMeta() {
  if (!state) return;
  const lock = state.scripture?.lockStrength ?? 0;
  const chapters = state.scripture?.chapters?.length ?? 0;
  const shrines = getUnboundShrineTiles(state, 0).length;
  const holy =
    state.holyCitySettlementId !== null
      ? state.settlements[String(state.holyCitySettlementId)]?.name ?? "None"
      : "None";
  theologyMeta.textContent = `Holy City: ${holy} · Scripture: ${chapters} ch (lock ${lock}, synod budget ${getSynodBudget(state)}) · Unbound shrines: ${shrines}/3 · Pilgrimages: ${state.pilgrimages.length}`;
  chronicleOpenBtn.textContent = `Chronicle (${state.canon.length})`;

  canonList.replaceChildren();
  const recent = state.canon.slice(-6).reverse();
  for (let i = 0; i < recent.length; i++) {
    const li = document.createElement("li");
    li.textContent = `T${recent[i].turn}: ${recent[i].text}`;
    canonList.append(li);
  }
}

function hasSynodDiscount() {
  return Object.values(state?.tileStates ?? {}).some(
    (ts) =>
      ts.dominantReligionId === 0 &&
      (ts.structures.includes("seminary") || ts.structures.includes("ecclesiastical_court"))
  );
}

function refreshActionButtons() {
  if (!state || !selectedTile) {
    convertBtn.disabled = true;
    buildBtn.disabled = true;
    trainProsBtn.disabled = true;
    trainZealotBtn.disabled = true;
    saintRoleBtn.disabled = true;
    canonizeBtn.disabled = true;
    deedsBtn.disabled = true;
    syncretismBtn.disabled = true;
    inquisitionBtn.disabled = true;
    reformationBtn.disabled = true;
    synodBtn.disabled = true;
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

  const isSaint = Boolean(active && active.isPlayer && active.type === "saint");
  saintRoleBtn.disabled = !isSaint;
  saintRoleBtn.textContent = isSaint
    ? `Saint Role: ${active.role === "zealot" ? "Zealot" : "Proselytizer"}`
    : "Toggle Saint Role";

  const freeShrines = getUnboundShrineTiles(state, 0).length;
  canonizeBtn.disabled = freeShrines < 3;
  canonizeBtn.textContent = `Canonize Saint (${Math.min(3, freeShrines)}/3 shrines)`;

  const uncodifiedMartyr = (state.martyrdoms ?? []).some((m) => m.religionId === 0 && !m.codified);
  deedsBtn.disabled = !uncodifiedMartyr || state.treasury < 15;

  const settle = ts ? state.settlements[String(ts.settlementId)] : null;
  const localPresence = Boolean(
    settle &&
      (settle.tiles.some((idx) => state.tileStates[String(idx)]?.dominantReligionId === 0) ||
        activeOnSelected)
  );
  syncretismBtn.disabled = !ts || ownedByPlayer || !localPresence || state.treasury < 35;

  const hasCourt = Boolean(
    settle &&
      settle.tiles.some((idx) =>
        state.tileStates[String(idx)]?.structures.includes("ecclesiastical_court")
      )
  );
  inquisitionBtn.disabled = !ownedByPlayer || !hasCourt || state.treasury < 30;
  reformationBtn.disabled = !ownedByPlayer || state.treasury < 60;

  const synodReady = !state.activeSynod || state.turn >= state.activeSynod.nextAllowedTurn;
  const synodCost = hasSynodDiscount() ? 32 : 45;
  synodBtn.disabled = !synodReady || state.treasury < synodCost;
  synodBtn.textContent = synodReady
    ? `Convene Synod (${synodCost})`
    : `Synod Cooldown (T${state.activeSynod.nextAllowedTurn})`;

  refreshCanonAndTheologyMeta();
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
    [
      "Tile Faith",
      hidden || !ts
        ? "—"
        : domFaith
          ? `${domFaith.name}${ts.syncretic ? " (syncretic)" : ""}`
          : `Folk (${ts.progress.toFixed(0)}%)`
    ],
    ["Heresy Drift", hidden || !ts ? "—" : `${(ts.drift ?? 0).toFixed(1)} / 100`],
    [
      "Martyr Aura",
      hidden || !ts || (ts.martyrBonus ?? 0) <= 0
        ? "None"
        : `+${Math.round(ts.martyrBonus * 100)}% (${ts.martyrTurnsLeft}t left)`
    ],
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

function populateSelectors() {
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

function buildDogmaSlidersOnce() {
  dogmaSliderList.replaceChildren();
  dogmaControlMap.clear();
  for (let i = 0; i < DOGMA_KEYS.length; i++) {
    const key = DOGMA_KEYS[i];
    const row = document.createElement("div");
    row.className = "slider-row";

    const label = document.createElement("label");
    label.htmlFor = `dogma-range-${key}`;
    label.textContent = getDogmaLabel(key);

    const range = document.createElement("input");
    range.id = `dogma-range-${key}`;
    range.type = "range";
    range.min = "-5";
    range.max = "5";
    range.step = "1";
    range.value = "0";

    const readout = document.createElement("span");
    readout.className = "slider-readout";
    readout.textContent = "0";

    range.addEventListener("input", () => {
      dogmaDraft[key] = Number(range.value);
      updateDogmaModalReadouts();
    });

    row.append(label, range, readout);
    dogmaSliderList.append(row);
    dogmaControlMap.set(key, { range, readout });
  }
}

function updateDogmaModalReadouts() {
  let totalDelta = 0;
  for (let i = 0; i < DOGMA_KEYS.length; i++) {
    const key = DOGMA_KEYS[i];
    const val = dogmaDraft[key] ?? 0;
    const base = dogmaBaseline[key] ?? 0;
    const diff = val - base;
    totalDelta += Math.abs(diff);
    const ctrl = dogmaControlMap.get(key);
    if (!ctrl) continue;
    ctrl.range.value = String(val);
    if (dogmaModalMode === "synod" && diff !== 0) {
      ctrl.readout.textContent = `${val > 0 ? "+" : ""}${val} (${diff > 0 ? "+" : ""}${diff})`;
    } else {
      ctrl.readout.textContent = val > 0 ? `+${val}` : String(val);
    }
  }

  const extremeCount = countExtremism(dogmaDraft);
  if (dogmaModalMode === "founder") {
    dogmaModalMeta.textContent = `Configure all 11 dogma axes (-5 to +5) for a new campaign on seed "${seedInput.value.trim() || "schism-1042"}". Extreme axes (|v| >= 4): ${extremeCount}.`;
    dogmaApplyBtn.disabled = false;
    dogmaApplyBtn.textContent = "Found Faith & Start";
  } else {
    const budget = getSynodBudget(state);
    const cost = hasSynodDiscount() ? 32 : 45;
    const ready = !state.activeSynod || state.turn >= state.activeSynod.nextAllowedTurn;
    dogmaModalMeta.textContent = `Shift budget: ${totalDelta} / ${budget} (lock ${state.scripture?.lockStrength ?? 0}) · Cost: ${cost} treasury · Extreme axes: ${extremeCount}.`;
    dogmaApplyBtn.disabled = !ready || state.treasury < cost || totalDelta === 0 || totalDelta > budget;
    dogmaApplyBtn.textContent = `Enact Synod (-${cost})`;
  }
}

function openDogmaModal(mode) {
  if (!state) return;
  dogmaModalMode = mode;
  const currentDogma = state.religions["0"].dogma;
  dogmaBaseline = {};
  dogmaDraft = {};
  for (let i = 0; i < DOGMA_KEYS.length; i++) {
    const key = DOGMA_KEYS[i];
    const v =
      mode === "founder"
        ? FOUNDER_PRESETS.balanced[key] ?? 0
        : currentDogma[key] ?? 0;
    dogmaBaseline[key] = mode === "founder" ? 0 : v;
    dogmaDraft[key] = v;
  }

  dogmaModalTitle.textContent =
    mode === "founder" ? "Found Faith — 11 Dogma Axes" : "Ecumenical Synod — 11 Dogma Axes";
  dogmaFounderFields.hidden = mode !== "founder";
  if (mode === "founder") {
    founderFaithNameInput.value = "";
    founderAdherentNameInput.value = "";
  }
  updateDogmaModalReadouts();
  if (typeof dogmaModal.showModal === "function") {
    dogmaModal.showModal();
  } else {
    dogmaModal.setAttribute("open", "");
  }
}

function closeDialog(dialog) {
  if (!dialog) return;
  if (typeof dialog.close === "function" && dialog.open) {
    dialog.close();
  } else {
    dialog.removeAttribute("open");
  }
}

function populateChronicleFilters() {
  const prevType = chronicleTypeFilter.value || "all";
  const prevFaith = chronicleFaithFilter.value || "all";
  const typeSet = new Set([
    "faith_founded",
    "first_conversion",
    "tile_converted",
    "structure_built",
    "martyrdom",
    "deeds_of_martyr",
    "synod",
    "saint_canonized",
    "pilgrimage_pulse",
    "schism",
    "syncretism",
    "inquisition",
    "reformation"
  ]);
  for (let i = 0; i < (state?.canon ?? []).length; i++) {
    if (state.canon[i].eventType) typeSet.add(state.canon[i].eventType);
  }

  chronicleTypeFilter.replaceChildren();
  const allTypeOpt = document.createElement("option");
  allTypeOpt.value = "all";
  allTypeOpt.textContent = "All Events";
  chronicleTypeFilter.append(allTypeOpt);
  Array.from(typeSet)
    .sort()
    .forEach((evt) => {
      const opt = document.createElement("option");
      opt.value = evt;
      opt.textContent = evt.replace(/_/g, " ");
      chronicleTypeFilter.append(opt);
    });
  chronicleTypeFilter.value = typeSet.has(prevType) ? prevType : "all";

  chronicleFaithFilter.replaceChildren();
  const allFaithOpt = document.createElement("option");
  allFaithOpt.value = "all";
  allFaithOpt.textContent = "All Faiths";
  chronicleFaithFilter.append(allFaithOpt);
  Object.values(state?.religions ?? {}).forEach((rel) => {
    const opt = document.createElement("option");
    opt.value = String(rel.id);
    opt.textContent = rel.name;
    chronicleFaithFilter.append(opt);
  });
  chronicleFaithFilter.value =
    prevFaith !== "all" && state?.religions?.[prevFaith] ? prevFaith : "all";
}

function renderChronicleList() {
  chronicleEntries.replaceChildren();
  if (!state) return;
  const typeVal = chronicleTypeFilter.value;
  const faithVal = chronicleFaithFilter.value;
  const query = chronicleSearchInput.value.trim().toLowerCase();

  let filtered = (state.canon ?? []).filter((entry) => {
    if (typeVal !== "all" && entry.eventType !== typeVal) return false;
    if (faithVal !== "all" && String(entry.religionId) !== faithVal) return false;
    if (query) {
      const hay = `t${entry.turn} ${entry.eventType} ${entry.text}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
  if (chronicleNewestFirst) filtered = filtered.slice().reverse();

  chronicleCountMeta.textContent = `Showing ${filtered.length} of ${state.canon.length} canon entries.`;

  if (filtered.length === 0) {
    const empty = document.createElement("p");
    empty.className = "meta-note";
    empty.textContent = "No canon records match the current filters.";
    chronicleEntries.append(empty);
    return;
  }

  for (let i = 0; i < filtered.length; i++) {
    const entry = filtered[i];
    const row = document.createElement("article");
    row.className = "chronicle-row";

    const head = document.createElement("div");
    head.className = "chronicle-row-head";
    const relName =
      entry.religionId !== null && entry.religionId !== undefined
        ? state.religions[String(entry.religionId)]?.name ?? `Faith ${entry.religionId}`
        : "World";
    head.textContent = `Turn ${entry.turn} · ${entry.eventType.replace(/_/g, " ")} · ${relName}`;

    const body = document.createElement("p");
    body.textContent = entry.text;

    row.append(head, body);
    if (entry.tileId !== null && entry.tileId !== undefined) {
      const jump = document.createElement("button");
      jump.type = "button";
      const size = state.grid.size;
      const gx = entry.tileId % size;
      const gy = (entry.tileId - gx) / size;
      jump.textContent = `Jump (${gx}, ${gy})`;
      jump.addEventListener("click", () => {
        selectedTile = { gx, gy, index: entry.tileId };
        renderer.setSelectedTile(selectedTile);
        renderer.centerOnTile(gx, gy);
        renderTileInspector(selectedTile);
        closeDialog(chronicleModal);
      });
      row.append(jump);
    }
    chronicleEntries.append(row);
  }
}

function openChronicleModal() {
  if (!state) return;
  populateChronicleFilters();
  renderChronicleList();
  if (typeof chronicleModal.showModal === "function") {
    chronicleModal.showModal();
  } else {
    chronicleModal.setAttribute("open", "");
  }
}

function mountLoadedState(loadedState, bannerMessage) {
  state = loadedState;
  sizeSelect.value = state.sizeKey in appConfig.mapPresets ? state.sizeKey : "small";
  seedInput.value = state.seed;
  const playerUnits = getPlayerUnits();
  const fallbackUnits = getAllUnits();
  const focusUnit = playerUnits[0] ?? fallbackUnits[0] ?? null;
  activeUnitId = focusUnit ? focusUnit.id : null;

  const size = state.grid.size;
  const gx = focusUnit ? focusUnit.gx : Math.floor(size * 0.5);
  const gy = focusUnit ? focusUnit.gy : Math.floor(size * 0.5);
  selectedTile = { gx, gy, index: gy * size + gx };
  hoveredTile = selectedTile;

  renderer.setWorld(state);
  renderer.setTileOverlayProvider(makeOverlayProvider());
  renderer.setSelectedTile(selectedTile);
  renderer.setHoveredTile(hoveredTile);
  renderer.markAllChunksDirty();
  syncUnitsAndReachable();
  renderer.centerOnTile(gx, gy);
  refreshHud();
  renderTileInspector(selectedTile);
  refreshSaveMeta();
  statusLine.textContent = bannerMessage;
  window.schismState = state;
}

function startNewCampaign(founderOptions = null) {
  const seed = seedInput.value.trim() || "schism-1042";
  const world = generateMap(sizeSelect.value, seed, appConfig, langConfig);
  state = buildCampaignState(world, appConfig, langConfig);

  if (founderOptions) {
    const faith = state.religions["0"];
    if (founderOptions.faithName) faith.name = founderOptions.faithName;
    if (founderOptions.adherentName) faith.adherentName = founderOptions.adherentName;
    if (founderOptions.dogma) {
      for (let i = 0; i < DOGMA_KEYS.length; i++) {
        const k = DOGMA_KEYS[i];
        faith.dogma[k] = Math.max(-5, Math.min(5, Math.round(founderOptions.dogma[k] ?? 0)));
      }
      faith.extremism = countExtremism(faith.dogma);
      Object.values(state.tileStates).forEach((ts) => {
        if (ts.dominantReligionId === 0) {
          ts.dogma = { ...faith.dogma };
        }
      });
    }
    state.canon.push({
      turn: state.turn,
      eventType: "faith_founded",
      tileId: state.playerStartTile ?? null,
      religionId: 0,
      unitId: "u-player-0",
      text: `Proclaimed ${faith.name} (${faith.adherentName}) with custom 11-axis dogma.`
    });
  }

  activeUnitId = "u-player-0";
  const startUnit = state.units[activeUnitId];
  selectedTile = {
    gx: startUnit.gx,
    gy: startUnit.gy,
    index: startUnit.gy * state.grid.size + startUnit.gx
  };
  hoveredTile = selectedTile;

  renderer.setWorld(state);
  renderer.setTileOverlayProvider(makeOverlayProvider());
  renderer.setSelectedTile(selectedTile);
  renderer.setHoveredTile(hoveredTile);
  refreshFog();
  syncUnitsAndReachable();
  renderer.centerOnTile(startUnit.gx, startUnit.gy);
  refreshHud();
  renderTileInspector(selectedTile);
  persistAutosave();
  statusLine.textContent = founderOptions
    ? `Founded ${state.religions["0"].name}. Move onto the nearby hamlet to win first converts.`
    : "Step onto the neighboring hamlet to found your fold, customize all 11 dogma axes, or browse the Chronicle.";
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
    statusLine.textContent =
      unitHere.type === "saint"
        ? `Selected Living Saint ${unitHere.saintName} (${unitHere.role}).`
        : `Selected ${unitHere.type} (${unitHere.mp.toFixed(1)} MP left).`;
    return;
  }

  const active = activeUnitId ? state.units[activeUnitId] : null;
  if (active && active.isPlayer && unitHere && !unitHere.isPlayer) {
    const atk = attackUnit(state, active.id, unitHere.id, appConfig);
    if (atk.ok) {
      syncUnitsAndReachable();
      refreshHud();
      renderTileInspector(tile);
      persistAutosave();
      statusLine.textContent = atk.defeated
        ? `Defeated rival unit (${atk.damage} dmg${atk.martyrTriggered ? ", martyr aura roused" : ""}).`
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

function triggerEndTurn() {
  const summary = endTurn(state, appConfig);
  renderer.markAllChunksDirty();
  refreshFog();
  syncUnitsAndReachable();
  refreshHud();
  if (selectedTile) renderTileInspector(selectedTile);
  persistAutosave();
  const extras = [];
  if (summary.pilgrimagePulses.length > 0) extras.push(`${summary.pilgrimagePulses.length} pilgrimage pulse(s)`);
  if (summary.schisms.length > 0) extras.push(`${summary.schisms.length} schism(s)`);
  statusLine.textContent = `Turn ${summary.turn} (+${summary.playerIncome} offerings${extras.length ? `; ${extras.join(", ")}` : ""}).`;
}

function cyclePlayerUnit() {
  const units = getPlayerUnits();
  if (units.length === 0) return;
  const idx = units.findIndex((u) => u.id === activeUnitId);
  const next = units[(idx + 1) % units.length];
  activeUnitId = next.id;
  selectedTile = { gx: next.gx, gy: next.gy, index: next.gy * state.grid.size + next.gx };
  renderer.setSelectedTile(selectedTile);
  renderer.centerOnTile(next.gx, next.gy);
  syncUnitsAndReachable();
  refreshHud();
  renderTileInspector(selectedTile);
}

function applyPresetToDraft(presetKey) {
  const preset = FOUNDER_PRESETS[presetKey];
  if (!preset) return;
  for (let i = 0; i < DOGMA_KEYS.length; i++) {
    const k = DOGMA_KEYS[i];
    dogmaDraft[k] = preset[k] ?? 0;
  }
  updateDogmaModalReadouts();
}

function bindBackdropClose(dialog) {
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) closeDialog(dialog);
  });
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
  generateBtn.addEventListener("click", () => startNewCampaign());
  sizeSelect.addEventListener("change", () => startNewCampaign());
  founderOpenBtn.addEventListener("click", () => openDogmaModal("founder"));
  chronicleOpenBtn.addEventListener("click", openChronicleModal);

  fogToggleBtn.addEventListener("click", () => {
    fogEnabled = !fogEnabled;
    fogToggleBtn.textContent = fogEnabled ? "Fog: Active" : "Fog: Revealed";
    renderer.setFogEnabled(fogEnabled);
    if (selectedTile) renderTileInspector(selectedTile);
  });

  overlayToggleBtn.addEventListener("click", () => {
    overlayMode = overlayMode === "faith" ? "drift" : "faith";
    overlayToggleBtn.textContent = overlayMode === "faith" ? "Overlay: Faith" : "Overlay: Drift Heatmap";
    renderer.setOverlayMode(overlayMode);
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
      persistAutosave();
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
      syncUnitsAndReachable();
      refreshHud();
      renderTileInspector(selectedTile);
      persistAutosave();
      statusLine.textContent = res.saintSpawned
        ? `Built Shrine and canonized Living Saint ${res.saintSpawned.saintName}!`
        : `Built ${appConfig.structures[key].label}.`;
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
      persistAutosave();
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
      persistAutosave();
      statusLine.textContent = `Trained Zealot (-${res.cost} treasury; escort/combat only).`;
    }
  });

  saintRoleBtn.addEventListener("click", () => {
    if (!activeUnitId) return;
    const res = toggleSaintRole(state, activeUnitId, appConfig);
    if (res.ok) {
      refreshHud();
      if (selectedTile) renderTileInspector(selectedTile);
      persistAutosave();
      statusLine.textContent = `${res.saintName} shifted to ${res.role} stance.`;
    }
  });

  canonizeBtn.addEventListener("click", () => {
    const res = canonizeLivingSaint(state, 0, appConfig);
    if (res.ok) {
      activeUnitId = res.unitId;
      syncUnitsAndReachable();
      refreshHud();
      if (selectedTile) renderTileInspector(selectedTile);
      persistAutosave();
      statusLine.textContent = `Living Saint ${res.saintName} consecrated across 3 shrines.`;
    }
  });

  deedsBtn.addEventListener("click", () => {
    const res = codifyDeedsOfMartyr(state, null, 0);
    if (res.ok) {
      renderer.markAllChunksDirty();
      refreshHud();
      if (selectedTile) renderTileInspector(selectedTile);
      persistAutosave();
      statusLine.textContent = `Codified ${res.title} (-${res.cost} treasury, lock ${res.lockStrength}).`;
    }
  });

  syncretismBtn.addEventListener("click", () => {
    if (!selectedTile) return;
    const res = performSyncretism(state, selectedTile.index, 0);
    if (res.ok) {
      renderer.markTileDirty(selectedTile.index);
      refreshFog();
      syncUnitsAndReachable();
      refreshHud();
      renderTileInspector(selectedTile);
      persistAutosave();
      statusLine.textContent = `Syncretic rite blended local tradition in ${res.settlementName}.`;
    }
  });

  inquisitionBtn.addEventListener("click", () => {
    if (!selectedTile) return;
    const res = runInquisition(state, selectedTile.index, appConfig, 0);
    if (res.ok) {
      renderer.markTileDirty(selectedTile.index);
      syncUnitsAndReachable();
      refreshHud();
      renderTileInspector(selectedTile);
      persistAutosave();
      statusLine.textContent = `Inquisition lowered drift to ${res.drift} (settlement unrest ${res.unrest}).`;
    }
  });

  reformationBtn.addEventListener("click", () => {
    if (!selectedTile) return;
    const res = launchReformation(state, selectedTile.index, 0);
    if (res.ok) {
      renderer.markAllChunksDirty();
      refreshHud();
      renderTileInspector(selectedTile);
      persistAutosave();
      statusLine.textContent = `Reformation shifted Holy City to ${res.holyCityName} (lock ${res.lockStrength}).`;
    }
  });

  synodBtn.addEventListener("click", () => openDogmaModal("synod"));
  endTurnBtn.addEventListener("click", triggerEndTurn);

  presetBalancedBtn.addEventListener("click", () => applyPresetToDraft("balanced"));
  presetAsceticBtn.addEventListener("click", () => applyPresetToDraft("ascetic"));
  presetMilitantBtn.addEventListener("click", () => applyPresetToDraft("militant"));
  dogmaCancelBtn.addEventListener("click", () => closeDialog(dogmaModal));
  bindBackdropClose(dogmaModal);

  dogmaApplyBtn.addEventListener("click", () => {
    if (dogmaModalMode === "founder") {
      const faithName = founderFaithNameInput.value.trim();
      const adherentName = founderAdherentNameInput.value.trim();
      closeDialog(dogmaModal);
      startNewCampaign({
        faithName: faithName || null,
        adherentName: adherentName || null,
        dogma: { ...dogmaDraft }
      });
      return;
    }

    const deltas = {};
    for (let i = 0; i < DOGMA_KEYS.length; i++) {
      const k = DOGMA_KEYS[i];
      const diff = (dogmaDraft[k] ?? 0) - (dogmaBaseline[k] ?? 0);
      if (diff !== 0) deltas[k] = diff;
    }
    const res = conveneSynod(state, deltas, appConfig);
    if (res.ok) {
      closeDialog(dogmaModal);
      renderer.markAllChunksDirty();
      refreshHud();
      if (selectedTile) renderTileInspector(selectedTile);
      persistAutosave();
      statusLine.textContent = `Synod enacted: ${res.summary}.`;
    } else {
      dogmaModalMeta.textContent = `Synod blocked: ${res.reason}.`;
    }
  });

  chronicleTypeFilter.addEventListener("change", renderChronicleList);
  chronicleFaithFilter.addEventListener("change", renderChronicleList);
  chronicleSearchInput.addEventListener("input", renderChronicleList);
  chronicleSortBtn.addEventListener("click", () => {
    chronicleNewestFirst = !chronicleNewestFirst;
    chronicleSortBtn.textContent = chronicleNewestFirst ? "Newest First" : "Chronological";
    renderChronicleList();
  });
  chronicleExportBtn.addEventListener("click", () => {
    const safeSeed = String(state.seed || "campaign").replace(/[^a-zA-Z0-9_-]+/g, "-");
    downloadTextFile(`schism-chronicle-${safeSeed}-t${state.turn}.txt`, formatCanonExport(state), "text/plain");
  });
  chronicleCloseBtn.addEventListener("click", () => closeDialog(chronicleModal));
  bindBackdropClose(chronicleModal);

  saveSlotBtn.addEventListener("click", () => {
    const res = saveToStorage(MANUAL_SAVE_KEY, state);
    refreshSaveMeta();
    statusLine.textContent = res.ok
      ? `Saved campaign to browser slot (${Math.round(res.bytes / 1024)} KB).`
      : `Save failed: ${res.reason}`;
  });

  loadSlotBtn.addEventListener("click", () => {
    const res = loadFromStorage(MANUAL_SAVE_KEY);
    if (res.ok) {
      mountLoadedState(res.state, `Loaded saved campaign (${res.state.seed}, Turn ${res.state.turn}).`);
    } else {
      statusLine.textContent = `Load failed: ${res.reason}`;
    }
  });

  loadAutosaveBtn.addEventListener("click", () => {
    const res = loadFromStorage(AUTOSAVE_KEY);
    if (res.ok) {
      mountLoadedState(res.state, `Restored autosave (${res.state.seed}, Turn ${res.state.turn}).`);
    } else {
      statusLine.textContent = `Autosave restore failed: ${res.reason}`;
    }
  });

  clearSavesBtn.addEventListener("click", () => {
    clearStorageSlot(MANUAL_SAVE_KEY);
    clearStorageSlot(AUTOSAVE_KEY);
    refreshSaveMeta();
    statusLine.textContent = "Cleared saved browser slots.";
  });

  exportJsonBtn.addEventListener("click", () => {
    const filename = exportSaveFile(state);
    statusLine.textContent = `Exported ${filename}.`;
  });

  importJsonInput.addEventListener("change", async () => {
    const file = importJsonInput.files?.[0];
    if (!file) return;
    const text = await file.text();
    importJsonInput.value = "";
    const res = parseImportedSaveText(text);
    if (res.ok) {
      persistAutosave();
      mountLoadedState(res.state, `Imported ${file.name} (Turn ${res.state.turn}).`);
    } else {
      statusLine.textContent = `Import rejected: ${res.reason}`;
    }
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

  window.addEventListener("keydown", (event) => {
    if (dogmaModal.open || chronicleModal.open) return;
    const tag = event.target?.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    const key = event.key.toLowerCase();
    if (key === "c") {
      centerBtn.click();
    } else if (key === "f") {
      fogToggleBtn.click();
    } else if (key === "d") {
      overlayToggleBtn.click();
    } else if (key === "tab") {
      event.preventDefault();
      cyclePlayerUnit();
    } else if (key === "enter") {
      event.preventDefault();
      triggerEndTurn();
    }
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

  populateSelectors();
  buildDogmaSlidersOnce();
  spriteRegistry = createSpriteRegistry(spriteManifest, () => {
    renderer.markAllChunksDirty();
  });
  renderer = createChunkedRenderer(canvas, appConfig, spriteRegistry);

  seedInput.value = "schism-1042";
  attachEvents();
  const restored = loadFromStorage(AUTOSAVE_KEY);
  if (restored.ok) {
    mountLoadedState(restored.state, `Resumed autosave (${restored.state.seed}, Turn ${restored.state.turn}).`);
  } else {
    startNewCampaign();
  }
  await spriteRegistry.loadAll();
  requestAnimationFrame(frameLoop);
}

boot();
