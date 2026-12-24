// Typed fields in an app's settings (flow SET-34, behind labs.typedfields): a setting of type `json` is edited as JSON text and
// saved as the value it parses to, and a `number` with `min` and `max` says its range ("2 to 60") and is checked against it.
// Everything else goes through the form's usual rules (logic.ts initialValues and buildSettings). The host checks the same things
// on save (mini-contract `SettingDef::check_value`); this says them before the person presses Save.
import type { SettingDef } from "@mini/types";
import { buildSettings, initialValues } from "./logic";

/** The host's limit on a JSON setting, as JSON text (mini-contract `SETTING_JSON_MAX_BYTES`). */
export const JSON_MAX_BYTES = 64 * 1024;

const finite = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const fmt = (n: number): string => String(n);

export const isJsonDef = (d: SettingDef): boolean => d.type === "json";

/** A number setting's bounds, when it has at least one sensible bound; null otherwise (and for bounds the wrong way round). */
export function numberRange(d: SettingDef): { min?: number; max?: number } | null {
  if (d.type !== "number") return null;
  const min = finite(d.min), max = finite(d.max);
  if (min === undefined && max === undefined) return null;
  if (min !== undefined && max !== undefined && min > max) return null;
  return { min, max };
}

/** "2 to 60", "2 or more", "60 or less"; undefined for a setting with no range. */
export function rangeHint(d: SettingDef): string | undefined {
  const r = numberRange(d);
  if (!r) return undefined;
  if (r.min !== undefined && r.max !== undefined) return `${fmt(r.min)} to ${fmt(r.max)}`;
  return r.min !== undefined ? `${fmt(r.min)} or more` : `${fmt(r.max as number)} or less`;
}

/** What is wrong with a JSON text, in a sentence; undefined when it parses (or is empty: an empty box goes back to the app's default). */
export function jsonError(text: string): string | undefined {
  if (!text.trim()) return undefined;
  try {
    // Counted as the host does: the value's own JSON, not the spaces it was typed with.
    const bytes = new TextEncoder().encode(JSON.stringify(JSON.parse(text))).length;
    return bytes > JSON_MAX_BYTES ? `Too large: ${JSON_MAX_BYTES / 1024} KB at most.` : undefined;
  }
  catch (e) { return `Not valid JSON: ${(e instanceof Error ? e.message : String(e)).replace(/^JSON\.parse: /, "")}`; }
}

/** The form's first values, with a JSON setting shown as its JSON text. */
export function typedInitialValues(defs: SettingDef[], saved: Record<string, unknown> | undefined): Record<string, string | boolean> {
  const out = initialValues(defs, saved);
  for (const d of defs) {
    if (!isJsonDef(d)) continue;
    const v = saved && saved[d.key] !== undefined ? saved[d.key] : d.default;
    out[d.key] = v === undefined || v === null ? "" : JSON.stringify(v, null, 2);
  }
  return out;
}

/** The form's usual check, then a JSON setting parsed (or its error) and a number held to its range. */
export function typedBuildSettings(defs: SettingDef[], values: Record<string, string | boolean>): { payload: Record<string, unknown>; errors: Record<string, string> } {
  const { payload, errors } = buildSettings(defs, values);
  for (const d of defs) {
    if (isJsonDef(d)) {
      const text = String(values[d.key] ?? "");
      if (!text.trim()) { payload[d.key] = null; continue; } // unset: the app's default, or nothing, counts again
      const err = jsonError(text);
      if (err) errors[d.key] = err;
      else payload[d.key] = JSON.parse(text);
      continue;
    }
    const r = numberRange(d);
    const n = payload[d.key];
    if (!r || errors[d.key] || typeof n !== "number") continue;
    if ((r.min !== undefined && n < r.min) || (r.max !== undefined && n > r.max)) {
      errors[d.key] = r.min !== undefined && r.max !== undefined ? `Enter a number from ${fmt(r.min)} to ${fmt(r.max)}.` : r.min !== undefined ? `Enter ${fmt(r.min)} or more.` : `Enter ${fmt(r.max as number)} or less.`;
      delete payload[d.key];
    }
  }
  return { payload, errors };
}
