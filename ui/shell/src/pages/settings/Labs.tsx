// Settings › Labs: one switch per idea from the Mini design hub that is built but not yet on by default. Every switch starts
// off. The list and the switches live in state/labs.ts; this page only shows them.
import { useState } from "preact/hooks";
import { ErrorNote, Section, Toggle } from "@mini/kit";
import { LABS, readLab, setLab, type Lab, type LabId } from "../../state/labs";
import { useAction, useLoad } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { saveSetting } from "./core";
import { Setting, SettingGroup } from "./SettingsUi";

/** Row id (`data-setting`) for a lab, used by Settings search. */
export const labRowId = (id: LabId): string => `lab-${id}`;

export function Labs(props: PageProps) {
  const load = useLoad(async () => {
    const out: Partial<Record<LabId, boolean>> = {};
    for (const l of LABS) out[l.id] = await readLab(l).catch(() => false);
    return out;
  }, []);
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
    <Section title="Labs" sub="New ideas that are built but not on by default. Each one is off until you turn it on, and you can turn it off again at any time.">
      <SettingGroup id="labs">
        {LABS.map((lab) => {
          const on = load.data?.[lab.id] === true;
          return (
            <Setting key={lab.id} id={labRowId(lab.id)} title={lab.name} sub={on ? `On. ${lab.where}.` : "Off."} help={lab.sentence}
              control={<Toggle label={lab.name} on={on} disabled={!load.data || act.busy || pending === lab.id} onChange={(next) => void flip(lab, next)} />} />
          );
        })}
      </SettingGroup>
      <ErrorNote error={act.error ?? load.error} />
    </Section>
  );
}
