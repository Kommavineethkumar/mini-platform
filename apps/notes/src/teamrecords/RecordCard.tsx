// The card a link to a record is drawn as in Preview (model.ts): its name, which opens it in its app, what it is and its dates, and how far
// it is, which whoever may change the record can change right here. What it shows comes through a context, so a change draws the cards
// again and not the whole note.
import { createContext, type ComponentChildren } from "preact";
import { useContext, useState } from "preact/hooks";
import { Button, Icon, MenuItem, Pill, Popover } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ItemLink } from "@mini/types/itemLink";
import { lookedWhy, type RecordCard as Card, recordLine as recordWords } from "@mini/types/recordCard";
import { appOf, recordLine, recordMention, refKey, type RecordLine } from "./model";
import { sharedHere, type RecordCards } from "./useRecordCards";
import "./teamrecords.css";

export const RecordCardsContext = createContext<RecordCards | null>(null);

/** For Markdown's `part`: a line that is only a link to a record of this workspace becomes its card; any other stays as it is. */
export function drawRecord(line: string): ComponentChildren | null {
  if (!line.includes("mini://") || !sharedHere()) return null;
  let workspace: string | undefined;
  try { workspace = mini.context?.workspace; } catch { return null; /* not hosted */ }
  const r = recordLine(line, workspace);
  return r ? <RecordCard line={r} /> : null;
}

/** For Markdown's `mention`: a link to a record of this workspace among other words, by the name it has now; any other link stays as it is. */
export function drawMention(name: string, item: ItemLink | undefined): ComponentChildren | null {
  if (!item || !sharedHere()) return null;
  let workspace: string | undefined;
  try { workspace = mini.context?.workspace; } catch { return null; /* not hosted */ }
  const r = recordMention(name, item, workspace);
  return r ? <RecordMention line={r} /> : null;
}

/** The name in the sentence, which opens the record. Where it can't be read, the words as they were written. */
function RecordMention({ line }: { line: RecordLine }) {
  const now = useContext(RecordCardsContext)?.states.get(refKey(line)), record = now?.is === "here" || now?.is === "away" ? now.record : undefined, app = appOf(line, record);
  const name = record?.title ?? line.name ?? `A record in ${app}`, why = now ? lookedWhy(now, app) : "", state = record?.status?.label;
  const words = <><Icon name="grid" size={12} /><span>{name}</span></>, about = why || [app, state].filter(Boolean).join(" · ");
  if (now?.is === "noApp") return <span class="record-mention still" title={about}>{words}</span>;
  return <button type="button" class={`record-mention${now?.is === "gone" ? " gone" : ""}`} title={about} aria-label={`Open ${name} in ${app}${why ? `. ${why}` : ""}`} onClick={() => open(line, app)}>{words}</button>;
}

function open(r: RecordLine, app: string): void {
  try { if (mini.shared.openItem({ app: r.app, key: r.key })) return; } catch { /* said below */ }
  void mini.ui.toastError(`${app} could not be opened. Try again.`);
}

function RecordCard({ line }: { line: RecordLine }) {
  const cards = useContext(RecordCardsContext), now = cards?.states.get(refKey(line)), said = cards?.said.get(refKey(line));
  const record = now?.is === "here" || now?.is === "away" ? now.record : undefined, app = appOf(line, record), title = record?.title ?? line.name ?? `A record in ${app}`;
  const why = now ? lookedWhy(now, app) : "", here = now?.is === "here" && record ? record : null, status = here?.status;
  const under = why || (here ? `${recordWords(here, Date.now())} · ${app}` : app);
  return (
    <section class={`record-card${now?.is === "gone" ? " gone" : ""}`} aria-label={`${here?.kind ?? "Record"}: ${title}`} data-not-note>
      <Icon name="grid" size={16} />
      <div class="record-words">
        {now?.is === "noApp" ? <span class="record-name">{title}</span>
          : <button type="button" class="record-name" title={`Open in ${app}`} aria-label={`Open ${title} in ${app}`} onClick={() => open(line, app)}>{title}</button>}
        <span class="record-under">{under}</span>
        <span class={said ? `record-said${said.bad ? " bad" : ""}` : "sr-only"} role="status">{said?.text}</span>
      </div>
      {said?.undo && <Button size="sm" kind="ghost" label={`Undo: ${said.text}`} onClick={said.undo}>Undo</Button>}
      {here && status && (status.choices.length ? <StatusMenu record={here} status={status} change={cards?.change} /> : status.label && <Pill kind={status.done ? "ok" : "neutral"}>{status.label}</Pill>)}
    </section>
  );
}

const MENU = 220;
function StatusMenu({ record, status, change }: { record: Card; status: NonNullable<Card["status"]>; change: RecordCards["change"] | undefined }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null), label = status.label || "Set status";
  const toggle = (e: MouseEvent) => {
    if (at) { setAt(null); return; }
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setAt({ x: Math.max(8, r.right - MENU), y: r.bottom + 4 });
  };
  return (
    <>
      <button type="button" class={`btn sm record-status${status.done ? " done" : ""}`} aria-label={`${label}: change the status of ${record.title}`} aria-haspopup="menu" aria-expanded={at !== null} onClick={toggle}>
        <span>{label}</span><Icon name="down" size={12} />
      </button>
      {at && <Popover x={at.x} y={at.y} width={MENU} label="Change its status" onClose={() => setAt(null)}>
        {status.choices.map((c) => <MenuItem key={c.label} check={c.value === status.value} onClick={() => { setAt(null); change?.(record, c); }}>{c.label}</MenuItem>)}
      </Popover>}
    </>
  );
}
