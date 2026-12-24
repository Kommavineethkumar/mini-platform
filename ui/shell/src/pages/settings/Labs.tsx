// Settings › Labs: one switch per idea from the Mini design hub, in two groups. "Part of Mini now" holds the ones that
// already work fully and start on; "Experiments" holds the rest, which start off. The list and the switches live in
// state/labs.ts; this page only shows them, the experiments under the part of Mini or the app each belongs to (state/labPlaces.ts).
import { Fragment } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, EmptyPanel, Field, Icon, Kbd, Toggle } from "@mini/kit";
import { api, HostError } from "../../api/client";
import { quietDays } from "../../state/labUse";
import { LABS, labNeeds, labOn, labWaitsOn, setLab, type Lab, type LabId } from "../../state/labs";
import { apps, boot, readSetting } from "../../state/store";
import { recentUpdates, refreshUpdates, startUpdate, updateOffers, updatingApps } from "../../state/updates";
import { humanError } from "../common/errors";
import { useLoad } from "../common/hooks";
import { AppIcon } from "../common/ui";
import type { PageProps } from "../common/shell";
import { saveSetting } from "./core";
import { SeamsThisSession } from "./LabSeams";
import { CablesNow } from "./LabCables";
import { FledgeApps } from "./LabFledge";
import { StainHealth } from "./LabStain";
import { StainKeptOpener } from "./StainKept";
import { SectionHead, Setting, SettingGroup } from "./SettingsUi";
import { groupsFor, labMatches, labWords } from "./labWords";
import { useSlashFind } from "./slashFind";
import "./labs.css";

/** The labs that are on for everyone until turned off, then the rest, each in the hub's order. */
export function labGroups(labs: readonly Lab[] = LABS): { shipped: Lab[]; experiments: Lab[] } {
  return { shipped: labs.filter((l) => l.defaultOn === true), experiments: labs.filter((l) => l.defaultOn !== true) };
}

/** Row id (`data-setting`) for a lab, used by Settings search. */
export const labRowId = (id: LabId): string => `lab-${id}`;

type Switches = Partial<Record<LabId, boolean>>;

/**
 * Every lab's switch, from one read of core settings and one per app that owns a lab (not one per lab). A lab whose
 * app is missing reads as off; a lab whose settings could not be read is left out, so its row can say so instead of
 * showing a guess.
 */
