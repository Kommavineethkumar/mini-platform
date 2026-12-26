// The launcher's command rows (CONTRACT § 2 "Launcher commands", § 3.17): what apps declare in their `launcher` block and what
// the person made, as palette rows; and what the person's own set-up (aliases, hidden rows) does to a list. Pure.
import { launcherCommandsOf, type LauncherArgument, type LauncherCommand } from "@mini/types/launcher";
import type { LauncherBody, LauncherOwnCommand, LauncherSettings, LauncherStep } from "@mini/types/launcherSettings";
import type { ActionInfo } from "@mini/types";
import type { Field } from "../../state/schema";
import { type ButtonRow, buttonRowId } from "../../state/buttonRows";
import type { PaletteItem } from "../../state/rank";
import { dateOrder } from "@mini/kit/src/quickAdd";
import { asksLine, heard } from "./ownFill";

export const ALIAS_GROUP_KEY = "launcher:alias";
/** A command of the person's own, called by its whole name with what it asks for after it. */
export const NAMED_GROUP_KEY = "launcher:named";
export const ASKED_GROUP_KEY = "launcher:asked";

interface AppLike { id: string; enabled?: boolean; manifest: { name: string; actions?: readonly { id: string }[] } }
export type LaunchData = { from: "app"; appId: string; appName: string; command: LauncherCommand } | { from: "own"; own: LauncherOwnCommand }
  /** A button the person made in Recipes (state/buttons.ts). */
  | { from: "button"; button: ButtonRow };
/** The person's own buttons, as rows that run right here (ButtonPlace.tsx). */
export function buttonRows(buttons: readonly ButtonRow[]): PaletteItem[] {
  return buttons.map((b) => ({
    id: buttonRowId(b.id), kind: "launch", title: b.title,
    sub: ["Button", b.needs?.length ? `Needs ${b.needs.join(" and ")}` : b.steps.length === 1 ? "1 step" : `${b.steps.length} steps`].join(" · "),
    keywords: ["button", "quick action", "shortcut", ...(b.description ? [b.description] : [])], icon: b.icon, data: { from: "button", button: b } satisfies LaunchData,
  }));
}
export const launchOf = (it: PaletteItem | undefined): LaunchData | null => (it?.kind === "launch" ? (it.data as LaunchData) : null);

const OWN_ICON = { ask: "agent", run: "zap", open: "grid", link: "link", steps: "list" } as const;
const OWN_SUB = { ask: "Asks the agent", run: "Runs an action", open: "Opens an app", link: "Opens a link" } as const;
/** What kind of thing a command does, in a word or two. */
const kindOf = (o: LauncherBody): string => (o.do === "steps" ? `${o.steps.length} steps` : OWN_SUB[o.do]);

export function appCommandRows(apps: readonly AppLike[]): PaletteItem[] {
  return apps.flatMap((a) => (a.enabled === false ? [] : launcherCommandsOf(a.manifest).map((c): PaletteItem => ({
    id: `launch:${a.id}/${c.id}`, kind: "launch", title: c.title, sub: c.subtitle ? `${a.manifest.name} · ${c.subtitle}` : a.manifest.name,
    keywords: [a.manifest.name, ...(c.keywords ?? [])], icon: c.icon ?? "zap", data: { from: "app", appId: a.id, appName: a.manifest.name, command: c } satisfies LaunchData,
  }))));
}

export function ownCommandRows(own: readonly LauncherOwnCommand[]): PaletteItem[] {
  return own.map((o) => ({
    id: `own:${o.id}`, kind: "launch", title: o.title, sub: o.madeBy ? `Made by ${plain(o.madeBy.name)} · ${kindOf(o)}` : [o.subtitle ?? kindOf(o), ...(o.asks ? [asksLine(o.asks)] : [])].join(" · "),
    keywords: o.keywords, icon: o.icon ?? OWN_ICON[o.do], data: { from: "own", own: o } satisfies LaunchData,
  }));
}

/** The actions that only answer a screen: their command is the row, so the bare action is not listed beside it. */
export function screenActions(apps: readonly AppLike[]): ReadonlySet<string> {
  return new Set(apps.flatMap((a) => launcherCommandsOf(a.manifest).flatMap((c) => (c.mode === "screen" && c.action ? [`action:${c.action}`] : []))));
}

