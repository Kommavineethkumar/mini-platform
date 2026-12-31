// The app: the groups, or one of them, with the dialogs over it. App holds what is on screen; every change goes through the
// worker's actions, and what the worker answers is what is shown.
import { useBrought, windowOpen } from "@mini/bring/brought";
import type { BroughtFile } from "@mini/bring/drop";
import { mini } from "@mini/sdk";
import { onBroughtFiles } from "@mini/sdk/broughtFile";
import { mineId, mineKey } from "@mini/sdk/linked";
import { asksFirstStep, Banner, Button, EmptyPanel, Skeleton, ToastStack, UNDO_WINDOW_MS, useKeepFocus } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { CostForm, DeletedCosts, BudgetDialog, DayDialog, EditGroupDialog, NewGroupDialog, PeopleDialog, GroupPage, ImportCosts, InsightsPage, EntryDialog, ExplainDialog, SummaryDialog, AskDialog, PaymentForm } from "./later";
import { leftFrom, leftWords } from "./monthly";
import { homeCurrency } from "@mini/types/region";
import type { FirstCostValues } from "./readFirst";
import type { Ask } from "./GroupPage";
import { GroupsPage } from "./GroupsPage";
import type { Period } from "./insights";
import type { Asked } from "./InsightsPage";
import type { InsightsOut } from "./insightsOut";
import { clearPrint, paperHtml, paperPage, printPaper } from "./insightsPaper";
import { useShown } from "./motion";
import { ENTRIES_MAX, groupOfTrip } from "./group";
import { budgetAfter, budgetIn, costs, type Desk, type EntryOut, type GroupFull, type GroupRow, messageOf, minorOf, personCalled, saveFile, showing, type Sharing, type Undo } from "./shared";
import { ShareDialog, StopDialog } from "./ShareDialog";
import { SpendingDialog } from "./SpendingDialog";
import { type CostStart, type ForTrip, tripAsked } from "./trip";
import { fromText, type Sent, sentText } from "./fromText";
import { groupAsked, insightsAsked, useCosts } from "./useCosts";
import { useSpending } from "./useSpending";
import { moneyIn } from "./viewMoney";
import { countWord, NO_BUDGET, paymentWords, settleWords } from "./words";

const TITLE = "Shared costs";
/** How long the entry just added stays marked. */
const MARK_MS = 4000;

/** What a teammate changed reaches Spending this long after the last change. */
const FOLLOW_MS = 600;

interface Told { id: number; text: string; sub?: string; bad?: boolean; undo?: Undo }
type Open = { kind: "new"; name?: string; trip?: ForTrip; sent?: Sent } | { kind: "import"; group?: string; brought?: BroughtFile[] } | { kind: "add"; start?: CostStart; sent?: Sent; /** Stays in the form until the group picked instead is read. */ was?: GroupFull } | { kind: "payment" | "people" | "edit" | "day" | "budget" | "spending" | "share" | "stop" | "deleted" } | { kind: "entry"; entry: EntryOut } | { kind: "question"; entry: EntryOut } | { kind: "explain"; person: string } | { kind: "summary"; asked?: Asked };

const IN_THE_WAY = "Finish or close what is open in Shared costs first.";

const insightsIn = (params: unknown): { group: string; period?: Period } | null => { const period = insightsAsked(params), group = groupAsked(params); return period && group ? { group, period } : null; };

