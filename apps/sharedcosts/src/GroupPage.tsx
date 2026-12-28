// One group: its costs by day, and beside them (behind a tab in a narrow pane) who pays whom and each one's balance.
import { AskForAccess, Button, EmptyPanel, Icon, IconButton, MenuItem, MenuSep, LinkButton, Popover, RollingTally, Segmented, SETTLE_SM, Skeleton, useKeepFocus, useListMotion, useSettle, RollingFigures } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useRef, useState } from "preact/hooks";
import type { PayOut } from "./answers";
import { BudgetBar } from "./BudgetPart";
import { myPartWords } from "./budgetWords";
import { monthOf } from "./days";
import { EntryList } from "./EntryList";
import { toDecimal } from "./money";
import { andWords } from "./group";
import { CameAgain, DidItCome, IsItRight } from "./Questions";
import { budgetIn, type Desk, type EntryOut, type GroupFull, minorOf, personCalled, sharedBy, type Sharing } from "./shared";
import { WhoAreYou } from "./ShareDialog";
import { capital, stateWords, payWords, settleWords } from "./words";

const MENU = 280;
/** "Shared with Mini HQ by Asha", and in the same line what that means for the person now. */
function sharedLine(s: NonNullable<GroupFull["shared"]>, fixed: boolean, offline: boolean): string {
  const more = [fixed ? "You can look, not change." : "", offline ? `You are offline${fixed ? "" : ", so changes go out later"}.` : ""].filter(Boolean);
  return [`Shared with ${s.with} by ${sharedBy(s)}${more.length ? "." : ""}`, ...more].join(" ");
}
export type Ask = "add" | "payment" | "people" | "edit" | "export" | "import" | "summary" | "archive" | "unarchive" | "delete" | "spending" | "share" | "stop" | "day" | "budget" | "deleted";