const words = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
/**
 * The bare actions a command in `rows` already is: the same action by the same name, with nothing filled in for the person.
 * One of the two says it all, so only the command is listed. One the person gave an alias, a pin or a key (`keep`) stays.
 */
export function doubled(rows: readonly PaletteItem[], keep: Iterable<string>): ReadonlyMap<string, string> {
  const by = new Map<string, PaletteItem>(), kept = new Set(keep), out = new Map<string, string>();
  for (const r of rows) {
    const d = launchOf(r);
    if (d?.from === "app" && d.command.mode === "run" && !d.command.input) by.set(`action:${d.command.action}`, r);
  }
  for (const r of rows) { const c = by.get(r.id); if (c && !kept.has(r.id) && words(c.title) === words(r.title)) out.set(r.id, c.id); }
  return out;
}

/** The host counts actions, not commands: a screen's count is its command's, so what a person looks up often rises like anything else. */
export function withScreenUse(usage: ReadonlyMap<string, number>, rows: readonly PaletteItem[], twice?: ReadonlyMap<string, string>): ReadonlyMap<string, number> {
  const out = new Map(usage);
  for (const [action, command] of twice ?? []) { const n = usage.get(action); if (n) out.set(command, Math.max(n, out.get(command) ?? 0)); }
  for (const r of rows) {
    const d = launchOf(r);
    const n = d?.from === "app" && d.command.mode === "screen" ? usage.get(`action:${d.command.action}`) : undefined;
    if (n) out.set(r.id, n);
  }
  return out;
}

/** `items` without what the person hid, and without commands that start hidden until the person shows them. */
export function shownRows(items: readonly PaletteItem[], s: LauncherSettings): PaletteItem[] {
  const hidden = new Set(s.hidden), shown = new Set(s.shown);
  return items.filter((i) => {
    if (hidden.has(i.id)) return false;
    const d = launchOf(i);
    return !(d?.from === "app" && d.command.default === false && !shown.has(i.id));
  });
}

const takesFirst = (b: ButtonRow): boolean => b.inputs[0]?.type === "text" || b.inputs[0]?.type === "url";
/** Does a row take what is typed after its alias? */
export function takesText(it: PaletteItem): boolean {
  const d = launchOf(it);
  return !!d && (d.from === "app" ? !!d.command.arguments?.length : d.from === "button" ? takesFirst(d.button) : !!d.own.asks || ownHasInput(d.own));
}

/** A command of the person's own typed by its whole name with something after it ("Quick event lunch, friday"), and what comes after. */
export function namedOwn(items: readonly PaletteItem[], query: string): { item: PaletteItem; rest: string } | null {
  const q = query.trimStart(), low = q.toLowerCase();
  let best: { item: PaletteItem; rest: string } | null = null, at = 0;
  for (const item of items) {
    if (launchOf(item)?.from !== "own" || !takesText(item)) continue;
    const n = item.title.length;
    if (n > at && low.startsWith(item.title.toLowerCase()) && /\s/.test(q[n] ?? "") && q.slice(n).trim()) { best = { item, rest: q.slice(n).trim() }; at = n; }
  }
  return best;
}

/** The row whose alias is the first word typed, and the words after it (only for a row that takes some). */
export function aliasMatch(items: readonly PaletteItem[], aliases: Readonly<Record<string, string>>, query: string): { item: PaletteItem; rest: string } | null {
  const m = /^\s*(\S+)(?:\s+([\s\S]*))?$/.exec(query);
  if (!m) return null;
  const word = m[1].toLowerCase(), rest = (m[2] ?? "").trim();
  const row = Object.keys(aliases).find((r) => aliases[r] === word);
  const item = row ? items.find((i) => i.id === row) : undefined;
  return item && (!rest || takesText(item)) ? { item, rest } : null;
}

/** The row of a command that asks, saying back what is typed beside it. */
export function saidBack<T extends { item: PaletteItem; rest: string }>(m: T | null, now: number): T | null {
  const d = launchOf(m?.item);
  return m?.rest && d?.from === "own" && d.own.asks ? { ...m, item: { ...m.item, sub: heard(m.rest, d.own.asks, { now, order: dateOrder() }) } } : m;
}