export function App() {
  const [dialog, setDialog] = useState<Open | null>(null), [told, setTold] = useState<Told | null>(null), [newest, setNewest] = useState<string | null>(null), [made, setMade] = useState("");
  // A file chosen in Mini's "Bring something in" opens the import with it; something half written stays.
  useBrought((take) => onBroughtFiles(mini, take), (brought) => (windowOpen() ? IN_THE_WAY : setDialog({ kind: "import", brought })));
  // The insights of a group stand in its place until the person goes back, or to another group.
  const [insights, setInsights] = useState<{ group: string; period?: Period } | null>(() => insightsIn(mini.view?.params));
  const messages = useRef(0), root = useRef<HTMLElement>(null), focus = useRef<string[]>([]), running = useRef(new Set<string>()), turn = useRef<Promise<void>>(Promise.resolve());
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
  useKeepFocus(column); // deleting the only group turns the list into the first page, and its Add group button is another one
  useShown(column, !lists || (openId && !group) ? "" : group ? `${group.id} ${group.entries.length > 0} ${insights?.group === group.id}` : used.length ? "groups" : "none");

  const desk: Desk = { today, say, tell, fail, refresh, spending };
  const close = (): void => setDialog(null);

  // A teammate's link to a group, and which one is on screen for Mini to offer to others. A group that is not shared is never named.
  const opened = useRef<(id: string) => void>(() => {});
  opened.current = (id) => void (async () => {
    const own = mineId(id);
    if (own) return openOwn(own);
    const there = await team?.has(id);
    if (windowOpen()) tell(IN_THE_WAY);
    else if (there || lists?.groups.some((g) => g.id === id && g.shared)) show(id);
    else tell(there === null ? "You are offline, so the group could not be opened. Try again later." : "That group is not shared with you here, or not any more.");
  })().catch(fail);
  /** A group or a cost of the person's own, by its id: what it is linked to in another app opens it. */
  async function openOwn(id: string): Promise<void> {
    const inTheWay = (): boolean => { const on = windowOpen(); if (on) tell(IN_THE_WAY); return on; };
    if (inTheWay()) return;
    const [of = ""] = id.split("."), { groups } = await costs.call("sharedcosts.groups.list.v1", { archived: true });
    // Shared since the link was made: it is the same group, on the list that everyone in it has.
    if (groups.some((g) => g.id === of && g.shared)) { if (!inTheWay()) show(of); return; }
    if (!groups.some((g) => g.id === of)) { tell("That group is not there any more."); return; }
    const entry = id === of ? null : (await costs.call("sharedcosts.costs.list.v1", { group: of, limit: ENTRIES_MAX })).entries.find((e) => e.id === id && e.kind === "cost");
    if (entry === undefined) { tell("That cost is not there any more."); return; }
    // The person may have begun something while it was read.
    if (inTheWay()) return;
    show(of);
    if (entry) setDialog({ kind: "entry", entry });
  }
  useEffect(() => mini.shared?.onOpen((id) => opened.current(id)), []);
  const named = group?.shared ? group : null;
  useEffect(() => showing(named ? { key: named.id, title: named.name } : null), [named?.id, named?.name]);
  const cost = group && !group.shared && dialog?.kind === "entry" && dialog.entry.kind === "cost" ? dialog.entry : null;
  const link = cost ? { key: mineKey(cost.id), title: cost.what } : group ? { key: group.shared ? group.id : mineKey(group.id), title: group.name } : null;
  useEffect(() => { mini.shared?.linkable?.(link); }, [link?.key, link?.title]);

  // Trips asks for the group that keeps a trip's costs. It is opened when there is one, and otherwise offered as a new one: nothing is
  // kept until the person says so. A teammate's group may only be known once the team's list has come.
  const busyWith = useRef<Open | null>(null), WAITS = "What you sent comes once this is closed.";
  busyWith.current = dialog;
  const [asked, setAsked] = useState<ForTrip | null>(() => tripAsked(mini.view?.params));
  /** How often Mini asked for the first step (`startWith: "first"`). */
  const [first, setFirst] = useState(() => (asksFirstStep(mini.view?.params) ? 1 : 0));
  useEffect(() => mini.on("params", (p) => { if (groupAsked(p)) setInsights(insightsIn(p)); const t = tripAsked(p); if (t) { setAsked(t); if (busyWith.current && busyWith.current.kind !== "new") tell(WAITS); } if (asksFirstStep(p)) setFirst((n) => n + 1); }), []);
  // "Add a shared cost", from text in another app. It fills in the form, and is kept only once the person adds the cost. Texts wait for
  // each other, and for whatever is open: nothing the person typed goes away for them.
  const [texts, setTexts] = useState<Sent[]>([]), sent = texts[0];
  useEffect(() => mini.on("intent", (i) => { const s = sentText(i); if (!s) return; setTexts((all) => [...all, s]); if (busyWith.current) tell(WAITS); }), []);
  // The pane keeps what it was opened with, so the question or the text would come again with every start of Mini.
  useEffect(() => { if (asked || sent) mini.ui.openView({ view: mini.view.id, slot: mini.view.slot, params: {} }); }, [asked, sent]);
  /** The groups in use, once the team's list has come. */
  const known = async (): Promise<GroupRow[]> => { await team?.listRead; return (await costs.call("sharedcosts.groups.list.v1", {})).groups.filter((g) => !g.shared || (team && !team.personal)); };
  const free = !dialog || (dialog.kind === "new" && !!dialog.trip);
  useEffect(() => {
    if (!asked || !lists || !free) return;
    let on = true;
    void (async () => {
      const its = groupOfTrip(await known(), asked.id);
      if (!on) return;
      setDialog(its ? asked.cost ? { kind: "add", start: asked.cost } : null : { kind: "new", name: asked.name, trip: asked });
      if (its) { setAsked(null); show(its.id); }
    })().catch(fail);
    return () => { on = false; };
  }, [asked, !lists, free, team?.scope?.key]);
  /** A cost can be added to it: not to one that can only be looked at. */
  const takes = (g: Pick<GroupRow, "shared">): boolean => !g.shared || !!team?.canWrite;
  useEffect(() => {
    if (!sent || !lists || dialog) return;
    let on = true;
    void (async () => {
      const its = (await known()).filter(takes), into = its.find((g) => g.id === openId) ?? its[0];
      if (!on) return;
      setTexts((all) => all.slice(1));
      setDialog(into ? { kind: "add", sent } : { kind: "new", sent });
      if (into) void open(into.id);
    })().catch(fail);
    return () => { on = false; };
  }, [sent, !lists, !dialog, team?.scope?.key]);
  /** The group of the trip is there now: on to the cost that was on its way. */
  const forTrip = (trip: ForTrip, id: string): void => { setAsked(null); setDialog(trip.cost ? { kind: "add", start: trip.cost } : null); show(id, ".mini-empty-panel .btn.primary"); };

  const show = (id: string, on = "h1[tabindex]"): void => { focus.current = [on]; setInsights(null); void open(id); root.current?.scrollTo?.({ top: 0 }); };
  /** Back to the groups, on the row of the one that was open unless it is `gone` from the list. */
  const back = (gone = false): void => { const list = ".column:not(:has(h1[tabindex]))"; focus.current = [...(gone ? [] : [`${list} [data-group="${openId}"] button`]), `${list} .btn.primary`]; setInsights(null); void open(null); };
  const looking = !!group && !group.shared?.notRead && insights?.group === group.id;
  /** To the insights of the group on screen, or back from them to the button that opened them. */
  const look = (id: string | null): void => { focus.current = id ? ["h1[tabindex]"] : [".to-insights", "h1[tabindex]"]; setInsights(id ? { group: id } : null); root.current?.scrollTo?.({ top: 0 }); };
  useEffect(() => clearPrint, []);
  async function print(g: GroupFull, o: InsightsOut): Promise<void> {
    const name = `${g.name}, ${o.label}`.replace(/[\\/:*?"<>|]+/g, "-").trim(), html = paperHtml(g, o, lists?.myName ?? null, desk);
    try {
      if (await printPaper(name, html) === "printed") return;
      // No print window here: the same paper as a web page, which any browser prints.
      if (!saveFile(`${name}.html`, paperPage(name, html), "text/html;charset=utf-8")) throw new Error("The print window cannot open here.");
      tell("Saved as a web page", undefined, "The print window cannot open here. Open the file in a browser to print it or save a PDF.");
    } catch (e) { fail(e); }
  }

  /** The first cost makes its group. One Undo takes both back. */
  async function keepFirst(v: FirstCostValues): Promise<void> {
    const { group: made, undo } = await costs.call("sharedcosts.group.add.v1", v.group);
    try {
      const r = await costs.call("sharedcosts.cost.add.v1", { group: made.id, ...v.cost });
      tell(`Added ${r.entry.what} to a group with ${v.group.name}.`, undo);
    } catch (e) {
      // The group is there. The cost waits in its form as it was typed.
      fail(e);
      setDialog({ kind: "add", start: { what: v.cost.what ?? "", amount: String(v.cost.amount), paidBy: v.cost.paidBy, currency: v.group.currency } });
    }
    show(made.id);
  }

  /** Runs a change made outside a dialog, and says what was done with a way back. A second press for the same thing (`what`) while it
   *  runs does nothing, so no payment is written down twice. Anything else waits for its turn: a press is never lost without a word. */
  function run(what: string, work: () => Promise<{ text: string; undo?: Undo; sub?: string }>): Promise<void> {
    if (running.current.has(what)) return turn.current;
    running.current.add(what);
    turn.current = turn.current.then(async () => { try { const r = await work(); tell(r.text, r.undo, r.sub); await refresh(); } catch (e) { fail(e); } finally { running.current.delete(what); } });
    return turn.current;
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
  const remove = (g: GroupFull, e: EntryOut): Promise<void> => run(`delete ${e.id}`, async () => { close(); const r = await costs.call("sharedcosts.entry.delete.v1", { id: e.id }); return { text: `Deleted ${wordsOf(g, e)}, ${amountOf(e)}.`, undo: r.undo, sub: r.spending }; });
  /** Under what was done: that the group is near its budget or over it now, and what became of the share in Spending. */
  const alsoSaid = (was: GroupFull, r: { group: GroupRow; spending?: string }): string | undefined => [budgetAfter(was, r.group, moneyIn(was.currency), today), r.spending].filter(Boolean).join(" ") || undefined;
  /** After a dialog kept its entry: it closes, and the list shows it. */
  async function kept(g: GroupFull, verb: string, saved: Promise<{ entry: EntryOut; group: GroupRow; undo: Undo; spending?: string }>): Promise<void> {
    const r = await saved;
    close();
    setNewest(r.entry.id);
    tell(`${verb} ${wordsOf(g, r.entry)}, ${amountOf(r.entry)}.`, r.undo, alsoSaid(g, r));
    await refresh();
  }
  const toSpending = (e: EntryOut): Promise<void> => run(`spending ${e.id}`, async () => { const r = await costs.call("sharedcosts.spending.set.v1", { id: e.id }); return { text: r.message, undo: r.undo }; });
  const confirm = (g: GroupFull, e: EntryOut, came: boolean): Promise<void> => run(`confirm ${e.id}`, async () => { const r = await costs.call("sharedcosts.payment.confirm.v1", { id: e.id, came }); return { text: `${came ? "Confirmed" : "Not confirmed any more"}: ${wordsOf(g, e)}, ${amountOf(e)}.`, undo: r.undo }; });
  async function question(g: GroupFull, e: EntryOut, text: string): Promise<void> {
    const r = await costs.call("sharedcosts.cost.question.v1", { id: e.id, text });
    close();
    tell(`Asked about ${wordsOf(g, e)}, ${amountOf(e)}.`, r.undo);
    await refresh();
  }
  const unask = (g: GroupFull, e: EntryOut): Promise<void> => run(`question ${e.id}`, async () => { const r = await costs.call("sharedcosts.cost.question.v1", { id: e.id, open: false }); return { text: `Took back the question about ${wordsOf(g, e)}.`, undo: r.undo }; });
  const right = (g: GroupFull, e: EntryOut): Promise<void> => run(`right ${e.id}`, async () => { const r = await costs.call("sharedcosts.cost.answer.v1", { id: e.id }); return { text: `Kept as it is: ${wordsOf(g, e)}, ${amountOf(e)}.`, undo: r.undo }; });
  const again = (g: GroupFull, e: EntryOut): Promise<void> => run(`again ${e.id}`, async () => { const r = await costs.call("sharedcosts.cost.again.v1", { id: e.id }); setNewest(r.entry.id); return { text: `Added ${wordsOf(g, r.entry)}, ${amountOf(r.entry)}.`, undo: r.undo, sub: [leftWords(leftFrom(g, e)), alsoSaid(g, r)].filter(Boolean).join(" ") || undefined }; });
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
    if (a === "export") void run("export", async () => { const f = await costs.call("sharedcosts.export.v1", { group: g.id }); if (!saveFile(f.name, f.csv)) throw new Error("The file could not be saved from this window."); return { text: `Saved ${countWord(f.rows, "row")} as ${f.name}.` }; });
    else if (a === "import") setDialog({ kind: "import", group: g.id });
    else if (a === "archive" || a === "unarchive") void run(`archive ${g.id}`, async () => { const r = await costs.call("sharedcosts.group.update.v1", { group: g.id, archived: a === "archive" }); if (a === "archive") back(true); else focus.current = ["h1[tabindex]"]; return { text: a === "archive" ? `Archived ${g.name}${g.shared ? " for everyone" : ""}. It is under Archived groups.` : `${g.name} is in use again.`, undo: r.undo }; });
    else if (a === "delete") void run(`delete ${g.id}`, async () => { const r = await costs.call("sharedcosts.group.delete.v1", { group: g.id }); back(true); return { text: `Deleted ${g.name} and its costs.`, undo: r.undo, sub: r.spending }; });
    else setDialog({ kind: a });
  }

  /** Who the person is in a shared group: someone in it, someone new, or nobody again, which brings the question back. */
  const iAm = (g: GroupFull, person: { id: string } | "new" | null): void => void run("who I am", async () => {
    await team?.iAm(g.id, person);
    focus.current = ["h1[tabindex]"];
    return { text: person === null ? "Pick your name at the top of the group." : person === "new" ? `You are in ${g.name} now. You join new costs, not the ones before.` : `You are ${g.people.find((p) => p.id === person.id)?.name} in ${g.name}.` };
  });

  const adding = dialog?.kind === "add" ? dialog : null, read = adding?.sent, its = group && !group.shared?.notRead ? group : adding?.was, home = its?.currency;
  const start = useMemo(() => (read && home ? fromText(read, home, today) : adding?.start), [read, home, today, adding?.start]);
  /** It was not opened from a button, so there is none for the keyboard to go back to. */
  const leave = (): void => { if (read) focus.current = ["h1[tabindex]"]; close(); };
  const addable = used.filter(takes);

  const dialogs = dialog && (dialog.kind === "import" ? (
    <ImportCosts brought={dialog.brought} group={dialog.group} onClose={close} onFail={fail} onDone={async (text, id, undo) => { if (id && id !== openId) show(id); else await refresh(); tell(text, undo); }} />
  ) : dialog.kind === "new" ? (
    <NewGroupDialog key={dialog.trip?.id} name={dialog.name} sub={dialog.sent && "A cost is shared by a group. Make one, and the cost comes next."} currency={lists?.groups.length ? lists.currency : homeCurrency()} onClose={() => { setAsked(null); close(); }}
      trip={dialog.trip && { people: dialog.trip.people, groups: used.filter((g) => !g.trip && takes(g) && !g.shared?.notRead), onUse: async (id) => { const r = await costs.call("sharedcosts.group.update.v1", { group: id, trip: dialog.trip?.id }); forTrip(dialog.trip as ForTrip, id); tell(`${r.group.name} keeps this trip’s costs now.`, r.undo); } }}
      onSave={async (v) => { const { trip } = dialog, r = await costs.call("sharedcosts.group.add.v1", { ...v, ...(trip ? { trip: trip.id } : {}) }); if (trip) { forTrip(trip, r.group.id); return; } setMade(`Made the group ${r.group.name}.`); if (dialog.sent) { setDialog({ kind: "add", sent: dialog.sent }); void open(r.group.id); return; } close(); show(r.group.id, ".mini-empty-panel .btn.primary"); }} />
  ) : adding ? its && takes(its) && (
    <CostForm desk={desk} group={its} start={start} groups={read && addable.length > 1 ? addable : undefined} onGroup={(id) => { setDialog({ ...adding, was: its }); void open(id); }}
      onClose={leave} onSave={async (f) => { const added = costs.call("sharedcosts.cost.add.v1", { group: its.id, ...f }); await added; leave(); await kept(its, "Added", added); }} />
  ) : group && (
    dialog.kind === "entry" ? (group.shared && !sharing?.canWrite ? <EntryDialog desk={desk} group={group} entry={dialog.entry} onClose={close} /> : dialog.entry.kind === "payment"
      ? <PaymentForm desk={desk} group={group} entry={dialog.entry} onClose={close} onDelete={() => void remove(group, dialog.entry)} onSave={(f) => kept(group, "Saved:", costs.call("sharedcosts.payment.update.v1", { id: dialog.entry.id, ...f }, { read: dialog.entry }))} />
      : <CostForm desk={desk} group={group} entry={dialog.entry} onClose={close} onDelete={() => void remove(group, dialog.entry)} onSave={(f) => kept(group, "Saved", costs.call("sharedcosts.cost.update.v1", { id: dialog.entry.id, ...f }, { read: dialog.entry }))} />)
    : dialog.kind === "question" ? <AskDialog desk={desk} group={group} entry={dialog.entry} onClose={close} onAsk={(text) => question(group, dialog.entry, text)} />
    : dialog.kind === "explain" ? <ExplainDialog desk={desk} group={group} person={dialog.person} onEntry={(entry) => setDialog({ kind: "entry", entry })} onClose={close} />
    : dialog.kind === "payment" ? <PaymentForm desk={desk} group={group} onClose={close} onSave={(f) => kept(group, "Wrote down:", costs.call("sharedcosts.payment.add.v1", { group: group.id, ...f }))} />
    : dialog.kind === "people" ? <PeopleDialog desk={desk} group={group} onClose={close} onNotMe={() => { close(); iAm(group, null); }} />
    : dialog.kind === "share" ? <ShareDialog group={group} place={sharing?.place ?? ""} onClose={close} onShare={async () => { await team?.share(group.id); close(); tell(`Shared ${group.name} with ${team?.place}.`); await refresh(); }} />
    : dialog.kind === "stop" ? <StopDialog group={group} onClose={close} onStop={async () => { await team?.stop(group.id); close(); tell(`${group.name} is yours alone again.`); await refresh(); }} />
    : dialog.kind === "deleted" ? team && <DeletedCosts desk={desk} team={team} group={group} place={sharing?.place ?? ""} onClose={close} onBack={async (item) => { await team.bringBack(group.id, item); setTold(null); await refresh(); }} />
    : dialog.kind === "edit" ? <EditGroupDialog group={group} onClose={close} onSave={async (v) => { const r = await costs.call("sharedcosts.group.update.v1", { group: group.id, ...v }); close(); tell("Group saved.", r.undo, group.budget && !r.group.budget ? NO_BUDGET : undefined); await refresh(); }} />
    : dialog.kind === "day" ? <DayDialog desk={desk} group={group} onClose={close} onSave={async (day) => { const r = await costs.call("sharedcosts.group.update.v1", { group: group.id, settleBy: day }); close(); tell(day ? `${settleWords(day, today)}.` : "No day to settle up by any more.", r.undo); await refresh(); }} />
    : dialog.kind === "budget" ? <BudgetDialog desk={desk} group={group} onClose={close} onSave={async (budget) => { const r = await costs.call("sharedcosts.group.update.v1", { group: group.id, ...budget }); close(); tell(r.group.budget ? `${budgetIn(r.group, desk.say, today)}.` : "No budget any more.", r.undo); await refresh(); }} />
    : dialog.kind === "spending" ? <SpendingDialog desk={desk} group={group} onClose={close} onSave={async (on) => { const r = await costs.call("sharedcosts.group.update.v1", { group: group.id, intoSpending: on }); close(); tell(on ? "Your shares go into Spending from today." : "Your shares no longer go into Spending. What is there stays.", r.undo); await refresh(); }} />
    : <SummaryDialog desk={desk} group={group} asked={dialog.kind === "summary" ? dialog.asked : undefined} myName={lists?.myName ?? null} onClose={close} />
  ));

  return (
    <main ref={root} class="page mini-root" data-page-scroll>
      <div ref={column} class="column" data-wide={group?.entries.length ? "" : undefined} aria-busy={!lists && !error}>
        {!openId && <h1 class="sr-only">{TITLE}</h1>}
        {!lists || (openId && !group) ? (error ? <EmptyPanel fill kind="error" title="Your groups could not be read" body={error} action={{ label: "Try again", onClick: () => void refresh() }} /> : <div class="waiting"><Skeleton width="40%" height={24} /><Skeleton height={48} radius={10} /><Skeleton height={48} radius={10} /></div>) : (
          <>
            {error && <Banner tone="danger" role="alert" action={<Button size="sm" onClick={() => void refresh()}>Try again</Button>}>{error}</Banner>}
            {group && looking ? (
              <InsightsPage key={`${group.id} ${insights?.period}`} desk={desk} group={group} start={insights?.period} onBack={() => look(null)} onEntry={(entry) => setDialog({ kind: "entry", entry })} onExplain={(person) => setDialog({ kind: "explain", person })} onBudget={group.archived || (group.shared && !sharing?.canWrite) ? undefined : () => setDialog({ kind: "budget" })} onCopy={(asked) => setDialog({ kind: "summary", asked })} onPrint={(o) => void print(group, o)} />
            ) : group ? (
              <GroupPage key={group.id} desk={desk} group={group} sharing={sharing} onWho={(p) => iAm(group, p)} newest={newest} onBack={() => back()} onAsk={(a) => ask(group, a)} onEntry={(entry) => setDialog({ kind: "entry", entry })} onRemove={(e) => void remove(group, e)} onSpend={(e) => void toSpending(e)} onConfirm={(e, came) => void confirm(group, e, came)} onQuestion={(entry, on) => { if (on) setDialog({ kind: "question", entry }); else void unask(group, entry); }} onRight={(e) => void right(group, e)} onAgain={(e) => void again(group, e)} onExplain={(person) => setDialog({ kind: "explain", person })} onInsights={() => look(group.id)}
                onPaid={(p) => void run(`paid ${p.from} ${p.to}`, async () => {
                  const r = await costs.call("sharedcosts.payment.add.v1", { group: group.id, from: p.from, to: p.to, amount: p.amount, owed: true });
                  return { text: `Wrote down: ${wordsOf(group, r.entry)}, ${amountOf(r.entry)}.`, undo: r.undo };
                })} />
            ) : <GroupsPage lists={lists} today={today} first={{ usual: homeCurrency, asked: first, onKeep: keepFirst }} onOpen={show} onAdd={() => setDialog({ kind: "new" })} onImport={() => setDialog({ kind: "import" })} />}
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
