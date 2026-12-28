// "Record from a team app" of the "/" menu: a field over the records that the team's own apps share, the ones changed last before a word is
// typed. The field keeps the keyboard the whole time; Enter puts the one that is lit in the note.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Dialog, Icon, Spinner } from "@mini/kit";
import type { RecordCard } from "@mini/types/recordCard";
import { refKey } from "./model";
import { sharedHere } from "./useRecordCards";
import "./teamrecords.css";

const REST_MS = 200;
export function RecordPicker({ onPick, onClose }: { onPick: (r: RecordCard) => void; onClose: () => void }) {
  const [query, setQuery] = useState(""), typed = query.trim(), [index, setIndex] = useState(0);
  const [found, setFound] = useState<{ query: string; records: RecordCard[]; missed: boolean } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      void (sharedHere()?.find({ query: typed }) ?? Promise.resolve(null)).catch(() => null).then((f) => { if (live) { setFound({ query: typed, records: f?.records ?? [], missed: !f || f.missed }); setIndex(0); } });
    }, typed ? REST_MS : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [typed]);
  const records = found?.records ?? [], settled = found?.query === typed, at = Math.min(index, records.length - 1);
  useLayoutEffect(() => { list.current?.querySelector(`#note-record-${at}`)?.scrollIntoView?.({ block: "nearest" }); }, [at, records.length]);
  // The rows shown can still be those of what was typed before.
  const pick = (i: number) => { const r = settled ? records[i] : undefined; if (r) onPick(r); };
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (records.length) setIndex((at + (e.key === "ArrowDown" ? 1 : records.length - 1)) % records.length); }
    else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) pick(at); }
  };
  const nothing = !settled || records.length ? "" : found?.missed ? "Your team's records can't be read now. Try again in a moment."
    : typed ? `Nothing matches “${typed}”. Try another word.` : "Nothing here yet. What your team keeps in the apps it made in Builder shows up here.";
  return (
    <Dialog title="Add a record from a team app" sub="It shows how it is now, to everyone here who may see it." width={480} onClose={onClose} first=".record-search" class="record-picker">
      <input class="inp record-search" type="text" role="combobox" autocomplete="off" spellcheck={false} aria-label="Search records" placeholder="Search records" aria-expanded="true" aria-controls="note-records" aria-autocomplete="list"
        aria-activedescendant={at >= 0 ? `note-record-${at}` : undefined} value={query} onInput={(e) => setQuery(e.currentTarget.value)} onKeyDown={onKey} />
      <div ref={list} id="note-records" class="record-list" role="listbox" aria-label="Records" aria-busy={!settled}>
        {records.map((r, i) => (
          // biome-ignore lint/a11y/useFocusableInteractive: the keyboard stays in the field, which names the row it is on (aria-activedescendant)
          // biome-ignore lint/a11y/useKeyWithClickEvents: the field's Enter picks the row it is on
          <div key={refKey(r)} id={`note-record-${i}`} class="record-row" role="option" aria-selected={i === at} onMouseDown={(e) => e.preventDefault()} onMouseMove={() => { if (i !== at) setIndex(i); }} onClick={() => pick(i)}>
            <Icon name="grid" size={14} /><span class="record-row-name">{r.title}</span><span class="record-row-sub">{[`${r.kind} in ${r.appName}`, r.status?.label].filter(Boolean).join(" · ")}</span>
          </div>
        ))}
      </div>
      {!settled && !records.length && <p class="record-none"><Spinner size={12} label="Looking for records" /></p>}
      <p class={nothing ? "record-none" : "sr-only"} role="status">{nothing || (settled ? `${records.length} to choose from` : "")}</p>
    </Dialog>
  );
}
