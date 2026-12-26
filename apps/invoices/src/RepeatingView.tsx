// The place "Repeating": every invoice that repeats, for whom, how often and when next. And the one line above the list of
// invoices that says what repeating invoices left to do.
import { Banner, Button, EmptyPanel, KindTile, ListRow, Skeleton, useKeepFocus, useListMotion } from "@mini/kit";
import { repeatGlyph } from "@mini/kit/src/parts/homeGlyphs";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { minorOf } from "./answers";
import { dayOf, shortDay } from "./days";
import { moveRows } from "./InvoiceList";
import type { RepeatState } from "./repeat";
import type { MakeOut, RepeatDid, RepeatOut } from "./repeatActions";
import { RepeatForm } from "./RepeatForm";
import { RepeatPage } from "./RepeatPage";
import { type Desk, w } from "./shared";
import type { RepeatsOut } from "./useRepeats";
import type { Did, SetupOut } from "./worker";

export type RepeatWhere = { at: "list" } | { at: "one"; id: string } | { at: "form"; of?: RepeatOut };
/** Says what was done, with its way back where there is one. */
export const sayDone = (desk: Desk, d: RepeatDid | MakeOut | Did, also?: { label: string; run: () => void }): void => { if (d.undo) desk.did({ message: d.message, ...(d.detail ? { detail: d.detail } : {}), undo: d.undo }, also); else desk.say(d.message, also); };

/** Everything of the place: the list, one that repeats, and the form. */
export function Repeating({ got, error, setup, desk, where, onWhere, places, onInvoice }: { got: RepeatsOut | null; error: string; setup: SetupOut; desk: Desk; where: RepeatWhere; onWhere: (to: RepeatWhere) => void; /** The tabs above the list. */ places: ComponentChildren; onInvoice: (id: string) => void }) {
  /** One that was just saved, until it is in the list. */
  const [fresh, setFresh] = useState<RepeatOut | null>(null), back = useRef<string | null>(null), box = useRef<HTMLDivElement>(null);
  useEffect(() => { setFresh(null); }, [got]);
  const one = where.at === "one" ? (fresh?.id === where.id ? fresh : got?.repeats.find((r) => r.id === where.id)) : undefined, gone = where.at === "one" && !!got && !one;
  useEffect(() => { if (gone) onWhere({ at: "list" }); }, [gone]);
  // Back in the list the keyboard is on the row that was open.
  useEffect(() => {
    if (where.at !== "list" || back.current === null) return;
    const id = back.current;
    back.current = null;
    ((id && box.current?.querySelector<HTMLElement>(`li[data-id="${CSS.escape(id)}"] button`)) || box.current?.querySelector<HTMLElement>(".btn.primary"))?.focus();
  }, [where]);
  const toList = (id = ""): void => { back.current = id; onWhere({ at: "list" }); };
  const attempt = (work: () => Promise<RepeatDid | MakeOut | Did>, after?: () => void): void => { void work().then(async (d) => { sayDone(desk, d); after?.(); await desk.reload(); }).catch(desk.fail); };

  if (where.at === "form") {
    const { of } = where;
    return <RepeatForm key={of?.id ?? "new"} setup={setup} of={of} onClose={() => (of ? onWhere({ at: "one", id: of.id }) : toList())} onSaved={(r) => { sayDone(desk, r); setFresh(r.repeat); onWhere({ at: "one", id: r.repeat.id }); void desk.reload(); }} />;
  }
  if (one) return <RepeatPage key={one.id} r={one} attempt={attempt} onBack={() => toList(one.id)} onEdit={() => onWhere({ at: "form", of: one })} onInvoice={onInvoice} />;
  return (
    <div ref={box} class="column">
      {places}
      {got ? <RepeatingList got={got} onOpen={(id) => onWhere({ at: "one", id })} onNew={() => onWhere({ at: "form" })} />
        : error ? <EmptyPanel kind="error" title="Your repeating invoices could not be read" body={error} action={{ label: "Try again", onClick: () => void desk.reload() }} /> : <><Skeleton height={34} /><Skeleton height={48} /></>}
    </div>
  );
}

const datesWord = (n: number): string => `${n} date${n === 1 ? "" : "s"}`;
export const amountText = (r: Pick<RepeatOut, "total" | "currency">): string => w.say(minorOf(r.total, r.currency), r.currency);
/** "Next 1 Jan", "Paused", "9 dates went by, choose what to make" */
export function nextText(r: RepeatOut, today: string): string {
  return r.missed ? `${datesWord(r.missed)} went by` : r.state === "paused" ? "Paused" : r.next ? `Next ${r.next === today ? "today" : shortDay(r.next, today)}` : r.count ? `Ended, ${r.count} made` : "Ended";
}

