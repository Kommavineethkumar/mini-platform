// The settings a file can hold (settingsFile.ts), as they are on this Mini: Mini's own through the same list as Changed from default
// (changedModel.ts), where you are, quicklinks, what each app keeps in its own settings, and Labs. And the way there and back: setting
// what a person chose from a file, one after the other, with an Undo that is still there after Mini was closed.
import { signal } from "@preact/signals";
import type { SettingDef } from "@mini/types";
import * as MINI from "@mini/types/appIds";
import { parseRegion, REGION_KEY } from "@mini/types/region";
import { api } from "../../api/client";
import { labAsks } from "../../state/labAsks";
import { LABS, appLabOn, labById, labOn, setLab, type Lab } from "../../state/labs";
import { parseQuicklinks } from "../../state/quicklinks";
import { chooseRegion, region } from "../../state/region";
import { appById, readSetting } from "../../state/store";
import { optionLabel } from "../library/AppSettings";
import { libraryFormDefs } from "../library/labKeys";
import { keyOf, loadChangedFacts, settingsToKeep } from "./changedModel";
import { saveSetting } from "./core";
import { sectionPath } from "./nav";
import { looksSecret, sameValue, type Change, type FileSetting, type HereSetting, type Kept } from "./settingsFile";

const LABS_PART = "Labs", ASK_PART = "Labs that ask for your own yes";

/** Of the Agent's settings only how it looks and what it offers: what it may do, run, spend or remember is chosen on each computer. */
const AGENT_KEYS: ReadonlySet<string> = new Set(["defaultInteractionMode", "planFirst", "followUp", "suggestSkills", "suggestIdeas", "autoCompact", "runHealth", "failureAlerts"]);
const agentKey = (key: string) => key.startsWith("look") || AGENT_KEYS.has(key);
/** Voice has a page of its own in Settings, and the rest of what it keeps is this computer's microphone and services. */
const NOT_APPS: ReadonlySet<string> = new Set([MINI.voice]);
const travels = (appId: string, d: SettingDef): boolean =>
  !NOT_APPS.has(appId) && (appId !== MINI.agent || agentKey(d.key)) && d.type !== "json" && !looksSecret(undefined, d.key) && !looksSecret(undefined, d.title);

const plain = (v: Kept): string => (typeof v === "boolean" ? (v ? "On" : "Off") : typeof v === "string" ? v || "Empty" : typeof v === "number" ? String(v) : "Set");
const appText = (d: SettingDef) => (v: Kept) => (d.type === "enum" ? optionLabel(String(v)) : plain(v));
const appTakes = (d: SettingDef) => (v: Kept): boolean =>
  d.type === "boolean" ? typeof v === "boolean" : d.type === "number" ? typeof v === "number" : d.type === "enum" ? typeof v === "string" && !!d.options?.includes(v) : typeof v === "string" && v.length <= 2000;

const quicklinksText = (v: Kept) => { const n = parseQuicklinks(v).length; return n ? `${n} ${n === 1 ? "quicklink" : "quicklinks"}` : "None"; };
const regionName = (v: unknown): string => {
  const r = parseRegion(v);
  if (!r) return "This computer’s own";
  return [new Intl.DisplayNames(["en"], { type: "region" }).of(r.country) ?? r.country, Object.keys(r).length > 1 ? "with your own clock or week" : ""].filter(Boolean).join(", ");
};

const COUNTRY = "more/region", NO_COUNTRY = "";
const CANNOT_UNDO = "Undo cannot bring that back.";
/** Mini's own settings that delete something when they are turned off (`loses` in the launcher's settingRows.ts). */
const EMPTIES: Readonly<Record<string, string>> = {
  "command:setting.clipboard": `Turning it off clears your clipboard history. ${CANNOT_UNDO}`,
  "command:setting.pick-up": `Turning it off empties the list of what you opened. ${CANNOT_UNDO}`,
};
/** An app says it in the description of the setting: "Turning it off deletes that text." */
const deletesWhenOff = (d: SettingDef) => d.type === "boolean" && /\b(turning|switching) (it|this) off (also )?(deletes|clears|empties|forgets)\b/i.test(d.description ?? "");

