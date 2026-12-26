// Collections (Labs): a new collection, or how one looks and what fills it. The cover beside the form shows it as it will be, and the count
// says what fits while it is chosen.
import { useMemo, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, Dialog, Field, Icon, Segmented, Select, Spinner, TextArea } from "@mini/kit";
import type { Clock } from "../finder/dates";
import { KINDS, kindOf, SIZES, whenOf, type FileFact, type Kind, type WhenPick } from "../finder/model";
import { MARKS, nameOf, type Mark, type MarkId, type Names } from "../flags/model";
import { Cover, coverOf, type Shown } from "./Cover";
import { cleanName, COLOURS, countWords, ICONS, leaf, MAX_NAME, MAX_WORDS, plural, type Adding, type Collection, type Look } from "./model";
import { NO_RULES, nothingChosen, rulesWords, type Rules } from "./rules";

export interface EditProps {
  /** Left out for a new one. */
  c?: Collection;
  /** What a new one begins with. */
  items: readonly Adding[];
  start: Look;
  files?: readonly FileFact[];
  looking: boolean;
  fits: (rules: Rules) => FileFact[];
  folders: readonly string[];
  marks?: { marks: ReadonlyMap<string, Mark>; names: Names };
  clock: Clock;
  face: readonly Shown[];
  nameTaken: (name: string) => boolean;
  onSave: (look: Look) => Promise<boolean>;
  onClose: () => void;
}
type When = "" | WhenPick["t"];
const FOLDERS = 400;
const folderWords = (path: string) => { const up = path.slice(0, Math.max(0, path.lastIndexOf("/"))); return up ? `${leaf(path)} (${up})` : path; };

