// Folder rules (Labs): the files in the folder now that fit, and what would happen to each. It asks the same plan the worker follows.
import type { JSX } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { Checkbox, Icon, Spinner } from "@mini/kit";
import { api, explain } from "../api";
import { fileIcon, fileTone, type FileEntry } from "../core";
import { nameOf as markName, type Names } from "../flags/model";
import { parentPath } from "../policy";
import { leaveWords } from "../tidy";
import { mayAct, placeWords, planFor, plural, type Rule, type Step } from "./model";

export interface Fit { file: FileEntry; steps: Step[] }
/** The folder as it is on disk now. */
export function useFolder(folder: string): { entries?: FileEntry[]; alone?: string; failed?: string } {
  const [got, setGot] = useState<{ of: string; entries?: FileEntry[]; alone?: string; failed?: string }>();
  useEffect(() => {
    let live = true;
    const over: string[] = [];
    for (let at = folder; at;) { at = parentPath(at); over.push(at); }
    Promise.all([api.list(folder, true, true), Promise.all(over.map(async (path) => ({ path, names: (await api.list(path, true, true).catch(() => undefined))?.entries?.map((e) => e.name) ?? [] })))]).then(
      ([reply, above]) => { if (live) setGot({ of: folder, entries: reply.entries, alone: leaveWords(folder, reply.entries, above) }); }, (e) => { if (live) setGot({ of: folder, failed: explain(e) }); });
    return () => { live = false; };
  }, [folder]);
  return got?.of === folder ? got : {};
}
export const fitsIn = (rules: readonly Rule[], entries: readonly FileEntry[], folder: string, now = Date.now()): Fit[] =>
  entries.flatMap((file) => { if (!mayAct(file, folder)) return []; const { steps } = planFor(rules, file, folder, now); return steps.length ? [{ file, steps }] : []; });

const stepWords = (step: Step, folder: string, names: Names): JSX.Element => {
  const { then } = step.rule;
  if (then.do === "rename") return <><Icon name="edit" size={12} /><bdi>{step.name}</bdi></>;
  if (then.do === "mark") return <><Icon name="flag" size={12} /><bdi>{markName(then.mark, names)}</bdi></>;
  const to = step.to ?? then.to;
  return <><Icon name={then.do === "copy" ? "copy" : "folder"} size={12} /><bdi title={to}>{to.startsWith(folder ? `${folder}/` : "") ? to.slice(folder ? folder.length + 1 : 0) : to || placeWords(to)}</bdi></>;
};
export function FitList({ fits, folder, names, out, onOut, most = 6 }: { fits: readonly Fit[]; folder: string; names: Names; /** Left out, by name. */ out?: ReadonlySet<string>; onOut?: (name: string, leave: boolean) => void; most?: number }): JSX.Element {
  const [all, setAll] = useState(false), shown = all || fits.length <= most + 1 ? fits : fits.slice(0, most);
  return <>
    <ul class="rules-fits">{shown.map(({ file, steps }) => {
      const line = <span class="rules-fit"><span class={`ficon tone-${fileTone(file)}`} aria-hidden="true"><Icon name={fileIcon(file)} size={14} /></span><span class="rules-fit-name" title={file.name}>{file.name}</span><span class="rules-to">{steps.map((step) => <span key={step.rule.id} title={step.why}>{stepWords(step, folder, names)}</span>)}</span></span>;
      return <li key={file.path}>{onOut ? <Checkbox checked={!out?.has(file.name)} onChange={(take) => onOut(file.name, !take)} label={line} /> : line}</li>;
    })}</ul>
    {fits.length > shown.length && <button type="button" class="rules-more" onClick={() => setAll(true)}>Show {fits.length - shown.length} more</button>}
  </>;
}
/** Under the form: what the rule would do with the files that are here. It only shows. */
export function Preview({ rule, folder, names }: { rule: Rule | undefined; folder: string; names: Names }): JSX.Element {
  const { entries, alone, failed } = useFolder(folder), files = useMemo(() => (entries ?? []).filter((e) => mayAct(e, folder)), [entries]);
  const fits = useMemo(() => rule ? fitsIn([rule], files, folder) : [], [rule, files]);
  if (failed) return <p class="rules-note warn" role="alert"><Icon name="warn" size={13} />{failed}</p>;
  if (alone) return <p class="rules-note warn" role="alert"><Icon name="warn" size={13} />{alone}</p>;
  if (!entries) return <p class="rules-note" role="status"><Spinner label="" />Reading {placeWords(folder)}…</p>;
  return <section class="rules-preview" aria-label="Files here that fit now">
    <h3 role="status">{!files.length ? "No files here now to try it on" : fits.length ? `${plural(fits.length, "file")} of the ${files.length.toLocaleString("en-US")} here ${fits.length === 1 ? "fits" : "fit"}` : `None of the ${plural(files.length, "file")} here fits`}</h3>
    {fits.length > 0 && <FitList fits={fits} folder={folder} names={names} />}
    <p class="rules-hint">What is here stays where it is. The rule is for files that come in from now on.</p>
  </section>;
}