/** `item` leads, under `title`, and is listed once. */
export function leadRow<G extends { kind: PaletteItem["kind"]; key?: string; title: string; items: PaletteItem[] }>(groups: readonly G[], item: PaletteItem, key: string, title: string): (G | { kind: PaletteItem["kind"]; key: string; title: string; items: PaletteItem[] })[] {
  return [{ kind: item.kind, key, title, items: [item] }, ...groups.map((g) => ({ ...g, items: g.items.filter((i) => i.id !== item.id) })).filter((g) => g.items.length)];
}

// ---------------------------------------------------------------- arguments

const INPUT = /\{input\}/g;
export const ownHasInput = (o: LauncherBody): boolean => (o.do === "steps" ? o.steps.some(ownHasInput) : (o.do === "ask" && /\{input\}/.test(o.prompt)) || (o.do === "link" && /\{input\}/.test(o.url)));
/** `{input}` in a prompt or an address, filled in. In an address it is escaped, so it stays one value there. */
export function fillInput<T extends LauncherBody>(o: T, text: string): T {
  if (o.do === "steps") return { ...o, steps: o.steps.map((s: LauncherStep) => fillInput(s, text)) };
  if (o.do === "ask") return { ...o, prompt: o.prompt.replace(INPUT, () => text) };
  if (o.do === "link") return { ...o, url: o.url.replace(INPUT, () => encodeURIComponent(text)) };
  return o;
}

/** A command's arguments as form fields. The action's own schema says the type; the command says the words and the choices. */
export function argumentFields(args: readonly LauncherArgument[], own: readonly Field[]): Field[] {
  return args.map((a) => {
    const f = own.find((x) => x.key === a.name);
    const required = a.required === true;
    if (a.options?.length) return { key: a.name, label: a.title, type: "enum", required, options: a.options.map((o) => ({ value: o.value, label: o.title })) };
    return f && f.type !== "json" ? { ...f, label: a.title, required, description: undefined, multiline: false } : { key: a.name, label: a.title, type: "string", required };
  });
}

/** `input` without what a form asked for: what the person cleared there stays cleared. */
export const unasked = (input: Record<string, unknown> | undefined, fields: readonly Field[]): Record<string, unknown> =>
  Object.fromEntries(Object.entries(input ?? {}).filter(([k]) => !fields.some((f) => f.key === k)));

/** Characters that draw nothing or turn the text around are spelled out, and a run of empty lines is counted, so what is read is what is there. */
export const plain = (s: string): string => s
  .replace(/\n(?:[^\S\n]*\n){3,}/g, (m) => `\n⟨${m.split("\n").length - 2} empty lines⟩\n`)
  .replace(/[\p{Cc}\p{Cf}\u115f\u1160\u3164\uffa0]/gu, (c) => (/[\n\t\u200c\u200d]/.test(c) ? c : `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟩`));

/** What a command made for the person does, whole, for the step that asks them: nothing of it is cut or hidden. Steps are one per line. */
export const ownSentence = (o: LauncherBody, actions: readonly ActionInfo[]): string => plain(ownWords(o, actions));
const ownWords = (o: LauncherBody, actions: readonly ActionInfo[]): string => {
  const given = (v: Record<string, unknown> | undefined) => (v && Object.keys(v).length ? ` with ${JSON.stringify(v)}` : "");
  switch (o.do) {
    case "ask": return `It asks the agent: “${o.prompt}”`;
    case "run": {
      const a = actions.find((x) => x.id === o.action);
      return a ? `It runs “${a.title}” in ${a.appName ?? a.appId}${given(o.input)}.` : "It runs an action no app in Mini offers.";
    }
    case "open": return `It opens ${o.app}${o.view ? ` (${o.view})` : ""}${given(o.params)}.`;
    case "link": return `It opens ${o.url}`;
    case "steps": return `It does ${o.steps.length} things, one after another:\n${o.steps.map((s, i) => `${i + 1}. ${ownWords(s, actions)}`).join("\n")}`;
  }
};
