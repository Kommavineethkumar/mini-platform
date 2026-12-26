// Settings › Labs: one switch per idea, grouped by the mini app or the part of Mini it belongs to (docs/design/labs-page.md).
// The page opens on the find field, a few good ones to try and what is turned on (docs/dev/SIMPLE_FIRST.md); every group waits under
// All experiments. Press a group to see its switches, or type in the find field, or keep only the ones that are on. The list and the switches live in state/labs.ts, the grouping and the matching in labsGroups.ts; this page shows them.
import { Fragment } from "preact";
import { signal } from "@preact/signals";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, EmptyPanel, Field, Icon, Segmented, Select, Toggle } from "@mini/kit";
import { api, HostError } from "../../api/client";
import { quietDays } from "../../state/labUse";
import { LABS, appLabOn, labById, labCameOn, labNeeds, labOn, labPlaceOf, labWaitsOn, setLab, type Lab, type LabId } from "../../state/labs";
import { findsSet, setsFor, type LabSetInfo } from "../../state/labSets";
import { asItCame, LABS_ALL_KEY, readAllOn, saveAllOn, saveLabs, type AllOn, type Moves } from "../../state/labsAll";
import { labShelves } from "../../state/labShelves";
import { labShort } from "../../state/labShort";
import { apps, boot, readSetting } from "../../state/store";
import { sharedPlace } from "../../state/teamSize";
import { offerFor, recentUpdates, refreshUpdates, startUpdate, updatingApps } from "../../state/updates";
import { humanError } from "../common/errors";
import { useLoad, useSettleBelow } from "../common/hooks";
import { AppIcon } from "../common/ui";
import type { PageProps } from "../common/shell";
import { saveSetting } from "./core";
import { SeamsThisSession } from "./LabSeams";
import { LabSet } from "./LabSet";
import { LabsAll } from "./LabsAll";
import { LabsBack, LabsExplore, NoCards, keepLabsView, labsAt, readLabsView, type LabsView } from "./LabsExplore";
import { CablesNow } from "./LabCables";
import { FledgeApps } from "./LabFledge";
import { StainHealth } from "./LabStain";
import { StainKeptOpener } from "./StainKept";
import { TRY_FIRST, findLabs, labGroupId, labGroups, labRowId, type LabGroup } from "./labsGroups";
import { newLabs } from "./labsNew";
import { labWords } from "./labWords";
import { AppMissing, appIsOff } from "./AppMissing";
import { LongList } from "./LongList";
import { MoreOptions, SETTING_WANTED, SectionHead, Setting, SettingGroup, settingWanted } from "./SettingsUi";

export { labRowId } from "./labsGroups";

/** The groups a person opened, for as long as this window lives: turning a lab on, looking at it and coming back finds the same groups open. */
export const openLabGroups = signal<ReadonlySet<string>>(new Set());
const setGroupOpen = (place: string, open: boolean) => {
  if (openLabGroups.peek().has(place) === open) return;
  const next = new Set(openLabGroups.peek());
  if (open) next.add(place); else next.delete(place);
  openLabGroups.value = next;
};

/** The list never changes while Mini runs, so its groups are worked out once. */
const { parts, apps: appGroups } = labGroups();

/** Several switches turned by one press; `end` hears which were saved and which were not. */
type Batch = { left: number; done: Lab[]; failed: Lab[]; touched: Lab[]; end: (done: readonly Lab[], failed: readonly Lab[]) => void };

/** What a page hears about a switch it asked for. */
type Asker = { saved: (lab: Lab, on: boolean) => void };

/** Why a switch did not move, for its row. Not one page's own: a save can fail after the person has left Labs and come back. */
const failedLabs = signal<Partial<Record<LabId, string>>>({});
/** Labs whose app is installed at a version older than the lab: the switch is not one that copy knows, so it needs an update. */
const staleLabs = signal<Partial<Record<LabId, true>>>({});
const said = (lab: Lab, why: string | undefined) => { failedLabs.value = { ...failedLabs.peek(), [lab.id]: why }; };
const old = (lab: Lab, is: boolean) => { staleLabs.value = { ...staleLabs.peek(), [lab.id]: is || undefined }; };

/**
 * The switches waiting to be saved, in order. One queue for as long as this window lives, not one per visit: core switches can
 * share one nested settings object, so each save must see the one before it, also when a person leaves Labs, comes back and
 * presses Undo. Pressing a switch again while it waits changes nothing.
 */
const waiting = new Map<Lab, { on: boolean | null; asker: Asker; batch?: Batch }>();
const saving = signal(false);
/** Labs currently displaying an unconfirmed optimistic flip: kept out of sticky `wasOn` until the host confirms. */
const optimistic = new Set<LabId>();

type LabPageHandle = {
  reload: () => Promise<void>;
  patch: (fn: (prev: Read) => Read) => boolean;
  installed: () => ReadonlySet<string> | null;
};
/** The Labs pages on screen: each updates its switches after a save, whichever visit asked for it. */
const pages = new Set<LabPageHandle>();
const readAgain = () => Promise.all([...pages].map((p) => p.reload()));

