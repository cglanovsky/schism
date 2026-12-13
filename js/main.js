import { TERRAIN_NAMES, SHORE_BITS, generateMap } from "./mapgen.js";
import {
  FOG_STATE,
  VISION_RADIUS,
  createSpriteRegistry,
  createChunkedRenderer,
  updateFogOfWar
} from "./renderer.js";

const sizeSelect = document.getElementById("size-select");
const seedInput = document.getElementById("seed-input");
const rerollBtn = document.getElementById("reroll-btn");
const generateBtn = document.getElementById("generate-btn");
const fogToggleBtn = document.getElementById("fog-toggle-btn");
const centerBtn = document.getElementById("center-btn");
const spriteTargetSelect = document.getElementById("sprite-target");
const spriteFileInput = document.getElementById("sprite-file");
const spriteClearBtn = document.getElementById("sprite-clear");
const canvas = document.getElementById("map-canvas");
const tileBody = document.getElementById("tile-body");
const perfBody = document.getElementById("perf-body");

let appConfig = null;
let langConfig = null;
let spriteRegistry = null;
let renderer = null;
let world = null;
let units = [];
let fogEnabled = true;
let selectedTile = null;
let hoveredTile = null;

let dragging = false;
let movedDuringDrag = false;
let lastPointerX = 0;
let lastPointerY = 0;
let lastFrameTs = performance.now();
let smoothedFps = 60;

function formatShoreBits(mask) {
  if (mask === 0) return "none (0)";
  const sides = [];
  if (mask & SHORE_BITS.NE) sides.push("NE");
  if (mask & SHORE_BITS.SE) sides.push("SE");
  if (mask & SHORE_BITS.SW) sides.push("SW");
  if (mask & SHORE_BITS.NW) sides.push("NW");
  return `${sides.join(" | ")} (${mask})`;
}

function formatFogLabel(code) {
  if (code === FOG_STATE.VISIBLE) return "VISIBLE (2)";
  if (code === FOG_STATE.SHROUDED) return "SHROUDED (1)";
  return "UNEXPLORED (0)";
}

function buildVisionSources() {
  const sources = [];
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (!u.isPlayer) continue;
    sources.push({
      gx: u.gx,
      gy: u.gy,
      radius: VISION_RADIUS[u.type] ?? VISION_RADIUS.proselytizer
    });
  }
  return sources;
}

function refreshFog() {
  const dirty = updateFogOfWar(world, buildVisionSources());
  renderer.markChunksDirty(dirty);
}

function renderTileInspector(tile) {
  tileBody.replaceChildren();
  if (!tile || !world) return;

  const { size, terrain, shoreEdges, fog, settlementId } = world.grid;
  const idx = tile.gy * size + tile.gx;
  const hidden = fogEnabled && fog[idx] === FOG_STATE.UNEXPLORED;
  const terrainName = TERRAIN_NAMES[terrain[idx]];
  const terrainInfo = appConfig.terrain[terrainName];
  const sid = settlementId[idx];
  const settlement = sid !== -1 ? world.settlements[sid] : null;
  const religion =
    settlement && settlement.religionId !== null ? world.religions[settlement.religionId] : null;

  const rows = [
    ["Grid Coords", `(${tile.gx}, ${tile.gy})`],
    ["Fog State", formatFogLabel(fog[idx])],
    ["Terrain", hidden ? "Unexplored" : terrainName],
    ["Movement", hidden ? "—" : terrainInfo.passable ? `${terrainInfo.mpCost.toFixed(1)} MP` : "Impassable"],
    ["shoreEdges", hidden ? "—" : formatShoreBits(shoreEdges[idx])],
    [
      "Settlement",
      hidden || !settlement
        ? "Wilderness"
        : `${settlement.name} (${settlement.tier}, ${settlement.tiles.length} tile${settlement.tiles.length === 1 ? "" : "s"})`
    ],
    ["Dominant Faith", hidden || !religion ? "—" : `${religion.name} (${religion.adherentName})`]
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
}

function renderPerfStats(stats) {
  if (!stats || !world) return;
  const rows = [
    ["Frame Rate", `${smoothedFps.toFixed(0)} fps`],
    ["Zoom", `${stats.zoom.toFixed(2)}×`],
    ["Chunks Drawn", `${stats.visibleChunks} / ${stats.totalChunks} (16×16)`],
    ["Chunk Bakes", `${stats.dirtyBakeCount}`],
    ["Components", `${world.diagnostics.passableComponents}`],
    ["Duplicates", `${world.diagnostics.duplicateNameCount}`]
  ];

  perfBody.replaceChildren();
  for (let i = 0; i < rows.length; i++) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    const td = document.createElement("td");
    th.textContent = rows[i][0];
    td.textContent = rows[i][1];
    tr.append(th, td);
    perfBody.append(tr);
  }
}

