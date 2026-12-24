// A list an app or an agent shows in the launcher, for the person to pick from (`shell.launcher` op `show`, CONTRACT § 3.17
// "A list to pick from"). Data only, never saved, and nothing in it runs until the person presses a row. The host checks it
// (crates/mini-host/src/launcher_list.rs, the same rules and cases: sdk/js/contract/launcherList.cases.json) and says who sent
// it. Pure.

import { launcherLineOk } from "./launcher";
import { launcherBody, launcherBodyProblem, type LauncherBody, type LauncherMadeBy } from "./launcherSettings";

export const LAUNCHER_LIST = { items: 50, title: 60, note: 300, item: 120, subtitle: 200, section: 60, detail: 4000, copy: 20_000, bytes: 128 * 1024 } as const;

/** What a row does: what a command of the person's own can do, or copy a text. */
export type LauncherShownCommand = LauncherBody | { do: "copy"; text: string };
export interface LauncherShownItem {
  title: string;
  subtitle?: string;
  icon?: string;
  /** Rows with the same section are listed together under it. */
  section?: string;
  /** Text beside the list while the row is selected. Line breaks are kept, nothing is markup. */
  detail?: string;
  command: LauncherShownCommand;
}
export interface LauncherShownList { title: string; note?: string; items: LauncherShownItem[] }
/** The event `launcher.show`. `from` is the host's word for who sent it; null when the person did. */
export interface LauncherShown extends LauncherShownList { from: LauncherMadeBy | null }

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const ICON = /^[a-z0-9-]{1,40}$/;

function commandProblem(c: unknown): string | null {
  if (!isObj(c)) return "a command must be an object";
  if (c.do === "copy") return typeof c.text === "string" && c.text && c.text.length <= LAUNCHER_LIST.copy ? null : `do copy needs text of 1 to ${LAUNCHER_LIST.copy} characters`;
  return ["ask", "run", "open", "link", "steps"].includes(c.do as string) ? launcherBodyProblem(c) : "do must be ask, run, open, link, steps or copy";
}

function itemProblem(v: Json): string | null {
  const line = (k: string, max: number) => (launcherLineOk(v[k], max) ? null : `${k} must be one line of 1 to ${max} visible characters`);
  return line("title", LAUNCHER_LIST.item)
    ?? (v.subtitle === undefined ? null : line("subtitle", LAUNCHER_LIST.subtitle))
    ?? (v.icon === undefined || (typeof v.icon === "string" && ICON.test(v.icon)) ? null : "icon must be a kit icon name such as plus or search (a-z, 0-9, -)")
    ?? (v.section === undefined ? null : line("section", LAUNCHER_LIST.section))
    ?? (v.detail === undefined || (typeof v.detail === "string" && v.detail.trim() && v.detail.length <= LAUNCHER_LIST.detail) ? null : `detail must be text of 1 to ${LAUNCHER_LIST.detail} characters`)
    ?? commandProblem(v.command);
}

/** Why this is not a list the launcher can show, or null. */
export function launcherListProblem(v: unknown): string | null {
  if (!isObj(v)) return "a list must be an object";
  if (!launcherLineOk(v.title, LAUNCHER_LIST.title)) return `title must be one line of 1 to ${LAUNCHER_LIST.title} visible characters`;
  if (v.note !== undefined && !launcherLineOk(v.note, LAUNCHER_LIST.note)) return `note must be one line of 1 to ${LAUNCHER_LIST.note} visible characters`;
  if (!Array.isArray(v.items) || !v.items.length || v.items.length > LAUNCHER_LIST.items) return `items must be a list of 1 to ${LAUNCHER_LIST.items} items`;
  for (const [i, x] of v.items.entries()) {
    if (!isObj(x)) return `item ${i + 1} must be an object`;
    const no = itemProblem(x);
    if (no) return `item ${i + 1}: ${no}`;
  }
  return new TextEncoder().encode(JSON.stringify(read(v))).length > LAUNCHER_LIST.bytes ? `a list may be at most ${LAUNCHER_LIST.bytes / 1024} KB` : null;
}

const keep = (o: Json, ...ks: string[]): Json => Object.fromEntries(ks.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
const read = (v: Json): LauncherShownList => ({
  ...keep(v, "title", "note"),
  items: (v.items as Json[]).map((x) => { const c = x.command as Json; return { ...keep(x, "title", "subtitle", "icon", "section", "detail"), command: c.do === "copy" ? keep(c, "do", "text") : launcherBody(c) }; }),
}) as LauncherShownList;

/** The list with the fields it may have and no others, or null when it is not one. */
export const readLauncherList = (v: unknown): LauncherShownList | null => (launcherListProblem(v) ? null : read(v as Json));