async function readSwitches(installed: ReadonlySet<string> | null): Promise<Switches> {
  const appIds = [...new Set(LABS.flatMap((l) => (l.switch.kind === "app" && !labNeeds(l, installed) ? [l.switch.app] : [])))];
  const [core, ...perApp] = await Promise.all([
    api.coreSettings().catch(() => null),
    ...appIds.map((id) => api.settings(id).catch(() => null)),
  ]);
  const byApp = new Map(appIds.map((id, i) => [id, perApp[i] ?? null]));
  const out: Switches = {};
  for (const l of LABS) {
    const dflt = l.defaultOn === true;
    if (labNeeds(l, installed)) out[l.id] = false;
    else if (l.switch.kind === "core") { if (core) out[l.id] = labOn(readSetting<unknown>(core, l.switch.key, undefined), dflt); }
    else { const s = byApp.get(l.switch.app); if (s) out[l.id] = labOn(s[l.switch.key], dflt); }
  }
  return out;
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
  // Keep focus on a pressed switch. Coalesce repeat presses while its value is pending, but keep other rows in order:
  // core switches can share one nested settings object, so each read-modify-write must see the previous save.
  const pending = useRef(new Map<Lab, boolean>());
  const [failed, setFailed] = useState<Partial<Record<LabId, string>>>({});
  // Labs whose app is installed at a version older than the lab: the switch is not one that copy knows, so it needs an update.
  const [stale, setStale] = useState<Partial<Record<LabId, true>>>({});
  // Labs to turn on once their app's update lands, by app id, with when it was asked (an older update does not count).
  const afterUpdate = useRef(new Map<string, { lab: Lab; at: number }>());

  // The list is long, so it can be narrowed: by words (name, what it does, where it shows) and to the labs that are on.
  // `keep` holds the labs that were on when "On" was pressed: turning one off there leaves its row in place to turn back on.
  const [q, setQ] = useState("");
  const [keep, setKeep] = useState<ReadonlySet<LabId> | null>(null);
  const findBox = useRef<HTMLDivElement>(null);
  useSlashFind(findBox);
  // A link or a search result that names a lab must find its row, whatever the list was narrowed to.
  const jumpTo = props.params?.row ? String(props.params.row) : "";
  useEffect(() => { if (jumpTo) { setQ(""); setKeep(null); } }, [jumpTo]);

  const flip = async (lab: Lab, on: boolean) => {
    const queue = pending.current;
    if (queue.has(lab)) return;
    queue.set(lab, on);
    if (queue.size > 1) return; // the running loop will pick up this row
    for (const [item, next] of queue) {
      setFailed((prev) => ({ ...prev, [item.id]: undefined }));
      try {
        // A different save may have held the queue while this app was removed or disabled.
        if (item.switch.kind === "app" && labNeeds(item, availableApps())) continue;
        await setLab(item, next, saveSetting);
        await load.reload();
        props.toast(next ? `${item.name} is on. Look in ${labWords(item.where)}.` : `${item.name} is off.`);
        setStale((prev) => ({ ...prev, [item.id]: undefined }));
      } catch (e) {
        if (item.switch.kind === "app" && appTooOld(e)) {
          // Not a failure to show as an error: the row offers the update instead (refreshed now, so the button is there).
          setStale((prev) => ({ ...prev, [item.id]: true }));
          void refreshUpdates();
        } else {
          setFailed((prev) => ({ ...prev, [item.id]: `${item.name} is still ${next ? "off" : "on"}. ${humanError(e)}` }));
        }
        await load.reload();
      } finally {
        queue.delete(item);
      }
    }
  };

  // An update that lands (straight away, or after its permission review) turns on the lab that asked for it.
  const updated = recentUpdates.value;
  useEffect(() => {
    for (const [appId, want] of afterUpdate.current) {
      const done = updated[appId];
      if (!done || done.at < want.at) continue;
      afterUpdate.current.delete(appId);
      setStale((prev) => ({ ...prev, [want.lab.id]: undefined }));
      void flip(want.lab, true);
    }
  }, [updated]);

  const update = async (lab: Lab, appId: string) => {
    const offer = updateOffers.value[appId];
    if (!offer) return;
    afterUpdate.current.set(appId, { lab, at: Date.now() });
    const r = await startUpdate(appId, offer);
    // "review" waits for the person's answer in the review dialog; the effect above finishes it.
    if (r === "failed" || r === "unconfirmed") afterUpdate.current.delete(appId);
  };

  const row = (lab: Lab) => {
    const value = load.data?.[lab.id];
    const on = value === true;
    const needs = labNeeds(lab, installed);
    // A lab that builds on another (Fork the moment on Tape) says so while that one is off: it does nothing until then.
    const base = labWaitsOn(lab, load.data);
    const unread = !needs && !!load.data && value === undefined;
    const appId = lab.switch.kind === "app" ? lab.switch.app : undefined;
    const listedButUnavailable = !!needs && apps.value.some((a) => a.id === appId && a.enabled === false);
    const state = needs ? (listedButUnavailable
      ? `Needs ${needs}, which is installed but unavailable here. Check Installed apps in the Library.`
      : `Needs ${needs}, which is not installed.`)
      : unread ? "Mini could not read this switch. Leave Labs and come back to try again."
      : on ? `On${lab.defaultOn ? " by default" : ""}.` : "Off.";
    const quiet = on ? quietDays(lab.id, true) : null;
    const owner = lab.switch.kind === "app" && stale[lab.id] ? lab.switch.app : null;
    const offer = owner ? updateOffers.value[owner] : undefined;
    const ownerName = offer?.name ?? apps.value.find((a) => a.id === owner)?.manifest.name ?? "its app";
    const updating = !!owner && updatingApps.value.has(owner);
    const sub = (
      <>
        {state} Where: {labWords(lab.where)}.{base ? (lab.alsoNeedsFor ? ` ${lab.alsoNeedsFor[0]?.toUpperCase() ?? ""}${lab.alsoNeedsFor.slice(1)} need ${base.name} on too, which is off; the rest works.` : ` Needs ${base.name} on too, which is off, so it does nothing yet.`) : ""}
        {quiet !== null && <span style={{ display: "block" }}>Not used on this device in {quiet} days. It stays on until you turn it off.</span>}
        {failed[lab.id] && <span role="alert" style={{ display: "block", color: "var(--danger-ink)" }}>{failed[lab.id]}</span>}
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
        <Setting id={labRowId(lab.id)} title={lab.name} sub={sub} help={labWords(lab.sentence)}
          control={<Toggle label={lab.name} on={on} disabled={!!needs || value === undefined} onChange={(next) => void flip(lab, next)} />} />
        {lab.id === "stain" && on && <StainHealth />}
        {lab.id === "stain" && on && <StainKeptOpener />}
        {lab.id === "seams" && on && <SeamsThisSession />}
        {lab.id === "cables" && on && <CablesNow />}
        {lab.id === "fledge" && on && <FledgeApps toast={props.toast} />}
      </Fragment>
    );
  };
  const isOn = (l: Lab) => load.data?.[l.id] === true;
  const onNow = LABS.filter(isOn);
  const listed = LABS.filter((l) => labMatches(l, q) && (!keep || keep.has(l.id) || isOn(l)));
  const { shipped, experiments } = labGroups(listed);
  const narrowed = !!q.trim() || !!keep;
  const showAll = () => { setQ(""); setKeep(null); findBox.current?.querySelector("input")?.focus(); };

  return (
    <>
      <SectionHead title="Labs" sub="New ideas to try. You can turn any of them on or off at any time." />
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the box only hears Escape from the search field inside it; the field is the control */}
      <div class="lab-find" ref={findBox} data-setting="find-lab"
        onKeyDown={(e) => { if (e.key === "Escape" && q && (e.target as HTMLElement).tagName === "INPUT") { e.preventDefault(); e.stopPropagation(); setQ(""); } }}>
        <div class="lab-find-f">
          <Field ariaLabel="Find a lab" placeholder="Find a lab" icon="search" value={q} onInput={setQ}
            trailing={q ? undefined : <span class="sc-slash" title="Press / to find a lab" aria-hidden="true"><Kbd>/</Kbd></span>} />
        </div>
        <ChipGroup label="Show" class="lab-chips">
          <Chip pressed={!keep} count={LABS.length} onClick={() => setKeep(null)}>All</Chip>
          <Chip pressed={!!keep} count={onNow.length} disabled={!load.data} onClick={() => setKeep(new Set(onNow.map((l) => l.id)))}>On</Chip>
        </ChipGroup>
        <span class="sr-only" role="status" aria-live="polite">{narrowed ? `${listed.length} of ${LABS.length} labs` : ""}</span>
      </div>
      {shipped.length > 0 && (
        <SettingGroup id="labs" title="Part of Mini now" sub="These are on for everyone. You can turn any of them off.">
          {shipped.map(row)}
        </SettingGroup>
      )}
      {experiments.length > 0 && (
        <SettingGroup id="labs-experiments" title="Experiments" sub="These are off until you turn them on.">
          {groupsFor(experiments, q).map((g) => (
            <section key={g.place} class="lab-group" aria-label={g.name}>
              <h4 class="lab-gt">
                {g.appId ? <AppIcon appId={g.appId} name={g.name} size={18} /> : <Icon name={g.icon ?? "grid"} size={15} />}
                {g.name} <span class="num">{g.labs.length}</span>
              </h4>
              {g.labs.map(row)}
            </section>
          ))}
        </SettingGroup>
      )}
      {!listed.length && (
        <SettingGroup>
          <EmptyPanel size="compact" icon="search" title={q.trim() ? <>No lab matches "{q.trim()}"{keep ? " among the ones that are on" : ""}.</> : "No lab is on."}
            body={q.trim() ? "Try another word, such as sidebar, agent or board." : "Turn one on from the full list."} secondary={{ label: "Show all labs", onClick: showAll }} />
        </SettingGroup>
      )}
    </>
  );
}
