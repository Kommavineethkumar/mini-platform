// The app: the groups, or one of them, with the dialogs over it. App holds what is on screen; every change goes through the
// worker's actions, and what the worker answers is what is shown.
import { mini } from "@mini/sdk";
import { EmptyPanel, ErrorNote, Skeleton, ToastStack, UNDO_WINDOW_MS } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { CostForm } from "./CostForm";
import { guessCurrency } from "./currencies";
import { EditGroupDialog, NewGroupDialog, PeopleDialog } from "./GroupDialogs";
import { GroupPage, type Ask } from "./GroupPage";
import { GroupsPage } from "./GroupsPage";
import { useShown } from "./motion";
import { ExplainDialog, SummaryDialog } from "./InfoDialogs";
import { PaymentForm } from "./PaymentForm";
import { costs, type Desk, type EntryOut, type GroupFull, messageOf, minorOf, personCalled, saveFile, type Undo } from "./shared";
import { SpendingDialog } from "./SpendingDialog";
import { useCosts } from "./useCosts";
import { useSpending } from "./useSpending";
import { moneyIn } from "./viewMoney";
import { countWord, paymentWords } from "./words";

const TITLE = "Shared costs";
/** How long the entry just added stays marked. */
const MARK_MS = 4000;

/** The currency for the very first group: from the person's languages with their likely country ("ja" is "ja-Jpan-JP") and the time zone. */
function firstCurrency(): string {
  const languages = (navigator.languages ?? [navigator.language]).map((l) => { try { return new Intl.Locale(l).maximize().toString(); } catch { return l; } });
  try { return guessCurrency(languages, Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { return guessCurrency(languages, undefined); }
}

interface Told { id: number; text: string; sub?: string; bad?: boolean; undo?: Undo }
type Open = { kind: "new"; name?: string } | { kind: "add" | "payment" | "people" | "edit" | "summary" | "spending" } | { kind: "entry"; entry: EntryOut } | { kind: "explain"; person: string };

export function App() {
  const { lists, group, openId, open, error, today, refresh } = useCosts();
  const [dialog, setDialog] = useState<Open | null>(null), [told, setTold] = useState<Told | null>(null), [newest, setNewest] = useState<string | null>(null), [made, setMade] = useState("");
  const messages = useRef(0), root = useRef<HTMLElement>(null), focus = useRef<string[]>([]), busy = useRef(false);
  const spending = useSpending(group?.id);
  const say = useMemo(() => moneyIn(group?.currency ?? "USD"), [group?.currency]);

  const used = lists?.groups.filter((g) => !g.archived) ?? [], unsettled = used.reduce((n, g) => n + g.payments, 0);
  const state = group ? `${group.name}: ${group.state}` : used.length ? (unsettled ? `${countWord(unsettled, "payment")} to settle` : "Nothing to settle") : undefined;
  useEffect(() => { if (lists) mini.ui.setTitle(TITLE, state); }, [state, !lists]);
  useEffect(() => {
    if (!newest) return;
    const t = setTimeout(() => setNewest(null), MARK_MS);
    return () => clearTimeout(t);
  }, [newest]);
  // Where the keyboard goes once another screen has been drawn.
  useEffect(() => {
    const to = focus.current.flatMap((q) => root.current?.querySelector<HTMLElement>(q) ?? [])[0];
    if (to) { focus.current = []; to.focus({ preventScroll: to.tagName === "H1" }); }
  });

  // The groups, one of them, and the first cost of a group are each another page.
  const column = useRef<HTMLDivElement>(null);
  useShown(column, !lists || (openId && !group) ? "" : group ? `${group.id} ${group.entries.length > 0}` : used.length ? "groups" : "none");

  const tell: Desk["tell"] = (text, undo, sub) => setTold({ id: ++messages.current, text, undo, sub });
  const fail: Desk["fail"] = (e) => setTold({ id: ++messages.current, text: messageOf(e), bad: true });
  const desk: Desk = { today, say, tell, fail, refresh, spending };
  const close = (): void => setDialog(null);

  const show = (id: string, on = "h1[tabindex]"): void => { focus.current = [on]; void open(id); root.current?.scrollTo?.({ top: 0 }); };
  /** Back to the groups, on the row of the one that was open unless it is `gone` from the list. */
  const back = (gone = false): void => { const list = ".column:not(:has(h1[tabindex]))"; focus.current = [...(gone ? [] : [`${list} [data-group="${openId}"] button`]), `${list} .btn.primary`]; void open(null); };

  /** Runs a change made outside a dialog, and says what was done with a way back. A second press while it runs does nothing, so
   *  no payment is written down twice. */
  async function run(work: () => Promise<{ text: string; undo?: Undo; sub?: string }>): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    try { const r = await work(); tell(r.text, r.undo, r.sub); await refresh(); } catch (e) { fail(e); } finally { busy.current = false; }
  }
  async function takeBack(undo: Undo): Promise<void> {
    setTold(null);
    try { const r = await mini.call<{ spending?: string } | undefined>(undo.action, undo.input); await refresh(); tell("Undone.", undefined, r?.spending); } catch (e) { fail(e); }
  }

  const amountOf = (e: EntryOut): string => say(minorOf(e.amount, e.currency), e.currency);
  const wordsOf = (g: GroupFull, e: EntryOut): string => (e.kind === "payment" ? paymentWords(personCalled(g, e.from), personCalled(g, e.to)) : e.what);
  const remove = (g: GroupFull, e: EntryOut): Promise<void> => run(async () => { close(); const r = await costs.call("sharedcosts.entry.delete.v1", { id: e.id }); return { text: `Deleted ${wordsOf(g, e)}, ${amountOf(e)}.`, undo: r.undo, sub: r.spending }; });
  /** After a dialog kept its entry: it closes, and the list shows it. */
  async function kept(g: GroupFull, verb: string, saved: Promise<{ entry: EntryOut; undo: Undo; spending?: string }>): Promise<void> {
    const r = await saved;
    close();
    setNewest(r.entry.id);
    tell(`${verb} ${wordsOf(g, r.entry)}, ${amountOf(r.entry)}.`, r.undo, r.spending);
    await refresh();
  }
  const toSpending = (e: EntryOut): Promise<void> => run(async () => { const r = await costs.call("sharedcosts.spending.set.v1", { id: e.id }); return { text: r.message, undo: r.undo }; });
  /** With the switch on, shares that waited are written when the group opens: Spending may have been away. */
  async function writeWaiting(id: string): Promise<void> {
    try {
      for (let more = true; more;) { const r = await costs.call("sharedcosts.spending.write.v1", { group: id }); more = r.more; if (r.message) { tell(r.message); await refresh(); } }
    } catch (e) { fail(e); }
  }
  const into = group?.intoSpending && spending.there && spending.ready ? group.id : null;
  useEffect(() => { if (into) void writeWaiting(into); }, [into]);

  function ask(g: GroupFull, a: Ask): void {
    if (a === "export") void run(async () => { const f = await costs.call("sharedcosts.export.v1", { group: g.id }); if (!saveFile(f.name, f.csv)) throw new Error("The file could not be saved from this window."); return { text: `Saved ${countWord(f.rows, "row")} as ${f.name}.` }; });
    else if (a === "archive" || a === "unarchive") void run(async () => { const r = await costs.call("sharedcosts.group.update.v1", { group: g.id, archived: a === "archive" }); if (a === "archive") back(true); else focus.current = ["h1[tabindex]"]; return { text: a === "archive" ? `Archived ${g.name}. It is under Archived groups.` : `${g.name} is in use again.`, undo: r.undo }; });
    else if (a === "delete") void run(async () => { const r = await costs.call("sharedcosts.group.delete.v1", { group: g.id }); back(true); return { text: `Deleted ${g.name} and its costs.`, undo: r.undo, sub: r.spending }; });
    else setDialog({ kind: a });
  }

  const dialogs = dialog && (dialog.kind === "new" ? (
    <NewGroupDialog name={dialog.name} currency={lists?.groups.length ? lists.currency : firstCurrency()} onClose={close} onSave={async (v) => { const r = await costs.call("sharedcosts.group.add.v1", v); close(); setMade(`Made the group ${r.group.name}.`); show(r.group.id, ".mini-empty-panel .btn.primary"); }} />
  ) : group && (
    dialog.kind === "entry" ? (dialog.entry.kind === "payment"
      ? <PaymentForm desk={desk} group={group} entry={dialog.entry} onClose={close} onDelete={() => void remove(group, dialog.entry)} onSave={(f) => kept(group, "Saved:", costs.call("sharedcosts.payment.update.v1", { id: dialog.entry.id, ...f }))} />
      : <CostForm desk={desk} group={group} entry={dialog.entry} onClose={close} onDelete={() => void remove(group, dialog.entry)} onSave={(f) => kept(group, "Saved", costs.call("sharedcosts.cost.update.v1", { id: dialog.entry.id, ...f }))} />)
    : dialog.kind === "explain" ? <ExplainDialog desk={desk} group={group} person={dialog.person} onClose={close} />
    : dialog.kind === "add" ? <CostForm desk={desk} group={group} onClose={close} onSave={(f) => kept(group, "Added", costs.call("sharedcosts.cost.add.v1", { group: group.id, ...f }))} />
    : dialog.kind === "payment" ? <PaymentForm desk={desk} group={group} onClose={close} onSave={(f) => kept(group, "Wrote down:", costs.call("sharedcosts.payment.add.v1", { group: group.id, ...f }))} />
    : dialog.kind === "people" ? <PeopleDialog desk={desk} group={group} onClose={close} />
    : dialog.kind === "edit" ? <EditGroupDialog group={group} onClose={close} onSave={async (v) => { const r = await costs.call("sharedcosts.group.update.v1", { group: group.id, ...v }); close(); tell("Group saved.", r.undo); await refresh(); }} />
    : dialog.kind === "spending" ? <SpendingDialog desk={desk} group={group} onClose={close} onSave={async (on) => { const r = await costs.call("sharedcosts.group.update.v1", { group: group.id, intoSpending: on }); close(); tell(on ? "Your shares go into Spending from today." : "Your shares no longer go into Spending. What is there stays.", r.undo); await refresh(); }} />
    : <SummaryDialog desk={desk} group={group} myName={lists?.myName ?? null} onClose={close} />
  ));

  return (
    <main ref={root} class="page mini-root" data-page-scroll>
      <div ref={column} class="column" data-wide={group?.entries.length ? "" : undefined} aria-busy={!lists && !error}>
        {!openId && <h1 class="sr-only">{TITLE}</h1>}
        {!lists || (openId && !group) ? (error ? <EmptyPanel kind="error" title="Your groups could not be read" body={error} action={{ label: "Try again", onClick: () => void refresh() }} /> : <div class="waiting"><Skeleton height={34} /><Skeleton height={48} /><Skeleton height={48} /></div>) : (
          <>
            <ErrorNote error={error} />
            {group ? (
              <GroupPage key={group.id} desk={desk} group={group} newest={newest} onBack={() => back()} onAsk={(a) => ask(group, a)} onEntry={(entry) => setDialog({ kind: "entry", entry })} onRemove={(e) => void remove(group, e)} onSpend={(e) => void toSpending(e)} onExplain={(person) => setDialog({ kind: "explain", person })}
                onPaid={(p) => void run(async () => {
                  const r = await costs.call("sharedcosts.payment.add.v1", { group: group.id, ...p });
                  return { text: `Wrote down: ${wordsOf(group, r.entry)}, ${amountOf(r.entry)}.`, undo: r.undo };
                })} />
            ) : <GroupsPage lists={lists} onOpen={show} onAdd={(name) => setDialog({ kind: "new", name })} />}
          </>
        )}
      </div>
      <p class="sr-only" role="status">{made}</p>
      {dialogs}
      <ToastStack label="Messages" center pauseOnHover pauseWhenHidden onDismiss={() => setTold(null)} items={told ? [{
        id: told.id, text: told.text, ...(told.sub ? { sub: told.sub } : {}), duration: UNDO_WINDOW_MS, ...(told.bad ? { kind: "warn" as const, icon: "warn" } : { icon: "check" }),
        ...(told.undo ? { actions: [{ label: "Undo", run: () => takeBack(told.undo as Undo) }] } : {}),
      }] : []} />
    </main>
  );
}
