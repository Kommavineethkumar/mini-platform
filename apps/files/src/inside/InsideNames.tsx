// Names from what is inside (Labs): the rename sheet's list for it. Each file with its old name, the name found for it, which
// can be changed right there, and where that name came from.
import { useEffect, useId, useState } from "preact/hooks";
import { Button, Checkbox, EmptyPanel, Icon, ProgressLine, Waiting } from "@mini/kit";
import { fileIcon } from "../core";
import type { NamePlan } from "../pick/names";
import type { Found } from "./inside";
import { STOPPED } from "./read";
import type { Suggestion } from "./style";
import type { Inside } from "./useInside";
import "./inside.css";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function Thumb({ thumb }: { thumb: NonNullable<Found["thumb"]> }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const made = URL.createObjectURL(new Blob([new Uint8Array(thumb.bytes)], { type: "image/jpeg" }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [thumb]);
  const [bad, setBad] = useState(false);
  return <span class="inside-pic">{url && !bad ? <img src={url} alt="" data-turn={thumb.turn || undefined} onError={() => setBad(true)} /> : <Icon name="image" size={14} />}</span>;
}

export function InsideNames({ inside, plans }: { inside: Inside; plans: readonly NamePlan[] }) {
  const { reading, offered, staying, linked, like, beyond } = inside, id = useId();
  if (reading) return <Waiting class="inside-wait" role="status">
    <div><span>{`Reading ${Math.min(reading.done + 1, reading.total)} of ${plural(reading.total, "file", "files")}…`}</span><Button size="sm" onClick={inside.stop}>Stop</Button></div>
    <ProgressLine value={reading.done / reading.total} label="Reading the files" color="var(--ink2)" />
  </Waiting>;
  const planOf = new Map(plans.map((plan) => [plan.path, plan])), kept = offered.filter((row) => !inside.out(row.path)), paths = offered.map((row) => row.path), wrong = plans.filter((plan) => plan.problem).length;
  const next = (el: HTMLInputElement) => {
    const all = [...(el.closest("ul")?.querySelectorAll<HTMLInputElement>("input.inp") ?? [])];
    all[all.indexOf(el) + 1]?.focus();
  };
  const row = (one: Suggestion, at: number) => {
    const whyId = `${id}-${at}`;
    const plan = planOf.get(one.path), out = inside.out(one.path), page = linked.get(one.path), problem = !out ? plan?.problem : undefined;
    return <li key={one.path} class={out ? "left" : undefined}>
      <Checkbox checked={!out} onChange={(take) => inside.leave([one.path], !take)} label={<span class="sr-only">Rename {one.name}</span>} />
      {one.thumb ? <Thumb thumb={one.thumb} /> : <span class="inside-pic"><Icon name={fileIcon({ kind: "file", name: one.name })} size={14} /></span>}
      <span class="inside-old" title={one.name}>{one.name}</span>
      <Icon name="right" size={12} />
      <span class="inside-new">
        <input class="inp" aria-label={`New name for ${one.name}`} aria-invalid={!!problem} aria-describedby={problem || (page && !out) ? whyId : undefined} value={inside.text(one)} spellcheck={false}
          onInput={(e) => { inside.type(one.path, e.currentTarget.value); if (out) inside.leave([one.path], false); }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); next(e.currentTarget); } }} />
        {one.ending && <span class="inside-ending">{one.ending}</span>}
      </span>
      <span class="inside-why">
        {problem || (page && !out) ? <span id={whyId} class="inside-wrong"><Icon name="warn" size={12} /> {problem || `“${page}” links to it by its old name.`}</span>
          : <span>{page ? `“${page}” links to it by its old name, so it is left out.` : inside.changed(one.path) ? "Your own words" : one.why}</span>}
        {inside.changed(one.path) && <button type="button" class="inside-back" aria-label={`Put back the suggestion for ${one.name}`} onClick={() => inside.type(one.path, undefined)}>Put back</button>}
      </span>
    </li>;
  };
  return <section class="inside-names" aria-label="New names">
    {like && offered.length > 0 && <p class="inside-like">Written like the other names here, such as “{like}”.</p>}
    {offered.length > 0 ? <>
      <div class="inside-all">{offered.length > 1 && <Checkbox checked={kept.length === offered.length} onChange={() => inside.leave(paths, kept.length === offered.length)} label={kept.length === offered.length ? `All ${offered.length} files` : `${kept.length} of ${offered.length} files`} />}
        <span role="status">{wrong > 0 && <span class="inside-wrong"><Icon name="warn" size={12} /> {plural(wrong, "name needs", "names need")} another look</span>}</span></div>
      <ul>{offered.map(row)}</ul>
    </> : staying.some((one) => one.why === STOPPED) ? <EmptyPanel size="compact" icon="file" title="Stopped" body="Nothing was found before you stopped. Close this and ask again to read the rest." />
      : <EmptyPanel size="compact" icon="file" title="No better names found" body={staying.length === 1 ? "The file does not say clearly what it is." : "These files do not say clearly what they are."} />}
    {staying.length > 0 && <details class="inside-stay" open={!offered.length}>
      <summary>{plural(staying.length, "file keeps its name", "files keep their names")}</summary>
      <ul>{staying.map((one) => <li key={one.path}><span>{one.name}</span><span class="muted">{one.why}</span></li>)}</ul>
    </details>}
    {beyond > 0 && <p class="inside-like">{plural(beyond, "more file was", "more files were")} not read. Rename these, then ask again for the rest.</p>}
  </section>;
}
