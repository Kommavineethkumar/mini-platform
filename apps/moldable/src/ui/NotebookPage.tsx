import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Dialog, ErrorNote, Field, MenuItem, MenuSep, TextArea, useListMotion } from "@mini/kit";
import { exportFromPage, MOLDABLE_EXPORT_LABEL } from "../core/builderExport";
import { backlinks, copyPage, copyTitle, fromMarkdown, newSnippet, toMarkdown, type Page, type Snippet, type SnippetKind } from "../core/notebook";
import type { Services, SurfaceProps } from "../services";
import { countsSaid, isNow, type PageRun, type TeamRun } from "../core/pageRuns";
import type { Change } from "../core/pageSeen";
import { answersMark, askedOn, missingSaid, nameProblem, olderSaid, readersOf, takenOn, usedBy } from "../core/questions";
import type { Pin } from "../core/pins";
import { secretLine } from "../core/teamPages";
import type { TeamBook } from "../teamBook";
import { tellTeam } from "../teamDid";
import type { Place, TeamPins } from "../teamPins";
import { AskTeam, type Refused } from "./AskTeam";
import { ConfirmDialog } from "./ConfirmDialog";
import { DiscussButton } from "./DiscussButton";
import { useFocusAfter, useKeptFocus } from "./hooks";
import { MadeViews } from "./MadeViews";
import { MenuButton } from "./MenuButton";
import type { PageEdits } from "./pageEdits";
import { PageNews, SnippetNews, usePageSeen } from "./PageNews";
import { PageRuns, ShareRun } from "./PageRuns";
import { PinResult } from "./PinResult";
import { SnippetView } from "./SnippetView";
import { hasResult, useSnippetRuns, type DoneRun } from "./snippetRuns";
import { useExamples } from "./useExamples";
import type { Discussion } from "./useShared";
import { useTeamPins } from "./useTeam";

interface Props {
  page: Page;
  pages: Page[];
  services: Services;
  inspect: SurfaceProps["inspect"];
  /** Null where the page may only be read. */
  edits: PageEdits | null;
  onOpenTitle(title: string): void;
  onOpenPage(id: string): void;
  /** A page of the person's own. */
  own?: {
    /** Text typed in Import markdown, kept by the notebook so that opening another page does not drop it. */
    markdown: string;
    onMarkdown(text: string): void;
    /** A page made from this one or from markdown: added to the notebook and opened. */
    onAdd(page: Page): void;
    onDelete(): void;
    /** Keeps the page at the top of the list, or no longer. */
    onPin(): void;
    /** Only in a team, for a person who may add to it. */
    onShare?(): void;
  };
  /** A page the team shares. */
  shared?: {
    book: TeamBook;
    team: string;
    /** Who shared it. */
    by: string;
    /** Mini's discussion of the page, when there is one to open. */
    talk: Discussion | undefined;
    /** Copy it among the person's own pages. */
    onKeep(): void;
    /** Take it away from everyone. */
    onRemove(): void;
  };
}

const ADD: [SnippetKind, string][] = [["text", "Text"], ["script", "Script"], ["example", "Example"]];

