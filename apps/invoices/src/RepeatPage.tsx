// One repeating invoice: when it comes next, what each one says, and the invoices it made.
import { Banner, Button, IconButton, ListRow, MenuItem, MenuSep, Popover, useKeepFocus } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { minorOf } from "./answers";
import { dayOf, longDay, shortDay } from "./days";
import { filled } from "./repeat";
import type { MakeOut, RepeatDid, RepeatOut, Step } from "./repeatActions";
import { amountText, nextText } from "./RepeatingView";
import { api, w } from "./shared";
import type { Did } from "./worker";
import { STATE_NAME } from "./words";

const SHOWN = 6;
type Work = () => Promise<RepeatDid | MakeOut | Did>;

export function RepeatPage({ r, attempt, onBack, onEdit, onInvoice }: { r: RepeatOut; /** Runs a change and says what was done. */ attempt: (work: Work, after?: () => void) => void; onBack: () => void; onEdit: () => void; onInvoice: (id: string) => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null), [all, setAll] = useState(false), box = useRef<HTMLDivElement>(null), title = useRef<HTMLHeadingElement>(null);
  useKeepFocus(box);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, [r.id]);
  const today = dayOf(new Date()), { id } = r, full = (n: number): string => w.full(minorOf(n, r.currency), r.currency);
  const step = (what: Step) => (): void => { setMenu(null); attempt(() => api.call("invoices.repeat.step.v1", { id, do: what })); };
  const missed = (what: "all" | "latest" | "none") => (): void => attempt(() => api.call("invoices.repeat.make.v1", { id, missed: what }));
  const next = <Button kind={r.missed ? "" : "primary"} icon="plus" onClick={() => attempt(() => api.call("invoices.repeat.make.v1", { id, next: true }))}>Make the next one now</Button>;
  // One that came to its own end needs a later one; one the person ended goes on as it was.
  const over = r.state === "ended" && ((r.endAfter !== null && r.count >= r.endAfter) || (r.endOn !== null && r.endOn < today));
  const says = r.lines.map((l, i) => ({ what: r.says[i] || l.what, more: l.quantity === 1 ? "" : `${w.number(l.quantity)} × ${full(l.price)}`, amount: full(l.amount) }));
  const extra = [r.discount ? `${full(r.discount)} off` : "", ...r.taxes.map((t) => `${r.pricesIncludeTax ? "with" : "plus"} ${t.name} ${t.rate}%`), `due ${r.dueDays ? `${r.dueDays} day${r.dueDays === 1 ? "" : "s"} later` : "the same day"}`].filter(Boolean).join(", ");
  const made = all ? r.made : r.made.slice(0, SHOWN), gone = r.count - r.made.length;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape goes back, as the button at the top does
    <div ref={box} class="column repeat-page" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !menu) onBack(); }}>
      <header class="page-head">
        <IconButton icon="left" label="Repeating invoices" onClick={onBack} />
        <div class="page-name"><h2 ref={title} tabIndex={-1}>{r.client} <span class="muted">{amountText(r)}</span></h2><p><b>{r.when}</b><span class="muted">{` · ${nextText(r, today)}${r.state !== "ended" && r.ends ? `, ${r.ends}` : ""}`}</span></p></div>
        <IconButton icon="more" label={`More for ${r.client}`} haspopup="menu" expanded={!!menu} onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: b.right - 220, y: b.bottom + 4 }); }} />
      </header>
      {r.missed > 0 && (
        <Banner role="note" icon="clock" title={`${r.missed} dates went by while Invoices was closed.`} action={<><Button size="sm" kind="primary" onClick={missed("latest")}>Make the latest</Button><Button size="sm" onClick={missed("all")}>{`Make all ${r.missed}`}</Button><Button size="sm" onClick={missed("none")}>Make none</Button></>}>
          Each date would be a draft of its own.
        </Banner>
      )}
      <div class="acts">
        {r.state === "paused" && <Button kind="primary" icon="play" onClick={step("resume")}>Resume</Button>}
        {r.state === "active" && next}
        {r.state === "ended" && !over && <Button kind="primary" icon="play" onClick={step("resume")}>Start again</Button>}
        <Button kind={over ? "primary" : ""} icon="edit" onClick={onEdit}>Edit</Button>
        {r.state === "active" && <Button icon="pause" onClick={step("pause")}>Pause</Button>}
      </div>
      <section class="repeat-part">
        <h3 class="group mini-home-label">{r.next ? `What the one of ${shortDay(r.next, today)} says` : "What each one says"}</h3>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul class="card mini-home-list repeat-says" role="list">
          {says.map((l, i) => <li key={i}><span class="grow">{l.what}{l.more && <span class="muted"> {l.more}</span>}</span><span class="money">{l.amount}</span></li>)}
          <li><span class="grow muted">{extra.charAt(0).toUpperCase() + extra.slice(1)}</span><b class="money">{full(r.total)}</b></li>
        </ul>
        {r.note && <p class="plain muted repeat-says-note">{filled(r.note, r, r.next ?? r.first)}</p>}
      </section>
      {r.coming.length > 0 && r.state === "active" && !r.missed && (
        <section class="repeat-part">
          <h3 class="group mini-home-label">Next dates</h3>
          <p class="plain repeat-dates">{r.coming.map((d) => longDay(d)).join(" · ")}</p>
        </section>
      )}
      <section class="repeat-part">
        <h3 class="group mini-home-label">Invoices it made</h3>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        {made.length > 0 && <ul class="card mini-home-list" role="list">{made.map((m) => (
          <li key={m.id}><ListRow title={m.number} sub={`${shortDay(m.on, today)} · ${STATE_NAME[m.state]}`} onClick={() => onInvoice(m.id)} actions={<span class="money" aria-hidden="true">{full(m.total)}</span>} aria-label={`${m.number}, ${shortDay(m.on, today)}, ${STATE_NAME[m.state]}, ${full(m.total)}`} /></li>
        ))}</ul>}
        {!all && r.made.length > SHOWN && <Button kind="ghost" onClick={() => setAll(true)}>{`Show more (${r.made.length - SHOWN})`}</Button>}
        {!r.count ? <p class="plain muted">{r.next && r.state === "active" && !r.missed ? `The first draft is made on ${longDay(r.next)}, once Invoices is open.` : "None yet."}</p> : gone > 0 && <p class="plain muted">{gone === 1 ? "One more was deleted or is older." : `${gone} more were deleted or are older.`}</p>}
      </section>
      {menu && (
        <Popover label={`More for ${r.client}`} x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)}>
          {r.state !== "ended" && <MenuItem icon="right" onClick={step("skip")}>{r.next ? `Skip ${shortDay(r.next, today)}` : "Skip the next one"}</MenuItem>}
          {r.state === "paused" && <MenuItem icon="plus" onClick={() => { setMenu(null); attempt(() => api.call("invoices.repeat.make.v1", { id, next: true })); }}>Make the next one now</MenuItem>}
          {r.state !== "ended" && <MenuItem icon="stop" onClick={step("end")}>End it</MenuItem>}
          {r.state !== "ended" && <MenuSep />}
          <MenuItem icon="trash" danger onClick={() => { setMenu(null); attempt(() => api.call("invoices.repeat.delete.v1", { id }), onBack); }}>Delete</MenuItem>
        </Popover>
      )}
    </div>
  );
}
