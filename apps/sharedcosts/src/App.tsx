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
import { ImportCosts } from "./ImportCosts";
import { useShown } from "./motion";
import { EntryDialog, ExplainDialog, SummaryDialog } from "./InfoDialogs";
import { AskDialog } from "./Questions";
import { PaymentForm } from "./PaymentForm";
import { groupOfTrip } from "./group";
import { costs, type Desk, type EntryOut, type GroupFull, messageOf, minorOf, personCalled, saveFile, showing, type Sharing, type Undo } from "./shared";
import { ShareDialog, StopDialog } from "./ShareDialog";
import { SpendingDialog } from "./SpendingDialog";
import type { Made } from "./teamRooms";
import { type CostStart, type ForTrip, tripAsked } from "./trip";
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

/** What a teammate changed reaches Spending this long after the last change. */
const FOLLOW_MS = 600;

interface Told { id: number; text: string; sub?: string; bad?: boolean; undo?: Undo }
type Open = { kind: "new"; name?: string; trip?: ForTrip } | { kind: "import"; group?: string } | { kind: "add"; start?: CostStart } | { kind: "payment" | "people" | "edit" | "summary" | "spending" | "share" | "stop" } | { kind: "entry"; entry: EntryOut; read?: Made["read"] } | { kind: "question"; entry: EntryOut } | { kind: "explain"; person: string };

