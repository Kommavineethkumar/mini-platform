// What a person changed about the launcher, one core setting (`launcher`; CONTRACT § 3.17 "The launcher, customized"): aliases,
// what is hidden or shown, pins, and commands of their own. The host checks every write (crates/mini-host/src/launcher.rs, the
// same rules and cases: sdk/js/contract/launcherSettings.cases.json). Pure: the shell, the agent's tools and tests share it.
//
// A row is named by its id in the launcher: `launch:<app>/<command>`, `action:<action id>`, `app:<app id>`,
// `view:<app id>/<view id>`, `page:<page id>`, `command:<command id>` or `own:<id>` for a person's own command.

import { launcherLineOk } from "./launcher";

export const LAUNCHER_ALIAS_MAX = 20;
export const LAUNCHER_ALIASES_MAX = 200;
export const LAUNCHER_ROWS_MAX = 500;
export const LAUNCHER_PINS_MAX = 9;
export const LAUNCHER_OWN_MAX = 100;
export const LAUNCHER_ROW_MAX = 200;
export const LAUNCHER_PROMPT_MAX = 4000;

/** Who made or last changed an own command, when it was not the person. Written by the host, never taken from a caller. */
export interface LauncherMadeBy { kind: "agent" | "app"; name: string }

interface OwnBase {
  id: string;
  title: string;
  subtitle?: string;
  icon?: string;
  keywords?: string[];
  /** Present until the person pressed it once and agreed: the first press shows what it does and asks. */
  madeBy?: LauncherMadeBy;
}
/** A command a person has, made by them or for them. `{input}` in a prompt or an address is what they type beside it. */
export type LauncherOwnCommand = OwnBase & (
  | { do: "ask"; prompt: string }
  | { do: "run"; action: string; input?: Record<string, unknown> }
  | { do: "open"; app: string; view?: string; params?: Record<string, unknown> }
  | { do: "link"; url: string }
);

export interface LauncherSettings {
  aliases: Record<string, string>;
  hidden: string[];
  /** Rows that start hidden (`default: false`) and the person shows. */
  shown: string[];
  pins: string[];
  commands: LauncherOwnCommand[];
}

export const NO_LAUNCHER_SETTINGS: LauncherSettings = { aliases: {}, hidden: [], shown: [], pins: [], commands: [] };

/** One change, as the agent's tool, the shell and the host's `shell.launcher` `update` take it. */
export type LauncherChange =
  | { do: "alias"; row: string; alias: string | null }
  | { do: "hide" | "show" | "unpin"; row: string }
  | { do: "pin"; row: string; at?: number }
  /** Adds the command, or replaces the one with its id. */
  | { do: "command"; command: LauncherOwnCommand }
  | { do: "remove"; id: string };

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const CONTROL = /\p{Cc}/u;
const lineOk = launcherLineOk;
/** The host writes a maker's name. One it could not show well is still a maker: the command is never read as the person's own. */
const nameOk = (v: unknown): v is string => typeof v === "string" && v.trim() !== "" && v.length <= 80 && !CONTROL.test(v);
const ROW = /^(launch|action|app|view|page|command|own):[^\s\p{Cc}]+$/u;
export const launcherRowOk = (v: unknown): v is string => typeof v === "string" && v.length <= LAUNCHER_ROW_MAX && ROW.test(v);
/** An alias is one word, kept in lower case: typing it finds the row before anything else. */
export const launcherAliasOk = (v: unknown): v is string => lineOk(v, LAUNCHER_ALIAS_MAX) && !/\s/u.test(v) && v === v.toLowerCase();

const OWN_ID = /^[a-z0-9][a-z0-9._-]{0,39}$/;
const ACTION = /^[a-z0-9][A-Za-z0-9._-]{0,119}$/;
const APP = /^[a-z0-9][a-z0-9.-]{0,119}$/;
const smallJson = (v: unknown): boolean => v === undefined || (isObj(v) && new TextEncoder().encode(JSON.stringify(v)).length <= 4096);

/** Why this is not a command, or null. */
export function launcherOwnProblem(v: unknown): string | null {
  if (!isObj(v)) return "a command must be an object";
  if (typeof v.id !== "string" || !OWN_ID.test(v.id)) return "id must be 1 to 40 characters of a-z, 0-9, . - _";
  if (!lineOk(v.title, 60)) return "title must be one line of 1 to 60 visible characters";
  if (v.subtitle !== undefined && !lineOk(v.subtitle, 120)) return "subtitle must be one line of 1 to 120 visible characters";
  if (v.icon !== undefined && !(typeof v.icon === "string" && /^[a-z0-9-]{1,40}$/.test(v.icon))) return "icon must be a kit icon name such as plus or search (a-z, 0-9, -)";
  if (v.keywords !== undefined && !(Array.isArray(v.keywords) && v.keywords.length <= 12 && v.keywords.every((k) => lineOk(k, 40)))) return "keywords must be at most 12 words of at most 40 characters";
  switch (v.do) {
    case "ask": return typeof v.prompt === "string" && v.prompt.trim() && v.prompt.length <= LAUNCHER_PROMPT_MAX ? null : `do ask needs a prompt of at most ${LAUNCHER_PROMPT_MAX} characters`;
    case "run": return typeof v.action !== "string" || !ACTION.test(v.action) ? "do run needs an action" : smallJson(v.input) ? null : "input must be an object of at most 4096 bytes";
    case "open":
      if (typeof v.app !== "string" || !APP.test(v.app)) return "do open needs an app";
      if (v.view !== undefined && !lineOk(v.view, 80)) return "view must be one of the app's views";
      return smallJson(v.params) ? null : "params must be an object of at most 4096 bytes";
    case "link": return typeof v.url === "string" && v.url.length <= 2048 && /^(https?:\/\/|mailto:)/i.test(v.url) && !/\s/.test(v.url) && !CONTROL.test(v.url) ? null : "do link needs an address that starts with https://, http:// or mailto:";
    default: return "do must be ask, run, open or link";
  }
}

