// Folder rules (Labs): one rule, said as a sentence that is filled in. Under it, the files here that fit now.
import type { JSX } from "preact";
import { useMemo, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, Field, Icon, NumberField, Segmented, Select } from "@mini/kit";
import { FolderPicker } from "../FolderPicker";
import { MarkShape } from "../flags/MarkShape";
import { MARKS, nameOf as markName, type Names } from "../flags/model";
import { GROUPS, type Group } from "../look/item";
import { joinPath } from "../policy";
import { cleanWhen, newName, placeWords, problemOf, ruleWords, TOKENS, type Into, type Rule, type Then } from "./model";
import { Preview } from "./Preview";

const DO: { value: Then["do"]; label: string }[] = [{ value: "move", label: "Move it" }, { value: "copy", label: "Copy it" }, { value: "rename", label: "Rename it" }, { value: "mark", label: "Mark it" }];
const INTO: { value: Into | "none"; label: string }[] = [{ value: "none", label: "All in that folder" }, { value: "month", label: "A folder for each month" }, { value: "year", label: "A folder for each year" }, { value: "kind", label: "A folder for each kind" }];

export function RuleForm({ rule, folder, names, marks, onChange }: { rule: Rule; folder: string; names: Names; /** Marks are on in Labs. */ marks: boolean; onChange: (rule: Rule) => void }): JSX.Element {
  const { when, then } = rule, [words, setWords] = useState((when.words ?? []).join(", ")), [picking, setPicking] = useState(false), pattern = useRef<HTMLDivElement>(null), place = useRef<HTMLDivElement>(null);
  // What was chosen for one way stays while another is tried.
  const kept = useRef<Partial<Record<Then["do"], Then>>>({ [then.do]: then });
  const setWhen = (next: Partial<Rule["when"]>) => onChange({ ...rule, when: cleanWhen({ ...when, ...next }) });
  const setThen = (next: Then) => { kept.current[next.do] = next; onChange({ ...rule, then: next }); };
  const way = (to: Then["do"]) => {
    const place = "to" in then ? { to: then.to, ...(then.into ? { into: then.into } : {}) } : undefined;
    setThen(to === "move" || to === "copy" ? { do: to, ...(place ?? (kept.current[to] as { to: string } | undefined) ?? { to: joinPath(folder, "Sorted") }) } as Then : kept.current[to] ?? (to === "rename" ? { do: "rename", pattern: "{date} {name}" } : { do: "mark", mark: "green" }));
  };
  const toggle = (kind: Group) => { const all = when.kinds ?? []; setWhen({ kinds: all.includes(kind) ? all.filter((k) => k !== kind) : [...all, kind] }); };
  const problem = problemOf(rule), sample = { name: "Scan 12.pdf", size: 1, mtime: Date.now() };
  const shown = useMemo(() => problem ? undefined : rule, [rule, problem]);
  return <>
    <section class="rules-part" aria-label="Which files">
      <h3>When a new file is</h3>
      <ChipGroup label="Kinds of file">
        <Chip pressed={!when.kinds} onClick={() => setWhen({ kinds: undefined })}>Any kind</Chip>
        {(Object.keys(GROUPS) as Group[]).map((kind) => <Chip key={kind} pressed={!!when.kinds?.includes(kind)} onClick={() => toggle(kind)}>{GROUPS[kind].many}</Chip>)}
      </ChipGroup>
      <Field label="With one of these words in its name" value={words} placeholder="Any name" hint="Put a comma between words. An ending works too, like .pdf" onInput={(text) => { setWords(text); setWhen({ words: text.split(",") }); }} />
      <div class="rules-two">
        <NumberField label="Larger than" value={when.mb ?? null} min={0} placeholder="Any size" unit="MB" onInput={(n) => setWhen({ mb: n ?? undefined })} />
        <NumberField label="Not changed for" value={when.days ?? null} min={0} placeholder="Any age" unit="days" onInput={(n) => setWhen({ days: n ?? undefined })} />
      </div>
    </section>
    <section class="rules-part" aria-label="What happens">
      <h3>Then</h3>
      <Segmented kind="choice" label="What happens" items={marks || then.do === "mark" ? DO : DO.filter((d) => d.value !== "mark")} value={then.do} onChange={way} />
      {(then.do === "move" || then.do === "copy") && <>
        <div class="rules-place" ref={place} tabIndex={-1}><Icon name="folder" size={16} /><span><strong>{placeWords(then.to)}</strong><small title={then.to}>{then.to || "The workspace folder itself"}</small></span><Button size="sm" onClick={() => setPicking(true)}>Choose…</Button></div>
        <Select label="Inside it" value={then.into ?? "none"} options={INTO} onChange={(into) => setThen({ do: then.do, to: then.to, ...(into === "none" ? {} : { into }) })} />
      </>}
      {then.do === "rename" && <div ref={pattern} class="rules-pattern">
        <Field label="New name" value={then.pattern} error={problem || undefined} hint={problem ? undefined : `“${sample.name}” becomes “${newName(then.pattern, sample, Date.now())}”`} onInput={(text) => setThen({ do: "rename", pattern: text })} />
        <ChipGroup label="Add to the name">{TOKENS.map((t) => <Chip key={t.token} size="sm" icon="plus" onClick={() => {
          const input = pattern.current?.querySelector("input"), at = input?.selectionStart ?? then.pattern.length, end = input?.selectionEnd ?? at;
          setThen({ do: "rename", pattern: then.pattern.slice(0, at) + t.token + then.pattern.slice(end) });
          setTimeout(() => { input?.focus(); input?.setSelectionRange(at + t.token.length, at + t.token.length); }, 0);
        }}>{t.label}</Chip>)}</ChipGroup>
      </div>}
      {then.do === "mark" && <ChipGroup label="Mark">{MARKS.map((m) => <Chip key={m.id} pressed={then.mark === m.id} lead={then.mark === m.id ? undefined : <MarkShape mark={m.id} />} onClick={() => setThen({ do: "mark", mark: m.id })}>{markName(m.id, names)}</Chip>)}</ChipGroup>}
      {problem && then.do !== "rename" && <p class="rules-note warn" role="alert"><Icon name="warn" size={13} />{problem}</p>}
    </section>
    <p class="rules-sentence" aria-live="polite">{ruleWords(rule, names)}.</p>
    <Preview rule={shown} folder={folder} names={names} />
    {picking && "to" in then && <FolderPicker verb={then.do === "copy" ? "Copy" : "Move"} act="Use this folder" target="" many={{ title: then.do === "copy" ? "Where the copies go" : "Where the files go", paths: [] }} start={folder} pending={false} error=""
      onPick={(to) => { setThen({ ...then, to }); setPicking(false); setTimeout(() => place.current?.querySelector("button")?.focus(), 0); }} onClose={() => setPicking(false)} />}
  </>;
}
