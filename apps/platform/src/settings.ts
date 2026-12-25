// The person's everyday settings, for an agent they ask: how Mini looks, where it opens and Do Not Disturb. The host holds the
// closed list and checks every value (CONTRACT § 3.18, crates/mini-host/src/everyday.rs); here are the words an agent says and
// the way back.
import type { WorkerCtx } from "@mini/sdk/worker";
import { bounded, coded, reminderAt } from "./core";

/** What the host answers and takes. */
type HostDnd = { on: boolean; until: number | null };
type HostSettings = { theme: string; accent: string; density: string; motion: string; contrast: string; transparency: string; startPage: string; reopen: boolean; doNotDisturb: HostDnd };
export type StartPage = { value: string; title: string };

export type Quiet = { on: boolean; until: string | null };
export type EverydaySettings = Omit<HostSettings, "doNotDisturb"> & { doNotDisturb: Quiet };
export type SettingsRead = { settings: EverydaySettings; startPages: StartPage[]; startPageLocked: boolean };

export type AskedQuiet = { on: boolean; minutes?: number; until?: string; noEnd?: boolean };
export type SettingsAsked = Partial<Omit<HostSettings, "doNotDisturb">> & { doNotDisturb?: AskedQuiet };
export type SettingsUndo = { action: "platform.settings.set.v1"; input: SettingsAsked; title: string };
export type SettingsSet = { settings: EverydaySettings; changed: string[]; undo?: SettingsUndo };

const NAMES = {
  theme: "Theme", accent: "Accent colour", density: "Density", motion: "Motion", contrast: "Contrast", transparency: "Transparency",
  startPage: "Start page", reopen: "Reopen windows and tabs", doNotDisturb: "Do Not Disturb",
} as const satisfies Record<keyof HostSettings, string>;
type Name = keyof typeof NAMES;
const WEEK = 7 * 1440;

const shown = (s: HostSettings): EverydaySettings => ({ ...s, doNotDisturb: { on: s.doNotDisturb.on, until: s.doNotDisturb.until === null ? null : new Date(s.doNotDisturb.until).toISOString() } });

export async function readSettings(ctx: Pick<WorkerCtx, "cap">): Promise<SettingsRead> {
  const r = await ctx.cap<{ settings: HostSettings; startPages: StartPage[]; startPageLocked: boolean }>("shell.settings", "get", {});
  return { settings: shown(r.settings), startPages: r.startPages, startPageLocked: r.startPageLocked };
}

/** When it ends, in ms, or that it has no end. The person hears an end, so one has to be said. */
function quiet(q: AskedQuiet, now: number): { on: boolean; until?: number; noEnd?: true } {
  if (!q.on) return { on: false };
  const said = [q.minutes, q.until, q.noEnd || undefined].filter((x) => x !== undefined).length;
  if (said !== 1) throw coded("invalid_input", "Say when Do Not Disturb ends: minutes or until. Give noEnd only when they want it on until they turn it off.");
  if (q.noEnd) return { on: true, noEnd: true };
  if (q.minutes !== undefined) return { on: true, until: now + bounded(q.minutes, 60, 1, WEEK) * 60_000 };
  return { on: true, until: reminderAt(q.until, now) ?? undefined };
}

/** A start page by its value, or by the name the person reads ("Notes", "Where I left off"). */
async function startPage(ctx: Pick<WorkerCtx, "cap">, asked: string): Promise<string> {
  const { startPages } = await readSettings(ctx);
  const word = asked.trim().toLowerCase();
  const hit = startPages.find((p) => p.value === asked) ?? startPages.find((p) => p.title.toLowerCase() === word);
  if (!hit) throw coded("invalid_input", `Mini can't open on “${asked.slice(0, 60)}”. It can open on ${startPages.map((p) => p.title).join(", ")}.`);
  return hit.value;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The input that puts one setting back. */
function back(name: Name, was: HostSettings): SettingsAsked {
  if (name !== "doNotDisturb") return { [name]: was[name] };
  const { on, until } = was.doNotDisturb;
  return { doNotDisturb: !on ? { on: false } : until === null ? { on: true, noEnd: true } : { on: true, until: new Date(until).toISOString() } };
}

export async function setSettings(asked: SettingsAsked, ctx: Pick<WorkerCtx, "cap">, now = Date.now()): Promise<SettingsSet> {
  const args: Record<string, unknown> = Object.fromEntries(Object.entries(asked).filter(([, v]) => v !== undefined));
  if (!Object.keys(args).length) throw coded("invalid_input", "Say which setting to change.");
  if (asked.doNotDisturb) args.doNotDisturb = quiet(asked.doNotDisturb, now);
  if (asked.startPage !== undefined) args.startPage = await startPage(ctx, asked.startPage);
  const r = await ctx.cap<{ before: HostSettings; settings: HostSettings }>("shell.settings", "set", args);
  const names = (Object.keys(NAMES) as Name[]).filter((n) => !same(r.before[n], r.settings[n]));
  const changed = names.map((n) => NAMES[n]);
  if (!names.length) return { settings: shown(r.settings), changed };
  const input: SettingsAsked = Object.assign({}, ...names.map((n) => back(n, r.before)));
  return { settings: shown(r.settings), changed, undo: { action: "platform.settings.set.v1", input, title: changed.length === 1 ? `Put ${changed[0]} back as it was` : `Put ${changed.length} settings back as they were` } };
}