function applyOptimistic(lab: Lab, to: boolean | null): void {
  optimistic.add(lab.id);
  for (const child of LABS) if (child.comesWith === lab.id) optimistic.add(child.id);
  for (const p of pages) {
    p.patch((prev) => {
      const nextOn: Switches = { ...prev.on };
      const nextOwn = new Set(prev.own);
      const val = to === null
        ? (lab.comesWith ? prev.on[lab.comesWith] === true : lab.defaultOn === true)
        : to;
      nextOn[lab.id] = val;
      if (lab.comesWith) {
        if (to === null) nextOwn.delete(lab.id);
        else nextOwn.add(lab.id);
      }
      for (const child of LABS) {
        if (child.comesWith === lab.id && !nextOwn.has(child.id)) {
          nextOn[child.id] = val;
        }
      }
      return { ...prev, on: nextOn, own: nextOwn };
    });
  }
}

function clearOptimistic(labs: readonly Lab[]): void {
  for (const lab of labs) {
    optimistic.delete(lab.id);
    for (const child of LABS) if (child.comesWith === lab.id) optimistic.delete(child.id);
  }
}

/** Re-read ONLY the setting owner(s) touched by `touched` (core and/or 1..k specific apps) instead of all 26 apps. */
async function readTargets(touched: readonly Lab[]): Promise<void> {
  if (!pages.size) return;
  const needCore = touched.some((l) => l.switch.kind === "core");
  const appIds = [...new Set(touched.flatMap((l) => (l.switch.kind === "app" ? [l.switch.app] : [])))];
  const [core, ...perApp] = await Promise.all([
    needCore ? api.coreSettings().catch(() => null) : Promise.resolve(null),
    ...appIds.map((id) => api.settings(id).catch(() => null)),
  ]);
  const byApp = new Map(appIds.map((id, i) => [id, perApp[i] ?? null]));
  const fallbacks: Promise<void>[] = [];
  for (const p of pages) {
    const inst = p.installed();
    const patched = p.patch((prev) => {
      const nextOn: Switches = { ...prev.on };
      const nextOwn = new Set(prev.own);
      for (const l of LABS) {
        if (l.switch.kind === "core") {
          if (!needCore || !core) continue;
          nextOn[l.id] = labOn(readSetting<unknown>(core, l.switch.key, undefined), l.defaultOn === true);
        } else if (byApp.has(l.switch.app)) {
          if (labNeeds(l, inst)) { nextOn[l.id] = false; nextOwn.delete(l.id); continue; }
          const s = byApp.get(l.switch.app);
          if (!s) continue;
          nextOn[l.id] = appLabOn(l, s);
          if (l.comesWith) {
            if (typeof s[l.switch.key] === "boolean") nextOwn.add(l.id);
            else nextOwn.delete(l.id);
          }
        }
      }
      const nextAll = needCore && core ? readAllOn(readSetting<unknown>(core, LABS_ALL_KEY, null)) : prev.all;
      return { on: nextOn, own: nextOwn, all: nextAll };
    });
    if (!patched) fallbacks.push(p.reload());
  }
  if (fallbacks.length) await Promise.all(fallbacks);
}

/** Save what is waiting, one switch at a time. One pass runs at once; a press meanwhile joins it. */
async function saveWaiting(): Promise<void> {
  if (saving.peek()) return;
  saving.value = true;
  try {
    for (const [lab, { on, asker, batch }] of waiting) {
      said(lab, undefined);
      batch?.touched.push(lab);
      try {
        // A different save may have held the queue while this app was removed or disabled.
        if (lab.switch.kind === "app" && labNeeds(lab, availableApps())) { clearOptimistic([lab]); continue; }
        await setLab(lab, on, saveSetting);
        if (batch) batch.done.push(lab);
        else { clearOptimistic([lab]); await readTargets([lab]); asker.saved(lab, on === true); }
        old(lab, false);
      } catch (e) {
        batch?.failed.push(lab);
        if (lab.switch.kind === "app" && appTooOld(e)) {
          // Not a failure to show as an error: the row offers the update instead (refreshed now, so the button is there).
          old(lab, true);
          void refreshUpdates();
        } else said(lab, `${on === null ? `${lab.name} could not be put back.` : `${lab.name} is still ${on ? "off" : "on"}.`} ${humanError(e)}`);
        if (!batch) { await readTargets([lab]); clearOptimistic([lab]); }
      } finally {
        waiting.delete(lab);
        if (batch && --batch.left === 0) { await readTargets(batch.touched); clearOptimistic(batch.touched); batch.end(batch.done, batch.failed); }
      }
    }
  } finally { saving.value = false; }
}

/**
 * Save many switches as one job (the one switch for all of Labs), in the same turn as the queue above: a switch pressed meanwhile waits
 * for it. A switch that stayed says why on its row, as one pressed by itself does.
 */
