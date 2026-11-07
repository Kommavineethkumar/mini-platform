// Logic of the "App settings" admin section, without UI: which settings show at a level, where a value comes from,
// how a typed value is checked before it is sent, and a one-line summary of structured settings. (The portal checks again.)
import type { AppConfig, ConfigLevel, OrgSetting } from "./types";

export const LEVEL_LABEL: Record<ConfigLevel, string> = { org: "Organisation", workspace: "Workspace", project: "Project" };

/** The settings that may be set at `level` (a setting with no `levels` can be set anywhere). */
export function settingsAt(schema: OrgSetting[], level: ConfigLevel): OrgSetting[] {
  return schema.filter((d) => !d.levels?.length || d.levels.includes(level));
}

/** Where the value shown comes from, in words, for the level being edited. */
export function sourceWords(source: string | undefined, level: ConfigLevel, scopeName?: string): { text: string; own: boolean } {
  if (source === level) return { text: `Set for this ${level === "org" ? "organisation" : level}`, own: true };
  if (!source || source === "default") return { text: "App default", own: false };
  return { text: `Inherited from the ${source === "org" ? "organisation" : source}${scopeName && source !== "org" ? ` (${scopeName})` : ""}`, own: false };
}

export function isSetHere(cfg: AppConfig, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(cfg.layers?.[cfg.level] ?? {}, key);
}

/** The value to show in a control: an unsaved edit, else the effective value. */
export function shownValue(cfg: AppConfig, edits: Record<string, unknown>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(edits, key) ? edits[key] : cfg.values[key];
}

/** Edits that differ from what the scope shows now. */
export function changedEdits(cfg: AppConfig, edits: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(edits)) if (JSON.stringify(v) !== JSON.stringify(cfg.values[k]) || !isSetHere(cfg, k)) out[k] = v;
  // an edit back to the inherited value of a key not set here changes nothing
  for (const k of Object.keys(out)) if (!isSetHere(cfg, k) && JSON.stringify(out[k]) === JSON.stringify(cfg.values[k])) delete out[k];
  return out;
}

/** What the person typed -> the typed value, or a problem in words. */
export function checkInput(def: OrgSetting, raw: unknown): { ok: true; value: unknown } | { ok: false; problem: string } {
  const bad = (problem: string) => ({ ok: false as const, problem });
  switch (def.type) {
    case "boolean": return { ok: true, value: !!raw };
    case "number":
    case "integer": {
      if (raw === "" || raw === null || raw === undefined) return bad(`${def.title} needs a number.`);
      const n = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isFinite(n)) return bad(`${def.title} needs a number.`);
      if (def.type === "integer" && !Number.isInteger(n)) return bad(`${def.title} needs a whole number.`);
      if (def.min !== undefined && n < def.min) return bad(`${def.title} must be at least ${def.min}.`);
      if (def.max !== undefined && n > def.max) return bad(`${def.title} must be at most ${def.max}.`);
      return { ok: true, value: n };
    }
    case "enum": {
      const v = String(raw ?? "");
      return def.options?.includes(v) ? { ok: true, value: v } : bad(`${def.title} must be one of: ${(def.options ?? []).join(", ")}.`);
    }
    case "json": {
      if (typeof raw !== "string") return { ok: true, value: raw };
      try { return { ok: true, value: JSON.parse(raw) }; } catch { return bad(`${def.title} is not valid JSON.`); }
    }
    default: {
      const v = String(raw ?? "");
      if (def.maxLength !== undefined && v.length > def.maxLength) return bad(`${def.title} can be at most ${def.maxLength} characters.`);
      return { ok: true, value: v };
    }
  }
}

const names = (list: unknown, key = "name"): string[] => (Array.isArray(list) ? list.map((x) => String((x as any)?.[key] ?? "")).filter(Boolean) : []);

/** One line for a structured setting; the Team board's columns and fields read like a sentence. */
export function summarize(def: OrgSetting, value: unknown): string {
  if (value === undefined || value === null) return "Not set";
  if (def.key === "columns") { const n = names(value); return n.length ? `${n.length} columns: ${n.join(" → ")}` : "No columns"; }
  if (def.key === "fields") { const n = names(value); return n.length ? `${n.length} ${n.length === 1 ? "field" : "fields"}: ${n.join(", ")}` : "No custom fields"; }
  if (def.key === "cardFields") return Array.isArray(value) && value.length ? `Shown on cards: ${value.join(", ")}` : "Nothing extra on cards";
  const s = JSON.stringify(value);
  return s.length > 90 ? `${s.slice(0, 87)}…` : s;
}

export const TEAMBOARD_ID = "dev.mini.teamboard";
export const isTeamBoard = (appId: string) => appId === TEAMBOARD_ID;
export const SCALAR_TYPES: string[] = ["string", "text", "number", "integer", "boolean", "enum"];

/** 409 `columns_in_use` detail from a template apply or a column change. */
export interface ColumnsInUse { reason: "columns_in_use"; boards?: { board: string; column: string; firstColumn: string; tasks: number }[] }
export function columnsInUse(e: unknown): ColumnsInUse | null {
  const d = (e as { detail?: ColumnsInUse } | null)?.detail;
  return d && d.reason === "columns_in_use" ? d : null;
}

const SHIPPED_TEMPLATES: Record<string, string> = { simple: "Simple", software: "Software team", support: "Support desk", marketing: "Marketing" };
/** "support" -> "Support desk"; a custom template's id is shown as is until its name is loaded. */
export const templateName = (id: string): string => SHIPPED_TEMPLATES[id] ?? id;