function startNewWorld() {
  const seed = seedInput.value.trim() || "schism-1042";
  world = generateMap(sizeSelect.value, seed, appConfig, langConfig);
  const size = world.grid.size;
  const startX = world.playerStartTile % size;
  const startY = (world.playerStartTile - startX) / size;

  units = [
    {
      id: "player-0",
      isPlayer: true,
      type: "proselytizer",
      gx: startX,
      gy: startY
    }
  ];

  selectedTile = { gx: startX, gy: startY, index: world.playerStartTile };
  hoveredTile = selectedTile;

  renderer.setWorld(world);
  renderer.setUnits(units);
  renderer.setSelectedTile(selectedTile);
  renderer.setHoveredTile(hoveredTile);
  refreshFog();
  renderer.centerOnTile(startX, startY);
  renderTileInspector(selectedTile);
  window.schismWorld = world;
}

function tryMovePlayerTo(tile) {
  const player = units[0];
  if (!player || !world || !tile) return;
  const { size, terrain } = world.grid;
  const terrainName = TERRAIN_NAMES[terrain[tile.index]];
  if (!appConfig.terrain[terrainName].passable) return;
  const dist = Math.abs(tile.gx - player.gx) + Math.abs(tile.gy - player.gy);
  if (dist >= 1 && dist <= 2) {
    player.gx = tile.gx;
    player.gy = tile.gy;
    refreshFog();
  }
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
    if (
      picked?.gx !== hoveredTile?.gx ||
      picked?.gy !== hoveredTile?.gy
    ) {
      hoveredTile = picked;
      renderer.setHoveredTile(picked);
      if (picked) renderTileInspector(picked);
    }
  });

  canvas.addEventListener("pointerup", (event) => {
    if (!dragging) return;
    dragging = false;
    if (!movedDuringDrag) {
      const picked = renderer.pickTile(event.clientX, event.clientY);
      if (picked) {
        selectedTile = picked;
        renderer.setSelectedTile(picked);
        tryMovePlayerTo(picked);
        renderTileInspector(picked);
      }
    }
  });

  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.14 : 1 / 1.14;
      renderer.zoomAt(event.clientX, event.clientY, factor);
    },
    { passive: false }
  );

  rerollBtn.addEventListener("click", () => {
    seedInput.value = `schism-${Math.floor(100000 + Math.random() * 900000)}`;
    startNewWorld();
  });

  generateBtn.addEventListener("click", startNewWorld);
  sizeSelect.addEventListener("change", startNewWorld);

  fogToggleBtn.addEventListener("click", () => {
    fogEnabled = !fogEnabled;
    fogToggleBtn.textContent = fogEnabled ? "Fog: Active" : "Fog: Revealed";
    renderer.setFogEnabled(fogEnabled);
    if (hoveredTile) renderTileInspector(hoveredTile);
  });

  centerBtn.addEventListener("click", () => {
    const player = units[0];
    if (player) renderer.centerOnTile(player.gx, player.gy);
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

function frameLoop(now) {
  const dt = Math.max(1, now - lastFrameTs);
  lastFrameTs = now;
  const instantFps = Math.min(120, 1000 / dt);
  smoothedFps = smoothedFps * 0.9 + instantFps * 0.1;
  const stats = renderer.render();
  renderPerfStats(stats);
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

  renderer = createChunkedRenderer(canvas, appConfig, {
    getEntry: () => null
  });
  spriteRegistry = createSpriteRegistry(spriteManifest, () => {
    renderer.markAllChunksDirty();
  });
  renderer = createChunkedRenderer(canvas, appConfig, spriteRegistry);

  seedInput.value = "schism-1042";
  attachEvents();
  startNewWorld();
  await spriteRegistry.loadAll();
  requestAnimationFrame(frameLoop);
}

boot();
