// A record of an app the team made, under the words of its card (cardRecord.ts): what it is and its dates, how far it is, and the way into its
// own app. Each person sees what that app shows them; whoever may change the record there can change its status right here.
import type { VNode } from "preact";
import { useContext, useState } from "preact/hooks";
import { Button, Icon, MenuItem, Pill, Popover } from "@mini/kit";
import { mini } from "@mini/sdk";
import { lookedWhy, recordLine, type RecordCard, type RecordChoice } from "@mini/types/recordCard";
import { CardWords } from "./CardWords";
import { wordsUntouched, type CardRecord } from "./cardRecord";
import { Records, useCardText, useRecord } from "./useCardRecords";
import "./recordBlock.css";

function open(r: CardRecord, app: string): void {
  try { if (mini.shared.openItem({ app: r.app, key: r.key })) return; } catch { /* said below */ }
  void mini.ui.toastError(`${app} could not be opened. Try again.`);
}

/** The words of a card, with the record's name where nobody wrote others. `plain`: no links to press. */
export function RecordWords({ card, plain }: { card: { text: string; record?: unknown }; plain?: boolean }): VNode | string {
  const text = useCardText(card);
  return plain ? text : <CardWords text={text} />;
}

/** `look`: only shown, with nothing to press, for the cards of a lane or a stack in the show. */
export function RecordBlock({ card, look }: { card: { text: string; record?: unknown }; look?: boolean }) {
  const r = useRecord(card), watch = useContext(Records);
  if (!r) return null;
  const { record, now, said, read } = r, app = read?.appName ?? record.name, here = now?.is === "here" ? now.record : null, status = here?.status;
  const why = now ? lookedWhy(now, app) : "", title = read && !wordsUntouched(card.text, record) ? read.title : "", named = read?.title ?? `the record in ${app}`;
  const opens = !look && now?.is !== "noApp" && now?.is !== "gone" && now?.is !== "closed";
  return (
    // biome-ignore lint/a11y/useSemanticElements: a part of its card, not a set of form fields
    <div role="group" class={`card-record${now?.is === "gone" ? " gone" : ""}`} aria-label={here ? `${here.kind}: ${named}` : `Record in ${app}`} aria-busy={now === undefined && watch !== null}>
      <Icon name="grid" size={14} />
      <div class="card-record-words">
        {title && <span class="card-record-title" dir="auto">{title}</span>}
        <span class="card-record-under">{why || (here ? `${recordLine(here, Date.now())} · ${app}` : app)}</span>
      </div>
      {(status || opens) && (
        <div class="card-record-acts">
          {here && status && (status.choices.length && !look
            ? <StatusMenu record={here} status={status} change={(to) => watch?.change(here, to)} />
            : status.label && <Pill kind={status.done ? "ok" : "neutral"}>{status.label}</Pill>)}
          {opens && (
            <button type="button" class="card-record-open" aria-label={`Open ${named} in ${app}`} title={`Open in ${app}`} aria-keyshortcuts="O" onClick={() => open(record, app)}>
              Open<Icon name="popout" size={12} />
            </button>
          )}
        </div>
      )}
      {!look && <span class={said ? `card-record-said${said.bad ? " bad" : ""}` : "sr-only"} role="status">{said?.text}</span>}
      {!look && said?.undo && <Button size="sm" kind="ghost" label={`Undo: ${said.text}`} onClick={said.undo}>Undo</Button>}
    </div>
  );
}

const MENU = 220;
function StatusMenu({ record, status, change }: { record: RecordCard; status: NonNullable<RecordCard["status"]>; change: (to: RecordChoice) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null), label = status.label || "Set status";
  const toggle = (e: MouseEvent) => {
    if (at) { setAt(null); return; }
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setAt({ x: Math.max(8, r.right - MENU), y: r.bottom + 4 });
  };
  return (
    <>
      <button type="button" class={`btn sm card-record-status${status.done ? " done" : ""}`} aria-label={`${label}: change the status of ${record.title}`} aria-haspopup="menu" aria-expanded={at !== null} onClick={toggle}>
        <span>{label}</span><Icon name="down" size={12} />
      </button>
      {at && <Popover x={at.x} y={at.y} width={MENU} label="Change its status" onClose={() => setAt(null)}>
        {status.choices.map((c) => <MenuItem key={c.label} check={c.value === status.value} onClick={() => { setAt(null); change(c); }}>{c.label}</MenuItem>)}
      </Popover>}
    </>
  );
}
