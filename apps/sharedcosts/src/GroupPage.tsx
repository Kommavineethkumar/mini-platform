// One group: its costs by day, and beside them (behind a tab in a narrow pane) who pays whom and each one's balance.
import { Button, EmptyPanel, Icon, IconButton, MenuItem, MenuSep, Popover, RollingTally, Segmented, SETTLE_SM, useKeepFocus, useListMotion, useSettle } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import type { PayOut } from "./answers";
import { EntryList } from "./EntryList";
import { andWords } from "./group";
import { Figures } from "./motion";
import { type Desk, type EntryOut, type GroupFull, minorOf, personCalled } from "./shared";
import { capital, stateWords, payWords } from "./words";

export type Ask = "add" | "payment" | "people" | "edit" | "export" | "summary" | "archive" | "unarchive" | "delete" | "spending";

export function GroupPage({ desk, group: g, newest, onBack, onAsk, onEntry, onRemove, onSpend, onPaid, onExplain }: {
  desk: Desk; group: GroupFull;
  /** The entry just added, marked for a moment. */
  newest: string | null;
  onBack: () => void; onAsk: (a: Ask) => void; onEntry: (e: EntryOut) => void; onRemove: (e: EntryOut) => void; onSpend: (e: EntryOut) => void; onPaid: (p: PayOut) => void; onExplain: (person: string) => void;
}) {
  const [tab, setTab] = useState<"costs" | "balances">("costs");
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  // A payment that is written down leaves the list; the keyboard goes on to the next one.
  const side = useRef<HTMLElement>(null);
  useKeepFocus(side);
  // In a narrow pane one of the two shows at a time.
  const list = useRef<HTMLDivElement>(null);
  useSettle(list, tab, SETTLE_SM);
  useSettle(side, tab, SETTLE_SM);
  const pick = (a: Ask) => (): void => { setMenu(null); onAsk(a); };
  const mine = g.people.find((p) => p.me), blank = !g.entries.length;
  const state = blank && !g.archived ? capital(andWords(g.people.map((p) => (p.me ? "you" : p.name)))) : [g.archived ? "Archived" : "", mine?.balance ? capital(`you ${stateWords(minorOf(mine.balance, g.currency), true, g.currency, desk.say)}`) : "", g.state].filter(Boolean).join(". ");
  return (
    <>
      <header class="head">
        <IconButton icon="left" label="All groups" onClick={onBack} />
        <div class="head-text"><h1 class="t-head" tabIndex={-1}>{g.name}</h1><p class="muted"><span aria-hidden="true"><Figures text={state} /></span><span class="sr-only" aria-live="polite">{state}</span></p></div>
        <div class="head-acts">
          {g.archived ? <Button onClick={() => onAsk("unarchive")}>Take out of archive</Button>
            : !blank && <Button kind="primary" icon="plus" haspopup="dialog" onClick={() => onAsk("add")}>Add a cost</Button>}
          <IconButton icon="more" label="More" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 230, y: r.bottom + 4 }); }} />
        </div>
      </header>
      {blank ? (
        <EmptyPanel level={2} icon="note" title="No costs yet" body={g.archived ? undefined : `Write down the first thing one of you paid. It is split between ${g.people.length === 2 ? "you both" : `all ${g.people.length} of you`} unless you say otherwise.`}
          action={g.archived ? undefined : { label: "Add a cost", onClick: () => onAsk("add"), haspopup: "dialog" }} />
      ) : (
        <div class="group" data-tab={tab}>
          <div class="tabs"><Segmented label="Show" value={tab} onChange={setTab} items={[{ value: "costs", label: "Costs" }, { value: "balances", label: "Who owes whom" }]} /></div>
          <div ref={list} class="costs"><EntryList key={g.id} desk={desk} group={g} newest={newest} onOpen={onEntry} onRemove={onRemove} onSpend={onSpend} /></div>
          <aside ref={side} class="side" aria-label="Who owes whom">
            <Settle desk={desk} group={g} onPaid={onPaid} onAsk={onAsk} />
            <Balances desk={desk} group={g} onExplain={onExplain} />
          </aside>
        </div>
      )}
      {menu && (
        <Popover label="More" x={menu.x} y={menu.y} width={230} onClose={() => setMenu(null)}>
          {!g.archived && <MenuItem icon="check" onClick={pick("payment")}>Record a payment</MenuItem>}
          <MenuItem icon="users" onClick={pick("people")}>People</MenuItem>
          <MenuItem icon="edit" onClick={pick("edit")}>Name and currency</MenuItem>
          {!blank && <MenuItem icon="download" onClick={pick("export")}>Save as a spreadsheet</MenuItem>}
          {(desk.spending.there || g.intoSpending) && <MenuItem icon="chart" sub={!g.intoSpending ? undefined : desk.spending.there && desk.spending.ready ? "on" : "waits"} onClick={pick("spending")}>My shares in Spending</MenuItem>}
          <MenuSep />
          {!g.archived && <MenuItem icon="box" onClick={pick("archive")}>Archive group</MenuItem>}
          <MenuItem icon="trash" danger onClick={pick("delete")}>Delete group</MenuItem>
        </Popover>
      )}
    </>
  );
}

