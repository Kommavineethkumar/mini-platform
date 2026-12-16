// Settings › Labs: one switch per idea from the Mini design hub, in two groups. "Part of Mini now" holds the ones that
// already work fully and start on; "Experiments" holds the rest, which start off. The list and the switches live in
// state/labs.ts; this page only shows them.
import { Fragment } from "preact";
import { useRef, useState } from "preact/hooks";
import { Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { quietDays } from "../../state/labUse";
import { LABS, labNeeds, labOn, labWaitsOn, setLab, type Lab, type LabId } from "../../state/labs";
import { apps, boot, readSetting } from "../../state/store";
import { humanError } from "../common/errors";
import { useLoad } from "../common/hooks";
import type { PageProps } from "../common/shell";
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
        props.toast(next ? `${item.name} is on. Look in ${item.where}.` : `${item.name} is off.`);
      } catch (e) {
        const text = `${item.name} is still ${next ? "off" : "on"}. ${humanError(e)}`;
        setFailed((prev) => ({ ...prev, [item.id]: text }));
        await load.reload();
      } finally {
        queue.delete(item);
      }
    }
  };

  const row = (lab: Lab) => {
    const value = load.data?.[lab.id];
    const on = value === true;
    const needs = labNeeds(lab, installed);
    // A lab that builds on another (Fork the moment on Tape) says so while that one is off: it does nothing until then.
    const base = labWaitsOn(lab, load.data);
    const unread = !needs && !!load.data && value === undefined;
    const state = needs ? `Needs ${needs}, which is not installed.`
      : unread ? "Mini could not read this switch. Leave Labs and come back to try again."
      : on ? `On${lab.defaultOn ? " by default" : ""}.` : "Off.";
    const quiet = on ? quietDays(lab.id, true) : null;
    const sub = (
      <>
        {state} Where: {lab.where}.{base ? (lab.alsoNeedsFor ? ` ${lab.alsoNeedsFor[0]?.toUpperCase() ?? ""}${lab.alsoNeedsFor.slice(1)} need ${base.name} on too, which is off; the rest works.` : ` Needs ${base.name} on too, which is off, so it does nothing yet.`) : ""}
        {quiet !== null && <span style={{ display: "block" }}>Not used on this device in {quiet} days. It stays on until you turn it off.</span>}
        {failed[lab.id] && <span role="alert" style={{ display: "block", color: "var(--danger-ink)" }}>{failed[lab.id]}</span>}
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