/** The command with the fields it may have and no others, or null. `madeBy` is kept when it is well formed. */
export function readOwnCommand(v: unknown): LauncherOwnCommand | null {
  if (launcherOwnProblem(v)) return null;
  const c = v as Json;
  const keep = (...ks: string[]) => Object.fromEntries(ks.filter((k) => c[k] !== undefined).map((k) => [k, c[k]]));
  const by = isObj(c.madeBy) && (c.madeBy.kind === "agent" || c.madeBy.kind === "app") && nameOk(c.madeBy.name) ? { madeBy: { kind: c.madeBy.kind, name: c.madeBy.name } } : {};
  const own = { ask: ["prompt"], run: ["action", "input"], open: ["app", "view", "params"], link: ["url"] }[c.do as "ask"]!;
  return { ...keep("id", "title", "subtitle", "icon", "keywords", "do", ...own), ...by } as unknown as LauncherOwnCommand;
}

const rows = (v: unknown, max: number): string[] => (Array.isArray(v) ? [...new Set(v.filter(launcherRowOk))].slice(0, max) : []);

/** The stored setting as something the shell can use: what is malformed is left out. Never throws. */
export function readLauncherSettings(v: unknown): LauncherSettings {
  if (!isObj(v)) return NO_LAUNCHER_SETTINGS;
  const aliases: Record<string, string> = {};
  const taken = new Set<string>();
  for (const [row, alias] of isObj(v.aliases) ? Object.entries(v.aliases) : []) {
    if (Object.keys(aliases).length >= LAUNCHER_ALIASES_MAX) break;
    if (launcherRowOk(row) && launcherAliasOk(alias) && !taken.has(alias)) { aliases[row] = alias; taken.add(alias); }
  }
  const ids = new Set<string>();
  const commands = (Array.isArray(v.commands) ? v.commands : []).flatMap((c) => {
    const own = readOwnCommand(c);
    if (!own || ids.has(own.id) || ids.size >= LAUNCHER_OWN_MAX) return [];
    ids.add(own.id);
    return [own];
  });
  return { aliases, hidden: rows(v.hidden, LAUNCHER_ROWS_MAX), shown: rows(v.shown, LAUNCHER_ROWS_MAX), pins: rows(v.pins, LAUNCHER_PINS_MAX), commands };
}

/** `s` after one change, or the sentence that says why not. */
export function changeLauncher(s: LauncherSettings, c: LauncherChange): LauncherSettings | string {
  if ("row" in c && !launcherRowOk(c.row)) return "row must be a launcher row id such as app:dev.mini.notes";
  const without = (l: string[], row: string) => l.filter((x) => x !== row);
  switch (c.do) {
    case "alias": {
      const { [c.row]: _, ...rest } = s.aliases;
      if (c.alias === null || c.alias === "") return { ...s, aliases: rest };
      const alias = c.alias.trim().toLowerCase();
      if (!launcherAliasOk(alias)) return `an alias is one word of at most ${LAUNCHER_ALIAS_MAX} characters`;
      if (Object.values(rest).includes(alias)) return `\`${alias}\` is already the alias of another row`;
      if (Object.keys(rest).length >= LAUNCHER_ALIASES_MAX) return `at most ${LAUNCHER_ALIASES_MAX} aliases`;
      return { ...s, aliases: { ...rest, [c.row]: alias } };
    }
    case "hide": return s.hidden.includes(c.row) ? s : s.hidden.length >= LAUNCHER_ROWS_MAX ? `at most ${LAUNCHER_ROWS_MAX} hidden rows` : { ...s, hidden: [...s.hidden, c.row], shown: without(s.shown, c.row), pins: without(s.pins, c.row) };
    case "show": return { ...s, hidden: without(s.hidden, c.row), shown: s.shown.includes(c.row) || s.shown.length >= LAUNCHER_ROWS_MAX ? s.shown : [...s.shown, c.row] };
    case "pin": {
      const rest = without(s.pins, c.row);
      if (rest.length >= LAUNCHER_PINS_MAX) return `at most ${LAUNCHER_PINS_MAX} pins`;
      const at = Math.max(0, Math.min(rest.length, Number.isInteger(c.at) ? c.at! : rest.length));
      return { ...s, pins: [...rest.slice(0, at), c.row, ...rest.slice(at)], hidden: without(s.hidden, c.row) };
    }
    case "unpin": return { ...s, pins: without(s.pins, c.row) };
    case "command": {
      const problem = launcherOwnProblem(c.command);
      if (problem) return problem;
      const own = readOwnCommand(c.command)!;
      const i = s.commands.findIndex((x) => x.id === own.id);
      if (i < 0 && s.commands.length >= LAUNCHER_OWN_MAX) return `at most ${LAUNCHER_OWN_MAX} commands of your own`;
      return { ...s, commands: i < 0 ? [...s.commands, own] : s.commands.map((x, j) => (j === i ? own : x)) };
    }
    case "remove": {
      if (!s.commands.some((x) => x.id === c.id)) return `there is no command \`${c.id}\``;
      const row = `own:${c.id}`;
      const { [row]: _, ...aliases } = s.aliases;
      return { aliases, hidden: without(s.hidden, row), shown: without(s.shown, row), pins: without(s.pins, row), commands: s.commands.filter((x) => x.id !== c.id) };
    }
    default: return "do must be alias, hide, show, pin, unpin, command or remove";
  }
}
