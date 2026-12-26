// What the settings found are set to now, and the setters that change them from the results of Settings search. Mini's own are read and
// kept through the same model as Changed from default and the command bar (changedModel.ts, settingRows.ts), a lab by state/labs.ts, and an
// app's by the same call its own page in the Library makes, so nothing here keeps a second copy of a rule.
import { signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import type { SettingDef } from "@mini/types";
import { api } from "../../api/client";
import type { Lab, LabId } from "../../state/labs";
import { appLabOn, labNeeds, labOn, setLab } from "../../state/labs";
import { apps, boot, eventTaps, failToast, readSetting } from "../../state/store";
import { libraryFormDefs } from "../library/labKeys";
import { settingDefault } from "../library/logic";
import { loadChangedFacts, putSetting, settingsNow, type AppFacts, type SettingNow } from "./changedModel";
import { saveSetting } from "./core";
import type { AppToSearch } from "./findAll";

type Values = Record<string, unknown>;

/**
 * What each app has in its own settings. The shell's own list of apps leaves that out to stay small, so it is asked for once, when a
 * person first goes to search, and again only after an app came, went or changed its version.
 */
const appDefs = signal<{ of: string; list: AppToSearch[] }>({ of: "", list: [] });
let asking = "";
const appsNow = (): string => apps.value.filter((a) => a.enabled !== false).map((a) => `${a.id}@${a.version}`).join(" ");
async function readAppDefs(of: string): Promise<void> {
  if (asking === of) return;
  asking = of;
  try {
    const list = (await api.apps()).filter((a) => a.enabled !== false).map((a) => ({ id: a.id, name: a.manifest.name, defs: libraryFormDefs(a.id, a.manifest.settings ?? []) })).filter((a) => a.defs.length).sort((a, b) => a.name.localeCompare(b.name));
    if (asking === of) appDefs.value = { of, list };
  } catch { /* asked again the next time the search is used; Mini's own settings are found meanwhile */ } finally { if (asking === of) asking = ""; }
}
/** The apps that are here and on, with the rows their own settings page has; none until somebody searches (`on`). */
export function useAppsToSearch(on: boolean): readonly AppToSearch[] {
  const of = appsNow();
  useEffect(() => { if (on && of && appDefs.peek().of !== of) void readAppDefs(of); }, [on, of]);
  return appDefs.value.list;
}
const here = (): ReadonlySet<string> | null => (boot.value.state === "ready" || apps.value.length ? new Set(apps.value.filter((a) => a.enabled !== false).map((a) => a.id)) : null);

/** The app a lab needs and this Mini does not have, by name. */
export const labMissing = (lab: Lab): string | null => labNeeds(lab, here());

export interface FoundFacts {
  /** Mini's own settings by "section row", once they are read. */
  own: ReadonlyMap<string, SettingNow>;
  putOwn: (s: SettingNow, to: SettingNow["value"]) => Promise<boolean>;
  /** An app's setting now; undefined until it is read. */
  appValue: (appId: string, def: SettingDef) => unknown;
  putApp: (appId: string, key: string, to: unknown) => Promise<boolean>;
  /** Undefined until it is read, or where it could not be. */
  labValue: (lab: Lab) => boolean | undefined;
  putLab: (lab: Lab, on: boolean) => Promise<boolean>;
}

const EMPTY: ReadonlyMap<string, SettingNow> = new Map();

/** Read while `on`, for the apps in `wanted` only, and again whenever the host says that something was changed. */
export function useFoundFacts(on: boolean, wanted: readonly string[]): FoundFacts {
  const [facts, setFacts] = useState<AppFacts>();
  const [core, setCore] = useState<Values>();
  const [byApp, setByApp] = useState<Readonly<Record<string, Values>>>({});
  // A switch shows its new side at once, and goes back if it was not kept.
  const [moving, setMoving] = useState<Readonly<Record<string, unknown>>>({});
  const live = useRef(true), asked = useRef(new Set<string>());
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const readOwn = useRef(async () => {
    const [f, c] = await Promise.all([loadChangedFacts().catch(() => undefined), api.coreSettings().catch(() => undefined)]);
    if (!live.current) return;
    if (f) setFacts(f);
    if (c) setCore(c);
  });
  const readApp = useRef(async (id: string) => {
    asked.current.add(id);
    const v = await api.settings(id).catch(() => undefined);
    if (live.current && v) setByApp((all) => ({ ...all, [id]: v }));
    else if (!v) asked.current.delete(id);
  });
  useEffect(() => {
    if (!on) { asked.current.clear(); return; }
    void readOwn.current();
    const tap = (ev: { type?: string; appId?: unknown }) => {
      if (ev.type === "settings.changed") void readOwn.current();
      if (ev.type !== "app.settings") return;
      void readOwn.current();
      const id = typeof ev.appId === "string" ? ev.appId : "";
      for (const known of id ? [id] : [...asked.current]) if (asked.current.has(known)) void readApp.current(known);
    };
    eventTaps.add(tap);
    return () => { eventTaps.delete(tap); };
  }, [on]);
  const list = [...new Set(wanted)].sort().join(" ");
  useEffect(() => {
    if (!on) return;
    for (const id of list.split(" ")) if (id && !asked.current.has(id)) void readApp.current(id);
  }, [on, list]);

  /** Shows `to` at once; what the host then says takes its place, or the old value does when it was not kept. */
  const move = async (key: string, to: unknown, keep: () => Promise<unknown>, after: () => Promise<unknown>): Promise<boolean> => {
    setMoving((m) => ({ ...m, [key]: to }));
    let kept = true;
    try { kept = (await keep()) !== false; } catch (e) { kept = false; failToast(e); }
    await after().catch(() => undefined);
    if (live.current) setMoving(({ [key]: _done, ...rest }) => rest);
    return kept;
  };
  const labKey = (id: LabId) => `lab ${id}`, appKey = (id: string, key: string) => `app ${id} ${key}`;

  return {
    own: on && facts ? settingsNow(facts) : EMPTY,
    putOwn: async (s, to) => { const ok = await putSetting(s.id, to, facts ?? {}).catch((e) => { failToast(e); return false; }); await readOwn.current(); return ok; },
    appValue: (appId, def) => {
      const key = appKey(appId, def.key);
      if (key in moving) return moving[key];
      const v = byApp[appId];
      return v ? (v[def.key] ?? settingDefault(def)) : undefined;
    },
    putApp: (appId, key, to) => move(appKey(appId, key), to, () => api.saveSettings(appId, { [key]: to }), () => readApp.current(appId)),
    labValue: (lab) => {
      if (labKey(lab.id) in moving) return moving[labKey(lab.id)] === true;
      if (labMissing(lab)) return false;
      if (lab.switch.kind === "core") return core ? labOn(readSetting<unknown>(core, lab.switch.key, undefined), lab.defaultOn === true) : undefined;
      const v = byApp[lab.switch.app];
      return v ? appLabOn(lab, v) : undefined;
    },
    putLab: (lab, to) => move(labKey(lab.id), to, () => setLab(lab, to, saveSetting), () => (lab.switch.kind === "app" ? readApp.current(lab.switch.app) : readOwn.current())),
  };
}
