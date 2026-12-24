// Settings › Labs: one switch per idea from the Mini design hub, in two groups. "Part of Mini now" holds the ones that
// already work fully and start on; "Experiments" holds the rest, which start off. The list and the switches live in
// state/labs.ts; this page only shows them.
import { Fragment } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Toggle } from "@mini/kit";
import { api, HostError } from "../../api/client";
import { quietDays } from "../../state/labUse";
import { LABS, labNeeds, labOn, labWaitsOn, setLab, type Lab, type LabId } from "../../state/labs";
import { activeContext, appById, apps, boot, readSetting } from "../../state/store";
import { refreshUpdates, startUpdate, updateFailureFor, updateOffers, updatingApps } from "../../state/updates";
import { humanError } from "../common/errors";
import { useLoad } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { contextKey } from "../library/savedCatalog";
import { saveSetting } from "./core";
import { SeamsThisSession } from "./LabSeams";
import { CablesNow } from "./LabCables";
import { StainHealth } from "./LabStain";
import { StainKeptOpener } from "./StainKept";
import { SectionHead, Setting, SettingGroup } from "./SettingsUi";

/** The labs that are on for everyone until turned off, then the rest, each in the hub's order. */
export function labGroups(labs: readonly Lab[] = LABS): { shipped: Lab[]; experiments: Lab[] } {
  return { shipped: labs.filter((l) => l.defaultOn === true), experiments: labs.filter((l) => l.defaultOn !== true) };
}

/** Row id (`data-setting`) for a lab, used by Settings search. */
export const labRowId = (id: LabId): string => `lab-${id}`;

type Switches = Partial<Record<LabId, boolean>>;

// A core setting can share a nested object with another switch. A visit may retire its pending intent,
// but an already dispatched read-modify-write must finish before a new visit starts another one.
let saveTail: Promise<void> = Promise.resolve();
const labReaders = new Set<() => Promise<void>>();
function inSaveOrder(fn: () => Promise<void>): Promise<void> {
  const settled = saveTail.then(fn);
  saveTail = settled.then(() => undefined, () => undefined);
  return settled;
}

/**
 * Every lab's switch, from one read of core settings and one per app that owns a lab (not one per lab). A lab whose
 * app is unavailable has no loaded switch; a lab whose settings could not be read is also left out, so its row can
 * say so instead of showing a guess.
 */
