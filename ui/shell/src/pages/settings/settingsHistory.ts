// The history of settings changes (Settings › General › Changes). The settings Mini knows by name (changedModel.ts), the switches of Labs, and
// the switches and choices in the apps' own settings are looked at when something says it changed, and what differs from the last look is
// noted, on this device only. So a change counts whoever made it: a row in Settings, the command bar, another window or an agent. Undo uses
// the setting's own setter. Typed text and secrets are never read here. The rules are in settingsHistoryModel.ts.
import { effect, signal } from "@preact/signals";
import type { SettingDef } from "@mini/types";
import { onTextFont } from "@mini/kit";
import { api } from "../../api/client";
import { coreNow, coreRead } from "../../frame/palette/settingFacts";
import { LABS, appLabOn, labOn, setLab, type Lab } from "../../state/labs";
import { shortcutPrefs } from "../../state/shortcuts";
import { parsePrefs } from "../../state/shortcutsModel";
import { apps, eventTaps, failToast, isRuntimeWindow } from "../../state/store";
import { libraryFormDefs } from "../library/labKeys";
import { settingDefault } from "../library/logic";
import { commandOf, isKeySetting, knownSetting, knownSettings, loadChangedFacts, type AppFacts, type Known, type Value } from "./changedModel";
import { saveSetting } from "./core";
import { BROWSER_APP } from "./engineLogic";
import { labRowId } from "./labsGroups";
import { EMPTY_HISTORY, readHistory, takeIn, type History, type Seen } from "./settingsHistoryModel";
import { TAB_DEFAULTS } from "./tabsModel";
import { VOICE_APP_ID } from "./voiceModel";

const KEY = "mini.settings.history";
/** A change is looked for once things are quiet, so a slider or a page of rows is one look. */
export const LOOK_AFTER_MS = 700;

type Values = Record<string, unknown>;
/** `values` is missing while they could not be read: its settings are then not known, and not taken for their defaults. */
interface AppHere { id: string; name: string; defs: readonly SettingDef[]; values?: Values }
export interface HistoryRow extends Known { app?: string }

export const history = signal<History>(EMPTY_HISTORY);
/** What the page needs to say what a setting is now and to change it. Null until it was read. */
export const historyFacts = signal<{ facts: AppFacts; apps: readonly AppHere[] } | null>(null);

const load = (): History => { try { return readHistory(localStorage.getItem(KEY)); } catch { return EMPTY_HISTORY; } };
const keep = (h: History): void => { history.value = h; try { localStorage.setItem(KEY, JSON.stringify(h)); } catch { /* no room, or a private window: kept while Mini is open */ } };

/** An app's settings that are a switch, a choice or a number. Text and secrets are left out, and so is what a page of Settings already has. */
const plainDefs = (appId: string, defs: readonly SettingDef[]): SettingDef[] => (appId === VOICE_APP_ID ? [] : libraryFormDefs(appId, defs)
  .filter((d) => (d.type === "boolean" || d.type === "enum" || d.type === "number") && !(appId === BROWSER_APP && Object.hasOwn(TAB_DEFAULTS, d.key))));
const plain = (v: unknown): Value | null => (typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : null);
const say = (v: Value): string => (typeof v === "boolean" ? (v ? "On" : "Off") : v === "" ? "Not set" : String(v));
const saved = async (save: () => Promise<unknown>): Promise<boolean> => { try { return (await save()) !== false; } catch (e) { failToast(e); return false; } };

