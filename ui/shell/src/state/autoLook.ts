// Auto rules for the Look (docs/design/quick-style/DESIGN.md, "Auto rules"): switch the Look by the time of day (Sundown), by
// the displays attached, by the window's width (Workflo), by the app in the focused pane or by the active workspace (flow
// SET-15; both read state the shell already has, nothing is asked of the host). This module is the model: the setting `appearance.auto`, validated
// on read like `appearance.looks` (junk reads as "no rules"), a pure `evaluate(rules, ctx)` and the next time a schedule can
// change its answer. The runtime that watches the clock, the window and the displays and applies the Look is
// state/autoLookRuntime.ts.
//
// Precedence: the list order. The first rule whose condition holds wins; later rules are not looked at.
// Leaf module: it imports state/appearance.ts only (no store), so anything can import it.
import { signal } from "@preact/signals";
import { BUILTIN_LOOKS, LOOK_NAME_MAX, choose as persist, onAppearanceSync, type Look } from "./appearance";

export type DisplayMatch = "external" | "builtin" | "count>=2";
export type Condition =
  | { kind: "schedule"; from: string; to: string; days?: number[] }
  | { kind: "display"; match: DisplayMatch }
  | { kind: "width"; min?: number; max?: number }
  /** The focused pane shows this app (its id). `label` is the app's name when the rule was saved, for the list. */
  | { kind: "app"; app: string; label?: string }
  /** The window's active workspace is this one (its id). `label` is its name when the rule was saved. */
  | { kind: "workspace"; workspace: string; label?: string };
/** A built-in or saved Look id, or a theme on its own ("dark after 7 pm"). */
export type LookRef = string | { theme: "light" | "dark" };
export interface AutoRule { id: string; name?: string; when: Condition; look: LookRef }
export interface AutoSettings { enabled: boolean; rules: AutoRule[] }
export interface Displays { builtin: boolean; external: number }
export interface AutoContext {
  now: Date;
  /** Undefined when this window cannot tell (display rules then never match). */
  displays?: Displays;
  /** The window's width in CSS px. */
  width: number;
  /** The app id of the focused pane; undefined when no pane is focused (app rules then never match). */
  app?: string;
  /** The active workspace's id; undefined or empty when the window cannot tell (workspace rules then never match). */
  workspace?: string;
  /** Does a Look id still exist? A rule pointing at a deleted Look is skipped. Defaults to "yes". */
  hasLook?: (id: string) => boolean;
}

export const AUTO_KEY = "appearance.auto";
export const AUTO_LS = "mini.autoLook";
export const AUTO_RULES_MAX = 8;
export const WIDTH_MAX = 100000;
export const OFF: AutoSettings = Object.freeze({ enabled: false, rules: Object.freeze([]) as unknown as AutoRule[] });

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ID = /^[\w-]{1,40}$/;
const LOOK_ID = /^(builtin:)?[\w-]{1,40}$/;
/** An app id ("dev.mini.notes") or a workspace id: letters, digits and . _ : @ -, never a path or an address. */
const TARGET_ID = /^[\w.:@-]{1,128}$/;
export const TARGET_LABEL_MAX = 80;
export const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