export function GroupPage({ desk, group: g, sharing, newest, onBack, onAsk, onEntry, onRemove, onSpend, onConfirm, onQuestion, onRight, onAgain, onPaid, onExplain, onInsights, onWho }: {
  desk: Desk; group: GroupFull;
  /** The team this view is in, if any. */
  sharing: Sharing | null;
  /** The entry just added, marked for a moment. */
  newest: string | null;
  onBack: () => void; onAsk: (a: Ask) => void; onEntry: (e: EntryOut) => void; onRemove: (e: EntryOut) => void; onSpend: (e: EntryOut) => void; onConfirm: (e: EntryOut, came: boolean) => void; onQuestion: (e: EntryOut, open: boolean) => void; onRight: (e: EntryOut) => void; /** Add the next of a monthly cost. */ onAgain: (e: EntryOut) => void; onPaid: (p: PayOut) => void; onExplain: (person: string) => void; onInsights: () => void;
  onWho: (person: { id: string } | "new") => void;
}) {
  const [tab, setTab] = useState<"costs" | "balances">("costs");
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const side = useRef<HTMLElement>(null);
  // In a narrow pane one of the two shows at a time.
  const list = useRef<HTMLDivElement>(null);
  useSettle(list, tab, SETTLE_SM);
  useSettle(side, tab, SETTLE_SM);
  const pick = (a: Ask) => (): void => { setMenu(null); onAsk(a); };
  const mine = g.people.find((p) => p.me), blank = !g.entries.length, waiting = !!g.shared?.notRead, fixed = !!g.shared && !sharing?.canWrite;
  const state = waiting ? "" : blank && !g.archived ? [capital(andWords(g.people.map((p) => (p.me ? "you" : p.name)))), g.budget?.text].filter(Boolean).join(". ") : [g.archived ? "Archived" : "", mine?.balance ? capital(`you ${stateWords(minorOf(mine.balance, g.currency), true, g.currency, desk.say)}`) : "", g.state, g.archived ? "" : settleWords(g.settleBy, desk.today)].filter(Boolean).join(". ");
  return (
    <>
      <header class="head">
        <IconButton icon="left" label="All groups" onClick={onBack} />
        <div class="head-text">
          <h1 class="mini-home-figure" tabIndex={-1}>{g.name}</h1>
          <p class="muted" aria-hidden="true"><RollingFigures text={state} /></p><p class="sr-only" aria-live="polite">{state}</p>
          {g.shared && <p class="muted shared"><Icon name="users" size={13} /><span>{sharedLine(g.shared, fixed, !!sharing?.offline)}{fixed && !sharing?.offline && <>{" "}<AskForAccess collab={mini.collab} /></>}</span></p>}
          {/* In a team, a group of teammates' names reads as theirs too. It is not, until it is shared. */}
          {!g.shared && sharing && <p class="muted shared"><Icon name="lock" size={13} /><span>Only you can see this group.{sharing.canWrite && !g.archived && <>{" "}<LinkButton haspopup="dialog" onClick={() => onAsk("share")}>{`Share with ${sharing.place}…`}</LinkButton></>}</span></p>}
        </div>
        <div class="head-acts">
          {!waiting && g.costs > 0 && <Button class="to-insights" icon="chart" label="Insights" title="See where the money went" onClick={onInsights}><span>Insights</span></Button>}
          {fixed || waiting ? null : g.archived ? <Button onClick={() => onAsk("unarchive")}>Take out of archive</Button>
            : !blank && <Button kind="primary" icon="plus" haspopup="dialog" onClick={() => onAsk("add")}>Add cost</Button>}
          {!waiting && !(fixed && blank && g.archived) && <IconButton icon="more" label="More" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - MENU, y: r.bottom + 4 }); }} />}
        </div>
      </header>
      {g.shared && !waiting && !fixed && !g.archived && !mine && <WhoAreYou group={g} onPick={onWho} />}
      {!waiting && !fixed && <DidItCome desk={desk} group={g} onAnswer={(e) => onConfirm(e, true)} onOpen={onEntry} />}
      {!waiting && !fixed && <IsItRight desk={desk} group={g} onAnswer={onRight} onOpen={onEntry} />}
      {!waiting && !fixed && <CameAgain desk={desk} group={g} onAnswer={onAgain} onOpen={onEntry} />}
      {waiting ? (sharing?.offline
        ? <EmptyPanel fill level={2} icon="cloudoff" title="Not read on this computer yet" body="The costs show here once you are online." />
        : <div class="waiting" role="status" aria-label="Reading the costs"><Skeleton height={48} radius={10} /><Skeleton height={48} radius={10} /><Skeleton height={48} radius={10} /></div>
      ) : blank ? (
        <EmptyPanel fill level={2} icon="note" title="No costs yet" body={g.archived ? undefined : fixed ? "They show here once a teammate adds one." : `Write down the first thing one of you paid. It is split between ${g.people.length === 2 ? "you both" : `all ${g.people.length} of you`} unless you say otherwise.`}
          action={g.archived || fixed ? undefined : { label: "Add cost", onClick: () => onAsk("add"), haspopup: "dialog" }} />
      ) : (
        <div class="group" data-tab={tab}>
          <div class="tabs"><Segmented label="Show" value={tab} onChange={setTab} items={[{ value: "costs", label: "Costs" }, { value: "balances", label: "Who owes whom" }]} /></div>
          <div ref={list} class="costs"><h2 class="sr-only">Costs</h2><EntryList key={g.id} desk={desk} group={g} newest={newest} fixed={fixed} onOpen={onEntry} onRemove={onRemove} onSpend={onSpend} onConfirm={onConfirm} onQuestion={onQuestion} /></div>
          <aside ref={side} class="side" aria-label="Who owes whom">
            <Settle desk={desk} group={g} fixed={fixed} onPaid={onPaid} onAsk={onAsk} />
            <Balances desk={desk} group={g} onExplain={onExplain} onBudget={g.archived || fixed ? undefined : pick("budget")} />
          </aside>
        </div>
      )}
      {menu && (
        <Popover label="More" x={menu.x} y={menu.y} width={MENU} onClose={() => setMenu(null)}>
          {!g.archived && !fixed && <MenuItem icon="check" onClick={pick("payment")}>Record a payment</MenuItem>}
          {!fixed && <MenuItem icon="users" onClick={pick("people")}>People</MenuItem>}
          {!fixed && <MenuItem icon="edit" onClick={pick("edit")}>Name and currency</MenuItem>}
          {!g.archived && !fixed && <MenuItem icon="chart" onClick={pick("budget")}>{g.budget ? "Change the budget" : "Set a budget"}</MenuItem>}
          {!blank && <MenuItem icon="download" onClick={pick("export")}>Export as a spreadsheet</MenuItem>}
          {!g.archived && !g.shared && <MenuItem icon="upload" onClick={pick("import")}>Import costs</MenuItem>}
          {(g.intoSpending || (desk.spending.there && (!g.shared || mine))) && <MenuItem icon="chart" sub={!g.intoSpending ? undefined : desk.spending.there && desk.spending.ready ? "on" : "waits"} onClick={pick("spending")}>My shares in Spending</MenuItem>}
          {g.shared && sharing && !g.archived && <MenuItem icon="trash" onClick={pick("deleted")}>Recently deleted…</MenuItem>}
          {!g.shared && sharing?.canWrite && <MenuItem icon="share" onClick={pick("share")}>{`Share with ${sharing.place}…`}</MenuItem>}
          {!fixed && <MenuSep />}
          {!g.archived && !fixed && <MenuItem icon="box" onClick={pick("archive")}>Archive group</MenuItem>}
          {g.shared ? !fixed && sharing?.canStop && <MenuItem icon="lock" onClick={pick("stop")}>Stop sharing…</MenuItem> : <MenuItem icon="trash" danger onClick={pick("delete")}>Delete group</MenuItem>}
        </Popover>
      )}
    </>
  );
}