export interface Gathered { here: Map<string, HereSetting>; /** Apps that are here, by id. */ apps: ReadonlySet<string> }

/** Every setting of this Mini that a file can hold, as it is now. `file`: settings whose keys may be put on an action that has its own now. */
export async function gatherSettings(file: readonly FileSetting[] = []): Promise<Gathered> {
  const keys = file.flatMap((s) => { const cmd = s.id.startsWith("mini/") ? keyOf(s.id.slice(5)) : undefined; return cmd ? [cmd] : []; });
  const [facts, core, listed] = await Promise.all([loadChangedFacts(), api.coreSettings(), api.apps()]);
  const on = listed.filter((a) => a.enabled !== false).sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
  const kept = new Map(await Promise.all(on.map(async (a) => [a.id, await api.settings(a.id).catch(() => undefined)] as const)));
  const here = new Map<string, HereSetting>(), add = (h: HereSetting) => { here.set(h.id, h); };

  for (const s of settingsToKeep(facts, keys)) add({ id: `mini/${s.id}`, part: sectionPath(s.section) ?? "General", title: s.title, value: s.value, text: (v) => s.text(v as never), takes: (v) => typeof v !== "object" && s.takes(v), set: (v) => s.set(v as never), loses: (v) => (v === "off" ? EMPTIES[s.id] : undefined) });
  // A Mini that goes by its computer's language has none to save, and still takes the one in a file; NO_COUNTRY is the way back from that.
  if (region.value || file.some((s) => s.id === COUNTRY)) add({ id: COUNTRY, part: "General", title: "Country", value: region.value ? { ...region.value } : NO_COUNTRY, text: regionName, takes: (v) => !!parseRegion(v), set: async (v) => { const r = parseRegion(v); if (!r && v !== NO_COUNTRY) return false; await saveSetting(REGION_KEY, r ?? null); chooseRegion(r ?? null); return true; } });
  add({ id: "more/quicklinks", part: "General", title: "Quicklinks", value: parseQuicklinks(readSetting<unknown>(core, "palette.quicklinks", [])), text: quicklinksText, takes: (v) => Array.isArray(v) && parseQuicklinks(v).length === v.length, set: async (v) => { await saveSetting("palette.quicklinks", parseQuicklinks(v)); return true; } });

  for (const a of on) {
    const values = kept.get(a.id);
    if (!values) continue;
    for (const d of libraryFormDefs(a.id, a.manifest.settings ?? [])) {
      const value = values[d.key] ?? d.default;
      if (!travels(a.id, d) || value === undefined || value === null) continue;
      add({ id: `app/${a.id}/${d.key}`, part: a.manifest.name, title: d.title, value: value as Kept, text: appText(d), takes: appTakes(d), loses: deletesWhenOff(d) ? (v) => (v === false ? `Turning it off deletes what it kept here. ${CANNOT_UNDO}` : undefined) : undefined, set: async (v) => { await api.saveSettings(a.id, { [d.key]: v }); return true; } });
    }
  }
  const labValue = (l: Lab): boolean | undefined => {
    if (l.switch.kind === "core") return labOn(readSetting<unknown>(core, l.switch.key, undefined), l.defaultOn === true);
    const s = kept.get(l.switch.app);
    return s && appLabOn(l, s);
  };
  for (const l of LABS) {
    const value = labValue(l), brings = l.comesWith && labById(l.comesWith);
    // One that follows another lab and was not moved goes on following it.
    if (value === undefined || (brings && labValue(brings) === value && !file.some((s) => s.id === `lab/${l.id}`))) continue;
    const asks = labAsks(l.id);
    add({ id: `lab/${l.id}`, part: asks ? ASK_PART : LABS_PART, title: l.name, value, text: plain, takes: (v) => typeof v === "boolean", ask: asks ? (v) => v === true : undefined, set: async (v) => { await setLab(l, v === true, saveSetting); return true; } });
  }
  return { here, apps: new Set(on.map((a) => a.id)) };
}

