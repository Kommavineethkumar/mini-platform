// Settings › Labs: one switch per idea from the Mini design hub that is built but not yet on by default. Every switch starts
// off. The list and the switches live in state/labs.ts; this page only shows them.
import { Fragment } from "preact";
import { useState } from "preact/hooks";
import { ErrorNote, Section, Toggle } from "@mini/kit";
import { LABS, labNeeds, labWaitsOn, readLab, setLab, type Lab, type LabId } from "../../state/labs";
import { apps } from "../../state/store";
import { useAction, useLoad } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { saveSetting } from "./core";
import { SeamsThisSession } from "./LabSeams";
import { CablesNow } from "./LabCables";
import { Setting, SettingGroup } from "./SettingsUi";

/** Row id (`data-setting`) for a lab, used by Settings search. */
export const labRowId = (id: LabId): string => `lab-${id}`;

export function Labs(props: PageProps) {
  // An app lab whose app is not installed has no switch to read or turn: say which app it needs instead.
  const installed = apps.value.length ? new Set(apps.value.filter((a) => a.enabled !== false).map((a) => a.id)) : null;
  const needsKey = LABS.map((l) => labNeeds(l, installed) ?? "").join(",");
  const load = useLoad(async () => {
    const out: Partial<Record<LabId, boolean>> = {};
    for (const l of LABS) out[l.id] = labNeeds(l, installed) ? false : await readLab(l).catch(() => false);
    return out;
  }, [needsKey]);
  const act = useAction();
  const [pending, setPending] = useState<LabId | null>(null);

  const flip = async (lab: Lab, on: boolean) => {
    setPending(lab.id);
    const ok = await act.run(async () => { await setLab(lab, on, saveSetting); return true; });
    setPending(null);
    await load.reload();
    if (ok !== undefined) props.toast(on ? `${lab.name} is on. Look in ${lab.where}.` : `${lab.name} is off.`);
  };

  return (
    <Section title="Labs" sub="New ideas from the design hub. The ones that already work fully are on; the rest wait until you turn them on. You can turn any of them off at any time.">
      <SettingGroup id="labs">
        {LABS.map((lab) => {
          const on = load.data?.[lab.id] === true;
          const needs = labNeeds(lab, installed);
          // A lab that builds on another (Fork the moment on Tape) says so while that one is off: it does nothing until then.
          const base = labWaitsOn(lab, load.data);
          const waits = base ? ` Needs ${base.name} on too, which is off, so it does nothing yet.` : "";
          const sub = needs ? `Needs ${needs}, which is not installed.` : `${on ? `On${lab.defaultOn ? " by default" : ""}. ${lab.where}.` : "Off."}${waits}`;
          return (
            <Fragment key={lab.id}>
              <Setting id={labRowId(lab.id)} title={lab.name} sub={sub} help={lab.sentence}
                control={<Toggle label={lab.name} on={on} disabled={!!needs || !load.data || act.busy || pending === lab.id} onChange={(next) => void flip(lab, next)} />} />
              {lab.id === "seams" && on && <SeamsThisSession />}
              {lab.id === "cables" && on && <CablesNow />}
            </Fragment>
          );
        })}
      </SettingGroup>
      <ErrorNote error={act.error ?? load.error} />
    </Section>
  );
}