async function saveTogether(moves: Moves, all: AllOn | null): Promise<{ done: Lab[]; failed: Lab[] }> {
  saving.value = true;
  try {
    const { done, failed } = await saveLabs(moves, all, appTooOld);
    failedLabs.value = {};
    for (const lab of done) old(lab, false);
    for (const { lab, error } of failed) {
      if (lab.switch.kind === "app" && appTooOld(error)) old(lab, true);
      else said(lab, `${lab.name} is still ${moves.get(lab) ? "off" : "on"}. ${humanError(error)}`);
    }
    if (failed.some(({ lab }) => staleLabs.peek()[lab.id])) void refreshUpdates();
    // What did not turn on is not the switch's to turn off again.
    const stayed = new Set(failed.map((f) => f.lab.id));
    if (all?.turned.some((id) => stayed.has(id))) await saveAllOn({ turned: all.turned.filter((id) => !stayed.has(id)) });
    await readAgain();
    return { done, failed: failed.map((f) => f.lab) };
  } finally { saving.value = false; void saveWaiting(); }
}

/** The one line for the apps whose switches cannot be used now. */
const awayWords = (n: number, someOff: boolean) => `${n} ${n === 1 ? "app that is" : "apps that are"} not installed${someOff ? " or turned off" : ""}`;
const switches = (n: number) => (n === 1 ? "1 switch" : `${n} switches`);

/** The app a lab shows in, when it is an app that can be opened here. */
function opens(lab: Lab): { id: string; name: string } | undefined {
  const group = appGroups.find((g) => g.place === labPlaceOf(lab));
  return group?.app && apps.peek().some((a) => a.id === group.app && a.enabled !== false) ? { id: group.app, name: group.name } : undefined;
}

const NONE: ReadonlySet<LabId> = new Set();
type Switches = Partial<Record<LabId, boolean>>;
/** Every lab's switch, and the ones a person moved themselves among those that come with another lab. */
type Read = { on: Switches; own: ReadonlySet<LabId>; /** What the switch for all of Labs turned on, while it is on. */ all: AllOn | null };

/**
 * Every lab's switch, from one read of core settings and one per app that owns a lab (not one per lab). A lab whose
 * app is missing reads as off; a lab whose settings could not be read is left out, so its row can say so instead of
 * showing a guess.
 */
async function readSwitches(installed: ReadonlySet<string> | null): Promise<Read> {
  const appIds = [...new Set(LABS.flatMap((l) => (l.switch.kind === "app" && !labNeeds(l, installed) ? [l.switch.app] : [])))];
  const [core, ...perApp] = await Promise.all([
    api.coreSettings().catch(() => null),
    ...appIds.map((id) => api.settings(id).catch(() => null)),
  ]);
  const byApp = new Map(appIds.map((id, i) => [id, perApp[i] ?? null]));
  const out: Switches = {}, own = new Set<LabId>();
  for (const l of LABS) {
    const dflt = l.defaultOn === true;
    if (labNeeds(l, installed)) out[l.id] = false;
    else if (l.switch.kind === "core") { if (core) out[l.id] = labOn(readSetting<unknown>(core, l.switch.key, undefined), dflt); }
    else {
      const s = byApp.get(l.switch.app);
      if (!s) continue;
      out[l.id] = appLabOn(l, s);
      if (l.comesWith && typeof s[l.switch.key] === "boolean") own.add(l.id);
    }
  }
  return { on: out, own, all: readAllOn(core && readSetting<unknown>(core, LABS_ALL_KEY, null)) };
}

/**
 * The host refuses a setting the installed copy's manifest does not declare ("Unknown setting <key>.", apps.rs). For a lab
 * switch that means the copy is older than the lab, so the answer is an update, not an error.
 */
export function appTooOld(e: unknown): boolean {
  return e instanceof HostError && e.code === "invalid_input" && /^Unknown setting\b/.test(e.message);
}

function availableApps() {
  // An app lab whose app is not installed has no switch to read or turn: say which app it needs instead. The app list
  // only answers that once the shell has loaded it (an empty list is then a real answer: nothing is installed).
  return boot.value.state === "ready" || apps.value.length ? new Set(apps.value.filter((a) => a.enabled !== false).map((a) => a.id)) : null;
}