/** Why a setting in the file has nowhere to go here. */
export function whyNotHere(s: FileSetting, apps: ReadonlySet<string>): string {
  const app = /^app\/([^/]+)\//.exec(s.id)?.[1];
  if (app && !apps.has(app)) return appById.peek().has(app) ? `${s.part} is turned off here.` : `${s.part} is not installed here.`;
  if (s.id.startsWith("lab/")) { const l = labById(s.id.slice(4) as Lab["id"]); if (l?.switch.kind === "app" && !apps.has(l.switch.app)) return "Its app is not installed here."; }
  return "This Mini does not have it, or it is not yours to change here.";
}

const KEY = "mini.settings.broughtBack";
export interface Brought { at: number; /** It was a switch to this profile; `before`: the one that was on. */ profile?: { id: string; name: string; before?: string }; changes: { id: string; title: string; was: Kept; to: Kept }[] }
/** The last settings brought back from a file or a profile, while they can be undone. */
export function lastBrought(): Brought | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Brought | null;
    return v && typeof v.at === "number" && Array.isArray(v.changes) && v.changes.length ? v : undefined;
  } catch { return undefined; }
}
/** Moves when what can be undone does, so every row that offers it says the same. */
export const broughtRev = signal(0);
const keepBrought = (b: Brought | undefined): boolean => { try { if (b) localStorage.setItem(KEY, JSON.stringify(b)); else localStorage.removeItem(KEY); return true; } catch { return false; } finally { broughtRev.value++; } };

export interface Done { done: number; failed: { title: string; why: string }[] }
async function setAll(here: ReadonlyMap<string, HereSetting>, list: readonly { id: string; title: string; to: Kept }[], step?: (n: number) => void): Promise<Done & { ids: Set<string> }> {
  const failed: Done["failed"] = [], ids = new Set<string>();
  // One at a time: several of them are written to the same place.
  for (const [i, c] of list.entries()) {
    step?.(i);
    try {
      if (await here.get(c.id)?.set(c.to)) ids.add(c.id);
      else failed.push({ title: c.title, why: "It stayed as it was." });
    } catch (e) { failed.push({ title: c.title, why: e instanceof Error && e.message ? e.message : "It stayed as it was." }); }
  }
  return { done: ids.size, failed, ids };
}

/** Sets what was chosen. What each one was is written down first, so a Mini that stops half way can still undo it. */
export async function bringBack(here: ReadonlyMap<string, HereSetting>, changes: readonly Change[], now: number, step?: (n: number) => void, profile?: Brought["profile"]): Promise<Done & { canUndo: boolean }> {
  const by = profile ? { profile } : {};
  const plan = changes.map(({ id, title, was, to }) => ({ id, title, was, to }));
  let canUndo = keepBrought({ at: now, ...by, changes: plan });
  const { done, failed, ids } = await setAll(here, plan, step);
  if (canUndo) canUndo = keepBrought(ids.size ? { at: now, ...by, changes: plan.filter((c) => ids.has(c.id)) } : undefined) && ids.size > 0;
  return { done, failed, canUndo };
}

/** Puts back what the last file changed. A setting the person changed since then stays as it is now. */
export async function undoBrought(step?: (n: number) => void): Promise<Done & { stayed: number }> {
  const last = lastBrought();
  if (!last) return { done: 0, failed: [], stayed: 0 };
  const { here } = await gatherSettings(last.changes.map((c) => ({ id: c.id, part: "", title: c.title, value: c.to })));
  const mine = last.changes.filter((c) => { const h = here.get(c.id); return h && sameValue(h.value, c.to); });
  const { done, failed, ids } = await setAll(here, [...mine].reverse().map((c) => ({ id: c.id, title: c.title, to: c.was })), step);
  const left = mine.filter((c) => !ids.has(c.id));
  keepBrought(left.length ? { ...last, changes: left } : undefined);
  return { done, failed, stayed: last.changes.length - mine.length };
}
