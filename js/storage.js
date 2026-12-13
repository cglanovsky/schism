import { serializeState, hydrateState } from "./state.js";

export const AUTOSAVE_KEY = "schism:autosave:v2";
export const MANUAL_SAVE_KEY = "schism:manual:v2";

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function validateParsedSave(parsed) {
  if (!isPlainObject(parsed)) {
    return { ok: false, reason: "Save payload must be a JSON object." };
  }
  if (parsed.schemaVersion !== 2) {
    return { ok: false, reason: `Unsupported schemaVersion (${String(parsed.schemaVersion)}).` };
  }
  if (!isPlainObject(parsed.grid)) {
    return { ok: false, reason: "Missing grid section." };
  }
  const size = Number(parsed.grid.size);
  if (!Number.isInteger(size) || size < 16 || size > 512) {
    return { ok: false, reason: `Invalid grid size (${String(parsed.grid.size)}).` };
  }
  const expectedLen = size * size;
  const arrayKeys = ["terrain", "shoreEdges", "fog", "settlementId"];
  for (let i = 0; i < arrayKeys.length; i++) {
    const k = arrayKeys[i];
    const arr = parsed.grid[k];
    if (!arr || typeof arr.length !== "number" || arr.length !== expectedLen) {
      return { ok: false, reason: `Grid array "${k}" length mismatch.` };
    }
  }
  const mapKeys = ["settlements", "tileStates", "religions", "units"];
  for (let i = 0; i < mapKeys.length; i++) {
    if (!isPlainObject(parsed[mapKeys[i]])) {
      return { ok: false, reason: `Missing "${mapKeys[i]}" table.` };
    }
  }
  if (!parsed.religions["0"]) {
    return { ok: false, reason: "Missing player religion entry (id 0)." };
  }
  if (!Array.isArray(parsed.canon)) {
    return { ok: false, reason: "Missing canon array." };
  }
  return { ok: true };
}

export function saveToStorage(key, state) {
  try {
    const raw = serializeState(state);
    window.localStorage.setItem(key, raw);
    return { ok: true, bytes: raw.length };
  } catch (err) {
    const quota = err && (err.name === "QuotaExceededError" || err.code === 22);
    return {
      ok: false,
      reason: quota ? "Browser localStorage quota exceeded." : "Unable to write localStorage."
    };
  }
}

export function loadFromStorage(key) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return { ok: false, reason: "No saved campaign in that slot." };
    const parsed = JSON.parse(raw);
    const check = validateParsedSave(parsed);
    if (!check.ok) return check;
    return { ok: true, state: hydrateState(parsed) };
  } catch {
    return { ok: false, reason: "Saved data is unreadable or corrupted." };
  }
}

export function readSaveSummary(key) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const check = validateParsedSave(parsed);
    if (!check.ok) return null;
    return {
      turn: Number(parsed.turn) || 1,
      seed: String(parsed.seed ?? ""),
      sizeKey: String(parsed.sizeKey ?? "small"),
      faithName: String(parsed.religions["0"]?.name ?? "Faith")
    };
  } catch {
    return null;
  }
}

export function clearStorageSlot(key) {
  try {
    window.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function parseImportedSaveText(rawText) {
  try {
    const parsed = JSON.parse(rawText);
    const check = validateParsedSave(parsed);
    if (!check.ok) return check;
    return { ok: true, state: hydrateState(parsed) };
  } catch {
    return { ok: false, reason: "File is not valid JSON." };
  }
}

export function downloadTextFile(filename, text, mimeType) {
  const blob = new Blob([text], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportSaveFile(state) {
  const safeSeed = String(state.seed || "campaign").replace(/[^a-zA-Z0-9_-]+/g, "-");
  const filename = `schism-${safeSeed}-t${state.turn}.json`;
  downloadTextFile(filename, serializeState(state), "application/json");
  return filename;
}

export function formatCanonExport(state) {
  const faith = state.religions["0"];
  const header = [
    `Schism Chronicle — ${faith?.name ?? "Faith"} (${faith?.adherentName ?? "Adherents"})`,
    `Seed: ${state.seed} | Map: ${state.sizeKey} | Turn: ${state.turn}`,
    ""
  ];
  const entries = (state.canon ?? []).map((entry) => {
    const relName =
      entry.religionId !== null && entry.religionId !== undefined
        ? state.religions[String(entry.religionId)]?.name ?? `Faith ${entry.religionId}`
        : "World";
    return `T${entry.turn} [${entry.eventType}] (${relName}): ${entry.text}`;
  });
  return header.concat(entries.length > 0 ? entries : ["No canon entries recorded yet."]).join("\n");
}