export function Labs(props: PageProps) {
  const installed = availableApps();
  const needsKey = LABS.map((l) => labNeeds(l, installed) ?? "").join(",");
  const load = useLoad(() => readSwitches(installed), [needsKey]);
  const now = load.data?.on;
  const read = useRef(load.reload);
  read.current = load.reload;
  const dataRef = useRef(load.data);
  dataRef.current = load.data;
  const setRef = useRef(load.set);
  setRef.current = load.set;
  const installedRef = useRef(installed);
  installedRef.current = installed;
  useEffect(() => {
    const handle: LabPageHandle = {
      reload: () => read.current(),
      patch: (fn) => {
        if (!dataRef.current) return false;
        const next = fn(dataRef.current);
        dataRef.current = next;
        setRef.current(next);
        return true;
      },
      installed: () => installedRef.current,
    };
    pages.add(handle);
    // What was said on the rows was for this visit.
    return () => { pages.delete(handle); failedLabs.value = {}; staleLabs.value = {}; };
  }, []);
  const failed = failedLabs.value, stale = staleLabs.value;
  const wasOn = useRef<Set<LabId>>(new Set());
  const [, setSeen] = useState(0);
  // Labs to turn on once their app's update lands, by app id, with when it was asked (an older update does not count).
  const afterUpdate = useRef(new Map<string, { lab: Lab; at: number }>());

  const asker: Asker = {
    saved: (lab, on) => {
      const app = on ? opens(lab) : undefined;
      const text = on ? `${lab.name} is on. Look in ${labWords(lab.where)}.` : `${lab.name} is off.`;
      if (app) props.toast(text, { label: `Open ${app.name}`, run: () => props.openApp(app.id) });
      else props.toast(text);
    },
  };

  /** The switch for all of Labs, with one Undo that also puts back what it remembered. */
  const turnAll = async (moves: Moves, to: boolean, asCame = !load.data?.all) => {
    if (saving.peek()) return;
    const before = load.data?.all ?? null, was = new Map([...moves.keys()].map((l) => [l, l.comesWith && !load.data?.own.has(l.id) ? null : isOn(l)])), one = (n: number) => (n === 1 ? "1 feature" : `${n} features`);
    const kept = to ? { turned: [...new Set([...(before?.turned ?? []), ...[...moves.keys()].map((l) => l.id)])] } : null;
    try {
      const { done, failed } = await saveTogether(moves, kept);
      // What was just turned off all at once does not stay behind under Turned on.
      if (!to) { wasOn.current = new Set(); setSeen((n) => n + 1); }
      const not = failed.length ? ` ${one(failed.length)} could not be turned ${to ? "on" : "off"}: see Turn on one by one.` : "";
      props.toast(`${to ? `${one(done.length)} turned on.` : asCame ? "Your switches are back to how Mini came." : "Your switches are back as they were."}${not}`, done.length ? {
        label: "Undo",
        run: () => void saveTogether(new Map(done.map((l) => [l, was.get(l) ?? null])), before).then(({ failed: stuck }) => {
          if (to) { wasOn.current = new Set(); setSeen((n) => n + 1); }
          props.toast(stuck.length ? `${one(stuck.length)} could not be changed back. Look in Settings › Advanced › Labs.` : "Your switches are as you had them.");
        }).catch((e) => props.toast(`Nothing was changed back. ${humanError(e)}`)),
      } : undefined);
    } catch (e) { props.toast(`Nothing was changed. ${humanError(e)}`); }
  };

  const flip = async (lab: Lab, on: boolean) => {
    if (waiting.has(lab)) return;
    applyOptimistic(lab, on);
    waiting.set(lab, { on, asker });
    await saveWaiting();
  };

  /** Turn several switches at once: read again and said once, at the end. */
  const flipAll = (labs: readonly Lab[], to: (lab: Lab) => boolean | null, end: Batch["end"]) => {
    const free = labs.filter((l) => !waiting.has(l));
    const batch: Batch = { left: free.length, done: [], failed: [], touched: [], end };
    for (const l of free) {
      const target = to(l);
      applyOptimistic(l, target);
      waiting.set(l, { on: target, asker, batch });
    }
    void saveWaiting();
    return free.length > 0;
  };
  const [putting, setPutting] = useState(false);
  /** Switches a person moved go back to how Mini came, with one Undo for all of them. `off`: all of them go off, so it says that. */
  const putBack = (labs: readonly Lab[], off = false) => {
    if (putting) return;
    // With everything on that is hundreds of switches, so they go in one job, and the switch for all of them goes off with them.
    if (load.data?.all) { void turnAll(new Map(labs.map((l) => [l, asItCame(l)])), false, true); return; }
    const was = new Map(labs.map((l) => [l.id, isOn(l)]));
    setPutting(flipAll(labs, asItCame, (done, left) => {
      setPutting(false);
      // One that stayed as it was says why on its row, so its row has to be in sight.
      if (left.length) setOnlyOn((prev) => prev && new Set([...prev, ...left.map((l) => l.id)]));
      const not = left.length ? `${switches(left.length)} could not be put back.` : "";
      if (!done.length) { if (not) props.toast(not); return; }
      const now = off ? "off" : `back to how ${done.length === 1 ? "it" : "they"} came`;
      props.toast([`${done.length === 1 ? done[0]?.name : `${done.length} switches`} ${done.length === 1 ? "is" : "are"} ${now}.`, not].filter(Boolean).join(" "),
        { label: "Undo", run: () => flipAll(done, (l) => was.get(l.id) === true, (undone, stuck) => {
          if (stuck.length) props.toast(`${switches(stuck.length)} could not be changed back. Look in Settings › Advanced › Labs.`);
          else if (undone.length) props.toast("Your switches are as you had them.");
        }) });
    }));
  };

  // A button that goes away once it has done its work (Put them back, Turn on Tape too) hands the keyboard to what stands next to it.
  const bar = useRef<HTMLDivElement>(null);
  const leaving = useRef<{ from: Element; to: () => HTMLElement | null | undefined } | null>(null);
  const handOn = (e: MouseEvent, to: () => HTMLElement | null | undefined) => { leaving.current = { from: e.currentTarget as Element, to }; };
  useLayoutEffect(() => {
    const l = leaving.current;
    if (!l || l.from.isConnected) return;
    leaving.current = null;
    if (!document.activeElement || document.activeElement === document.body) l.to()?.focus({ preventScroll: true });
  });

  // An update that lands (straight away, or after its permission review) turns on the lab that asked for it.
  const updated = recentUpdates.value;
  useEffect(() => {
    for (const [appId, want] of afterUpdate.current) {
      const done = updated[appId];
      if (!done || done.at < want.at) continue;
      afterUpdate.current.delete(appId);
      old(want.lab, false);
      void flip(want.lab, true);
    }
  }, [updated]);

  const update = async (lab: Lab, appId: string) => {
    const offer = offerFor(appId);
    if (!offer) return;
    afterUpdate.current.set(appId, { lab, at: Date.now() });
    const r = await startUpdate(appId, offer);
    // "review" waits for the person's answer in the review dialog; the effect above finishes it.
    if (r === "failed" || r === "unconfirmed") afterUpdate.current.delete(appId);
  };

  /** One lab's row. `again` is a second showing of it (Good ones to try first, Turned on): it takes no row id, so links go to its own group.
   *  `told`: the group above already says that this app is not here, so its rows do not each say it again. */
  const wordsOf = (lab: Lab, told?: string) => {
    const value = now?.[lab.id];
    const on = value === true;
    const needs = labNeeds(lab, installed);
    // A lab that builds on another (Fork the moment on Tape) says so while that one is off: it does nothing until then.
    const base = labWaitsOn(lab, now);
    // The app that base lab lives in may itself not be here: then there is nothing to turn on, and the row says what is missing.
    const baseNeeds = base ? labNeeds(base, installed) : null;
    // A tool another lab brings says so, until the person moves its own switch.
    const brings = lab.comesWith && labById(lab.comesWith), chose = load.data?.own.has(lab.id) === true;
    const unread = !needs && !!now && value === undefined;
    const appId = lab.switch.kind === "app" ? lab.switch.app : undefined;
    const listedButUnavailable = !!needs && apps.value.some((a) => a.id === appId && a.enabled === false);
    const state = needs ? (told && told === appId ? "" : listedButUnavailable
      ? `Needs ${needs}, which is installed but unavailable here. Check Installed apps in the Library.`
      : `Needs ${needs}, which is not installed.`)
      : unread ? "Mini could not read this switch. Leave Labs and come back to try again."
      : on ? (lab.defaultOn ? "On by default." : brings && !chose ? `On with ${brings.name}.` : "") : lab.defaultOn ? "Off. Mini comes with this on." : brings && chose && now?.[brings.id] ? `Off. ${brings.name} comes with this on.` : "";
    const quiet = on ? quietDays(lab.id, true) : null;
    const owner = lab.switch.kind === "app" && stale[lab.id] ? lab.switch.app : null;
    const offer = owner ? offerFor(owner) : undefined;
    const ownerName = offer?.name ?? apps.value.find((a) => a.id === owner)?.manifest.name ?? "its app";
    const updating = !!owner && updatingApps.value.has(owner);
    // "Turn on Tape too" was pressed on this row, so this row says why Tape did not move: Tape's own row may be out of sight.
    const why = failed[lab.id] ?? (base && on ? failed[base.id] ?? (stale[base.id] ? `${base.name} needs a newer copy of its app. Its own row has the update.` : undefined) : undefined);
    const sub = (
      <>
        {state && `${state} `}Where: {labWords(lab.where)}.{base ? (lab.alsoNeedsFor ? ` ${lab.alsoNeedsFor[0]?.toUpperCase() ?? ""}${lab.alsoNeedsFor.slice(1)} need ${base.name} on too, which is off; the rest works.` : ` Needs ${base.name} on too, ${baseNeeds ? `which is in ${baseNeeds}, and ${baseNeeds} is not available here` : "which is off"}, so it does nothing yet.`) : ""}
        {base && on && !baseNeeds && <span class="lab-update"><Button size="sm" onClick={(e) => { const at = (e.currentTarget as Element).closest(".set-row"); handOn(e, () => at?.querySelector<HTMLElement>('[role="switch"]')); void flip(base, true); }}>Turn on {base.name} too</Button></span>}
        {quiet !== null && <span style={{ display: "block" }}>Not used on this device in {quiet} days. It stays on until you turn it off.</span>}
        {why && <span role="alert" style={{ display: "block", color: "var(--danger-ink)" }}>{why}</span>}
        {owner && (
          <span role="status" class="lab-update">
            {offer ? `This needs ${ownerName} ${offer.to}. You have ${offer.from}.` : `This needs a newer ${ownerName}. Mini found no update yet.`}
            {offer && <Button size="sm" kind="primary" busy={updating} disabled={updating} onClick={() => void update(lab, owner)}>{updating ? "Updating…" : `Update ${ownerName}`}</Button>}
          </span>
        )}
      </>
    );
    const trouble = why ?? (owner ? `Needs a newer ${ownerName}.` : base && on ? `Needs ${base.name} on too.` : undefined);
    return { on, needs, known: value !== undefined, sub, trouble };
  };
  /** What a few labs add under their switch while they are on. */
  const extras = (lab: Lab, on: boolean) => <>
    {lab.id === "stain" && on && <StainHealth />}
    {lab.id === "stain" && on && <StainKeptOpener />}
    {lab.id === "seams" && on && <SeamsThisSession />}
    {lab.id === "cables" && on && <CablesNow />}
    {lab.id === "fledge" && on && <FledgeApps toast={props.toast} />}
  </>;
  const row = (lab: Lab, again = false, told?: string) => {
    const { on, needs, known, sub } = wordsOf(lab, told);
    return (
      <Fragment key={lab.id}>
        <Setting id={again ? undefined : labRowId(lab.id)} title={lab.name} what={labWords(labShort(lab))} sub={sub} help={labWords(lab.sentence)}
          control={<Toggle label={lab.name} on={on} disabled={!!needs || !known} onChange={(next) => void flip(lab, next)} />} />
        {!again && extras(lab, on)}
      </Fragment>
    );
  };

  const isOn = (lab: Lab) => now?.[lab.id] === true;
  const [q, setQ] = useState("");
  // Only the ones that are on. A lab turned off while this is pressed stays in sight, so a slip can be put right.
  const [onlyOn, setOnlyOn] = useState<ReadonlySet<LabId> | null>(null);
  const [onlyOff, setOnlyOff] = useState(false);
  const showAll = () => { setQ(""); setOnlyOn(null); setOnlyNew(false); setOnlyOff(false); };
  const toggleOnlyOn = () => { setOnlyOff(false); setOnlyOn((prev) => (prev ? null : new Set(LABS.filter(isOn).map((l) => l.id)))); };
  // Cards to look around in, or the list to go through: kept on this device.
  const [view, setView] = useState<LabsView>(readLabsView), asCards = view === "cards";
  const look = (v: LabsView) => { setView(v); keepLabsView(v); showAll(); };
  const at = asCards ? labsAt.value : {};
  // A link or a Settings search pick names a row the find field has hidden: clear it, so the jump lands (SettingsUi focusSettingSoon).
  useEffect(() => {
    const show = (want: string) => {
      if (!want.startsWith("lab")) return;
      showAll();
      if (!asCards) return;
      // Among the cards a lab and a group each have a page of their own; what only the list has is shown there, for this visit.
      const lab = LABS.find((l) => labRowId(l.id) === want), group = [...parts, ...appGroups].find((g) => want === labGroupId(g.place));
      if (lab) labsAt.value = { lab: lab.id };
      else if (group) labsAt.value = { place: group.place };
      else { labsAt.value = {}; if (!["labs", "labs-all", "labs-everything", "labs-sets", "labs-on"].includes(want)) setView("list"); }
    };
    const on = (e: Event) => show(String((e as CustomEvent).detail));
    document.addEventListener(SETTING_WANTED, on);
    // The link was followed before this page had loaded.
    const waits = settingWanted();
    if (waits) show(waits);
    return () => document.removeEventListener(SETTING_WANTED, on);
  }, [asCards]);

  // Labs that came with a newer Mini than the last visit, worked out once a visit.
  const [fresh] = useState(() => newLabs(LABS.map((l) => l.id)));
  const [onlyNew, setOnlyNew] = useState(false);
  // Turned on and New bring other cards under the find field. Typing in it moves nothing.
  useSettleBelow(bar, `${!!onlyOn}|${onlyNew}|${onlyOff}|${view}`);
  const moved = LABS.filter((l) => now?.[l.id] !== undefined && !labNeeds(l, installed) && (!l.comesWith || load.data?.own.has(l.id)) && isOn(l) !== labCameOn(l));

  // The ones the person turned on. Turn all off leaves what Mini came with alone.
  const mine = moved.filter(isOn);

  // Offered only to a person who has not moved a switch, and it stays for the visit, so it does not vanish under the first press.
  // A tool that is already on is not one to try.
  const [starter, setStarter] = useState<readonly Lab[] | null>(null);
  if (starter === null && load.data) setStarter(moved.length === 0 ? TRY_FIRST.map(labById).filter((l): l is Lab => !!l && !isOn(l)) : []);
  const tryFirst = (starter ?? []).filter((l) => !labNeeds(l, installed)).slice(0, 3);

  // What is turned on, in sight as the page opens: the ones the person turned on first, then those Mini came with. One turned off
  // here stays for the visit, so a slip can be put right.
  for (const l of LABS) if (isOn(l) && !optimistic.has(l.id)) wasOn.current.add(l.id);
  const trying = new Set(tryFirst.map((l) => l.id));
  const turnedOn = LABS.filter((l) => wasOn.current.has(l.id) && !trying.has(l.id)).sort((a, b) => Number(labCameOn(a)) - Number(labCameOn(b)));

  const lead = (g: LabGroup) => <span class="lab-lead" aria-hidden="true">{g.app ? <AppIcon appId={g.app} name={g.name} size={20} /> : <Icon name={g.icon ?? "box"} size={16} />}</span>;
  const missing = (g: LabGroup) => !!g.app && !!installed && !installed.has(g.app);
  /** The app of a group that is not here: its rows are told once, above them. */
  const told = (g: LabGroup) => (missing(g) ? g.app : undefined);
  const fold = (g: LabGroup) => {
    const on = g.labs.filter(isOn).length, newHere = g.labs.filter((l) => fresh.has(l.id)).length;
    return (
      <details key={g.place} class="lab-group" aria-label={g.name} data-setting={labGroupId(g.place)} open={openLabGroups.value.has(g.place)}
        onToggle={(e) => {
          const el = e.currentTarget as HTMLDetailsElement;
          const was = openLabGroups.peek().has(g.place);
          setGroupOpen(g.place, el.open);
          // Closed from far down its rows (its name stays at the top while they scroll): bring the name back into view.
          if (was && !el.open) el.scrollIntoView?.({ block: "nearest" });
        }}>
        <summary>{lead(g)}<span class="lab-name">{g.name}</span><span class="lab-count num">{newHere ? `${newHere} new · ` : ""}{on ? `${on} of ${g.labs.length} on` : g.labs.length === 1 ? "1 switch" : `${g.labs.length} switches`}</span></summary>
        <div class="lab-rows">{g.app && missing(g) && <AppMissing id={`${labGroupId(g.place)}-app`} appId={g.app} name={g.name} to={g.labs.length === 1 ? "use this switch" : "use these switches"} navigate={props.navigate} />}{labShelves(g.place, g.labs).map((s) => <Fragment key={s.name ?? ""}>{s.name && <h4 class="lab-shelf">{s.name}</h4>}{s.labs.map((l) => row(l, false, told(g)))}</Fragment>)}</div>
      </details>
    );
  };

  const labSet = (s: LabSetInfo) => (
    <LabSet key={s.id} set={s} labs={s.labs.map(labById).filter((l): l is Lab => !!l)} ready={!!now} isOn={isOn} needs={(l) => labNeeds(l, installed)}
      flip={flipAll} was={(l) => (l.comesWith && !load.data?.own.has(l.id) ? null : isOn(l))} toast={props.toast} row={(l) => row(l, true)} />
  );
  // A set shows under the find field when its name is typed, over the switches that match.
  const sets = setsFor(!!sharedPlace.value);
  const setsFound = sets.filter((s) => findsSet(s, q));
  const setsHere = (list: readonly LabSetInfo[]) => list.length > 0 && <SettingGroup id="labs-sets" title="Sets" sub="Switches that work together, turned on at once. Press a name to see them.">{list.map(labSet)}</SettingGroup>;

  const finding = !!q.trim() || !!onlyOn || onlyNew || onlyOff;
  const groups = [...parts, ...appGroups], inside = groups.find((g) => g.place === at.place);
  // On one app's page the chips count what is there.
  const onHere = inside ? inside.labs.filter(isOn).length : LABS.filter(isOn).length, newHere = inside ? inside.labs.filter((l) => fresh.has(l.id)).length : fresh.size;
  const found = finding ? findLabs(inside ? [inside] : groups, q, (l) => (!onlyOn || onlyOn.has(l.id) || isOn(l)) && (!onlyNew || fresh.has(l.id)) && (!onlyOff || (!isOn(l) && !labNeeds(l, installed)))) : [];
  const n = found.reduce((sum, g) => sum + g.labs.length, 0);
  const here = appGroups.filter((g) => !missing(g)), away = appGroups.filter(missing);
  return (
    <>
      <SectionHead title="Labs" sub="New ideas you can try. Turn any of them on or off at any time."
        right={<Segmented<LabsView> kind="choice" label="Show experiments as" value={view} onChange={look} items={[{ value: "cards", label: "Cards" }, { value: "list", label: "List" }]} />} />
      {asCards && !finding && <LabsBack groups={groups} />}
      {!finding && !at.place && !at.lab && <LabsAll labs={LABS} ready={!!now} busy={saving.value} stale={stale} all={load.data?.all ?? null} own={load.data?.own ?? NONE} isOn={isOn}
        here={(l) => !labNeeds(l, installed) && now?.[l.id] !== undefined} turn={(moves, to) => void turnAll(moves, to)} row={(l) => row(l, true)} />}
      {!at.lab && <div class="lab-find" data-setting="labs" ref={bar}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: Escape in the field inside clears it, as in Settings search; the box itself is not a control */}
        <div class="lab-find-f" onKeyDown={(e) => { if (e.key === "Escape" && q) { e.preventDefault(); e.stopPropagation(); setQ(""); } }}>
          <Field ariaLabel="Find a switch" placeholder={inside ? `Find in ${inside.name}` : asCards ? "Find an experiment" : "Find a switch"} icon="search" type="search" value={q} onInput={setQ} />
        </div>
        {asCards && <Select ariaLabel="Show experiments in" width={220} value={at.place ?? ""} onChange={(place) => { labsAt.value = place ? { place } : {}; }}
          options={[{ value: "", label: "All apps and parts" }, ...appGroups.map((g) => ({ value: g.place, label: g.name })), ...parts.map((g) => ({ value: g.place, label: g.name }))]} />}
        {(onHere > 0 || onlyOn) && <Chip pressed={!!onlyOn} count={onHere} onClick={toggleOnlyOn}>Turned on</Chip>}
        {(newHere > 0 || onlyNew) && <Chip pressed={onlyNew} count={newHere} onClick={() => setOnlyNew((v) => !v)}>New</Chip>}
        {asCards && <Chip pressed={onlyOff} onClick={() => { setOnlyOn(null); setOnlyOff((v) => !v); }}>Not on yet</Chip>}
        <span class="sr-only" role="status" aria-live="polite">{finding ? `${n} ${n === 1 ? "switch" : "switches"} shown` : ""}</span>
      </div>}
      {onlyOn && moved.length > 0 && (
        <div class="lab-back"><span>{moved.length === 1 ? "1 switch is" : `${moved.length} switches are`} not how Mini came.</span><Button size="sm" busy={putting} onClick={(e) => { handOn(e, () => bar.current?.querySelector<HTMLElement>("button[aria-pressed]")); putBack(moved); }}>{moved.length === 1 ? "Put it back" : "Put them back"}</Button></div>
      )}
      {finding && !at.place && setsHere(setsFound)}
      {asCards ? (finding && !at.lab && !found.length ? !setsFound.length && <NoCards q={q.trim()} some={!!onlyOn || onlyNew || onlyOff || !!inside} showAll={() => { showAll(); labsAt.value = {}; bar.current?.querySelector("input")?.focus(); }} /> :
        <LabsExplore parts={parts} apps={appGroups} found={finding && !at.lab ? found : undefined} isOn={isOn} known={(l) => wordsOf(l).known} needs={(l) => labNeeds(l, installed)} flip={(l, to) => void flip(l, to)}
          trouble={(l) => wordsOf(l).trouble} status={(l) => wordsOf(l).sub} extras={(l) => extras(l, isOn(l))} fresh={fresh} tryFirst={tryFirst} turnedOn={turnedOn} mine={mine.length} busy={putting}
          allOff={(e) => { handOn(e, () => bar.current?.querySelector<HTMLElement>("input")); putBack(mine, true); }} sets={setsHere(sets)} onlyOn={toggleOnlyOn} onlyNew={() => setOnlyNew(true)} showAll={showAll} props={props} />
      ) : finding ? (
        setsFound.length && !found.length ? null : found.length ? found.map((g) => <SettingGroup key={g.place} title={<span class="lab-found">{lead(g)}{g.name}</span>} sub={g.app && missing(g) ? `${g.name} is ${appIsOff(g.app) ? "turned off" : "not installed"}, so ${g.labs.length === 1 ? "this" : "these"} cannot be turned on yet.` : undefined}>{g.labs.map((l) => row(l, false, told(g)))}</SettingGroup>)
          : <EmptyPanel size="compact" icon={null} title={q.trim() ? <>No switches match "{q.trim()}".</> : "No switches to show."} body={q.trim() ? (onlyOn || onlyNew ? "Only some of the switches are being looked through." : "Try a shorter word, or the name of the app it is in.") : undefined}
              action={{ label: "Show every group", onClick: () => { showAll(); bar.current?.querySelector("input")?.focus(); } }} />
      ) : (
        <>
          {tryFirst.length > 0 && <SettingGroup title="Good ones to try first" sub="Easy to see at work, and easy to turn off again.">{tryFirst.map((l) => row(l, true))}</SettingGroup>}
          {setsHere(sets)}
          {turnedOn.length > 0 && (
            <SettingGroup id="labs-on" title="Turned on">
              {(mine.length > 1 || putting) && <div class="lab-off"><span>{mine.length > 1 ? `You turned on ${mine.length} of these.` : ""}</span><Button size="sm" busy={putting} onClick={(e) => { handOn(e, () => bar.current?.parentElement?.querySelector<HTMLElement>('[data-setting="labs-on"] [role="switch"]')); putBack(mine, true); }}>Turn all off</Button></div>}
              <LongList rows={turnedOn} idOf={(l) => l.id} words={(l) => l.name} noun={["switch", "switches"]} find={false}>{(l) => row(l, true)}</LongList>
            </SettingGroup>
          )}
          {/* Open by itself while a group inside is open: the person was looking at it, or a link just asked for it. */}
          <MoreOptions name="labs-all" groups summary="All experiments" open={openLabGroups.value.size > 0}>
            <SettingGroup id="labs-experiments" title="Parts of Mini">{parts.map(fold)}</SettingGroup>
            <SettingGroup id="labs-apps" title="Mini apps">
              {here.map(fold)}
              {away.length > 0 && <MoreOptions name="labs-away" summary={awayWords(away.length, away.some((g) => !!g.app && appIsOff(g.app)))}>{away.map(fold)}</MoreOptions>}
            </SettingGroup>
          </MoreOptions>
        </>
      )}
    </>
  );
}