export function NotebookPage({ page, pages, services, inspect, edits, onOpenTitle, onOpenPage, own, shared }: Props) {
  const { copy } = services;
  const book = shared?.book;
  // What teammates wrote runs in a workbench of its own, so it never meets the person's Play, examples or views.
  const session = useMemo(() => (shared && services.team ? services.team.session() : services.session), [services, page.id]);
  const examples = useExamples(session);
  const { runs, run, runPage, stop } = useSnippetRuns(session);
  const pins = useTeamPins(shared && services.team), pinned = pins?.book;
  const [pinning, setPinning] = useState<{ part: string; run: DoneRun }>();
  // What came of the last "Run page", until it is shared or run again, and the one the dialog to share it is open for.
  const [ran, setRan] = useState<PageRun>();
  const [telling, setTelling] = useState<PageRun>();
  const lastRun = useRef(0);
  const [dialog, setDialog] = useState<"delete" | "import" | "ask">();
  // The question being changed, as it read when the dialog opened: a teammate may change or delete it meanwhile.
  const [changing, setChanging] = useState<Snippet>();
  // What a teammate left here, while who looks after the team is asked whether it can go.
  const [clearing, setClearing] = useState<Pin | TeamRun>();
  const [note, setNote] = useState("");
  // The snippet deleted last and where it stood, until it is put back or something else is said.
  const [gone, setGone] = useState<{ snippet: Snippet; at: number; after?: string }>();
  // Takes back the last putting back of earlier words, until something else is said.
  const [undo, setUndo] = useState<{ run(): void }>();
  const say = (text: string, back?: () => void) => { setNote(text); setGone(undefined); setUndo(back && { run: back }); };
  const seen = usePageSeen(book, page.id, services.team?.items);
  const [showing, setShowing] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  // The keyboard goes to a snippet that was added, copied or put back (the button that did it is elsewhere on the page), and to
  // the one the person's own words went to when a teammate changed the same words. `write`: start in its text.
  const landing = useRef<{ id: string; write?: boolean; caret?: number } | null>(null);
  const part = (id: string) => [...(list.current?.querySelectorAll<HTMLElement>(".sf-snip") ?? [])].find((x) => x.dataset.part === id);
  useLayoutEffect(() => {
    const to = landing.current, at = to && part(to.id), field = at?.querySelector<HTMLTextAreaElement>("textarea");
    if (!to || !at) return;
    landing.current = null;
    (field ?? at).focus();
    if (field && to.caret !== undefined) field.setSelectionRange(to.caret, to.caret);
  });
  useKeptFocus(list);
  const focusAfter = useFocusAfter();
  useLayoutEffect(() => {
    if (!book) return;
    book.at(page.id);
    const off = book.onMoved((from, to) => {
      const at = document.activeElement;
      if (at instanceof HTMLTextAreaElement && part(from)?.contains(at)) landing.current = { id: to, write: true, caret: at.selectionStart };
    });
    return () => { off(); book.at(null); };
  }, [book, page.id]);
  // A snippet that is added, moved up or down, or deleted goes there; the others make room.
  useListMotion(list, page.snippets.map((s) => s.id), { selector: ":scope > .sf-snip" });
  const linked = useMemo(() => backlinks(pages, page.title), [pages, page.title]);

  const insert = (made: Snippet, at: number, write = false) => { if (edits) landing.current = { id: edits.insert(made, at), write }; };
  const duplicate = (i: number) => { const s = page.snippets[i]; if (s) insert(newSnippet(s.kind, s.source), i + 1); };
  // It goes after the snippet it stood under, wherever that is now. On a shared page a teammate may have moved or deleted others.
  const undoDelete = () => {
    if (!gone) return;
    const after = page.snippets.findIndex((s) => s.id === gone.after);
    if (edits) landing.current = { id: edits.insert(gone.snippet, after < 0 ? Math.min(gone.at, page.snippets.length) : after + 1, true) };
    say("Put the snippet back.");
  };
  const remove = (i: number) => {
    const snippet = page.snippets[i];
    if (!snippet) return;
    // An empty snippet has nothing to put back.
    if (snippet.source.trim()) { say("Deleted the snippet."); setGone({ snippet, at: i, after: page.snippets[i - 1]?.id }); } else say("");
    edits?.remove(snippet.id);
    seen?.deleted(snippet.id);
    requestAnimationFrame(() => {
      const near = list.current?.querySelectorAll<HTMLElement>(".sf-snip")[Math.min(i, page.snippets.length - 2)];
      (near ?? list.current?.closest(".sf-page")?.querySelector<HTMLElement>('.sf-toolbar button[aria-haspopup="menu"]'))?.focus();
    });
  };
  // A shared snippet comes back by itself when a teammate had just changed it: then there is nothing to undo.
  const back = !!gone && page.snippets.some((s) => s.id === gone.snippet.id);
  const secretIn = (words: string) => { const line = secretLine(words); return line ? `Line ${line} looks like a secret, so it was not put back.` : ""; };
  const earlier = () => (book?.status === "offline" ? "The earlier words are back here. Your team gets them when you are online again." : "Put the earlier words back.");
  const swap = async (id: string, words: string, over: string, done: () => string, undoing: boolean, back?: () => void) => {
    if (!book) return;
    focusAfter(() => part(id));
    const problem = await book.putBack(page.id, id, words, over, undoing);
    say(problem ?? done(), problem ? undefined : back);
  };
  /** Earlier words in the place of `over`, which the person has just seen beside them. They are written, not run. */
  const putBack = (id: string, words: string, over: string) => {
    const secret = secretIn(words);
    if (secret) return say(secret);
    void swap(id, words, over, earlier, false, () => void swap(id, over, words, () => "Undone.", true));
  };
  const putBackRemoved = (c: Change) => {
    const words = c.before ?? "", secret = secretIn(words);
    if (secret) return say(secret);
    if (!book) return;
    const id = book.insert(page.id, c.kind, words, page.snippets.findIndex((s) => s.id === c.after) + 1, "put back");
    if (!book.page(page.id)?.snippets.some((s) => s.id === id)) return;
    landing.current = { id };
    seen?.putBack(c.id, id);
    say("Put the snippet back.", () => {
      const kept = book.removePart(page.id, id, words);
      if (kept) { focusAfter(() => part(id)); return say(kept); }
      focusAfter(() => onPage(".sf-news button") ?? part(page.snippets[0]?.id ?? "")); seen?.deleted(id); say("");
    });
  };
  const news = seen?.changes ?? [];
  const exportMarkdown = async () => say((await copy(toMarkdown(page))) ? "Copied the page as markdown." : "Could not copy to the clipboard.");
  // A copy the person makes, as a notebook note in Notes; the page here stays as it is.
  const keepInNotes = async () => {
    if (!services.keepInNotes) return;
    try { say((await services.keepInNotes(toMarkdown(page))) ? "Kept a copy in Notes as a notebook note. Run it from there." : "Not kept in Notes."); }
    catch { say("Could not hand the page to Notes."); }
  };
  const hasScripts = page.snippets.some((s) => s.kind === "script" && s.source.trim());
  const exportPageToBuilder = async () => {
    if (!services.exportToBuilder) return;
    const payload = exportFromPage(page);
    if (!payload) return;
    try { say((await services.exportToBuilder(payload)) ? "Opened in Builder." : "Builder is not installed here. Get it in the Library."); }
    catch { say("Could not hand the page to Builder."); }
  };
  const asked = useMemo(() => askedOn(page.snippets, (n) => session.knows(n)), [page.snippets, session]);
  const saveAnswer = async (id: string, source: string, over: string): Promise<string | null> => {
    if (!book) { edits?.write(id, source, over); return null; }
    const problem = await book.answer(page.id, id, source, over);
    if (!problem) say(book.status === "offline" ? "Your answer is kept on this device. Your team gets it when you are online again." : "Saved the answer.", () => void swap(id, over, source, () => "Undone.", true));
    return problem;
  };
  const addQuestion = async (source: string) => {
    if (!book) return;
    const id = await book.ask(page.id, source);
    setDialog(undefined);
    landing.current = { id };
    say("");
  };
  const changeQuestion = async (id: string, source: string, over: string): Promise<Refused | null> => {
    focusAfter(() => part(id));
    if (book) {
      const problem = await book.change(page.id, id, source, over);
      if (problem) return { problem, now: book.parts(page.id)?.find((s) => s.id === id)?.source };
      say(book.status === "offline" ? "Your change is kept on this device. Your team gets it when you are online again." : "Changed the question.", () => void swap(id, over, source, () => "Undone.", true));
    } else {
      const now = page.snippets.find((s) => s.id === id)?.source;
      if (now !== over) return { problem: now === undefined ? "This question was deleted meanwhile, so your change was not saved." : "This question was changed meanwhile, so your change was not saved.", now };
      edits?.write(id, source, over);
    }
    setChanging(undefined);
    return null;
  };
  const startPin = (id: string) => { const run = runs[id]; if (hasResult(run)) setPinning({ part: id, run }); };
  // Only with the pages in full view: a page that is still on its way is not gone.
  const isGone = (at: Place) => { const there = book?.page(at.page); return book?.status === "live" && (!there || (at.part !== undefined && !there.snippets.some((s) => s.id === at.part))); };
  const pin = async (id: string, entry: Parameters<TeamPins["pin"]>[2]) => {
    if (!page.snippets.some((s) => s.id === id)) throw new Error("Someone deleted this snippet while you were here, so there is nothing to pin the result to.");
    await pinned?.pin(page.id, id, entry, isGone);
    setPinning(undefined);
    tellTeam(services.team, pinned, "pinned a result", { key: page.id, title: page.title });
    say("Pinned the result.");
  };
  const unpin = async (p: Pin) => {
    if (!p.mine) return setClearing(p);
    focusAfter(() => part(p.part));
    await pinned?.remove(p);
    say("Removed your pin.");
  };
  const start = async () => {
    const mine = ++lastRun.current;
    setRan(undefined);
    const run = await runPage(page.snippets);
    if (mine === lastRun.current) setRan(run);
  };
  const onPage = (selector: string) => list.current?.closest(".sf-page")?.querySelector<HTMLElement>(selector);
  const shareRun = async (entry: Parameters<TeamPins["shareRun"]>[1]) => {
    focusAfter(() => onPage(".sf-ran button"));
    await pinned?.shareRun(page.id, entry, isGone);
    setTelling(undefined);
    setRan(undefined);
    say("Shared how it ran.");
  };
  const unshareRun = async (run: TeamRun) => {
    if (!run.mine) return setClearing(run);
    focusAfter(() => onPage(".sf-ran button") ?? onPage(".sf-run-page"));
    await pinned?.remove(run);
    say("Removed how it ran for you.");
  };
  const clear = () => {
    const what = clearing;
    setClearing(undefined);
    if (!what) return;
    focusAfter(() => ("part" in what ? part(what.part) : onPage(".sf-ran button") ?? onPage(".sf-run-page")));
    pinned?.remove(what).then(() => say("part" in what ? `Removed ${what.by}’s pin.` : `Removed how it ran for ${what.by}.`), (e: Error) => say(e.message));
  };
  const goTo = (id: string) => {
    const at = part(id);
    if (!at) return;
    // It came by a press elsewhere on the page, so where it landed is marked for a pointer as well.
    at.dataset.found = "";
    at.addEventListener("blur", () => { delete at.dataset.found; }, { once: true });
    at.focus();
  };
  const runsHere = pinned?.ranOf(page.id) ?? [];
  const refused = book?.problem(page.id);
  const title = page.title || "Untitled";
  const waits = book?.waiting(page.id) ? "You are offline. Your changes are kept on this device and go out when you are back online." : book?.notes.get(page.id);

  return (
    <article class="sf-page" aria-label={title}>
      <div class="sf-toolbar">
        <div class="sf-grow">{edits ? <Field label="Page title" value={page.title} onInput={edits.title} /> : <h2 class="sf-page-title">{title}</h2>}</div>
        <DiscussButton talk={shared?.talk} />
        <Button class="sf-run-page" icon="play" onClick={() => void start()}>Run page</Button>
        {edits && (
          <MenuButton icon="plus" label="Add snippet">
            {(close) => ADD.map(([kind, label]) => (
              <MenuItem onClick={() => { close(); insert(newSnippet(kind), page.snippets.length, true); }}>{label}</MenuItem>
            )).concat(shared ? <MenuItem onClick={() => { close(); setDialog("ask"); }}>Question for the team…</MenuItem> : [])}
          </MenuButton>
        )}
        <MenuButton icon="more" label="More" iconOnly>
          {(close) => (
            <>
              {own && <MenuItem icon="pin" onClick={() => { close(); own.onPin(); }}>{page.pinned ? "Unpin page" : "Pin to the top"}</MenuItem>}
              {own?.onShare && <MenuItem icon="share" onClick={() => { close(); own.onShare?.(); }}>Share a copy…</MenuItem>}
              {own && <MenuItem icon="copy" onClick={() => { close(); own.onAdd(copyPage(page, copyTitle(pages, page.title))); }}>Duplicate page</MenuItem>}
              {shared && <MenuItem icon="usercopy" onClick={() => { close(); shared.onKeep(); }}>Keep my own copy</MenuItem>}
              <MenuItem icon="doc" onClick={() => { close(); void exportMarkdown(); }}>Copy as markdown</MenuItem>
              {services.keepInNotes && <MenuItem icon="note" onClick={() => { close(); void keepInNotes(); }}>Keep in Notes</MenuItem>}
              {services.exportToBuilder && hasScripts && <MenuItem icon="puzzle" onClick={() => { close(); void exportPageToBuilder(); }}>{MOLDABLE_EXPORT_LABEL}</MenuItem>}
              {own && <MenuItem icon="upload" onClick={() => { close(); setDialog("import"); }}>Import markdown…</MenuItem>}
              {edits && <MenuSep />}
              {edits && <MenuItem icon="trash" danger onClick={() => { close(); setDialog("delete"); }}>{shared ? "Remove for everyone…" : "Delete page"}</MenuItem>}
            </>
          )}
        </MenuButton>
      </div>
      {shared && (
        <p class="sf-muted sf-page-about">
          {shared.by && `Shared by ${shared.by}. `}
          {edits ? `Everyone in ${shared.team} sees what you change here.` : `Your access to ${shared.team} is view only: you can read and run this page, but not change it.`}
          {page.snippets.some((s) => s.kind !== "text") && " Scripts run only when you press Run."}
        </p>
      )}
      {seen && book && news.length > 0 && (
        <PageNews seen={seen} book={book} parts={page.snippets.map((s) => s.id)} open={showing} onOpen={(on) => { setShowing(on); if (on) seen.showed(); }} onGo={goTo}
          onSeen={() => { focusAfter(() => onPage(".sf-run-page")); setShowing(false); seen.markSeen(); }} onPutBack={edits ? putBackRemoved : undefined} />
      )}
      {runsHere.length > 0 && <PageRuns runs={runsHere} snippets={page.snippets} onGo={goTo} onRemove={pinned?.canWrite ? unshareRun : undefined} all={pinned?.manages} />}
      {/* Not for a page whose scripts have changed since: running it again gives the one to tell of. */}
      {ran && ran.scripts > 0 && pinned?.canWrite && isNow(ran, page.snippets) && (
        <div class="sf-note sf-ran-mine"><p class="sf-muted">For you, {countsSaid(ran)}.</p><Button size="sm" onClick={() => setTelling(ran)}>Share how it ran…</Button></div>
      )}
      <div class="sf-note"><p role="status" class="sf-muted">{back ? "" : note}</p>{(undo || (gone && !back)) && edits && <Button size="sm" kind="ghost" onClick={undo ? undo.run : undoDelete}>Undo</Button>}</div>
      {book && <div class="sf-note"><p role="status" class="sf-muted">{waits}</p></div>}
      {refused && <div class="sf-page-about"><ErrorNote error={refused} /></div>}
      {pins?.state === "failed" && <div class="sf-note"><p role="alert" class="sf-muted">Pinned results, and how the page ran for others, could not be opened.</p><Button size="sm" onClick={pins.retry}>Try again</Button></div>}
      {pinned?.problem && <Banner tone="danger" layout="bleed" onDismiss={() => pinned.dismiss()}>{pinned.problem}</Banner>}
      {shared && <MadeViews from={session} mine={services.session} />}
      <div ref={list} class="sf-snips">
        {page.snippets.map((s, i) => {
          const question = asked.questions.get(s.id), ranHere = runs[s.id];
          const change = showing && book ? news.find((c) => c.id === s.id) : undefined;
          return <SnippetView key={s.id} snippet={s} index={i} count={page.snippets.length} run={runs[s.id]} examples={examples.filter((e) => e.origin === s.id)}
            onRun={() => void run(s, page.snippets)} onStop={() => { focusAfter(() => part(s.id)); stop(s.id); }}
            asks={question && { id: s.id, owner: services.team ?? services.session, question, source: s.source, problem: asked.problems.get(s.id), last: book?.last(page.id, s.id), onAnswer: edits ? (source, over) => saveAnswer(s.id, source, over) : undefined }}
            answers={asked.questions.size > 0 || ranHere?.used.size ? { older: ranHere ? olderSaid(ranHere.used, asked) : "", missing: ranHere ? missingSaid(ranHere.used, asked) : "", given: pinned?.of(page.id, s.id).some((x) => x.given) ? answersMark(usedBy(s, page.snippets, asked)) : undefined } : undefined}
            session={session} onInspect={inspect} onOpenTitle={onOpenTitle}
            edits={edits ? { write: (source, from) => edits.write(s.id, source, from), move: (by) => edits.move(s.id, by), duplicate: () => duplicate(i), remove: () => remove(i), changeQuestion: () => setChanging(s) } : undefined}
            shared={book && {
              start: landing.current?.id === s.id && !!landing.current.write, writer: book.writer(page.id, s.id), note: book.notes.get(s.id), problem: book.problem(page.id, s.id),
              onWriting: (on) => book.at(page.id, on ? s.id : undefined),
              pins: pinned?.of(page.id, s.id) ?? [], onPin: pinned?.canWrite ? () => startPin(s.id) : undefined, onUnpin: unpin, manages: pinned?.manages,
              news: change && <SnippetNews change={change} source={s.source} mine={book.isMine(page.id, s.id)} who={book.nameOf(change.by)}
                onPutBack={edits && change.before !== undefined ? (over) => putBack(s.id, change.before ?? "", over) : undefined} />,
            }} />;
        })}
        {shared && !page.snippets.length && <p class="sf-muted">{edits ? "This page is empty. Add a snippet to start." : "This page is empty."}</p>}
      </div>
      {linked.length > 0 && (
        <nav class="sf-back" aria-label="Linked from">
          <h4>Linked from</h4>
          {linked.map((b) => <Button size="sm" kind="ghost" onClick={() => onOpenPage(b.id)}>{b.title || "Untitled"}</Button>)}
        </nav>
      )}
      {pinning && shared && (
        <PinResult run={pinning.run} session={session} team={shared.team} offline={pinned?.status === "offline"} again={!!pinned?.of(page.id, pinning.part).some((p) => p.mine)}
          onPin={(entry) => pin(pinning.part, entry)} onClose={() => setPinning(undefined)} />
      )}
      {telling && shared && pinned && (
        <ShareRun run={telling} snippets={page.snippets} me={pinned.me} team={shared.team} offline={pinned.status === "offline"} again={runsHere.some((r) => r.mine)}
          onShare={shareRun} onClose={() => setTelling(undefined)} />
      )}
      {dialog === "ask" && shared && book && (
        <AskTeam team={shared.team} offline={book.status === "offline"} onAdd={addQuestion} onClose={() => setDialog(undefined)}
          taken={(n) => nameProblem(n, (x) => session.knows(x)) || takenOn(page.snippets, n)} />
      )}
      {changing && (
        <AskTeam team={shared?.team} offline={book?.status === "offline"} onClose={() => setChanging(undefined)}
          taken={(n) => nameProblem(n, (x) => session.knows(x)) || takenOn(page.snippets.filter((s) => s.id !== changing.id), n)}
          change={{ source: changing.source, readers: readersOf(page.snippets, asked, changing.id), onSave: (source, over) => changeQuestion(changing.id, source, over) }} />
      )}
      {dialog === "delete" && own && <ConfirmDialog title="Delete this page?" message={`"${title}" and its snippets will be removed.`} confirm="Delete page" onConfirm={own.onDelete} onCancel={() => setDialog(undefined)} />}
      {dialog === "delete" && shared && (
        <ConfirmDialog title="Remove this page for everyone?" message={`“${title}” will be gone for everyone in ${shared.team}. Anyone who has it open can keep a copy.`}
          confirm="Remove for everyone" onConfirm={() => { setDialog(undefined); shared.onRemove(); }} onCancel={() => setDialog(undefined)} />
      )}
      {clearing && shared && (
        <ConfirmDialog title={"part" in clearing ? "Remove this pin?" : "Remove how it ran?"} message={`What ${clearing.by} shared here goes for everyone in ${shared.team}. Only ${clearing.by} can share it again.`}
          confirm="Remove for everyone" onConfirm={clear} onCancel={() => setClearing(undefined)} />
      )}
      {dialog === "import" && own && (
        <Dialog title="Import markdown" onClose={() => setDialog(undefined)}
          footer={<><Button onClick={() => setDialog(undefined)}>Cancel</Button><Button kind="primary" disabled={!own.markdown.trim()} onClick={() => { own.onAdd(fromMarkdown(own.markdown)); setDialog(undefined); own.onMarkdown(""); }}>Import as new page</Button></>}>
          <TextArea label="Markdown" rows={10} mono value={own.markdown} onInput={own.onMarkdown} />
        </Dialog>
      )}
    </article>
  );
}
