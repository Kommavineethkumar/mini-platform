// App kinds, the `pack` block and `extends` (docs/design/app-kinds.md § 3; AK1, AK13). Pure functions; the only import is the
// languagePack and extensionPoints checkers, which are pure too.
//
// Mirror of crates/mini-contract/src/kinds.rs: same rules, same messages. Both are tested against the one shared fixture,
// sdk/js/contract/kinds.cases.json. Change the Rust side, this file and the fixture together.
//
// The kind is derived from what the manifest contains (first match wins):
//   1 webExtension -> extension   2 pack (or the older top-level engine) -> pack   3 extends, no top-level view -> plugin
//   4 extends and a top-level view -> install error   5 a top-level view -> app   6 worker, actions or background -> service
//   7 nothing -> install error
// A declared `kind` is optional and must agree with the derived one.

import { extensionPointsProblem } from "./extensionPoints.ts";
import { languagePackProblem } from "./languagePack.ts";

export type AppKind = "app" | "plugin" | "service" | "pack" | "extension";
export const APP_KINDS: readonly AppKind[] = ["app", "plugin", "service", "pack", "extension"];

/** Sub-types of a pack (`pack.type`). */
export type PackType = "engine" | "language" | "theme" | "skills";
export const PACK_TYPES: readonly PackType[] = ["engine", "language", "theme", "skills"];

/**
 * The `pack` block (AK13): `type` plus the block that type needs. `engine` has the shape of CONTRACT § 3.6, `languagePack` the
 * shape of docs/research/ide-language-packs.md § 8, `theme` is a design-token map (data only). A pack never has `entry.worker`.
 */
export interface PackBlock {
  type: PackType;
  engine?: Record<string, unknown>;
  languagePack?: Record<string, unknown>;
  theme?: Record<string, unknown>;
}

/** Plugins and packs: attach to extension point `point` of host app `app`, for host point versions in `range` (docs/design/app-kinds.md § 4.1). */
export interface Extends { app: string; point: string; range: string }

/** Top-level slots: a view in one of these makes the package an app. */
export const TOP_LEVEL_SLOTS: readonly string[] = ["full-page", "pane", "dock", "sidebar-panel", "topbar-island", "window"];

export const MSG_PLUGIN_SCREEN = "A plugin has no screen of its own. Split it into an app and a plugin.";
export const MSG_POINTS_APP = "Only an app can declare extensionPoints: add-ons attach to something a person opens.";
export const MSG_NOTHING = "This package contributes nothing. Add a view (an app), a worker or actions (a service), extends (a plugin), a pack block or a webExtension block.";
export const MSG_SKILLS_ONLY = 'A package with only skills must be a pack: add "pack": { "type": "skills" }.';
export const MSG_PACK_WORKER = "A pack has no code of its own: remove entry.worker (the host reads a pack's data and runs its helper programs).";
export const MSG_KIND_UNKNOWN = "must be one of app, plugin, service, pack, extension.";

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const has = (m: Json, k: string) => m[k] !== undefined && m[k] !== null;

function reason(kind: AppKind, legacyEngine: boolean): string {
  switch (kind) {
    case "extension": return "it has a webExtension block";
    case "pack": return legacyEngine ? "it has an engine block, the older way to write a pack" : "it has a pack block";
    case "plugin": return "it extends another app and has no view in a top-level slot";
    case "app": return "it has a view in a top-level slot";
    case "service": return "it has a worker, actions or a background block and no view in a top-level slot";
  }
}

/** Is there a view in a top-level slot? A view with no slots is placed by the host in a default slot, so it counts. */
export function hasTopLevelView(m: Json): boolean {
  const views = Array.isArray(m.views) ? m.views : [];
  return views.some((v) => {
    const slots = isObj(v) && Array.isArray(v.slots) ? v.slots : [];
    return slots.length === 0 || slots.some((s) => TOP_LEVEL_SLOTS.includes(s as string));
  });
}

export type KindResult = { kind: AppKind; reason: string } | { error: string };

