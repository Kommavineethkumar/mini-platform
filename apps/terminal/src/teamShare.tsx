// Sharing a command, a snippet or a runbook with the workspace, the app's part: App.tsx calls `useTeamShare` once and places what it returns.
// In a personal workspace all of it is absent and no room is opened. The dialogs and the list are loaded when one is first opened.
import { mini, type CollabScope, type MiniShared, type SharedInfo, type SharedItem } from "@mini/sdk";
import { IconButton, MenuItem } from "@mini/kit";
import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { CmdEntry } from "./cmdLog";
import { draftOfCommand, draftOfSnippet, draftOfText, plainName, shareKey, shareTitle, type Draft, type SnippetDraft } from "./commandShare";
import { bookId, draftOfCommands, looksLikeBook, newStep, type BookDraft } from "./runbook";
import { putAtPrompt } from "./commandLabs";
import { copyToClipboard, type LiveSession } from "./live";
import { newsAt, openShareRoom, type ShareRoom, type TeamShare, type TeamSnippet } from "./shareRoom";
import { keepFollowed, openEvent, scheduleHere, toSchedule, usePlannedEvent, wasFollowed } from "./onSchedule";
import { wayBack } from "./plan";
import type { Planning } from "./PlanTime";
import type { NoteDraft } from "./RunThroughs";
import { maskedText } from "./secretCover";
import type { SuggestDraft } from "./suggest";

type Views = Pick<typeof import("./ShareDialog"), "ShareDialog" | "ShareSnippetDialog"> & Pick<typeof import("./SharedPanel"), "SharedPanel" | "ReadShare">
  & Pick<typeof import("./RunbookPanel"), "RunbookPanel"> & Pick<typeof import("./RunbookDialog"), "RunbookDialog"> & Pick<typeof import("./RunbookPick"), "RunbookPick"> & Pick<typeof import("./PlanTime"), "PlanDialog">;
let views: Views | null = null;
const loadViews = async (): Promise<void> => {
  const [a, b, c, d, e, f] = await Promise.all([import("./ShareDialog"), import("./SharedPanel"), import("./RunbookPanel"), import("./RunbookDialog"), import("./RunbookPick"), import("./PlanTime")]);
  views = { ShareDialog: a.ShareDialog, ShareSnippetDialog: a.ShareSnippetDialog, SharedPanel: b.SharedPanel, ReadShare: b.ReadShare, RunbookPanel: c.RunbookPanel, RunbookDialog: d.RunbookDialog, RunbookPick: e.RunbookPick, PlanDialog: f.PlanDialog };
};

/** When this person last looked, by workspace: the time the newest thing they saw reached it, by the workspace's own clock. */
const LOOKED_KEY = "shared-looked/v1";
type Looked = Record<string, number>;
const readLooked = (v: unknown): Looked => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, number] => typeof e[1] === "number")) : {});

/** The team Terminal is open in, or null: a personal workspace, or a Mini that has no rooms. */
function teamScope(): CollabScope | null {
  try { const s = (mini as Partial<typeof mini>).collab?.scope(); return s && s.kind !== "personal" && s.self?.id ? s : null; } catch { return null; }
}

/** `mini.shared`, when this Mini has it. */
const sharedApi = (): MiniShared | undefined => (mini as Partial<typeof mini>).shared;
/** For the team's "What changed": what this person did by hand and the workspace has now, never what is in it. `item`: when it may not be the one on show. */
const did = (words: string, item?: SharedItem) => sharedApi()?.did?.(words, item);

export interface TeamShareDeps {
  session(): LiveSession | undefined;
  activeId: string | null;
  over: boolean;
  shellIntegration(): boolean;
  broadcasting(): boolean;
  showTerminal(id: string): void;
  /** The list opens, so another one at the right goes. */
  opening(): void;
}

/** The team's snippets, for the snippet list. */
export interface TeamSnippets {
  /** The workspace or project. */
  name: string;
  list: readonly TeamSnippet[];
  /** This person may share too. */
  canShare: boolean;
  /** Opens the dialog that shows what would go. */
  onShare(s: Pick<TeamSnippet, "name" | "text">): void;
  onChange(s: TeamSnippet): void;
  onStop(s: TeamSnippet): void;
  /** Only when they could not be reached. */
  onRetry?: (() => void) | undefined;
}