function parseCondition(v: unknown): Condition | null {
  if (!isObj(v)) return null;
  if (v.kind === "schedule") {
    if (typeof v.from !== "string" || typeof v.to !== "string" || !HHMM.test(v.from) || !HHMM.test(v.to)) return null;
    if (v.days === undefined) return { kind: "schedule", from: v.from, to: v.to };
    if (!Array.isArray(v.days)) return null;
    const days = [...new Set(v.days)];
    if (!days.length || days.some((d) => !Number.isInteger(d) || (d as number) < 0 || (d as number) > 6)) return null;
    return { kind: "schedule", from: v.from, to: v.to, days: (days as number[]).sort((a, b) => a - b) };
  }
  if (v.kind === "display") return v.match === "external" || v.match === "builtin" || v.match === "count>=2" ? { kind: "display", match: v.match } : null;
  if (v.kind === "width") {
    const ok = (n: unknown) => n === undefined || (typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= WIDTH_MAX);
    if (!ok(v.min) || !ok(v.max) || (v.min === undefined && v.max === undefined)) return null;
    if (v.min !== undefined && v.max !== undefined && (v.min as number) > (v.max as number)) return null;
    return { kind: "width", ...(v.min !== undefined ? { min: v.min as number } : {}), ...(v.max !== undefined ? { max: v.max as number } : {}) };
  }
  if (v.kind === "app" || v.kind === "workspace") {
    const id = v.kind === "app" ? v.app : v.workspace;
    if (typeof id !== "string" || !TARGET_ID.test(id)) return null;
    if (v.label !== undefined && (typeof v.label !== "string" || v.label.length > TARGET_LABEL_MAX)) return null;
    const label = typeof v.label === "string" ? v.label.trim() : "";
    return v.kind === "app" ? { kind: "app", app: id, ...(label ? { label } : {}) } : { kind: "workspace", workspace: id, ...(label ? { label } : {}) };
  }
  return null;
}
function parseLookRef(v: unknown): LookRef | null {
  if (typeof v === "string") return LOOK_ID.test(v) && (!v.startsWith("builtin:") || BUILTIN_LOOKS.some((l) => l.id === v)) ? v : null;
  if (isObj(v) && (v.theme === "light" || v.theme === "dark") && Object.keys(v).length === 1) return { theme: v.theme };
  return null;
}
/** One stored rule, or null when anything is off. */
export function parseRule(v: unknown): AutoRule | null {
  if (!isObj(v) || typeof v.id !== "string" || !ID.test(v.id)) return null;
  if (v.name !== undefined && (typeof v.name !== "string" || v.name.length > LOOK_NAME_MAX)) return null;
  const when = parseCondition(v.when), look = parseLookRef(v.look);
  if (!when || !look) return null;
  const name = typeof v.name === "string" ? v.name.trim() : "";
  return { id: v.id, ...(name ? { name } : {}), when, look };
}
/** `appearance.auto` (flat or nested): the valid rules, no duplicate ids, at most AUTO_RULES_MAX; OFF for anything else. */
export function autoFromSettings(s: unknown): AutoSettings {
  if (!isObj(s)) return OFF;
  const raw = AUTO_KEY in s ? s[AUTO_KEY] : isObj(s.appearance) ? s.appearance.auto : undefined;
  return parseAuto(raw);
}
export function parseAuto(raw: unknown): AutoSettings {
  if (!isObj(raw)) return OFF;
  const rules: AutoRule[] = [];
  for (const v of Array.isArray(raw.rules) ? raw.rules : []) {
    const r = parseRule(v);
    if (r && !rules.some((o) => o.id === r.id) && rules.length < AUTO_RULES_MAX) rules.push(r);
  }
  return { enabled: raw.enabled === true, rules };
}
const hasAutoKey = (s: unknown) => isObj(s) && (AUTO_KEY in s || (isObj(s.appearance) && "auto" in s.appearance));

// ---------------------------------------------------------------- evaluation
/**
 * Does a schedule hold at `now` (local time)? `from` is inclusive, `to` exclusive. `to` before `from` crosses midnight, and the
 * days then name the day the span starts on (a Friday 22:00–06:00 rule holds early Saturday). `from` equal to `to` is all day.
 */
export function scheduleHolds(c: Extract<Condition, { kind: "schedule" }>, now: Date): boolean {
  const m = now.getHours() * 60 + now.getMinutes();
  const f = minutesOf(c.from), t = minutesOf(c.to);
  const today = now.getDay(), yesterday = (today + 6) % 7;
  const on = (d: number) => !c.days || c.days.includes(d);
  if (f === t) return on(today);
  if (f < t) return m >= f && m < t && on(today);
  return (m >= f && on(today)) || (m < t && on(yesterday));
}
export function conditionHolds(c: Condition, ctx: AutoContext): boolean {
  switch (c.kind) {
    case "schedule": return scheduleHolds(c, ctx.now);
    case "display": {
      const d = ctx.displays;
      if (!d) return false;
      if (c.match === "external") return d.external >= 1;
      if (c.match === "builtin") return d.builtin && d.external === 0;
      return (d.builtin ? 1 : 0) + d.external >= 2;
    }
    case "width": return Number.isFinite(ctx.width) && (c.min === undefined || ctx.width >= c.min) && (c.max === undefined || ctx.width <= c.max);
    case "app": return !!ctx.app && ctx.app === c.app;
    case "workspace": return !!ctx.workspace && ctx.workspace === c.workspace;
  }
}
/** The first rule (list order) whose condition holds and whose Look exists, or null. Junk entries are skipped, never thrown on. */
export function evaluate(rules: readonly unknown[], ctx: AutoContext): AutoRule | null {
  const has = ctx.hasLook ?? (() => true);
  for (const raw of rules) {
    const r = parseRule(raw);
    if (!r) continue;
    if (typeof r.look === "string" && !has(r.look)) continue;
    if (conditionHolds(r.when, ctx)) return r;
  }
  return null;
}
/**
 * The next moment after `now` at which a schedule rule starts or ends, or a day it is limited to begins: the only times the
 * clock can change evaluate()'s answer. Local wall-clock dates are built with `new Date(y, m, d, h, min)`, so a DST change
 * moves the boundary with the clock. Null when no rule is a schedule.
 */
