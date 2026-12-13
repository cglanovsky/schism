import { TERRAIN_ID, TERRAIN_NAMES, SHORE_BITS } from "./mapgen.js";

export const TILE_HW = 32;
export const TILE_HH = 16;
export const CHUNK_SIZE = 16;

export const FOG_STATE = {
  UNEXPLORED: 0,
  SHROUDED: 1,
  VISIBLE: 2
};

export const VISION_RADIUS = {
  proselytizer: 3,
  zealot: 4,
  saint: 4,
  settlementTile: 2
};

const PAD_X = 48;
const PAD_TOP = 64;
const PAD_BOTTOM = 40;

export function gridToWorld(gx, gy) {
  return {
    sx: (gx - gy) * TILE_HW,
    sy: (gx + gy) * TILE_HH
  };
}

export function worldToGrid(sx, sy) {
  const fx = (sx / TILE_HW + sy / TILE_HH) * 0.5;
  const fy = (sy / TILE_HH - sx / TILE_HW) * 0.5;
  return {
    gx: Math.round(fx) || 0,
    gy: Math.round(fy) || 0
  };
}

function createSurface(width, height) {
  if (typeof OffscreenCanvas !== "undefined") {
    try {
      return new OffscreenCanvas(width, height);
    } catch {
      const fallback = document.createElement("canvas");
      fallback.width = width;
      fallback.height = height;
      return fallback;
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

async function decodeBitmap(blob) {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(blob);
    } catch {
      return null;
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function createSpriteRegistry(manifest, onUpdate) {
  const bitmaps = new Map();
  const baseW = manifest?.baseTileSize?.w ?? 64;
  const baseH = manifest?.baseTileSize?.h ?? 32;

  function keyOf(category, name) {
    return `${category}:${name}`;
  }

  function getMeta(category, name) {
    return manifest?.[category]?.[name] ?? { src: null, anchorX: 0.5, anchorY: 0.5, scale: 1.0 };
  }

  function getEntry(category, name) {
    const image = bitmaps.get(keyOf(category, name));
    if (!image) return null;
    return { image, meta: getMeta(category, name), baseW, baseH };
  }

  async function loadAll() {
    const categories = ["terrain", "settlements", "units"];
    const tasks = [];
    for (let c = 0; c < categories.length; c++) {
      const category = categories[c];
      const group = manifest?.[category] ?? {};
      const names = Object.keys(group);
      for (let i = 0; i < names.length; i++) {
        const name = names[i];
        const src = group[name]?.src;
        if (!src) continue;
        tasks.push(
          fetch(src)
            .then((res) => (res.ok ? res.blob() : null))
            .then((blob) => (blob ? decodeBitmap(blob) : null))
            .then((bmp) => {
              if (bmp) {
                bitmaps.set(keyOf(category, name), bmp);
                onUpdate?.(category, name);
              }
            })
            .catch(() => {})
        );
      }
    }
    await Promise.all(tasks);
  }

  async function setLocalFile(category, name, file) {
    const bmp = await decodeBitmap(file);
    if (!bmp) return false;
    bitmaps.set(keyOf(category, name), bmp);
    onUpdate?.(category, name);
    return true;
  }

  function clearKey(category, name) {
    bitmaps.delete(keyOf(category, name));
    onUpdate?.(category, name);
  }

  return { loadAll, getEntry, setLocalFile, clearKey };
}

export function updateFogOfWar(world, sources) {
  const { size, fog } = world.grid;
  const chunksPerSide = Math.ceil(size / CHUNK_SIZE);
  const dirtyChunks = new Set();

  for (let i = 0; i < fog.length; i++) {
    if (fog[i] === FOG_STATE.VISIBLE) {
      fog[i] = FOG_STATE.SHROUDED;
      const x = i % size;
      const y = (i - x) / size;
      dirtyChunks.add(Math.floor(y / CHUNK_SIZE) * chunksPerSide + Math.floor(x / CHUNK_SIZE));
    }
  }

  for (let s = 0; s < sources.length; s++) {
    const src = sources[s];
    const r = src.radius;
    const rSq = r * r;
    const minX = Math.max(0, src.gx - r);
    const maxX = Math.min(size - 1, src.gx + r);
    const minY = Math.max(0, src.gy - r);
    const maxY = Math.min(size - 1, src.gy + r);
    for (let y = minY; y <= maxY; y++) {
      const dy = y - src.gy;
      for (let x = minX; x <= maxX; x++) {
        const dx = x - src.gx;
        if (dx * dx + dy * dy > rSq) continue;
        const idx = y * size + x;
        if (fog[idx] !== FOG_STATE.VISIBLE) {
          fog[idx] = FOG_STATE.VISIBLE;
          dirtyChunks.add(Math.floor(y / CHUNK_SIZE) * chunksPerSide + Math.floor(x / CHUNK_SIZE));
        }
      }
    }
  }

  return Array.from(dirtyChunks);
}

function traceDiamond(ctx, cx, cy, hw = TILE_HW, hh = TILE_HH) {
  ctx.beginPath();
  ctx.moveTo(cx, cy - hh);
  ctx.lineTo(cx + hw, cy);
  ctx.lineTo(cx, cy + hh);
  ctx.lineTo(cx - hw, cy);
  ctx.closePath();
}

function drawAnchoredSprite(ctx, entry, cx, cy) {
  const { image, meta, baseW } = entry;
  const drawW = baseW * (meta.scale ?? 1.0);
  const ratio = image.height > 0 && image.width > 0 ? image.height / image.width : 0.5;
  const drawH = drawW * ratio;
  const dx = cx - drawW * (meta.anchorX ?? 0.5);
  const dy = cy - drawH * (meta.anchorY ?? 0.5);
  ctx.drawImage(image, dx, dy, drawW, drawH);
}

function driftColor(drift) {
  if (drift >= 60) return "#C83E37";
  if (drift >= 25) return "#D99B26";
  return "#2E8B6E";
}

export function createChunkedRenderer(canvas, appConfig, spriteRegistry) {
  const ctx = canvas.getContext("2d");
  const terrainPalette = TERRAIN_NAMES.map((name) => appConfig.terrain[name].color);

  let world = null;
  let chunks = [];
  let orderedChunks = [];
  let chunksPerSide = 0;
  let fogEnabled = true;
  let overlayMode = "faith";
  let units = [];
  let pilgrimages = [];
  let hoveredTile = null;
  let selectedTile = null;
  let reachableSet = new Set();
  let tileOverlayProvider = null;
  let cssWidth = 1;
  let cssHeight = 1;
  let dpr = 1;
  let dirtyBakeCount = 0;

  const camera = { x: 0, y: 0, zoom: 1.0 };

  function resize() {
    const rect = canvas.getBoundingClientRect();
    cssWidth = Math.max(1, Math.floor(rect.width));
    cssHeight = Math.max(1, Math.floor(rect.height));
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.max(1, Math.floor(cssWidth * dpr));
    const targetH = Math.max(1, Math.floor(cssHeight * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
  }

  function buildChunkGrid(nextWorld) {
    world = nextWorld;
    const size = world.grid.size;
    chunksPerSide = Math.ceil(size / CHUNK_SIZE);
    chunks = [];

    for (let cy = 0; cy < chunksPerSide; cy++) {
      for (let cx = 0; cx < chunksPerSide; cx++) {
        const x0 = cx * CHUNK_SIZE;
        const y0 = cy * CHUNK_SIZE;
        const x1 = Math.min(size - 1, x0 + CHUNK_SIZE - 1);
        const y1 = Math.min(size - 1, y0 + CHUNK_SIZE - 1);
        const originX = (x0 - y1) * TILE_HW - TILE_HW - PAD_X;
        const maxX = (x1 - y0) * TILE_HW + TILE_HW + PAD_X;
        const originY = (x0 + y0) * TILE_HH - TILE_HH - PAD_TOP;
        const maxY = (x1 + y1) * TILE_HH + TILE_HH + PAD_BOTTOM;
        const width = maxX - originX;
        const height = maxY - originY;
        const surface = createSurface(width, height);
        chunks.push({
          cx,
          cy,
          x0,
          y0,
          x1,
          y1,
          originX,
          originY,
          width,
          height,
          surface,
          ctx: surface.getContext("2d"),
          dirty: true
        });
      }
    }

    orderedChunks = chunks.slice().sort((a, b) => a.cx + a.cy - (b.cx + b.cy) || a.cy - b.cy);
  }

  function markTileDirty(tileIndex) {
    if (!world) return;
    const size = world.grid.size;
    const gx = tileIndex % size;
    const gy = (tileIndex - gx) / size;
    const chIdx = Math.floor(gy / CHUNK_SIZE) * chunksPerSide + Math.floor(gx / CHUNK_SIZE);
    if (chunks[chIdx]) chunks[chIdx].dirty = true;
  }

  function markChunksDirty(indices) {
    for (let i = 0; i < indices.length; i++) {
      const ch = chunks[indices[i]];
      if (ch) ch.dirty = true;
    }
  }

  function markAllChunksDirty() {
    for (let i = 0; i < chunks.length; i++) {
      chunks[i].dirty = true;
    }
  }

  function drawProceduralTerrain(cctx, code, gx, gy, lx, ly) {
    traceDiamond(cctx, lx, ly);
    cctx.fillStyle = terrainPalette[code];
    cctx.fill();
    cctx.strokeStyle = "rgba(31, 42, 58, 0.14)";
    cctx.lineWidth = 0.75;
    cctx.stroke();

    const hash = ((gx * 73856093) ^ (gy * 19349663)) >>> 0;

    if (code === TERRAIN_ID.sea || code === TERRAIN_ID.ocean) {
      cctx.strokeStyle =
        code === TERRAIN_ID.ocean ? "rgba(182, 218, 240, 0.22)" : "rgba(218, 240, 250, 0.28)";
      cctx.lineWidth = 1;
      const wy = ly + ((hash % 5) - 2) * 2;
      cctx.beginPath();
      cctx.moveTo(lx - 8, wy);
      cctx.quadraticCurveTo(lx, wy - 2.2, lx + 8, wy);
      cctx.stroke();
    } else if (code === TERRAIN_ID.forest) {
      cctx.fillStyle = "rgba(28, 52, 33, 0.48)";
      cctx.beginPath();
      cctx.arc(lx - 7, ly - 1, 4.4, 0, Math.PI * 2);
      cctx.arc(lx + 6, ly + 1, 4.0, 0, Math.PI * 2);
      cctx.arc(lx, ly - 5, 4.8, 0, Math.PI * 2);
      cctx.fill();
    } else if (code === TERRAIN_ID.savannah) {
      cctx.strokeStyle = "rgba(154, 110, 47, 0.36)";
      cctx.lineWidth = 0.9;
      cctx.beginPath();
      cctx.moveTo(lx - 8, ly + 2);
      cctx.lineTo(lx - 5, ly - 3);
      cctx.moveTo(lx + 3, ly + 3);
      cctx.lineTo(lx + 6, ly - 2);
      cctx.stroke();
    } else if (code === TERRAIN_ID.desert && (hash & 3) === 0) {
      cctx.fillStyle = "rgba(166, 134, 78, 0.30)";
      cctx.fillRect(lx - 6, ly, 2, 1.5);
      cctx.fillRect(lx + 4, ly - 2, 2, 1.5);
    } else if (code === TERRAIN_ID.mountain) {
      cctx.beginPath();
      cctx.moveTo(lx - 18, ly + 3);
      cctx.lineTo(lx - 2, ly - 17);
      cctx.lineTo(lx + 18, ly + 3);
      cctx.closePath();
      cctx.fillStyle = "#5B534C";
      cctx.fill();
      cctx.beginPath();
      cctx.moveTo(lx - 2, ly - 17);
      cctx.lineTo(lx + 5, ly + 3);
      cctx.lineTo(lx + 18, ly + 3);
      cctx.closePath();
      cctx.fillStyle = "#48413B";
      cctx.fill();
    }
  }

  function drawShoreEdges(cctx, mask, lx, ly) {
    if (mask === 0) return;
    cctx.save();
    cctx.strokeStyle = "#F0DBA8";
    cctx.lineWidth = 3.2;
    cctx.lineCap = "round";
    cctx.beginPath();
    if (mask & SHORE_BITS.NE) {
      cctx.moveTo(lx, ly - TILE_HH + 1.2);
      cctx.lineTo(lx + TILE_HW - 2.2, ly - 0.6);
    }
    if (mask & SHORE_BITS.SE) {
      cctx.moveTo(lx + TILE_HW - 2.2, ly + 0.6);
      cctx.lineTo(lx, ly + TILE_HH - 1.2);
    }
    if (mask & SHORE_BITS.SW) {
      cctx.moveTo(lx, ly + TILE_HH - 1.2);
      cctx.lineTo(lx - TILE_HW + 2.2, ly + 0.6);
    }
    if (mask & SHORE_BITS.NW) {
      cctx.moveTo(lx - TILE_HW + 2.2, ly - 0.6);
      cctx.lineTo(lx, ly - TILE_HH + 1.2);
    }
    cctx.stroke();
    cctx.restore();
  }

  function drawSettlementTile(cctx, settlement, overlay, lx, ly) {
    const sprite = spriteRegistry.getEntry("settlements", settlement.tier);
    if (sprite) {
      drawAnchoredSprite(cctx, sprite, lx, ly);
    } else {
      traceDiamond(cctx, lx, ly, TILE_HW * 0.78, TILE_HH * 0.78);
      if (overlayMode === "drift" && overlay?.hasFaith) {
        cctx.fillStyle = driftColor(overlay.drift ?? 0);
      } else {
        cctx.fillStyle =
          settlement.tier === "rival_major"
            ? "#8E2F2B"
            : settlement.tier === "town"
              ? "#9E6638"
              : "#B98856";
      }
      cctx.fill();
      cctx.strokeStyle = overlay?.faithColor || "#F5EBD6";
      cctx.lineWidth = overlay?.faithColor ? 2.1 : 1.0;
      cctx.stroke();

      cctx.fillStyle = settlement.tier === "rival_major" ? "#F0CFA0" : "#F7F0E2";
      const blockH = settlement.tier === "rival_major" ? 8 : settlement.tier === "town" ? 6 : 4;
      cctx.fillRect(lx - 4, ly - blockH, 8, blockH);
    }

    if (overlay?.hasMartyrAura) {
      traceDiamond(cctx, lx, ly, TILE_HW * 0.88, TILE_HH * 0.88);
      cctx.strokeStyle = "#FFE59A";
      cctx.lineWidth = 1.6;
      cctx.stroke();
    }

    if (overlay && overlay.structureCount > 0) {
      for (let i = 0; i < Math.min(4, overlay.structureCount); i++) {
        cctx.fillStyle = "#F0C975";
        cctx.fillRect(lx - 9 + i * 5, ly + 4, 3.2, 3.2);
      }
    }
  }

  function bakeChunk(chunk) {
    const cctx = chunk.ctx;
    const { size, terrain, shoreEdges, fog, settlementId } = world.grid;
    cctx.clearRect(0, 0, chunk.width, chunk.height);

    for (let gy = chunk.y0; gy <= chunk.y1; gy++) {
      for (let gx = chunk.x0; gx <= chunk.x1; gx++) {
        const idx = gy * size + gx;
        const wx = (gx - gy) * TILE_HW;
        const wy = (gx + gy) * TILE_HH;
        const lx = wx - chunk.originX;
        const ly = wy - chunk.originY;
        const visibility = fogEnabled ? fog[idx] : FOG_STATE.VISIBLE;

        if (visibility === FOG_STATE.UNEXPLORED) {
          traceDiamond(cctx, lx, ly);
          cctx.fillStyle = "#252D38";
          cctx.fill();
          cctx.strokeStyle = "rgba(207, 199, 184, 0.08)";
          cctx.lineWidth = 0.6;
          cctx.stroke();
          continue;
        }

        const code = terrain[idx];
        const terrainName = TERRAIN_NAMES[code];
        const terrainSprite = spriteRegistry.getEntry("terrain", terrainName);
        if (terrainSprite) {
          drawAnchoredSprite(cctx, terrainSprite, lx, ly);
        } else {
          drawProceduralTerrain(cctx, code, gx, gy, lx, ly);
        }

        drawShoreEdges(cctx, shoreEdges[idx], lx, ly);

        const sid = settlementId[idx];
        if (sid !== -1) {
          const overlay = tileOverlayProvider ? tileOverlayProvider(idx) : null;
          drawSettlementTile(cctx, world.settlements[sid], overlay, lx, ly);
        }

        if (visibility === FOG_STATE.SHROUDED) {
          traceDiamond(cctx, lx, ly);
          cctx.fillStyle = "rgba(24, 30, 40, 0.45)";
          cctx.fill();
        }
      }
    }

    chunk.dirty = false;
    dirtyBakeCount++;
  }

  function drawPilgrimageRoutes() {
    if (!world || pilgrimages.length === 0) return;
    const size = world.grid.size;
    ctx.save();
    ctx.strokeStyle = "rgba(240, 201, 117, 0.72)";
    ctx.lineWidth = 1.8 / Math.max(0.6, Math.sqrt(camera.zoom));
    ctx.setLineDash([5, 4]);
    for (let i = 0; i < pilgrimages.length; i++) {
      const tiles = pilgrimages[i].shrineTiles;
      if (!tiles || tiles.length < 3) continue;
      ctx.beginPath();
      for (let j = 0; j <= tiles.length; j++) {
        const idx = tiles[j % tiles.length];
        const gx = idx % size;
        const gy = (idx - gx) / size;
        const { sx, sy } = gridToWorld(gx, gy);
        if (j === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawUnit(unit) {
    const { size, fog } = world.grid;
    if (fogEnabled && !unit.isPlayer && fog[unit.gy * size + unit.gx] !== FOG_STATE.VISIBLE) {
      return;
    }
    const { sx, sy } = gridToWorld(unit.gx, unit.gy);
    const sprite = spriteRegistry.getEntry("units", unit.type);
    if (sprite) {
      drawAnchoredSprite(ctx, sprite, sx, sy);
      return;
    }

    ctx.save();
    if (unit.type === "saint") {
      ctx.strokeStyle = "#F0C975";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(sx, sy - 9, 11.5, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
    ctx.beginPath();
    ctx.ellipse(sx, sy + 2, 8, 4, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = unit.isPlayer ? "#F7F4EC" : "#C23B35";
    ctx.strokeStyle = unit.role === "zealot" ? "#9A6E2F" : "#1F2A3A";
    ctx.lineWidth = unit.role === "zealot" ? 2.6 : 2;
    ctx.beginPath();
    ctx.arc(sx, sy - 9, unit.type === "saint" ? 7.8 : 6.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = unit.isPlayer ? "#1F2A3A" : "#FFFFFF";
    ctx.font = "bold 8px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(unit.type === "saint" ? "S" : unit.type === "zealot" ? "Z" : "P", sx, sy - 9);
    ctx.restore();
  }

  function screenToWorld(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    return {
      sx: camera.x + (localX - cssWidth * 0.5) / camera.zoom,
      sy: camera.y + (localY - cssHeight * 0.5) / camera.zoom
    };
  }

  function pickTile(clientX, clientY) {
    if (!world) return null;
    const { sx, sy } = screenToWorld(clientX, clientY);
    const { gx, gy } = worldToGrid(sx, sy);
    const size = world.grid.size;
    if (gx < 0 || gy < 0 || gx >= size || gy >= size) return null;
    return { gx, gy, index: gy * size + gx };
  }

  function centerOnTile(gx, gy) {
    const { sx, sy } = gridToWorld(gx, gy);
    camera.x = sx;
    camera.y = sy;
  }

  function panByScreenDelta(dx, dy) {
    camera.x -= dx / camera.zoom;
    camera.y -= dy / camera.zoom;
  }

  function zoomAt(clientX, clientY, factor) {
    const before = screenToWorld(clientX, clientY);
    const nextZoom = Math.min(3.5, Math.max(0.18, camera.zoom * factor));
    camera.zoom = nextZoom;
    const after = screenToWorld(clientX, clientY);
    camera.x += before.sx - after.sx;
    camera.y += before.sy - after.sy;
  }

  function render() {
    resize();
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#1B222C";
    ctx.fillRect(0, 0, cssWidth, cssHeight);

    if (!world) {
      ctx.restore();
      return;
    }

    const halfW = (cssWidth * 0.5) / camera.zoom;
    const halfH = (cssHeight * 0.5) / camera.zoom;
    const viewLeft = camera.x - halfW;
    const viewRight = camera.x + halfW;
    const viewTop = camera.y - halfH;
    const viewBottom = camera.y + halfH;

    ctx.translate(cssWidth * 0.5, cssHeight * 0.5);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x, -camera.y);

    let visibleChunks = 0;
    for (let i = 0; i < orderedChunks.length; i++) {
      const ch = orderedChunks[i];
      if (
        ch.originX + ch.width < viewLeft ||
        ch.originX > viewRight ||
        ch.originY + ch.height < viewTop ||
        ch.originY > viewBottom
      ) {
        continue;
      }
      if (ch.dirty) bakeChunk(ch);
      ctx.drawImage(ch.surface, ch.originX, ch.originY);
      visibleChunks++;
    }

    drawPilgrimageRoutes();

    const size = world.grid.size;
    reachableSet.forEach((tileIdx) => {
      const gx = tileIdx % size;
      const gy = (tileIdx - gx) / size;
      const { sx, sy } = gridToWorld(gx, gy);
      traceDiamond(ctx, sx, sy, TILE_HW - 2, TILE_HH - 1);
      ctx.fillStyle = "rgba(240, 201, 117, 0.16)";
      ctx.fill();
      ctx.strokeStyle = "rgba(240, 201, 117, 0.55)";
      ctx.lineWidth = 1.0;
      ctx.stroke();
    });

    if (selectedTile) {
      const { sx, sy } = gridToWorld(selectedTile.gx, selectedTile.gy);
      traceDiamond(ctx, sx, sy, TILE_HW - 1, TILE_HH - 0.5);
      ctx.strokeStyle = "#F0C975";
      ctx.lineWidth = 2.4 / Math.max(0.6, Math.sqrt(camera.zoom));
      ctx.stroke();
    }

    if (hoveredTile) {
      const { sx, sy } = gridToWorld(hoveredTile.gx, hoveredTile.gy);
      traceDiamond(ctx, sx, sy, TILE_HW - 0.8, TILE_HH - 0.4);
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 1.6 / Math.max(0.6, Math.sqrt(camera.zoom));
      ctx.stroke();
    }

    const sortedUnits = units.slice().sort((a, b) => a.gx + a.gy - (b.gx + b.gy));
    for (let i = 0; i < sortedUnits.length; i++) {
      drawUnit(sortedUnits[i]);
    }

    ctx.restore();
    return {
      visibleChunks,
      totalChunks: chunks.length,
      dirtyBakeCount,
      zoom: camera.zoom
    };
  }

  return {
    setWorld(nextWorld) {
      buildChunkGrid(nextWorld);
    },
    setUnits(nextUnits) {
      units = nextUnits;
    },
    setPilgrimages(nextPilgrimages) {
      pilgrimages = nextPilgrimages ?? [];
    },
    setOverlayMode(mode) {
      const next = mode === "drift" ? "drift" : "faith";
      if (overlayMode !== next) {
        overlayMode = next;
        markAllChunksDirty();
      }
    },
    setTileOverlayProvider(fn) {
      tileOverlayProvider = fn;
    },
    setReachableTiles(tileIndexSet) {
      reachableSet = tileIndexSet;
    },
    setFogEnabled(enabled) {
      if (fogEnabled !== enabled) {
        fogEnabled = enabled;
        markAllChunksDirty();
      }
    },
    setHoveredTile(tile) {
      hoveredTile = tile;
    },
    setSelectedTile(tile) {
      selectedTile = tile;
    },
    markTileDirty,
    markChunksDirty,
    markAllChunksDirty,
    pickTile,
    centerOnTile,
    panByScreenDelta,
    zoomAt,
    render
  };
}
