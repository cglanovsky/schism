import { TERRAIN_ID, TERRAIN_NAMES, SHORE_BITS, generateMap } from "./mapgen.js";

const sizeSelect = document.getElementById("size-select");
const seedInput = document.getElementById("seed-input");
const rerollBtn = document.getElementById("reroll-btn");
const generateBtn = document.getElementById("generate-btn");
const canvas = document.getElementById("preview-canvas");
const diagnosticsBody = document.getElementById("diagnostics-body");
const samplesBody = document.getElementById("samples-body");
const ctx = canvas.getContext("2d");

let appConfig = null;
let langConfig = null;

function randomSeedLabel() {
  return `schism-${Math.floor(100000 + Math.random() * 900000)}`;
}

function drawOverview(world) {
  const { size, terrain, shoreEdges, settlementId } = world.grid;
  const tilePx = size <= 60 ? 8 : size <= 120 ? 5 : 4;
  canvas.width = size * tilePx;
  canvas.height = size * tilePx;

  const palette = TERRAIN_NAMES.map((name) => appConfig.terrain[name].color);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const sx = x * tilePx;
      const sy = y * tilePx;
      ctx.fillStyle = palette[terrain[i]];
      ctx.fillRect(sx, sy, tilePx, tilePx);

      const mask = shoreEdges[i];
      if (mask !== 0) {
        ctx.fillStyle = "#F0DBA8";
        if (mask & SHORE_BITS.NE) ctx.fillRect(sx, sy, tilePx, 1);
        if (mask & SHORE_BITS.SE) ctx.fillRect(sx + tilePx - 1, sy, 1, tilePx);
        if (mask & SHORE_BITS.SW) ctx.fillRect(sx, sy + tilePx - 1, tilePx, 1);
        if (mask & SHORE_BITS.NW) ctx.fillRect(sx, sy, 1, tilePx);
      }

      const sid = settlementId[i];
      if (sid !== -1) {
        const settle = world.settlements[sid];
        ctx.fillStyle = settle.tier === "rival_major" ? "#8E2F2B" : "#5A3E28";
        ctx.fillRect(sx, sy, tilePx, tilePx);
      }
    }
  }

  const px = world.playerStartTile % size;
  const py = (world.playerStartTile - px) / size;
  ctx.fillStyle = "#FFFFFF";
  ctx.strokeStyle = "#1F2A3A";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(px * tilePx + tilePx * 0.5, py * tilePx + tilePx * 0.5, Math.max(3, tilePx * 0.8), 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function renderDiagnostics(world) {
  const d = world.diagnostics;
  const rows = [
    ["Grid Size", `${d.size} × ${d.size} (${d.totalTiles.toLocaleString()} tiles)`],
    ["Passable Border Tiles", `${d.borderPassableCount}`],
    ["Connected Land Components", `${d.passableComponents}`],
    ["Interior Water Share", `${(d.interiorWaterRatio * 100).toFixed(2)}% (${d.interiorWaterCount} / ${d.interiorTiles})`],
    ["Settlement Tile Share", `${(d.settlementTileRatio * 100).toFixed(2)}% (${d.settlementTileCount} tiles across ${d.settlementCount} sites)`],
    ["Rival Major Settlements", `${d.rivalMajorCount}`],
    ["Start → Neutral Hamlet", `${d.playerToHamletDistance} edge step(s)`],
    ["Nearest Rival Distance", `${d.minRivalDistanceFromPlayer} tiles`],
    ["Duplicate Names", `${d.duplicateNameCount}`],
    [
      "Interior Biomes",
      `G:${d.biomeCounts.grassland} S:${d.biomeCounts.savannah} D:${d.biomeCounts.desert} F:${d.biomeCounts.forest} M:${d.biomeCounts.mountain}`
    ]
  ];

  diagnosticsBody.replaceChildren();
  for (let i = 0; i < rows.length; i++) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    const td = document.createElement("td");
    th.textContent = rows[i][0];
    td.textContent = rows[i][1];
    tr.append(th, td);
    diagnosticsBody.append(tr);
  }
}

function renderSamples(world) {
  samplesBody.replaceChildren();

  const faithSection = document.createElement("li");
  const faithText = world.religions
    .map((r) => `${r.name} / ${r.adherentName}${r.isPlayer ? " (Player)" : ""}`)
    .join(" · ");
  faithSection.textContent = `Faiths: ${faithText}`;
  samplesBody.append(faithSection);

  const saintSection = document.createElement("li");
  saintSection.textContent = `Saints: ${world.diagnostics.sampleSaints.join(" · ")}`;
  samplesBody.append(saintSection);

  const placeSection = document.createElement("li");
  const placePreview = world.settlements
    .slice(0, 12)
    .map((s) => `${s.name} (${s.tiles.length})`)
    .join(" · ");
  placeSection.textContent = `Settlements: ${placePreview}`;
  samplesBody.append(placeSection);
}

function runGeneration() {
  const world = generateMap(sizeSelect.value, seedInput.value.trim() || "schism-1", appConfig, langConfig);
  drawOverview(world);
  renderDiagnostics(world);
  renderSamples(world);
  window.schismPhase1World = world;
}

async function boot() {
  const [cfgRes, langRes] = await Promise.all([
    fetch("./data/config.json"),
    fetch("./data/language.json")
  ]);
  appConfig = await cfgRes.json();
  langConfig = await langRes.json();

  seedInput.value = "schism-1042";
  rerollBtn.addEventListener("click", () => {
    seedInput.value = randomSeedLabel();
    runGeneration();
  });
  generateBtn.addEventListener("click", runGeneration);
  sizeSelect.addEventListener("change", runGeneration);
  runGeneration();
}

boot();