export function nextBoundary(rules: readonly AutoRule[], now: Date): Date | null {
  let best: number | null = null;
  const t0 = now.getTime();
  const consider = (d: Date) => { const t = d.getTime(); if (t > t0 && (best === null || t < best)) best = t; };
  for (const r of rules) {
    if (r.when.kind !== "schedule") continue;
    for (let k = 0; k <= 7; k++) {
      for (const hm of [r.when.from, r.when.to]) consider(new Date(now.getFullYear(), now.getMonth(), now.getDate() + k, minutesOf(hm) / 60 | 0, minutesOf(hm) % 60));
      if (r.when.days) consider(new Date(now.getFullYear(), now.getMonth(), now.getDate() + k, 0, 0));
    }
  }
  return best === null ? null : new Date(best);
}

// ---------------------------------------------------------------- words
export const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export function lookLabel(ref: LookRef, looks: readonly Pick<Look, "id" | "name">[]): string {
  if (typeof ref !== "string") return ref.theme === "dark" ? "Dark" : "Light";
  return looks.find((l) => l.id === ref)?.name ?? "Missing Look";
}
function daysLabel(days?: number[]): string {
  if (!days || days.length === 7) return "";
  const k = days.join();
  if (k === "1,2,3,4,5") return "weekdays";
  if (k === "0,6") return "weekends";
  return days.map((d) => DAY_SHORT[d]).join(" ");
}
export function conditionLabel(c: Condition): string {
  if (c.kind === "schedule") { const d = daysLabel(c.days); return `${c.from === c.to ? "All day" : `${c.from}–${c.to}`}${d ? `, ${d}` : ""}`; }
  if (c.kind === "display") return c.match === "external" ? "External display" : c.match === "builtin" ? "Built-in display only" : "Two or more displays";
  if (c.kind === "app") return `App: ${c.label || c.app.split(".").pop() || c.app}`;
  if (c.kind === "workspace") return `Workspace: ${c.label || c.workspace}`;
  if (c.min !== undefined && c.max !== undefined) return `Window ${c.min}–${c.max} px`;
  return c.min !== undefined ? `Window ≥ ${c.min} px` : `Window ≤ ${c.max} px`;
}
/** "Dark · 19:00–07:00", or the rule's own name with the condition. */
export function ruleSummary(r: AutoRule, looks: readonly Pick<Look, "id" | "name">[]): string {
  return `${lookLabel(r.look, looks)} · ${conditionLabel(r.when)}`;
}
export const ruleName = (r: AutoRule, looks: readonly Pick<Look, "id" | "name">[]) => r.name || ruleSummary(r, looks);

// ---------------------------------------------------------------- the setting (same path as `appearance.looks`)
function readLocal(): AutoSettings {
  try { return parseAuto(JSON.parse(localStorage.getItem(AUTO_LS) ?? "null")); } catch { return OFF; }
}
export const autoPref = signal<AutoSettings>(readLocal());
function saveAuto(next: AutoSettings) {
  const v = parseAuto(next);
  autoPref.value = v;
  persist(AUTO_KEY, AUTO_LS, v);
}
export function setAutoEnabled(on: boolean): void { saveAuto({ ...autoPref.peek(), enabled: on }); }
export const newRuleId = () => `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
/** Add or replace (by id) a rule. False when it is not valid or the list is full. */
export function putRule(rule: AutoRule): boolean {
  const r = parseRule(rule);
  if (!r) return false;
  const cur = autoPref.peek();
  const i = cur.rules.findIndex((x) => x.id === r.id);
  if (i < 0 && cur.rules.length >= AUTO_RULES_MAX) return false;
  saveAuto({ ...cur, rules: i < 0 ? [...cur.rules, r] : cur.rules.map((x, j) => (j === i ? r : x)) });
  return true;
}
export function deleteRule(id: string): boolean {
  const cur = autoPref.peek();
  if (!cur.rules.some((r) => r.id === id)) return false;
  saveAuto({ ...cur, rules: cur.rules.filter((r) => r.id !== id) });
  return true;
}
/** Move a rule up (-1) or down (1): the order is the precedence. */
export function moveRule(id: string, dir: -1 | 1): boolean {
  const rules = [...autoPref.peek().rules];
  const i = rules.findIndex((r) => r.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= rules.length) return false;
  [rules[i], rules[j]] = [rules[j]!, rules[i]!];
  saveAuto({ ...autoPref.peek(), rules });
  return true;
}

// Settings read from the host (start, `settings.changed`): an absent key keeps this window's copy; a present one is the saved value.
onAppearanceSync((settings, fresh) => {
  if (!hasAutoKey(settings) || fresh(AUTO_KEY)) return;
  const v = autoFromSettings(settings);
  if (JSON.stringify(v) !== JSON.stringify(autoPref.peek())) { autoPref.value = v; try { localStorage.setItem(AUTO_LS, JSON.stringify(v)); } catch { /* private mode */ } }
});
// Another window of this profile changed it (shared localStorage).
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (e: StorageEvent) => {
    if (e.key !== AUTO_LS) return;
    let v: unknown = null;
    try { v = JSON.parse(e.newValue ?? "null"); } catch { /* not ours */ }
    autoPref.value = parseAuto(v);
  });
}