function appRows(list: readonly AppHere[]): HistoryRow[] {
  return list.flatMap((a) => a.defs.map((d): HistoryRow => ({
    id: `app:${a.id}/${d.key}`, app: a.id, section: "", row: d.key, title: d.title, text: say,
    value: () => (a.values ? plain(a.values[d.key] ?? settingDefault(d)) : null), dflt: () => plain(settingDefault(d)) ?? "",
    // The host takes no empty number: nothing chosen is the setting taken away.
    set: (v) => saved(() => api.saveSettings(a.id, { [d.key]: v === "" ? null : v })),
  })));
}
const labRows = (list: readonly AppHere[], values: ReadonlyMap<string, Values | undefined>): HistoryRow[] => LABS.map((lab: Lab): HistoryRow => ({
  id: `lab:${lab.id}`, section: "labs", row: labRowId(lab.id), title: lab.name, text: say, dflt: () => lab.defaultOn === true,
  value: () => {
    if (lab.switch.kind === "core") return coreRead() ? labOn(coreNow<unknown>(lab.switch.key, undefined), lab.defaultOn === true) : null;
    const v = values.get(lab.switch.app);
    return v ? appLabOn(lab, v) : null;
  },
  set: (v) => saved(() => setLab(lab, v === true, saveSetting)),
}));

/** Every setting the history follows, with its value now. Read while drawing, it follows every change the shell hears. */
export function historyRows(): HistoryRow[] {
  const f = historyFacts.value;
  if (!f) return [];
  return [...knownSettings(f.facts), ...labRows(f.apps, new Map(f.apps.map((a) => [a.id, a.values]))), ...appRows(f.apps)];
}

/** The settings whose value is known now. A changed key that went back to its own is seen by its absence. */
function seeNow(): Record<string, Seen> {
  const out: Record<string, Seen> = {}, f = historyFacts.value;
  if (!f) return out;
  const note = (r: HistoryRow, value: Value) => { out[r.id] = { value, shown: r.text(value), title: r.title, section: r.section, row: r.row, ...(r.app ? { app: r.app } : {}) }; };
  for (const r of historyRows()) { const v = r.value(); if (v !== null) note(r, v); }
  for (const id of Object.keys(history.peek().seen)) {
    if (!isKeySetting(id) || out[id]) continue;
    const k = knownSetting(id, f.facts), was = history.peek().seen[id], cmd = commandOf(id);
    // Not one that is only hidden (a Hyper key while that lab is off), nor before the person's keys were read.
    if (shortcutPrefs.value.overrides[cmd] || !coreRead() || parsePrefs(coreNow<unknown>("shortcuts", undefined)).overrides[cmd]) continue;
    if (k && was) out[id] = { ...was, value: "", shown: k.text("") };
  }
  return out;
}

/**
 * A key changed for the first time has no earlier look: before, it was the key it came with. Said to `takeIn` as if it had been seen, once
 * the first look at all is over.
 */
function withNewKeys(h: History, now: Record<string, Seen>): History {
  const f = historyFacts.peek(), fresh = Object.keys(now).filter((id) => isKeySetting(id) && !h.seen[id] && now[id]!.value !== "");
  if (!f || !fresh.length || !Object.keys(h.seen).length) return h;
  const seen: Record<string, Seen> = { ...h.seen };
  for (const id of fresh) { const k = knownSetting(id, f.facts); if (k) seen[id] = { ...now[id]!, value: "", shown: k.text("") }; }
  return { ...h, seen };
}

/** Look now, and note what differs. The list on the device is read again first: another window may have noted the same change. */
export function lookNow(noticed = false): void {
  if (!historyFacts.peek()) return;
  const before = load(), now = seeNow(), h = takeIn(withNewKeys(before, now), now, Date.now(), noticed);
  if (h !== before) keep(h); else if (history.peek().list.length !== before.list.length) history.value = before;
}