function Row({ r, onOpen }: { r: RepeatOut; onOpen: (id: string) => void }) {
  const today = dayOf(new Date()), next = nextText(r, today), money = amountText(r);
  return (
    <li data-id={r.id} data-flip-key={r.id}>
      <ListRow size="lg" wrap lead={<KindTile glyph={repeatGlyph} {...(r.state === "active" ? { tone: "blue" as const } : {})} />} title={r.client} data-col="open" onClick={() => onOpen(r.id)} aria-label={`${r.client}, ${money}, ${r.when}, ${next}`}
        sub={<><span class="fact">{r.when} ·</span> <span class="fact">{r.missed ? <b>{next}</b> : next}{r.state !== "ended" && r.ends && ","}</span>{r.state !== "ended" && r.ends && <> <span class="fact">{r.ends}</span></>}</>}
        actions={<span class="money" aria-hidden="true">{money}</span>} />
    </li>
  );
}

const GROUPS: { state: RepeatState; title: string }[] = [{ state: "active", title: "Coming" }, { state: "paused", title: "Paused" }, { state: "ended", title: "Ended" }];

function RepeatingList({ got, onOpen, onNew }: { got: RepeatsOut; onOpen: (id: string) => void; onNew: () => void }) {
  const box = useRef<HTMLDivElement>(null), all = got.repeats, groups = GROUPS.map((g) => ({ ...g, rows: all.filter((r) => r.state === g.state) })).filter((g) => g.rows.length), going = all.filter((r) => r.state === "active"), next = going.find((r) => !r.missed);
  useKeepFocus(box);
  useListMotion(box, groups.flatMap((g) => [g.state, ...g.rows.map((r) => r.id)]));
  const unread = got.unread > 0 && <p class="muted plain">{`${got.unread === 1 ? "One repeating invoice" : `${got.unread} repeating invoices`} could not be read and make nothing. They are left as they are. An update of Invoices may bring them back.`}</p>;
  if (!all.length) {
    return (
      <>
        <EmptyPanel fill level={2} icon="refresh" title="Nothing repeats yet" body="For rent, a monthly fee or lessons: write it once, and a draft is made for you on each date. You check it and send it yourself." action={{ label: "New repeating invoice", icon: "plus", onClick: onNew }} />
        {unread}
      </>
    );
  }
  return (
    <>
      <header class="head">
        <div class="sum"><p class="waits mini-home-figure">{going.length ? `${going.length} ${going.length === 1 ? "invoice repeats" : "invoices repeat"}` : "Nothing repeats now"}</p>{next?.next && <p>{`Next for ${next.client}, ${next.next === got.today ? "today" : shortDay(next.next, got.today)}`}</p>}</div>
        <Button kind="primary" icon="plus" onClick={onNew}>New repeating invoice</Button>
      </header>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys only move between the buttons inside */}
      <div ref={box} class="groups" onKeyDown={moveRows}>
        {groups.map((g) => (
          <section key={g.state} aria-labelledby={`r-${g.state}`}>
            <h2 id={`r-${g.state}`} class="group mini-home-label" data-flip-key={g.state}>{g.title}</h2>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            <ul class="card mini-home-list" role="list">{g.rows.map((r) => <Row key={r.id} r={r} onOpen={onOpen} />)}</ul>
          </section>
        ))}
      </div>
      {unread}
      <p class="muted plain">Drafts are made when Invoices is open. Nothing is sent by itself.</p>
    </>
  );
}

/** One line at most: first what the person has to choose, then the drafts that wait to be checked. */
export function RepeatNews({ got, onInvoice, onRepeat }: { got: RepeatsOut; onInvoice: (id: string) => void; onRepeat: (id: string) => void }) {
  const late = got.repeats.find((r) => r.missed > 0), [first, ...others] = got.toCheck;
  if (late) return <Banner role="note" icon="clock" action={<Button size="sm" onClick={() => onRepeat(late.id)}>Choose</Button>}>{`${datesWord(late.missed)} went by for ${late.client}. Choose which drafts to make.`}</Banner>;
  if (!first) return null;
  return <Banner role="note" icon="refresh" action={<Button size="sm" onClick={() => onInvoice(first.id)}>{others.length ? "Check the first" : "Check it"}</Button>}>{others.length ? `${others.length + 1} drafts from repeating invoices are waiting to be checked.` : `A draft for ${first.client || "a client"} is waiting to be checked.`}</Banner>;
}