export function App() {
  const [dialog, setDialog] = useState<Open | null>(null), [told, setTold] = useState<Told | null>(null), [newest, setNewest] = useState<string | null>(null), [made, setMade] = useState("");
  const messages = useRef(0), root = useRef<HTMLElement>(null), focus = useRef<string[]>([]), busy = useRef(false);
  const tell: Desk["tell"] = (text, undo, sub) => setTold({ id: ++messages.current, text, undo, sub });
  const fail: Desk["fail"] = (e) => setTold({ id: ++messages.current, text: messageOf(e), bad: true });
  const { team, lists, group, openId, open, error, today, refresh } = useCosts((text) => fail(new Error(text)), (g) => { setDialog(null); tell(`“${g.name}” is no longer shared with ${g.shared?.with}.`); });
  const sharing: Sharing | null = team && !team.personal ? { place: team.place, canWrite: team.canWrite, offline: team.offline, canStop: !!group && team.canStop(group.id) } : null;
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

  const desk: Desk = { today, say, tell, fail, refresh, spending };
  const close = (): void => setDialog(null);

  // A teammate's link to a group, and which one is on screen for Mini to offer to others. A group that is not shared is never named.
  const opened = useRef<(id: string) => void>(() => {});
  opened.current = (id) => void (async () => {
    const there = await team?.has(id);
    if (there || lists?.groups.some((g) => g.id === id)) show(id);
    else tell(there === null ? "You are offline, so the group could not be opened. Try again later." : "That group is not shared with you here, or not any more.");
  })();
  useEffect(() => mini.shared?.onOpen((id) => opened.current(id)), []);
  const named = group?.shared ? group : null;
  useEffect(() => showing(named ? { key: named.id, title: named.name } : null), [named?.id, named?.name]);

  // Trips asks for the group that keeps a trip's costs. It is opened when there is one, and otherwise offered as a new one: nothing is
  // kept until the person says so. A teammate's group may only be known once the team's list has come.
  const [asked, setAsked] = useState<ForTrip | null>(() => tripAsked(mini.view?.params));
  useEffect(() => mini.on("params", (p) => { const t = tripAsked(p); if (t) setAsked(t); }), []);
  // The pane keeps what it was opened with, so the question would come again with every start of Mini.
  useEffect(() => { if (asked) mini.ui.openView({ view: mini.view.id, slot: mini.view.slot, params: {} }); }, [asked]);
  useEffect(() => {
    if (!asked || !lists) return;
    let on = true;
    void (async () => {
      await team?.listRead;
      const { groups } = await costs.call("sharedcosts.groups.list.v1", {}), its = groupOfTrip(groups.filter((g) => !g.shared || (team && !team.personal)), asked.id);
      if (!on) return;
      setDialog(its ? asked.cost ? { kind: "add", start: asked.cost } : null : { kind: "new", name: asked.name, trip: asked });
      if (its) { setAsked(null); show(its.id); }
    })().catch(fail);
    return () => { on = false; };
  }, [asked, !lists, team?.scope?.key]);
  /** The group of the trip is there now: on to the cost that was on its way. */
  const forTrip = (trip: ForTrip, id: string): void => { setAsked(null); setDialog(trip.cost ? { kind: "add", start: trip.cost } : null); show(id, ".mini-empty-panel .btn.primary"); };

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
    try {
      const r: { spending?: string; message?: string } | undefined = await costs.call(undo.action as "sharedcosts.entry.delete.v1", undo.input as { id: string }, { undo: true });
      await refresh();
      // An import says what it left, because it was changed since.
      if (undo.action === "sharedcosts.import.undo.v1" && r?.message) tell(r.message); else tell("Undone.", undefined, r?.spending);
    } catch (e) { fail(e); }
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
  const confirm = (g: GroupFull, e: EntryOut, came: boolean): Promise<void> => run(async () => { const r = await costs.call("sharedcosts.payment.confirm.v1", { id: e.id, came }); return { text: `${came ? "Confirmed" : "Not confirmed any more"}: ${wordsOf(g, e)}, ${amountOf(e)}.`, undo: r.undo }; });
  async function question(g: GroupFull, e: EntryOut, text: string): Promise<void> {
    const r = await costs.call("sharedcosts.cost.question.v1", { id: e.id, text });
    close();
    tell(`Asked about ${wordsOf(g, e)}, ${amountOf(e)}.`, r.undo);
    await refresh();
  }
  const unask = (g: GroupFull, e: EntryOut): Promise<void> => run(async () => { const r = await costs.call("sharedcosts.cost.question.v1", { id: e.id, open: false }); return { text: `Took back the question about ${wordsOf(g, e)}.`, undo: r.undo }; });
  const right = (g: GroupFull, e: EntryOut): Promise<void> => run(async () => { const r = await costs.call("sharedcosts.cost.answer.v1", { id: e.id }); return { text: `Kept as it is: ${wordsOf(g, e)}, ${amountOf(e)}.`, undo: r.undo }; });
  const again = (g: GroupFull, e: EntryOut): Promise<void> => run(async () => { const r = await costs.call("sharedcosts.cost.again.v1", { id: e.id }); setNewest(r.entry.id); return { text: `Added ${wordsOf(g, r.entry)}, ${amountOf(r.entry)}.`, undo: r.undo, sub: r.spending }; });
  /** With the switch on, shares that waited are written when the group opens: Spending may have been away. */
  async function writeWaiting(id: string): Promise<void> {
    try {
      for (let more = true; more;) { const r = await costs.call("sharedcosts.spending.write.v1", { group: id }); more = r.more; if (r.message) { tell(r.message); await refresh(); } }
    } catch (e) {
      // Nobody pressed for this. A group that went away in between has its own message, or was put away by the person.
      if ((e as { code?: string } | null)?.code !== "not_found") fail(e);
    }
  }
  const into = group && (group.intoSpending || group.shared) && spending.there && spending.ready ? group.id : null, heard = group?.shared ? group : null;
  // A teammate can change a shared group at any moment, and my share with it. It is looked at once the changes pause.
  useEffect(() => {
    if (!into) return;
    const timer = setTimeout(() => void writeWaiting(into), heard ? FOLLOW_MS : 0);
    return () => clearTimeout(timer);
  }, [into, heard]);

  function ask(g: GroupFull, a: Ask): void {
    if (a === "export") void run(async () => { const f = await costs.call("sharedcosts.export.v1", { group: g.id }); if (!saveFile(f.name, f.csv)) throw new Error("The file could not be saved from this window."); return { text: `Saved ${countWord(f.rows, "row")} as ${f.name}.` }; });
    else if (a === "import") setDialog({ kind: "import", group: g.id });
    else if (a === "archive" || a === "unarchive") void run(async () => { const r = await costs.call("sharedcosts.group.update.v1", { group: g.id, archived: a === "archive" }); if (a === "archive") back(true); else focus.current = ["h1[tabindex]"]; return { text: a === "archive" ? `Archived ${g.name}${g.shared ? " for everyone" : ""}. It is under Archived groups.` : `${g.name} is in use again.`, undo: r.undo }; });
    else if (a === "delete") void run(async () => { const r = await costs.call("sharedcosts.group.delete.v1", { group: g.id }); back(true); return { text: `Deleted ${g.name} and its costs.`, undo: r.undo, sub: r.spending }; });
    else setDialog({ kind: a });
  }

  /** Who the person is in a shared group: someone in it, someone new, or nobody again, which brings the question back. */
  const iAm = (g: GroupFull, person: { id: string } | "new" | null): void => void run(async () => {
    await team?.iAm(g.id, person);
    return { text: person === null ? "Pick your name at the top of the group." : person === "new" ? `You are in ${g.name} now. You join new costs, not the ones before.` : `You are ${g.people.find((p) => p.id === person.id)?.name} in ${g.name}.` };
  });

  const dialogs = dialog && (dialog.kind === "import" ? (
    <ImportCosts group={dialog.group} onClose={close} onFail={fail} onDone={async (text, id, undo) => { if (id && id !== openId) show(id); else await refresh(); tell(text, undo); }} />
  ) : dialog.kind === "new" ? (
    <NewGroupDialog key={dialog.trip?.id} name={dialog.name} currency={lists?.groups.length ? lists.currency : firstCurrency()} onClose={() => { setAsked(null); close(); }}
      trip={dialog.trip && { people: dialog.trip.people, groups: used.filter((g) => !g.trip && (!g.shared || (sharing?.canWrite && !g.shared.notRead))), onUse: async (id) => { const r = await costs.call("sharedcosts.group.update.v1", { group: id, trip: dialog.trip?.id }); forTrip(dialog.trip as ForTrip, id); tell(`${r.group.name} keeps this trip’s costs now.`, r.undo); } }}
      onSave={async (v) => { const { trip } = dialog, r = await costs.call("sharedcosts.group.add.v1", { ...v, ...(trip ? { trip: trip.id } : {}) }); if (trip) { forTrip(trip, r.group.id); return; } close(); setMade(`Made the group ${r.group.name}.`); show(r.group.id, ".mini-empty-panel .btn.primary"); }} />
  ) : group && (
    dialog.kind === "entry" ? (group.shared && !sharing?.canWrite ? <EntryDialog desk={desk} group={group} entry={dialog.entry} onClose={close} /> : dialog.entry.kind === "payment"
      ? <PaymentForm desk={desk} group={group} entry={dialog.entry} onClose={close} onDelete={() => void remove(group, dialog.entry)} onSave={(f) => kept(group, "Saved:", costs.call("sharedcosts.payment.update.v1", { id: dialog.entry.id, ...f }, { read: dialog.read }))} />
      : <CostForm desk={desk} group={group} entry={dialog.entry} onClose={close} onDelete={() => void remove(group, dialog.entry)} onSave={(f) => kept(group, "Saved", costs.call("sharedcosts.cost.update.v1", { id: dialog.entry.id, ...f }, { read: dialog.read }))} />)
    : dialog.kind === "question" ? <AskDialog desk={desk} group={group} entry={dialog.entry} onClose={close} onAsk={(text) => question(group, dialog.entry, text)} />
    : dialog.kind === "explain" ? <ExplainDialog desk={desk} group={group} person={dialog.person} onClose={close} />
    : dialog.kind === "add" ? !group.shared?.notRead && (!group.shared || sharing?.canWrite) && <CostForm desk={desk} group={group} start={dialog.start} onClose={close} onSave={(f) => kept(group, "Added", costs.call("sharedcosts.cost.add.v1", { group: group.id, ...f }))} />
    : dialog.kind === "payment" ? <PaymentForm desk={desk} group={group} onClose={close} onSave={(f) => kept(group, "Wrote down:", costs.call("sharedcosts.payment.add.v1", { group: group.id, ...f }))} />
    : dialog.kind === "people" ? <PeopleDialog desk={desk} group={group} onClose={close} onNotMe={() => { close(); iAm(group, null); }} />
    : dialog.kind === "share" ? <ShareDialog group={group} place={sharing?.place ?? ""} onClose={close} onShare={async () => { await team?.share(group.id); close(); tell(`Shared ${group.name} with ${team?.place}.`); await refresh(); }} />
    : dialog.kind === "stop" ? <StopDialog group={group} onClose={close} onStop={async () => { await team?.stop(group.id); close(); tell(`${group.name} is yours alone again.`); await refresh(); }} />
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
              <GroupPage key={group.id} desk={desk} group={group} sharing={sharing} onWho={(p) => iAm(group, p)} newest={newest} onBack={() => back()} onAsk={(a) => ask(group, a)} onEntry={(entry) => { const was = group.shared ? team?.readsNow(group.id, entry.id) : undefined; setDialog({ kind: "entry", entry, ...(was === undefined ? {} : { read: { id: entry.id, was } }) }); }} onRemove={(e) => void remove(group, e)} onSpend={(e) => void toSpending(e)} onConfirm={(e, came) => void confirm(group, e, came)} onQuestion={(entry, on) => { if (on) setDialog({ kind: "question", entry }); else void unask(group, entry); }} onRight={(e) => void right(group, e)} onAgain={(e) => void again(group, e)} onExplain={(person) => setDialog({ kind: "explain", person })}
                onPaid={(p) => void run(async () => {
                  const r = await costs.call("sharedcosts.payment.add.v1", { group: group.id, ...p });
                  return { text: `Wrote down: ${wordsOf(group, r.entry)}, ${amountOf(r.entry)}.`, undo: r.undo };
                })} />
            ) : <GroupsPage lists={lists} onOpen={show} onAdd={(name) => setDialog({ kind: "new", name })} onImport={() => setDialog({ kind: "import" })} />}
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