let reading: Promise<void> | undefined;
/** The apps to read at the next turn, besides what is always read; `all` for every one. */
interface Wanted { all: boolean; ids: Set<string> }
let wanted: Wanted | undefined;
/** Read what no signal holds: the core settings, and what the apps keep. `ids`: only these apps; none given is all of them. */
function readFacts(ids?: readonly string[]): Promise<void> {
  wanted ??= { all: false, ids: new Set() };
  if (ids) for (const id of ids) wanted.ids.add(id); else wanted.all = true;
  reading ??= (async () => {
    const next = (): Wanted | undefined => { const w = wanted; wanted = undefined; return w; };
    for (let now = next(); now; now = next()) {
      const facts = await loadChangedFacts();
      let list = historyFacts.peek()?.apps;
      const here = apps.peek().filter((a) => a.enabled !== false).map((a) => a.id).sort().join(" ");
      if (!list || list.map((a) => a.id).sort().join(" ") !== here) {
        const all = await api.apps().catch(() => undefined);
        if (all) list = all.filter((a) => a.enabled !== false).map((a) => ({ id: a.id, name: a.manifest.name, defs: plainDefs(a.id, a.manifest.settings ?? []), values: list?.find((x) => x.id === a.id)?.values }));
      }
      const read: AppHere[] = [];
      // One after another: this is not work anybody waits for.
      for (const a of list ?? []) {
        const labs = LABS.some((l) => l.switch.kind === "app" && l.switch.app === a.id), stale = now.all || now.ids.has(a.id) || !a.values;
        read.push((a.defs.length || labs) && stale ? { ...a, values: await api.settings(a.id).catch(() => undefined) } : a);
      }
      historyFacts.value = { facts, apps: read };
    }
  })().finally(() => { reading = undefined; });
  return reading;
}
export const refreshHistory = async (): Promise<void> => { await readFacts(); lookNow(); };

/** Test hook. */
export function resetSettingsHistoryForTest(): void { stop?.(); wanted = undefined; history.value = EMPTY_HISTORY; historyFacts.value = null; }

let stop: (() => void) | undefined;
/** Start following, once, in the main window. */
export function wireSettingsHistory(): () => void {
  if (stop || isRuntimeWindow) return stop ?? (() => {});
  history.value = load();
  let timer: ReturnType<typeof setTimeout> | undefined, first = true, over = false;
  const look = () => { clearTimeout(timer); timer = setTimeout(() => lookNow(), LOOK_AFTER_MS); };
  const offs: (() => void)[] = [];
  void readFacts().then(() => {
    if (over) return;
    // What differs from the last time Mini was open was changed while it was closed.
    lookNow(true);
    offs.push(effect(() => { historyRows().forEach((r) => { r.value(); }); if (first) first = false; else look(); }), onTextFont(look));
  }, () => { /* offline: the next change starts it */ });
  let ask: ReturnType<typeof setTimeout> | undefined, all = false;
  const ids = new Set<string>();
  const tap = (ev: { type?: string; appId?: unknown }) => {
    if (ev.type !== "settings.changed" && ev.type !== "app.settings") return;
    if (ev.type === "app.settings") { if (typeof ev.appId === "string") ids.add(ev.appId); else all = true; }
    clearTimeout(ask);
    ask = setTimeout(() => { const some = all ? undefined : [...ids]; all = false; ids.clear(); void readFacts(some).then(() => lookNow(), () => {}); }, LOOK_AFTER_MS / 2);
  };
  // Another window noted a change.
  const other = (e: StorageEvent) => { if (e.key === KEY) history.value = load(); };
  window.addEventListener("storage", other);
  eventTaps.add(tap);
  stop = () => { over = true; clearTimeout(timer); clearTimeout(ask); for (const f of offs) f(); eventTaps.delete(tap); window.removeEventListener("storage", other); stop = undefined; };
  return stop;
}

/** Set one setting by its own setter, then note it. False: it was not kept, and the person has been told why. */
export async function putRow(id: string, v: Value): Promise<boolean> {
  const f = historyFacts.peek();
  if (!f) return false;
  const r = historyRows().find((x) => x.id === id) ?? knownSetting(id, f.facts);
  const ok = !!r && (await Promise.resolve(r.set(v)).catch((e) => { failToast(e); return false; })) !== false;
  await refreshHistory();
  return ok;
}

/** Forget the list. What the settings are now stays known, so the next change is noted; the list comes back with Undo. */
export function clearHistory(): () => void {
  const was = load().list;
  keep({ ...load(), list: [] });
  return () => keep({ ...load(), list: [...load().list, ...was] });
}