export interface TeamShareApp {
  /** Terminal is open in a team workspace where this person may share. */
  canShare: boolean;
  /** The list is open beside or over the terminal. */
  open: boolean;
  hide(): void;
  shareLast(): void;
  shareEntry(e: CmdEntry): void;
  shareText(text: string): void;
  /** Pick from what this terminal ran, for a new runbook. */
  bookOfCommands(): void;
  /** New params of this view: they may lead to a runbook. */
  openFrom(params: unknown): void;
  /** Absent in a personal workspace. */
  snippets: TeamSnippets | undefined;
  /** Put a teammate's command at the prompt, where it waits for Enter. False when it was not, and the person has been told why. */
  put(command: string, before?: () => void): Promise<boolean>;
  /** "Shared by your team", for the tab bar: how the list is reached, and where it says that something is new. */
  button: JSX.Element | null;
  /** The same in More, where a narrow tab bar has no room for the button. */
  row(close: () => void): JSX.Element | null;
  panel: JSX.Element | null;
  dialog: JSX.Element | null;
}

export function useTeamShare(d: TeamShareDeps): TeamShareApp {
  const [scope, setScope] = useState(teamScope);
  const [room, setRoom] = useState<ShareRoom | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [turn, setTurn] = useState(0);
  const [looked, setLooked] = useState<Looked | null>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [snippet, setSnippet] = useState<SnippetDraft | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  /** The runbook that is open in the list's place. */
  const [bookAt, setBookAt] = useState<string | null>(null);
  const [writingBook, setWritingBook] = useState<BookDraft | null>(null);
  /** The commands that steps are picked from. */
  const [picking, setPicking] = useState<{ entries: readonly CmdEntry[]; cover: ((text: string) => string) | undefined; /** The runbook they are added to, as it is written. */ into?: BookDraft | undefined } | null>(null);
  /** The runbook a time is being picked for. */
  const [planning, setPlanning] = useState<Planning | null>(null);
  /** Runbooks being written, by workspace: moving to another one and back does not lose the words. They stay on this device. */
  const unsent = useRef(new Map<string, BookDraft>());
  /** Suggestions being written, by the command they are for. */
  const tips = useRef(new Map<string, SuggestDraft>());
  /** Notes on steps being written, by runbook: one in each. */
  const noting = useRef(new Map<string, NoteDraft>());
  /** The row the list goes back to. */
  const cameFrom = useRef<string | null>(null);
  /** One for each "Undo" that may still be on the screen (Mini shows four notices at most), the newest last. */
  const undo = useRef<(() => Promise<void>)[]>([]);
  /** The room while it opens, for a share that is pressed before it has. */
  const opening = useRef<Promise<ShareRoom | null>>(Promise.resolve(null));
  const now = useRef(d);
  now.current = d;
  const key = scope?.key ?? null, name = plainName(scope?.label.project || scope?.label.workspace) || "your team";

  useEffect(() => {
    const again = () => setScope(teamScope());
    again();
    try { return (mini as Partial<typeof mini>).collab?.onScope(again); } catch { return undefined; }
  }, []);
  useEffect(() => { if (key) void mini.kv.get(LOOKED_KEY).then((v) => setLooked(readLooked(v)), () => setLooked({})); }, [key]);

  // One room for each workspace Terminal is open in. Another workspace: what was open belonged to the one before.
  useEffect(() => {
    if (!key) return;
    let live = true, mine: ShareRoom | null = null, offs: (() => void)[] = [];
    setFailed(false);
    const wait = openShareRoom(mini.collab).then((r) => {
      // The workspace can change while a room opens.
      if (!r || !live || r.scope !== key) { r?.close(); return null; }
      mine = r;
      offs = [r.onChange(() => setTurn((n) => n + 1)), r.onRefused((why, back) => {
        // What was written comes back to its field, unless something else is being written there.
        for (const t of back.tips) if (!tips.current.has(t.share)) tips.current.set(t.share, { command: t.command, note: t.note });
        const book = back.books[0], command = back.commands[0];
        if (book && !unsent.current.has(key)) { unsent.current.set(key, book); if (!writing.current) inDialog(() => { if (live) setWritingBook(book); }); }
        else if (command && !writing.current) inDialog(() => { if (live) setDraft({ ...command, command: command.command || (command.run ? "" : null), covered: 0 }); });
        for (const n of back.notes) { const at = r.runbooks().find((b) => bookId(b.key) === n.book)?.key; if (at && !noting.current.has(at)) noting.current.set(at, { step: n.step, text: n.text }); }
        setTurn((n) => n + 1);
        mini.ui.toastError(why);
      })];
      setRoom(r);
      return r;
    });
    opening.current = wait.catch(() => { if (live) setFailed(true); return null; });
    return () => { live = false; for (const off of offs) off(); mine?.close(); setRoom(null); };
  }, [key, tries]);
  useEffect(() => () => { setOpen(false); setDraft(null); setSnippet(null); setReading(null); setBookAt(null); setWritingBook(null); setPicking(null); setPlanning(null); undo.current = []; }, [key]);
  useEffect(() => {
    const kept = key ? unsent.current.get(key) : undefined;
    let live = true;
    if (kept) inDialog(() => { if (live) setWritingBook(kept); });
    return () => { live = false; };
  }, [key]);

  const shares = useMemo(() => room?.list() ?? [], [room, turn]);
  const snippets = useMemo(() => room?.snippets() ?? [], [room, turn]);
  const books = useMemo(() => room?.runbooks() ?? [], [room, turn]);
  const last = key && looked ? looked[key] ?? 0 : Number.POSITIVE_INFINITY;
  /** What came since this is marked as new for as long as the list is open, also when a runbook stood in its place for a while. */
  const lookedAt = useRef(last);
  if (!open || lookedAt.current === Number.POSITIVE_INFINITY) lookedAt.current = last;
  /** When what teammates added came. */
  const news = [...shares.map(newsAt), ...books.filter((b) => !b.mine).map((b) => b.got)];
  const seen = Math.max(0, ...news);
  // While the list is open, what comes is seen. A runbook stands over it.
  const listed = open && !bookAt;
  useEffect(() => {
    if (!listed || !key || !looked || seen <= (looked[key] ?? 0)) return;
    const next = Object.fromEntries([...Object.entries(looked).filter(([k]) => k !== key), [key, seen]].slice(-50)) as Looked;
    setLooked(next);
    void mini.kv.set(LOOKED_KEY, next).catch(() => { /* the count comes back next time */ });
  }, [listed, key, looked, seen]);

  const takeFocus = useRef(false);
  const show = () => {
    takeFocus.current = true;
    void loadViews().then(() => { now.current.opening(); setOpen(true); }, () => mini.ui.toastError("Could not open the list. Try again."));
  };
  const close = useCallback(() => { setOpen(false); setBookAt(null); cameFrom.current = null; now.current.session()?.focus(); }, []);

  // The buttons of the toasts: Show after sharing, Undo after Stop sharing.
  const toasts = useRef<Record<string, () => void>>({});
  toasts.current = {
    Show: () => { if (key) { setBookAt(null); show(); } },
    Undo: () => { undo.current.pop()?.().catch((e: Error) => mini.ui.toastError(e.message)); },
  };
  useEffect(() => key ? mini.on("command", (c: { name?: string; args?: unknown }) => {
    const a = (c.args as { action?: unknown } | undefined)?.action;
    if (c.name === "toast.action" && (a === "Show" || a === "Undo")) toasts.current[a]?.();
  }) : undefined, [key]);

  const retry = () => setTries((n) => n + 1);
  const inDialog = (show: () => void) => { void loadViews().then(show, () => mini.ui.toastError("Could not open this. Try again.")); };
  const compose = (next: Draft) => inDialog(() => setDraft(next));
  const shareEntry = (e: CmdEntry) => compose(draftOfCommand(e, d.session()?.log?.output(e) ?? null, Date.now()));
  const nothingRan = (words: string) => mini.ui.toast(d.shellIntegration() ? words : "Terminal can't see your commands. Turn on Shell integration in its settings, then open a new session");
  const shareLast = () => {
    const last = d.session()?.last, e = last?.entry;
    if (last && e) compose(draftOfCommand(e, last.output(e), Date.now()));
    else nothingRan("There is no command to share yet. Run one first");
  };
  const bookOfCommands = (into?: BookDraft) => {
    const s = d.session(), entries = [...s?.last?.log.entries ?? []];
    if (entries.some((e) => e.command !== null)) inDialog(() => { if (into) setWritingBook(into); setPicking({ entries, cover: s?.covering ? maskedText : undefined, into }); });
    else nothingRan("There are no commands to pick from yet. Run one first");
  };
  /** The ticked commands as steps, after those that were written already. */
  const picked = (commands: string[], into: BookDraft | undefined) => {
    const made = draftOfCommands(commands), next = into ? { ...into, steps: [...written(into), ...made.steps] } : made;
    if (key && into && unsent.current.has(key)) unsent.current.set(key, next);
    setPicking(null); setWritingBook(next);
  };
  const canShare = !!scope?.capabilities.canWrite && (room ? room.canWrite() : true);
  const V = views;

  // The one open to read is an item of Mini's: who else has it open, its discussion, handing it over. Not while it is still on this
  // device alone, or lies under the dialog of one that is being shared.
  const read = reading ? shares.find((s) => s.key === reading) : undefined;
  const [looking, setLooking] = useState(true), found = !!read || !!bookAt;
  useEffect(() => (found ? mini.onActive(setLooking) : undefined), [found]);
  const book = open && bookAt ? books.find((b) => b.key === bookAt) : undefined;
  const item = read ? { key: read.key, waiting: read.waiting, title: shareTitle(read, 80) } : reading ? undefined : book;
  const named = item && !item.waiting && !draft && !snippet && !writingBook && !picking && !planning && looking && room?.scope === key ? item : undefined;
  const itemKey = named?.key, title = named?.title;
  useEffect(() => { sharedApi()?.show(itemKey && title ? { key: itemKey, title } : null); }, [itemKey, title]);
  useEffect(() => () => sharedApi()?.show(null), []);
  const [info, setInfo] = useState<SharedInfo | null>(null);
  useEffect(() => sharedApi()?.onInfo(setInfo), []);
  // A teammate's link. It can come before the room has loaded: what opens says so until then. A share being written stays on top.
  const writing = useRef(false);
  writing.current = !!draft || !!snippet || !!writingBook || !!picking || !!planning;
  const openShared = (k: string) => {
    const what = looksLikeBook(k) ? "runbook" : "command";
    if (!teamScope()) { mini.ui.toastError(`That ${what} is shared with a team. Switch to that workspace, then open it again.`); return; }
    if (writing.current) mini.ui.toast(`The shared ${what} opens when you are done here`);
    if (what === "command") { inDialog(() => setReading(k)); return; }
    takeFocus.current = !writing.current;
    inDialog(() => { now.current.opening(); setReading(null); setBookAt(k); setOpen(true); });
  };
  useEffect(() => sharedApi()?.onOpen(openShared), []);
  // From the event in Schedule. It carries ids only, and leads to what is shared here now, or says that it is not.
  const newest = useRef<unknown>(null);
  /** `first`: what this pane was opened with. A press is followed once, so a pane that Mini brings back later does not go there again. */
  const openFrom = async (params: unknown, first = false) => {
    newest.current = params;
    const to = wayBack(params, undefined)?.key;
    if (!to || (first && (await wasFollowed(to) || newest.current !== params))) return;
    void keepFollowed(to);
    const at = wayBack(params, teamScope()?.projectId);
    if (at && (at.here || !teamScope())) openShared(at.key); // which says so in a personal workspace
    else if (at) mini.ui.toastError("That runbook is shared somewhere else in this workspace. Switch there, then open it again.");
  };
  useEffect(() => { void openFrom(mini.view.params, true); return () => { newest.current = null; }; }, []);
  const myPlan = book?.plans.find((p) => p.mine && p.when > Date.now());
  const event = usePlannedEvent(canShare ? book?.key : undefined, myPlan?.when);
  const talk = named && info?.available ? { count: info.comments, open: () => sharedApi()?.discuss() } : undefined;
  const reach = async (): Promise<ShareRoom> => {
    const to = room ?? await opening.current;
    if (to) return to;
    retry();
    throw new Error("Your team's list could not be reached. Check your connection and try again.");
  };
  const sent = (waits: boolean, done = `Shared with ${name}`) => (waits ? `You are offline. It goes out to ${name} when you are back online` : done);
  const send = async (what: Parameters<ShareRoom["share"]>[0]) => {
    const sending = draft, at = shareKey(scope?.self?.id ?? ""), to = await reach(), waits = await to.share(what, at);
    setDraft((d) => (d === sending ? null : d));
    const s = waits || teamScope()?.key !== key ? undefined : to.list().find((x) => x.key === at);
    if (s) did(s.run ? "shared a command" : "shared some text", { key: at, title: shareTitle(s, 80) });
    mini.ui.toast(sent(waits), "Show");
  };
  const sendSnippet = async (what: Parameters<ShareRoom["shareSnippet"]>[0], at?: string) => {
    const sending = snippet, waits = await (await reach()).shareSnippet(what, at);
    setSnippet((d) => (d === sending ? null : d));
    mini.ui.toast(sent(waits, sending?.key ? `Changed for ${name}` : undefined));
  };
  const changing = async (f: () => Promise<unknown>) => { try { await f(); } catch (e) { mini.ui.toastError((e as Error).message); } };
  /** `f` answers with what takes it back. */
  const undoable = (f: () => Promise<(() => Promise<void>) | undefined> | undefined, said: string) => changing(async () => {
    const back = await f();
    if (back) { undo.current = [...undo.current.slice(-3), back]; mini.ui.toast(said, "Undo"); }
  });
  const takeBack = (s: Pick<TeamShare, "key">) => undoable(async () => {
    const was = room?.list().find((x) => x.key === s.key), title = was ? shareTitle(was, 80) : room?.runbooks().find((b) => b.key === s.key)?.title;
    const back = await room?.stop(s.key);
    if (!back || !title) return back;
    // The team's What changed list still holds this person's line with the command in it: a line for the same thing takes its place.
    did("stopped sharing it", { key: s.key, title: "Something from Terminal" });
    return async () => { await back(); did("shared it again", { key: s.key, title }); };
  }, event && s.key === book?.key ? "Stopped sharing. The event is still on your Schedule" : "Stopped sharing");
  /** One that is open closes at the press: it is gone from the room before the answer comes. */
  const stop = (s: Pick<TeamShare, "key">) => { setReading(null); setBookAt((k) => (k === s.key ? null : k)); void takeBack(s); };
  const suggest = async (to: string, what: SuggestDraft) => {
    const waits = await (await reach()).suggest(to, what);
    if (!waits) did("suggested a command");
    mini.ui.toast(sent(waits));
  };
  const openBook = (k: string | null) => { cameFrom.current = bookAt; takeFocus.current = true; setBookAt(k); };
  const doneWriting = () => { if (key) unsent.current.delete(key); setWritingBook(null); };
  const sendBook = async (what: BookDraft) => {
    const at = key, { key: to, waits } = await (await reach()).shareRunbook(what, what.key);
    if (at) unsent.current.delete(at);
    // The workspace can change while it goes.
    if (teamScope()?.key !== at) return;
    setWritingBook(null);
    if (!waits) did(what.key ? "changed the runbook" : "shared a runbook", { key: to, title: plainName(what.title) });
    openBook(to);
    if (!open) { now.current.opening(); setOpen(true); }
    mini.ui.toast(sent(waits, what.key ? `Changed for ${name}` : undefined));
  };
  /** The runbook at `k` as the workspace has it now, or undefined while something of it, or of this run-through, still waits here or Terminal has moved on. */
  const arrived = (k: string) => teamScope()?.key !== key ? undefined : room?.runbooks().find((b) => b.key === k && !b.waiting && !b.started?.waiting && !b.steps.some((s) => s.ticks.some((t) => t.waiting)));
  const tick = (k: string, step: string, on: boolean) => changing(async () => {
    await room?.tick(k, step, on);
    const b = on ? arrived(k) : undefined;
    if (b && b.done === b.steps.length) did("ticked off the last step", { key: k, title: b.title });
  });
  const startOver = (k: string) => undoable(async () => {
    const back = await room?.startOver(k), b = arrived(k);
    if (b) did("started it over", { key: k, title: b.title });
    return back;
  }, "Started over");
  const note = async (k: string, step: string, text: string) => {
    const old = room?.runbooks().find((b) => b.key === k)?.steps.find((s) => s.id === step)?.notes.some((n) => n.mine);
    const waits = await (await reach()).note(k, step, text), b = old || waits ? undefined : arrived(k);
    if (b) did("added a note to a step", { key: k, title: b.title });
    mini.ui.toast(sent(waits, old ? `Changed for ${name}` : undefined));
  };
  /** `f` puts it in Schedule's form, when the person has no event for it yet. */
  const inSchedule = (b: { key: string; title: string }, when: number) => changing(() => toSchedule(b, when, scope?.projectId));
  const plan = async (p: Planning, when: number) => {
    const waits = await (await reach()).plan(p.key, when);
    if (teamScope()?.key !== key) return;
    setPlanning((now) => (now === p ? null : now));
    if (!waits) did(p.was ? "changed when it is planned" : "planned a time for it", { key: p.key, title: p.title });
    mini.ui.toast(sent(waits, p.was ? `Changed for ${name}` : `Planned for ${name}`));
    if (p.schedule && !p.event) void inSchedule(p, when);
  };
  const openPlan = async (b: { key: string; title: string }, was: number | undefined) => {
    const schedule = await scheduleHere();
    // The person may have moved on while Mini answered.
    if (teamScope()?.key === key) inDialog(() => setPlanning({ key: b.key, title: b.title, was, event: event ?? undefined, schedule }));
  };
  const state = failed ? "failed" : room?.status ?? "loading";
  const unseen = listed ? 0 : news.filter((t) => t > last).length;
  /** Someone who may only look has no use for the button before there is something to see. */
  const offered = !!key && (canShare || open || shares.length + books.length > 0);
  const put = async (command: string, before = () => setReading(null)) => {
    const pane = d.session();
    // A tab in a line would ask the shell to complete it.
    if (!pane || !(await putAtPrompt(pane, command.includes("\n") ? command : command.replaceAll("\t", " "), d.broadcasting(), () => { before(); if (d.activeId) d.showTerminal(d.activeId); }))) return false;
    if (d.over) setOpen(false);
    // After the dialog has given the keyboard back to the row it came from.
    setTimeout(() => { if (now.current.session() === pane) pane.focus(); }, 0);
    return true;
  };

  return {
    canShare: !!key && canShare, open: open && !!key && !!V, hide: () => setOpen(false),
    shareLast, shareEntry, shareText: (text) => compose(draftOfText(text)), bookOfCommands: () => bookOfCommands(), openFrom: (params) => void openFrom(params), put,
    snippets: key ? {
      name, list: snippets, canShare, onStop: (s) => void takeBack(s), onRetry: failed ? retry : undefined,
      onShare: (s) => inDialog(() => setSnippet(draftOfSnippet(s))), onChange: ({ key: at, name: called, text }) => inDialog(() => setSnippet({ key: at, name: called, text, covered: 0 })),
    } : undefined,
    button: offered ? (
      <span class="teambtn" data-new={unseen ? "" : undefined}>
        <IconButton icon="users" label={unseen ? `Shared by your team, ${unseen} new` : "Shared by your team"} expanded={open} onClick={() => { if (open) close(); else show(); }} />
      </span>
    ) : null,
    row: (done) => (offered ? <MenuItem icon="users" sub={unseen ? `${unseen} new` : undefined} onClick={() => { done(); show(); }}>Shared by your team</MenuItem> : null),
    panel: !open || !key || !V || !looked ? null : bookAt ? <V.RunbookPanel key={bookAt} book={book} state={state} canShare={canShare} over={d.over} focus={takeFocus.current} discuss={talk}
      onTick={(s, on) => void tick(bookAt, s.id, on)}
      onStartOver={() => void startOver(bookAt)}
      notes={canShare ? {
        team: name, offline: room?.status === "offline", kept: () => noting.current.get(bookAt),
        onWrite: (d) => { if (d) noting.current.set(bookAt, d); else { noting.current.delete(bookAt); setTurn((n) => n + 1); } },
        onShare: (step, text) => note(bookAt, step, text),
        onTake: (step) => void undoable(() => room?.takeNote(bookAt, step), "Took back your note"),
      } : undefined}
      plans={canShare && book ? {
        team: name, event,
        onPlan: () => void openPlan(book, book.plans.find((p) => p.mine)?.when),
        onTakeOff: () => void undoable(() => room?.unplan(book.key), event ? "Took your plan off. The event is still on your Schedule" : "Took your plan off"),
        onTell: (when) => void changing(() => plan({ key: book.key, title: book.title, was: when, schedule: false }, when)),
        onSchedule: () => { if (event) openEvent(event); else if (myPlan) void inSchedule(book, myPlan.when); },
      } : undefined}
      onForget={(run) => void undoable(() => room?.forget(bookAt, run), "Removed")}
      onPut={d.activeId ? (command) => void put(command, () => {}) : undefined}
      onChange={(b) => setWritingBook({ key: b.key, title: b.title, steps: b.steps.map(({ id, text, command }) => ({ id, text, command })) })}
      onStop={stop} onRetry={retry} onBack={() => openBook(null)} onClose={close} />
      : <V.SharedPanel key={key} shares={shares} books={books} from={cameFrom.current} state={state} canShare={canShare} lookedAt={lookedAt.current} over={d.over} focus={takeFocus.current}
      onRead={(s) => setReading(s.key)} onOpenBook={(b) => openBook(b.key)} onNewBook={() => setWritingBook(unsent.current.get(key) ?? { title: "", steps: [newStep()] })} onShareLast={shareLast} onRetry={retry} onClose={close} />,
    dialog: !key || !V ? null
      : draft ? <V.ShareDialog draft={draft} team={name} offline={room?.status === "offline"} makesWay={room?.makesWay ?? none} onShare={send} onClose={() => setDraft(null)} />
      : snippet ? <V.ShareSnippetDialog draft={snippet} team={name} offline={room?.status === "offline"} mine={snippets.filter((s) => s.mine)} onShare={sendSnippet} onClose={() => setSnippet(null)} />
      : picking ? <V.RunbookPick entries={picking.entries} cover={picking.cover} steps={picking.into && written(picking.into).length} onPick={(c) => picked(c, picking.into)} onClose={() => setPicking(null)} />
      : planning ? <V.PlanDialog plan={planning} team={name} offline={room?.status === "offline"} onPlan={(when) => plan(planning, when)} onClose={() => setPlanning(null)} />
      : writingBook ? <V.RunbookDialog key={key} draft={writingBook} kept={unsent.current.get(key) === writingBook} team={name} offline={room?.status === "offline"} onWrite={(b) => unsent.current.set(key, b)} onCommands={bookOfCommands} onShare={sendBook} onClose={doneWriting} />
      : reading ? <V.ReadShare key={reading} share={read} state={state} discuss={talk}
          onRetry={retry} onStop={stop} onClose={() => setReading(null)}
          onCopy={(text, said) => { void copyToClipboard(text).then((ok) => (ok ? mini.ui.toast(said) : mini.ui.toastError("Could not copy"))); }}
          onPut={d.activeId ? (command) => void put(command) : undefined}
          suggest={canShare ? {
            team: name, offline: room?.status === "offline", kept: () => tips.current.get(reading),
            onWrite: (words) => { if (words) tips.current.set(reading, words); else tips.current.delete(reading); },
            onShare: (what) => suggest(reading, what),
            onWorked: (s) => void changing(async () => { await room?.setWorked(reading, s); if (s && room?.status === "live") did("marked what worked"); }),
            onStop: (s) => void takeBack(s),
          } : undefined} />
      : null,
  };
}
const none = () => [];
const written = (b: BookDraft) => b.steps.filter((s) => s.text.trim() || s.command.trim());
