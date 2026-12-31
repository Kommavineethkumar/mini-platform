// "Recently deleted" (deleted.ts): what this person deleted in the last 30 days, with when it was, to put back or to remove for good.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, EmptyPanel, Icon, IconButton, useListMotion } from "@mini/kit";
import { iconFor, kindSaid } from "./about";
import { DELETED_DAYS, agoSaid, daysLeft, type Deleted } from "./deleted";
import { rangeLabel, repeatSaid, type ScheduleEvent } from "./model";
import { everySaid } from "./onDays";
import { onOfDays } from "./weekdays";
import { isWholeDays, wholeSaid } from "./wholeDays";

export interface DeletedItem { d: Deleted; own: boolean }
export interface DeletedDialogProps {
  items: DeletedItem[];
  now: number;
  hour12: boolean;
  /** "Everyone in Acme" for a shared event, where there is anybody else. */
  audience: string | null;
  /** Why it cannot be put back now, or null. */
  cannot: (own: boolean) => string | null;
  /** Answers the words for it. Throws a sentence for the person. */
  onBack: (it: DeletedItem) => Promise<string>;
  onForget: (items: DeletedItem[]) => Promise<void>;
  onClose: () => void;
}

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
const yearFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
function whenSaid(d: Deleted, now: number, hour12: boolean): string {
  const v = d.rows.map((r) => r.value).sort((a, b) => a.start - b.start)[0] as ScheduleEvent, day = (new Date(v.start).getFullYear() === new Date(now).getFullYear() ? dayFmt : yearFmt).format(v.start);
  const repeats = d.what === "day" ? "one date of a repeating event" : d.rows.length > 1 && v.repeat === "weekly" ? everySaid(onOfDays(d.rows), v.every ?? 1) : repeatSaid(d.rows.find((r) => repeatSaid(r.value) !== null)?.value ?? v);
  return [day, isWholeDays(v) ? wholeSaid(v) : rangeLabel(v.start, v.end, hour12), repeats && (d.what === "later" ? `${repeats}, from this date on` : repeats)].filter(Boolean).join(" · ");
}
const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function DeletedDialog({ items, now, hour12, audience, cannot, onBack, onForget, onClose }: DeletedDialogProps) {
  const [asking, setAsking] = useState<string | "all" | null>(null), [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; wrong?: true } | null>(null);
  const list = useRef<HTMLUListElement>(null), focusTo = useRef<string | null>(null);
  useListMotion(list, items.map((i) => i.d.key), { layout: asking ?? "" });
  // The question takes the keyboard, on the answer that loses nothing; after a row is gone, the next one has it.
  useLayoutEffect(() => {
    const to = focusTo.current;
    if (to === null || busy) return;
    focusTo.current = null;
    (document.querySelector<HTMLElement>(to) ?? document.querySelector<HTMLElement>(".del-window .df button:last-of-type"))?.focus({ preventScroll: true });
  });
  const rowOf = (key: string) => `.del-window [data-flip-key="${CSS.escape(key)}"]`;
  const act = async (gone: DeletedItem[], run: () => Promise<string>) => {
    if (busy) return;
    const at = items.findIndex((i) => i.d.key === gone[0]?.d.key), next = gone.length === 1 ? items[at + 1] ?? items[at - 1] : undefined;
    setBusy(true); setSaid(null);
    try { setSaid({ text: await run() }); setAsking(null); focusTo.current = next ? `${rowOf(next.d.key)} button` : ""; }
    catch (e) { setSaid({ text: explain(e), wrong: true }); }
    finally { setBusy(false); }
  };
  const ask = (what: string) => { setAsking(what); setSaid(null); focusTo.current = ".del-window [data-keep]"; };
  const keep = () => { focusTo.current = asking === "all" ? ".del-window [data-all]" : asking ? `${rowOf(asking)} .mini-ib` : ""; setAsking(null); };
  const forget = (gone: DeletedItem[]) => act(gone, async () => { await onForget(gone); return gone.length === 1 ? `Removed “${gone[0]?.d.rows[0]?.value.title}” for good.` : "Removed them all for good."; });

  return (
    <Dialog class="del-window" title="Recently deleted" sub={`What you deleted stays here for ${DELETED_DAYS} days, on this device`} width={560} onClose={() => (asking ? keep() : onClose())}
      footer={asking === "all" ? <>
        <span class="tpl-said">Remove all {items.length} for good?</span>
        <button type="button" class="btn" data-keep onClick={keep} disabled={busy}>Keep them</button>
        <Button kind="danger" disabled={busy} onClick={() => void forget(items)}>Remove all</Button>
      </> : <>
        <span class={`tpl-said${said?.wrong ? " wrong" : ""}`} role="status">{said && <span>{said.text}</span>}</span>
        {items.length > 1 && <button type="button" class="btn ghost" data-all disabled={busy} onClick={() => ask("all")}>Remove all…</button>}
        <Button onClick={onClose}>Close</Button>
      </>}>
      {items.length === 0 ? <EmptyPanel icon="trash" title="Nothing was deleted lately" body={`An event you delete stays here for ${DELETED_DAYS} days.`} /> : (
        <ul class="del-list" ref={list} aria-label="Deleted events">
          {items.map((it) => {
            const { d, own } = it, v = d.rows[0]?.value as ScheduleEvent, why = cannot(own), left = daysLeft(d, now);
            return (
              <li key={d.key} data-flip-key={d.key} data-kind={v.kind} class="del-row">
                <span class="del-kind" title={kindSaid(v)}><Icon name={iconFor(v)} size={15} /></span>
                <span class="del-words">
                  <span class="tpl-name">{v.title}</span>
                  <span class="tpl-sub">{whenSaid(d, now, hour12)}</span>
                  <span class="del-ago">Deleted {agoSaid(d.at, now)} · {left === 1 ? "1 day" : `${left} days`} left{own ? " · Only me" : audience ? ` · ${audience} sees it again if you put it back` : ""}</span>
                  {why && <span class="del-ago">{why}</span>}
                </span>
                {asking === d.key ? <span class="del-ask"><span>Remove for good?</span>
                  <button type="button" class="btn sm" data-keep onClick={keep} disabled={busy}>Keep it</button>
                  <Button size="sm" kind="danger" disabled={busy} label={`Remove ${v.title} for good`} onClick={() => void forget([it])}>Remove</Button>
                </span> : <span class="tpl-acts">
                  <Button size="sm" icon="undo" disabled={busy || !!why} label={`Put back ${v.title}, ${whenSaid(d, now, hour12)}`} onClick={() => void act([it], () => onBack(it))}>Put back</Button>
                  <IconButton icon="trash" label={`Remove ${v.title} for good…`} disabled={busy} onClick={() => ask(d.key)} />
                </span>}
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
