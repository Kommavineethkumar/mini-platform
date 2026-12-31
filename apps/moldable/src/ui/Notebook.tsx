import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Empty, Spinner } from "@mini/kit";
import { whenBack } from "@mini/kit/src/whenBack";
import { copyPage, findPage, freeTitle, newPage, newSnippet, untitled, type Page } from "../core/notebook";
import { isTeamId } from "../core/teamPages";
import { PageBook } from "../pageBook";
import type { SurfaceProps } from "../services";
import type { Rescued } from "../teamBook";
import { focusLost, useFocusAfter } from "./hooks";
import { useNav } from "./nav";
import { NotebookPage } from "./NotebookPage";
import { ownEdits, teamEdits } from "./pageEdits";
import { PageList } from "./PageList";
import { Panel } from "./Panel";
import { ShareCopy } from "./ShareCopy";
import { sharedList } from "./sharedList";
import { useShared } from "./useShared";
import { useTeam } from "./useTeam";
import "./surfaces.css";

/** The page asked for. `id` null: none, the person closed it. `chosen`: the person picked, made or edited it in this view. `linked`: a
 * teammate's link asked for it. */
interface Pick { id: string | null; chosen: boolean; linked?: boolean }

/** In the place of a page a link led to that is not here. */
const missedWords = (inTeam: boolean, offline: boolean): { title: string; sub: string } =>
  !inTeam ? { title: "That page is shared with a team", sub: "Switch to that workspace, then open it again." }
    : offline ? { title: "That page is not on this device yet", sub: "You are offline. It opens when you are back online, if it is still shared." }
    : { title: "That page is no longer shared", sub: "Someone removed it for everyone." };