function Settle({ desk, group: g, fixed, onPaid, onAsk }: { desk: Desk; group: GroupFull; fixed: boolean; onPaid: (p: PayOut) => void; onAsk: (a: Ask) => void }) {
  // A payment written down leaves the list, and the next ones, or the word that there are none, take its place. The heading stands among
  // the rows so that such a word waits until the last payment is gone.
  const box = useRef<HTMLElement>(null);
  // The keyboard goes on to the next payment. Here and not on the page, which has no list yet while a group is new.
  useKeepFocus(box);
  useListMotion(box, ["head", ...(g.payments.length ? g.payments.map((p) => `${p.from} ${p.to}`) : ["even"])]);
  return (
    <section ref={box} class="part" aria-labelledby="settle">
      <div class="part-head" data-flip-key="head"><h2 id="settle">Settle up</h2><Button size="sm" kind="ghost" icon="copy" haspopup="dialog" onClick={() => onAsk("summary")}>Copy summary</Button></div>
      {g.payments.length === 0 ? <p class="muted" data-flip-key="even">Everyone is even. Nobody has to pay.</p> : (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
        <ul class="pays mini-home-list" role="list">
          {g.payments.map((p) => {
            const words = payWords(personCalled(g, p.from), personCalled(g, p.to)), amount = desk.say(minorOf(p.amount, g.currency), g.currency);
            return (
              <li key={`${p.from} ${p.to}`} class="pay" data-flip-key={`${p.from} ${p.to}`}>
                <span class="pay-who">{words} <b class="num"><RollingTally class="figure" value={amount} /></b></span>
                {!g.archived && !fixed && <Button size="sm" label={`Paid: ${words} ${amount}`} title="Write down that this was paid" onClick={() => onPaid(p)}>Paid</Button>}
              </li>
            );
          })}
        </ul>
      )}
      {g.payments.length > 0 && !g.archived && !fixed && <p class="by" data-flip-key="by"><LinkButton haspopup="dialog" onClick={() => onAsk("day")}>{g.settleBy ? "Change the day to settle up by" : "Set a day to settle up by"}</LinkButton></p>}
    </section>
  );
}

function Balances({ desk, group: g, onExplain, onBudget }: { desk: Desk; group: GroupFull; onExplain: (person: string) => void; /** Left out where it cannot be changed. */ onBudget?: () => void }) {
  const me = g.people.find((p) => p.me)?.name, say = (n: number): string => desk.say(n, g.currency);
  const b = g.budget, its = b?.month ? g.entries.filter((e) => monthOf(e.date) === b.month) : g.entries;
  const mine = its.reduce((n, e) => n + (e.shares ?? []).reduce((m, s) => m + (s.person === me ? minorOf(s.part, g.currency) : 0), 0), 0);
  const most = Math.max(1, ...g.people.map((p) => Math.abs(p.balance)));
  return (
    <section class="part" aria-labelledby="balances">
      <div class="part-head"><h2 id="balances">Balances</h2></div>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul class="balances mini-home-list" role="list">
        {g.people.map((p) => (
          <li key={p.id}>
            <button type="button" class="balance" title="See how it adds up" aria-haspopup="dialog" onClick={() => onExplain(p.name)}>
              <span class="balance-text"><b>{p.me ? "You" : p.name}</b> <RollingFigures text={stateWords(minorOf(p.balance, g.currency), p.me, g.currency, desk.say)} /></span>
              {/* The same as the words: to the right gets back, to the left owes. */}
              <span class="scale" aria-hidden="true"><span style={{ "--part": Math.abs(p.balance) / most }} data-side={p.balance > 0 ? "back" : p.balance < 0 ? "owes" : "even"} /></span>
              <Icon name="right" size={12} />
            </button>
          </li>
        ))}
      </ul>
      {b && g.costs > 0 && <BudgetBar spent={b.spent} amount={b.amount} over={b.left < 0} />}
      {g.costs > 0 && <p class="all muted"><RollingFigures text={`${b ? budgetIn(g, desk.say, desk.today) : `${say(minorOf(g.total, g.currency))} spent in all`}.${me ? ` ${b ? myPartWords(toDecimal(mine, g.currency), b.each, g.currency, desk.say) : `Your share is ${say(mine)}`}.` : ""}`} /></p>}
      {b && g.costs > 0 && onBudget && <p class="by"><LinkButton haspopup="dialog" onClick={onBudget}>Change the budget</LinkButton></p>}
    </section>
  );
}