/** The kind a manifest derives to (ignoring a declared `kind`), or the install error. */
export function deriveKind(manifest: unknown): KindResult {
  const m: Json = isObj(manifest) ? manifest : {};
  if (has(m, "webExtension")) return { kind: "extension", reason: reason("extension", false) };
  if (has(m, "pack") || has(m, "engine")) return { kind: "pack", reason: reason("pack", !has(m, "pack")) };
  const top = hasTopLevelView(m);
  const extendsList = Array.isArray(m.extends) ? m.extends : [];
  if (extendsList.length > 0) return top ? { error: MSG_PLUGIN_SCREEN } : { kind: "plugin", reason: reason("plugin", false) };
  if (top) return { kind: "app", reason: reason("app", false) };
  const entry = isObj(m.entry) ? m.entry : {};
  const actions = Array.isArray(m.actions) ? m.actions : [];
  if (has(entry, "worker") || actions.length > 0 || has(m, "background")) return { kind: "service", reason: reason("service", false) };
  return { error: has(m, "skills") ? MSG_SKILLS_ONLY : MSG_NOTHING };
}

/** The derived kind, or `app` for a manifest that no longer derives (installed before kinds existed). */
export function effectiveKind(manifest: unknown): AppKind {
  const r = deriveKind(manifest);
  return "kind" in r ? r.kind : "app";
}

const article = (k: AppKind) => (k === "app" || k === "extension" ? "an" : "a");
const idOk = (id: unknown): id is string => typeof id === "string" && /^[a-z0-9.-]{3,100}$/.test(id) && id.includes(".");
const linkIdOk = (id: unknown): id is string => typeof id === "string" && id.length <= 64 && /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(id);

export interface KindOptions {
  /** The version-range grammar check (`validRange` of @mini/sdk/link). Without it `extends[].range` is only checked for being a non-empty string. */
  validRange?: (range: string) => boolean;
  /** `satisfies(version, range)` of @mini/sdk/link. Without it the range of a shell extension point is not compared with the point's version. */
  satisfies?: (version: string, range: string) => boolean;
}

/** The shell's own extension point for commands in the command palette, its version, and the limits of one entry (the shell keeps to the same ones). */
export const SHELL_HOST_ID = "mini.shell";
export const PALETTE_COMMANDS_POINT = "palette.commands";
export const PALETTE_COMMANDS_VERSION = "1.0.0";
export const PALETTE_COMMANDS_MAX = 12;
export const COMMAND_TITLE_MAX = 60;
export const COMMAND_DESCRIPTION_MAX = 160;

/**
 * The install errors that concern kinds, `extends` and packs, in the order the host reports them (the first is what an install
 * shows). Empty: fine. The host's `Manifest::validate` also checks everything else.
 */
export function kindProblems(manifest: unknown, opts: KindOptions = {}): string[] {
  const m: Json = isObj(manifest) ? manifest : {};
  const out: string[] = [];
  const declared = m.kind;
  if (has(m, "kind") && !(typeof declared === "string" && (APP_KINDS as readonly string[]).includes(declared))) {
    return [`kind "${String(declared)}" ${MSG_KIND_UNKNOWN}`];
  }
  const ext = Array.isArray(m.extends) ? m.extends : [];
  if (ext.length > 16) return ["extends can list at most 16 entries"];
  for (const [i, e] of ext.entries()) {
    const x: Json = isObj(e) ? e : {};
    if (!idOk(x.app)) return [`extends[${i}].app must be an app id like dev.mini.editor`];
    if (!linkIdOk(x.point)) return [`extends[${i}].point must look like editor.keymap (lowercase, dotted, at most 64 characters)`];
    const okRange = typeof x.range === "string" && (opts.validRange ? opts.validRange(x.range) : x.range.trim() !== "");
    if (!okRange) return [`extends[${i}].range must be * or comparators with full versions, like ^1.0.0`];
    if (x.app === SHELL_HOST_ID && x.point === PALETTE_COMMANDS_POINT) {
      if (opts.satisfies && !opts.satisfies(PALETTE_COMMANDS_VERSION, x.range as string)) {
        return [`extends[${i}].range does not include version ${PALETTE_COMMANDS_VERSION} of ${SHELL_HOST_ID} ${PALETTE_COMMANDS_POINT}`];
      }
      const bad = paletteCommandsProblem(m);
      if (bad) return [bad];
    }
  }
  const points = extensionPointsProblem(m);
  if (points) return [points];
  const pack = packProblem(m);
  if (pack) return [pack];
  for (const name of ["webExtension", "background"]) if (has(m, name) && !isObj(m[name])) return [`${name} must be an object`];
  const d = deriveKind(m);
  if ("error" in d) return [d.error];
  if (has(m, "extensionPoints") && d.kind !== "app") return [MSG_POINTS_APP];
  if (typeof declared === "string" && declared !== d.kind) {
    out.push(`kind is "${declared}", but this manifest is ${article(d.kind)} ${d.kind}: ${d.reason}. Remove "kind" or change the manifest.`);
  }
  return out;
}