export function Notebook(p: SurfaceProps) {
  const { store, loadSample, openPages, onStored } = p.services;
  const [pages, setPages] = useState<Page[]>();
  const [unsaved, setUnsaved] = useState<Page[]>([]);
  const [pick, setPick] = useState<Pick>();
  const [query, setQuery] = useState("");
  const [missing, setMissing] = useState<string>();
  const [markdown, setMarkdown] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const focusAfter = useFocusAfter();
  const asked = useRef<HTMLElement | null>(null);
  const titleField = () => root.current?.querySelector<HTMLElement>(".sf-page .sf-toolbar input");
  const [book] = useState(() => new PageBook(store, setPages, setUnsaved, (kept) => setProblem(`“${kept.title.trim() || "Untitled"}” could not be deleted, so it is still in your pages. Try again in a moment.`)));
  const loaded = useRef<Promise<void>>();
  /** Words of the person's own that a shared page could not take go into a page of their own, told once. */
  const [saved, setSaved] = useState<{ id: string; title: string }>();
  const [problem, setProblem] = useState("");
  const [sharing, setSharing] = useState<Page>();
  const keepWords = (words: Rescued[]) => void loaded.current?.then(() => {
    for (const title of new Set(words.map((w) => w.title))) {
      const page = newPage(freeTitle(book.pages ?? [], `My words from ${title || "a shared page"}`));
      page.snippets = words.filter((w) => w.title === title).map((w) => newSnippet(w.kind, w.source));
      book.add(page);
      setSaved({ id: page.id, title: page.title });
    }
    return book.flush();
  });
  const team = useTeam(p.services.team, keepWords);
  /** The page on screen, as its row was last told. */
  const shown = useRef<string>();

  const load = async () => {
    const [, saved] = await Promise.all([book.load(), store.get<string>("nb:page")]);
    const last = openPages?.last;
    setPick((now) => now ?? { id: last === undefined ? saved ?? "" : last, chosen: false });
  };
  useEffect(() => {
    const unfollow = onStored?.((key) => book.changed(key));
    // Mini gave no answer: the pages are read again until they are there.
    let gone = false, stop: (() => void) | undefined;
    loaded.current = load().catch(() => new Promise<void>((there) => { if (!gone) stop = whenBack(load, () => { stop?.(); there(); }); }));
    const detach = openPages?.attach("page", { flush: () => book.flush(), close: (id) => { if (shown.current === id) setPick({ id: null, chosen: false }); } });
    return () => { gone = true; stop?.(); unfollow?.(); detach?.(); void book.flush(); };
  }, []);
  useNav("notebook", (r) => {
    setPick({ id: r.pageId, chosen: true, linked: r.linked });
    if (r.linked) return;
    // Made or changed by another view a moment ago, the page may not be in this list yet.
    void loaded.current?.then(() => (r.fresh ? book.makeOnce(r.pageId) : book.has(r.pageId) ? undefined : book.reread(r.pageId)));
  });

  // A shared page is the team's to give; one this team never had (another workspace's) leaves the person with their own pages.
  const teamId = pick?.id && isTeamId(pick.id) && team ? pick.id : undefined;
  const shared = teamId ? team?.book?.page(teamId) : undefined;
  const lost = teamId && !shared ? team?.book?.gone.get(teamId) : undefined;
  const missed = !!pick?.linked && !shared && !lost;
  const elsewhere = missed || !!teamId && (!team?.book || !!shared || !!lost || team.book.status === "access-removed" || team.book.status === "loading");
  const page = !pick || pick.id === null || elsewhere ? undefined : (pages?.find((x) => x.id === pick.id) ?? pages?.[0]);
  const chosen = !!page && !!pick?.chosen && pick.id === page.id;
  const showing = page?.id ?? shared?.id;
  useEffect(() => { if (showing) void store.set("nb:page", showing); }, [showing]);
  // Not while it waits on this device: teammates do not have all of it yet.
  const talk = useShared(p.services.team, shared && !team?.book?.waiting(shared.id) ? shared.id : undefined, shared?.title);
  // The page's row in Mini's sidebar follows what is shown here, and goes when the page is deleted, here or in another view.
  useEffect(() => {
    if (!pages || !pick) return;
    if (shown.current && !pages.some((x) => x.id === shown.current)) openPages?.forgetPage(shown.current);
    shown.current = page?.id;
    if (openPages) openPages.last = page?.id ?? pick.id;
    openPages?.showPage(page ?? null, chosen);
  }, [pages, page, chosen, pick]);

  // The page went while the person was writing in it: the keyboard goes to what is said in its place, not to a button there, so the
  // next key typed presses nothing.
  const removed = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (lost && focusLost()) removed.current?.focus(); }, [!!lost]);

  if (!pages || !pick) return <div class="sf sf-center"><Spinner /></div>;

  const select = (id: string) => { setPick({ id, chosen: true }); setMissing(undefined); setProblem(""); };
  const add = (created: Page) => {
    book.add(created); select(created.id);
    // Import as new page and Duplicate page leave with the page they were on: the new page's title has the keyboard then. New
    // page in the list stays and keeps it, and an empty page takes it into its first text.
    focusAfter(titleField);
  };
  const change = (next: Page) => {
    book.edit({ ...next, updated: Date.now() });
    if (!chosen) setPick({ id: next.id, chosen: true });
  };
  const selectedRow = () => root.current?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]') ?? root.current?.querySelector<HTMLElement>(".sf-pages button");
  const remove = (gone: Page) => {
    const rest = pages.filter((x) => x.id !== gone.id);
    book.remove(gone.id);
    setPick({ id: rest[Math.min(pages.indexOf(gone), rest.length - 1)]?.id ?? "", chosen: false });
    requestAnimationFrame(() => selectedRow()?.focus());
  };
  const teamBook = team?.book;
  const sharedPages = teamBook?.pages ?? [];
  const canShare = !!teamBook?.canWrite;
  /** A link leads to a page beside the one it is on: among the person's own, or among the shared ones. */
  const openTitle = (title: string) => {
    const found = findPage(shared ? sharedPages : pages, title);
    if (found) { select(found.id); focusAfter(titleField); return; }
    // The link that asked: "Not now" gives the keyboard back to it.
    asked.current = document.activeElement as HTMLElement | null;
    setMissing(title);
  };
  const addShared = (title: string) => {
    if (!teamBook) return;
    setMissing(undefined);
    setProblem("");
    teamBook.create(title).then(({ id }) => { select(id); focusAfter(titleField); }, (e: Error) => setProblem(e.message));
  };
  const share = async (from: Page, title: string) => {
    if (!teamBook) return;
    const id = await teamBook.share({ ...from, title });
    setSharing(undefined);
    select(id);
    focusAfter(titleField);
  };
  // The page leaves the screen at once and comes back when it could not be removed, so what went wrong is said here.
  const removeShared = (id: string) => {
    setProblem("");
    setPick((now) => now && { ...now, linked: false });
    focusAfter(selectedRow);
    teamBook?.removePage(id).catch((e: Error) => setProblem(e.message));
  };
  const keep = (from: Page) => {
    const title = from.title.trim() || "Untitled";
    add(copyPage(from, freeTitle(pages, title)));
    focusAfter(titleField);
  };
  const sample = <Button onClick={async () => { await loadSample(); await load(); }}>Load sample notebook</Button>;

  if (!pages.length && !team && !missed) {
    return (
      <div class="sf sf-center">
        <Empty icon="book" title="No pages yet. Create one or load the sample."
          action={<><Button kind="primary" icon="plus" onClick={() => add(newPage(untitled(pages)))}>New page</Button>{sample}</>} />
      </div>
    );
  }
  const notNow = () => { focusAfter(() => (asked.current?.isConnected ? asked.current : titleField())); setMissing(undefined); };
  return (
    <div ref={root} class="sf sf-nb">
      <PageList pages={pages} selectedId={showing} query={query} onQuery={setQuery} onSelect={select} onNew={() => add(newPage(untitled(pages)))}
        shared={team ? sharedList(team, () => addShared(untitled(sharedPages))) : undefined} />
      <Panel id={showing}>
        {missing && (shared && !canShare ? (
          <Banner tone="warn" layout="bleed" role="alert" action={<Button size="sm" onClick={notNow}>Dismiss</Button>}>There is no shared page called '{missing}'.</Banner>
        ) : (
          <Banner tone="warn" layout="bleed" role="alert" action={<>
            <Button size="sm" onClick={() => (shared ? addShared(missing) : add(newPage(missing)))}>{shared ? "Create shared page" : "Create page"}</Button>
            <Button size="sm" onClick={notNow}>Not now</Button>
          </>}>Page '{missing}' does not exist. Create it?</Banner>
        ))}
        {unsaved.length > 0 && (
          <Banner tone="danger" layout="bleed" role="alert" action={<Button size="sm" onClick={() => void book.flush()}>Try again</Button>}>
            Your changes to {unsaved.length === 1 ? `“${unsaved[0].title.trim() || "Untitled"}”` : `${unsaved.length} pages`} could not be saved, and are lost when you leave Notebook. Copy the page first (More, Copy as markdown). A page over 1 MB is too long to keep.
          </Banner>
        )}
        {!missing && problem && <Banner tone="danger" layout="bleed" onDismiss={() => setProblem("")}>{problem}</Banner>}
        {!missing && !problem && saved && (
          <Banner tone="warn" layout="bleed" onDismiss={() => setSaved(undefined)} action={saved.id !== page?.id && <Button size="sm" onClick={() => { select(saved.id); setSaved(undefined); focusAfter(titleField); }}>Open it</Button>}>
            Some of your words could not go into a shared page. They are in a page of your own, “{saved.title}”.
          </Banner>
        )}
        {elsewhere && !shared && (lost ? (
          <div ref={removed} class="sf-center" tabIndex={-1}>
            <Empty icon="book" title={`${lost.who ?? "Someone"} removed “${lost.page.title || "Untitled"}”`} sub="It is gone for everyone. You can keep a copy among your own pages."
              action={<><Button kind="primary" onClick={() => keep(lost.page)}>Keep a copy</Button><Button onClick={() => setPick({ id: null, chosen: false })}>Close</Button></>} />
          </div>
        ) : <div class="sf-center">{team?.state === "opening" || teamBook?.status === "loading" ? <Spinner /> : missed && (!team || teamBook?.status === "live" || teamBook?.status === "offline") ? <Empty icon="book" {...missedWords(!!team, teamBook?.status === "offline")} /> : <Empty icon="book" title="This shared page cannot be opened now." />}</div>)}
        {!page && !elsewhere && (
          <div class="sf-center">{pages.length ? <Empty icon="book" title="No page open. Choose one from the list, or make a new one." /> : <Empty icon="book" title="No page open. Make a new one, or start from the sample." action={sample} />}</div>
        )}
        {page && (
          <NotebookPage key={page.id} page={page} pages={pages} services={p.services} inspect={p.inspect} edits={ownEdits(page, change)}
            onOpenTitle={openTitle} onOpenPage={(id) => { select(id); focusAfter(titleField); }}
            own={{ markdown, onMarkdown: setMarkdown, onAdd: add, onDelete: () => remove(page), onPin: () => change({ ...page, pinned: !page.pinned }), onShare: canShare ? () => setSharing(page) : undefined }} />
        )}
        {shared && team && teamBook && (
          <NotebookPage key={shared.id} page={shared} pages={sharedPages} services={p.services} inspect={p.inspect} edits={teamEdits(teamBook, shared.id)}
            onOpenTitle={openTitle} onOpenPage={(id) => { select(id); focusAfter(titleField); }}
            shared={{ book: teamBook, team: team.name, by: shared.by, talk, onKeep: () => keep(shared), onRemove: () => removeShared(shared.id) }} />
        )}
      </Panel>
      {sharing && team && <ShareCopy page={sharing} team={team.name} shared={sharedPages} onShare={(title) => share(sharing, title)} onClose={() => setSharing(undefined)} />}
    </div>
  );
}