async function readSwitches(installed: ReadonlySet<string> | null, epochs: ReadonlyMap<string, number>): Promise<{ switches: Switches; epochs: ReadonlyMap<string, number> }> {
  const appIds = [...new Set(LABS.flatMap((l) => (l.switch.kind === "app" && !labNeeds(l, installed) ? [l.switch.app] : [])))];
  const [core, ...perApp] = await Promise.all([
    api.coreSettings().catch(() => null),
    ...appIds.map((id) => api.settings(id).catch(() => null)),
  ]);
  const byApp = new Map(appIds.map((id, i) => [id, perApp[i] ?? null]));
  const out: Switches = {};
  for (const l of LABS) {
    const dflt = l.defaultOn === true;
    if (labNeeds(l, installed)) continue;
    if (l.switch.kind === "core") { if (core) out[l.id] = labOn(readSetting<unknown>(core, l.switch.key, undefined), dflt); }
    else { const s = byApp.get(l.switch.app); if (s) out[l.id] = labOn(s[l.switch.key], dflt); }
  }
  return { switches: out, epochs };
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
  // A retained read can keep unchanged rows usable while reloading, but not a row whose app disappeared
  // and came back. Track each observed owner transition independently of an ordinary same-owner reload.
  const availability = useRef({ installed, epochs: new Map<string, number>(), revision: 0 });
  const prior = availability.current;
  const changedOwners = new Set(LABS.flatMap(l => l.switch.kind === "app" &&
    !!labNeeds(l, prior.installed) !== !!labNeeds(l, installed) ? [l.switch.app] : []));
  for (const id of changedOwners) prior.epochs.set(id, (prior.epochs.get(id) ?? 0) + 1);
  if (changedOwners.size) prior.revision++;
  prior.installed = installed;
  const epochs = new Map(prior.epochs);
  const load = useLoad(() => readSwitches(installed, epochs), [needsKey, prior.revision]);
  const read = useRef(load.reload);
  read.current = load.reload;
  const pageReader = useRef(() => read.current()).current;
  const readIsCurrent = (lab: Lab) => lab.switch.kind !== "app" ||
    (load.data?.epochs.get(lab.switch.app) ?? 0) === (epochs.get(lab.switch.app) ?? 0);
  const switches = load.data && { ...load.data.switches };
  if (switches) for (const lab of LABS) if (!readIsCurrent(lab)) delete switches[lab.id];
  // Keep focus on a pressed switch. Coalesce repeat presses while its value is pending, but keep other rows in order:
  // core switches can share one nested settings object, so each read-modify-write must see the previous save.
  const pending = useRef(new Map<Lab, { on: boolean; mayStart: () => boolean }>());
  const running = useRef(false);
  const [failed, setFailed] = useState<Partial<Record<LabId, string>>>({});
  // Remember which installed copy did not know the switch, not the newer copy that might replace it.
  const [stale, setStale] = useState<Partial<Record<LabId, string | null>>>({});
  // A Labs row may only finish the app update it requested in this visit, not another update of the same version.
  const afterUpdate = useRef(new Map<string, symbol>());
  const visit = useRef(Symbol());
  useLayoutEffect(() => {
    labReaders.add(pageReader);
    const waiting = afterUpdate.current;
    let scope = contextKey(activeContext.peek());
    const leave = () => { waiting.clear(); visit.current = Symbol(); };
    const off = activeContext.subscribe((c) => {
      const next = contextKey(c);
      if (next !== scope) leave();
      scope = next;
    });
    return () => { labReaders.delete(pageReader); off(); leave(); };
  }, []);

  const flip = async (lab: Lab, on: boolean, mayStart = () => true) => {
    const queue = pending.current;
    if (queue.has(lab)) return;
    const openedIn = visit.current;
    queue.set(lab, { on, mayStart: () => visit.current === openedIn && mayStart() });
    if (running.current) return; // the running loop will pick up this row
    running.current = true;
    try {
      for (const [item, { on: next, mayStart: canStart }] of queue) {
        await inSaveOrder(async () => {
          let admitted = false;
          const version = item.switch.kind === "app" ? appById.peek().get(item.switch.app)?.version ?? null : null;
          try {
            if (!canStart()) return;
            setFailed((prev) => ({ ...prev, [item.id]: undefined }));
            // A different save may have held the queue while this app was removed or disabled.
            if (item.switch.kind === "app" && labNeeds(item, availableApps())) return;
            admitted = true;
            await setLab(item, next, saveSetting);
            if (!canStart()) return;
            await load.reload();
            if (!canStart()) return;
            props.toast(next ? `${item.name} is on. Look in ${item.where}.` : `${item.name} is off.`);
            setStale((prev) => ({ ...prev, [item.id]: undefined }));
          } catch (e) {
            if (!canStart()) return;
            if (item.switch.kind === "app" && appTooOld(e)) {
              // Not a failure to show as an error: the row offers the update instead (refreshed now, so the button is there).
              setStale((prev) => ({ ...prev, [item.id]: version }));
              void refreshUpdates();
            } else {
              setFailed((prev) => ({ ...prev, [item.id]: `${item.name} is still ${next ? "off" : "on"}. ${humanError(e)}` }));
            }
            await load.reload();
          } finally {
            // A newly mounted view may have read before the old write settled. Refresh it only after the
            // admitted write has resolved or failed; the original visit still owns its own receipt.
            if (admitted) await Promise.all([...labReaders].filter((reader) => reader !== pageReader || !canStart()).map((reader) => reader()));
            queue.delete(item);
          }
        });
      }
    } finally { running.current = false; }
  };

  const update = async (lab: Lab, appId: string) => {
    const offer = updateOffers.value[appId];
    const waiting = afterUpdate.current;
    if (!offer || waiting.has(appId)) return;
    const attempt = Symbol(), openedIn = visit.current;
    waiting.set(appId, attempt);
    const settled = (version?: string) => {
      if (waiting.get(appId) !== attempt) return;
      waiting.delete(appId);
      // An accepted update can still be waiting behind a different Labs write.
      if (version === offer.to) void flip(lab, true, () => visit.current === openedIn);
    };
    const r = await startUpdate(appId, offer, settled);
    // The pending review's own response will settle it; failed or externally owned attempts leave no intent.
    if (r !== "review") settled();
  };

  const row = (lab: Lab) => {
    const value = switches?.[lab.id];
    const needs = labNeeds(lab, installed);
    const on = !needs && value === true;
    // A lab that builds on another (Fork the moment on Tape) says so while that one is off: it does nothing until then.
    const base = labWaitsOn(lab, switches);
    const unread = !needs && !!load.data && readIsCurrent(lab) && value === undefined;
    const state = needs ? `Needs ${needs}, which is not installed.`
      : value === undefined && (!readIsCurrent(lab) || load.loading || !load.data) ? "Reading this switch…"
      : unread ? "Mini could not read this switch. Leave Labs and come back to try again."
      : on ? `On${lab.defaultOn ? " by default" : ""}.` : "Off.";
    const quiet = on ? quietDays(lab.id, true) : null;
    const staleVersion = stale[lab.id];
    const owner = lab.switch.kind === "app" && !needs && staleVersion !== undefined && (appById.value.get(lab.switch.app)?.version ?? null) === staleVersion
      ? lab.switch.app : null;
    const candidate = owner ? updateOffers.value[owner] : undefined;
    // Inventory and update offers refresh separately. Don't offer a package for another installed version.
    const offer = candidate && (staleVersion === null || candidate.from === staleVersion) ? candidate : undefined;
    const ownerName = offer?.name ?? (owner ? appById.value.get(owner)?.manifest.name : undefined) ?? "its app";
    const updating = !!owner && updatingApps.value.has(owner);
    const updateFailure = owner ? updateFailureFor(owner, offer) : undefined;
    const error = failed[lab.id] ?? (updateFailure ? `Couldn’t update ${ownerName}. ${updateFailure}` : undefined);
    const sub = (
      <>
        {state} Where: {lab.where}.{base ? (lab.alsoNeedsFor ? ` ${lab.alsoNeedsFor[0]?.toUpperCase() ?? ""}${lab.alsoNeedsFor.slice(1)} need ${base.name} on too, which is off; the rest works.` : ` Needs ${base.name} on too, which is off, so it does nothing yet.`) : ""}
        {quiet !== null && <span style={{ display: "block" }}>Not used on this device in {quiet} days. It stays on until you turn it off.</span>}
        {error && <span role="alert" style={{ display: "block", color: "var(--danger-ink)" }}>{error}</span>}
        {owner && (
          <span role="status" class="lab-update">
            {offer ? `This needs ${ownerName} ${offer.to}. You have ${offer.from}.` : `This needs a newer ${ownerName}. Mini found no update yet.`}
            {offer && <Button size="sm" kind="primary" busy={updating} disabled={updating} onClick={() => void update(lab, owner)}>{updating ? "Updating…" : `Update ${ownerName}`}</Button>}
          </span>
        )}
      </>
    );
    return (
      <Fragment key={lab.id}>
        <Setting id={labRowId(lab.id)} title={lab.name} sub={sub} help={lab.sentence}
          control={<Toggle label={lab.name} on={on} disabled={!!needs || value === undefined} onChange={(next) => void flip(lab, next)} />} />
        {lab.id === "stain" && on && <StainHealth />}
        {lab.id === "stain" && on && <StainKeptOpener />}
        {lab.id === "seams" && on && <SeamsThisSession />}
        {lab.id === "cables" && on && <CablesNow />}
      </Fragment>
    );
  };
  const { shipped, experiments } = labGroups();

  return (
    <>
      <SectionHead title="Labs" sub="New ideas from the design hub. You can turn any of them on or off at any time." />
      {shipped.length > 0 && (
        <SettingGroup id="labs" title="Part of Mini now" sub="These are on for everyone. You can turn any of them off.">
          {shipped.map(row)}
        </SettingGroup>
      )}
      <SettingGroup id="labs-experiments" title="Experiments" sub="These are off until you turn them on.">
        {experiments.map(row)}
      </SettingGroup>
    </>
  );
}