/** The `contributes["palette.commands"]` list of a package that extends the shell's palette point (mirror of validate_palette_commands in kinds.rs). */
function paletteCommandsProblem(m: Json): string | null {
  const at = `contributes["${PALETTE_COMMANDS_POINT}"]`;
  const entries = isObj(m.contributes) ? m.contributes[PALETTE_COMMANDS_POINT] : undefined;
  if (entries === undefined || entries === null) return null;
  if (!Array.isArray(entries) || entries.length > PALETTE_COMMANDS_MAX) return `${at} must be a list of at most ${PALETTE_COMMANDS_MAX} commands`;
  const own = new Set((Array.isArray(m.actions) ? m.actions : []).map((a: unknown) => (isObj(a) ? a.id : undefined)));
  const ids = new Set<unknown>();
  const actions = new Set<unknown>();
  for (const [j, c] of entries.entries()) {
    const e: Json = isObj(c) ? c : {};
    const title = typeof e.title === "string" ? e.title.trim() : "";
    const shaped = typeof e.id === "string" && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(e.id) && title !== "" && title.length <= COMMAND_TITLE_MAX && !/[\r\n]/.test(title) && typeof e.action === "string";
    if (!shaped) return `${at}[${j}] needs an id like open (lowercase letters, digits, . _ -), a one-line title of at most ${COMMAND_TITLE_MAX} characters and an action`;
    if (!own.has(e.action)) return `${at}[${j}].action ${String(e.action)} is not one of this package's actions`;
    if (ids.has(e.id) || actions.has(e.action)) return `${at}[${j}] repeats an id or an action that an earlier command already has`;
    ids.add(e.id);
    actions.add(e.action);
    if (has(e, "description") && !(typeof e.description === "string" && e.description.trim().length <= COMMAND_DESCRIPTION_MAX)) return `${at}[${j}].description must be text of at most ${COMMAND_DESCRIPTION_MAX} characters`;
  }
  return null;
}

function packProblem(m: Json): string | null {
  const entry = isObj(m.entry) ? m.entry : {};
  if ((has(m, "pack") || has(m, "engine")) && has(entry, "worker")) return MSG_PACK_WORKER;
  if (!has(m, "pack")) return has(m, "engine") && !isObj(m.engine) ? "engine must be an object" : null;
  const p: Json = isObj(m.pack) ? m.pack : {};
  const t = typeof p.type === "string" ? p.type : "";
  if (!(PACK_TYPES as readonly string[]).includes(t)) return `pack.type must be one of ${PACK_TYPES.join(", ")}`;
  if (has(p, "engine") && has(m, "engine")) return "pack.engine and the top-level engine are both set: keep pack.engine";
  const needs = t === "engine" ? "engine" : t === "language" ? "languagePack" : t === "theme" ? "theme" : null;
  const have: [string, boolean][] = [["engine", has(p, "engine") || has(m, "engine")], ["languagePack", has(p, "languagePack")], ["theme", has(p, "theme")]];
  for (const [name, present] of have) {
    if (name === needs && !present) return `pack.type is ${t}, so the pack needs a pack.${name} block`;
    if (name !== needs && present) return `pack.type is ${t}, so pack.${name} must not be set`;
  }
  const blocks: [string, unknown][] = [["engine", has(p, "engine") ? p.engine : m.engine], ["languagePack", p.languagePack], ["theme", p.theme]];
  for (const [name, v] of blocks) if (v !== undefined && v !== null && !isObj(v)) return `pack.${name} must be an object`;
  if (isObj(p.languagePack)) {
    const bad = languagePackProblem(p.languagePack, m.capabilities);
    if (bad) return bad;
  }
  if (t === "skills" && !has(m, "skills")) return 'pack.type is skills, so the pack needs a skills folder ("skills": "skills/")';
  return null;
}

/** The engine block of an engine pack: `pack.engine`, or the top-level `engine` older packs use. */
export function engineBlock(manifest: unknown): Record<string, unknown> | undefined {
  const m: Json = isObj(manifest) ? manifest : {};
  const p = isObj(m.pack) ? m.pack : {};
  const e = has(p, "engine") ? p.engine : m.engine;
  return isObj(e) ? e : undefined;
}