export function EditSheet({ c, items, start, files, looking, fits, folders, marks, clock, face, nameTaken, onSave, onClose }: EditProps) {
  const [look, setLook] = useState<Look>(() => c ? { name: c.name, words: c.words ?? "", colour: c.colour, icon: c.icon, ...(c.rules ? { rules: c.rules } : {}) } : { ...start }), [missing, setMissing] = useState(false), [busy, setBusy] = useState(false);
  const [rules, setRules] = useState<Rules>(look.rules ?? NO_RULES), [itself, setItself] = useState(!!look.rules), box = useRef<HTMLDivElement>(null);
  const put = (part: Partial<Look>) => setLook((l) => ({ ...l, ...part })), rule = (part: Partial<Rules>) => setRules((r) => { const next = { ...r, ...part }; for (const key of ["when", "size", "mark"] as const) if (next[key] === undefined) delete next[key]; return next; });
  const found = useMemo(() => itself ? fits(rules) : [], [itself, rules, files, marks]), counts = useMemo(() => { const n = new Map<Kind, number>(); for (const f of files ?? []) { const k = kindOf(f.name); n.set(k, (n.get(k) ?? 0) + 1); } return n; }, [files]);
  const newest = useMemo(() => [...found].sort((a, b) => b.mtime - a.mtime), [found]);
  const mine = c ? c.items.filter((i) => !i.auto) : [];
  const shown = itself ? [...[...items, ...mine].map((i) => ({ path: i.path, kind: i.kind, size: i.size ?? 0 })), ...coverOf(newest.map((f) => ({ ...f, kind: "file" })))] : c?.rules ? coverOf(fits(c.rules).map((f) => ({ ...f, kind: "file" }))) : face;
  const name = cleanName(look.name), empty = nothingChosen(rules), when: When = rules.when?.t ?? "";
  const places = useMemo(() => { const all = [...folders].sort((a, b) => a.localeCompare(b)).slice(0, FOLDERS); return rules.root && !all.includes(rules.root) ? [rules.root, ...all] : all; }, [folders, rules.root]);
  const save = async () => {
    if (busy) return;
    if (!name || (itself && empty)) { setMissing(true); box.current?.querySelector<HTMLElement>(name ? ".coll-rules button" : ".coll-fields input")?.focus(); return; }
    setBusy(true);
    const { rules: _was, ...plain } = look;
    if (!await onSave({ ...plain, name, ...(itself ? { rules } : {}) })) setBusy(false);
  };
  return <Dialog title={c ? "Edit collection" : "New collection"} width={720} class="coll-edit" onClose={onClose} typed={[look, itself, rules]} first=".coll-fields input"
    footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} onClick={() => void save()}>{c ? "Save" : items.length ? `Make it with ${items.length === 1 ? "this" : `these ${items.length.toLocaleString("en-US")}`}` : "Make collection"}</Button></>}>
    <div class="coll-form" ref={box}>
      <div class="coll-looks"><div class="coll-stage" data-colour={look.colour}><Cover colour={look.colour} icon={look.icon} shown={shown} art={!shown.length} /></div>
        <strong><bdi>{name || "Name it"}</bdi></strong><span>{itself ? empty ? "Fills itself" : plural(found.length + items.length + mine.length, "item") : items.length ? countWords(items) : c ? count(c.items) : "Empty for now"}</span>
        <fieldset class="coll-swatches"><legend class="lbl">Colour</legend>{COLOURS.map((x) => <label key={x.id} title={x.name} data-colour={x.id}><input type="radio" name="coll-colour" checked={look.colour === x.id} onChange={() => put({ colour: x.id })} /><span class="sr-only">{x.name}</span><i>{look.colour === x.id && <Icon name="check" size={12} />}</i></label>)}</fieldset>
        <fieldset class="coll-icons" data-colour={look.colour}><legend class="lbl">Icon</legend>{ICONS.map((x) => <label key={x.id} title={x.name}><input type="radio" name="coll-icon" checked={look.icon === x.id} onChange={() => put({ icon: x.id })} /><span class="sr-only">{x.name}</span><i><Icon name={x.id} size={16} /></i></label>)}</fieldset></div>
      <form class="coll-fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="Name" value={look.name} placeholder="Trip to Lisbon" onInput={(v) => put({ name: [...v].slice(0, MAX_NAME).join("") })} error={missing && !name ? "Give it a name." : undefined} hint={name && nameTaken(name) ? "Another collection has this name too." : undefined} />
        <TextArea label="A few words (optional)" rows={2} value={look.words} maxLength={MAX_WORDS} placeholder="What it is for" onInput={(v) => put({ words: v })} />
        <div class="coll-how"><span class="lbl" id="coll-how">What goes in</span><Segmented label="What goes in" kind="choice" value={itself ? "itself" : "hand"} onChange={(v) => { setItself(v === "itself"); setMissing(false); }} items={[{ value: "hand", label: "I add the files" }, { value: "itself", label: "It fills itself" }]} /></div>
        {!itself && c?.rules && <p class="coll-quiet">{files ? `The ${plural(fits(c.rules).length, "file")} in it now will stay.` : "The files in it now will stay."} New ones will no longer come by themselves.</p>}
        {itself && <div class="coll-rules">
          <Field label="Words in the name or folder" value={rules.text} placeholder="invoice" icon="search" onInput={(text) => rule({ text })} />
          <div><span class="lbl">Kind</span><ChipGroup label="Kind">{KINDS.filter((k) => !files || counts.get(k.id) || rules.kinds.includes(k.id)).map((k) => { const on = rules.kinds.includes(k.id);
            return <Chip key={k.id} icon={k.icon} pressed={on} onClick={() => rule({ kinds: on ? rules.kinds.filter((x) => x !== k.id) : [...rules.kinds, k.id] })}>{k.label}</Chip>; })}
            {rules.kinds.filter((k) => k.startsWith(".")).map((k) => <Chip key={k} pressed onClick={() => rule({ kinds: rules.kinds.filter((x) => x !== k) })}>{k}</Chip>)}</ChipGroup></div>
          <div class="coll-two">
            <Select<When> label="Changed" value={when} onChange={(t) => rule({ when: !t ? undefined : t === "before" ? { t, date: dayIn(0) } : t === "between" ? { t, from: dayIn(-30), to: dayIn(0) } : { t } })}
              options={[{ value: "", label: "Any time" }, ...(["today", "week", "month", "year"] as const).map((t) => ({ value: t, label: whenOf({ t }, clock)?.label ?? t })), { value: "before", label: "Before a day…" }, { value: "between", label: "Between two days…" }]} />
            <Select label="Size" value={rules.size ?? ""} onChange={(v) => rule({ size: v || undefined })} options={[{ value: "", label: "Any size" }, ...SIZES.map((s) => ({ value: s.id, label: s.size.label }))]} />
            {rules.when?.t === "before" && <Field label="Before" type="date" value={rules.when.date} onInput={(date) => { if (date) rule({ when: { t: "before", date } }); }} />}
            {rules.when?.t === "between" && <><Field label="From" type="date" value={rules.when.from} onInput={(from) => { if (from && rules.when?.t === "between") rule({ when: { ...rules.when, from } }); }} /><Field label="To" type="date" value={rules.when.to} onInput={(to) => { if (to && rules.when?.t === "between") rule({ when: { ...rules.when, to } }); }} /></>}
            <Select label="Folder" value={rules.root} onChange={(root) => rule({ root })} options={[{ value: "", label: "Everywhere" }, ...places.map((p) => ({ value: p, label: folderWords(p) }))]} />
            {(marks || rules.mark) && <Select<"" | "any" | MarkId> label="Mark" value={rules.mark ?? ""} onChange={(m) => rule({ mark: m || undefined })} options={[{ value: "", label: "With or without" }, { value: "any", label: "Any mark" }, ...MARKS.map((m) => ({ value: m.id, label: nameOf(m.id, marks?.names ?? {}) }))]} />}
          </div>
          <div class="coll-fits" role="status">{!files ? <span class="coll-busy">{looking ? <><Spinner size={12} label="" /> Looking through your files…</> : "Files could not look through this workspace."}</span>
            : empty ? <span class={missing ? "coll-ask" : ""}>Choose at least one thing, and what fits shows here.</span>
            : <><strong>{found.length ? `${plural(found.length, "file")} fit${found.length === 1 ? "s" : ""}` : "Nothing fits yet"}</strong><span class="coll-fits-what">{rulesWords(rules, clock, marks?.names)}</span>
              {newest.length > 0 && <ul>{newest.slice(0, 4).map((f) => <li key={f.path}><bdi title={f.path}>{f.name}</bdi></li>)}{newest.length > 4 && <li class="coll-more">and {(newest.length - 4).toLocaleString("en-US")} more</li>}</ul>}</>}</div>
        </div>}
        <button type="submit" hidden tabIndex={-1} aria-hidden="true" />
      </form>
    </div>
  </Dialog>;
}
const count = (all: Collection["items"]) => countWords(all.filter((i) => !i.auto));
/** A day as a date field has it, `days` from today. */
function dayIn(days: number): string {
  const d = new Date(); d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