function Settle({ desk, group: g, onPaid, onAsk }: { desk: Desk; group: GroupFull; onPaid: (p: PayOut) => void; onAsk: (a: Ask) => void }) {
  // A payment written down leaves the list, and the next ones, or the word that there are none, take its place. The heading stands among
  // the rows so that such a word waits until the last payment is gone.
  const box = useRef<HTMLElement>(null);
  useListMotion(box, ["head", ...(g.payments.length ? g.payments.map((p) => `${p.from} ${p.to}`) : ["even"])]);
  return (
    <section ref={box} class="part" aria-labelledby="settle">
      <div class="part-head" data-flip-key="head"><h2 id="settle">Settle up</h2><Button size="sm" kind="ghost" icon="copy" haspopup="dialog" onClick={() => onAsk("summary")}>Copy summary</Button></div>
      {g.payments.length === 0 ? <p class="muted" data-flip-key="even">Everyone is even. Nobody has to pay.</p> : (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
        <ul class="pays" role="list">
          {g.payments.map((p) => {
            const words = payWords(personCalled(g, p.from), personCalled(g, p.to)), amount = desk.say(minorOf(p.amount, g.currency), g.currency);
            return (
              <li key={`${p.from} ${p.to}`} class="pay" data-flip-key={`${p.from} ${p.to}`}>
                <span class="pay-who">{words} <b class="num"><RollingTally class="figure" value={amount} /></b></span>
                {!g.archived && <Button size="sm" label={`Paid: ${words} ${amount}`} title="Write down that this was paid" onClick={() => onPaid(p)}>Paid</Button>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Balances({ desk, group: g, onExplain }: { desk: Desk; group: GroupFull; onExplain: (person: string) => void }) {
  const me = g.people.find((p) => p.me)?.name, say = (n: number): string => desk.say(n, g.currency);
  const mine = g.entries.reduce((n, e) => n + (e.shares ?? []).reduce((m, s) => m + (s.person === me ? minorOf(s.part, g.currency) : 0), 0), 0);
  const most = Math.max(1, ...g.people.map((p) => Math.abs(p.balance)));
  return (
    <section class="part" aria-labelledby="balances">
      <div class="part-head"><h2 id="balances">Balances</h2></div>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul class="balances" role="list">
        {g.people.map((p) => (
          <li key={p.id}>
            <button type="button" class="balance" title="See how it adds up" aria-haspopup="dialog" onClick={() => onExplain(p.name)}>
              <span class="balance-text"><b>{p.me ? "You" : p.name}</b> <Figures text={stateWords(minorOf(p.balance, g.currency), p.me, g.currency, desk.say)} /></span>
              {/* The same as the words: to the right gets back, to the left owes. */}
              <span class="scale" aria-hidden="true"><span style={{ "--part": Math.abs(p.balance) / most }} data-side={p.balance > 0 ? "back" : p.balance < 0 ? "owes" : "even"} /></span>
              <Icon name="right" size={12} />
            </button>
          </li>
        ))}
      </ul>
      {g.costs > 0 && <p class="all muted"><Figures text={`${say(minorOf(g.total, g.currency))} spent in all. Your share is ${say(mine)}.`} /></p>}
    </section>
  );
}
