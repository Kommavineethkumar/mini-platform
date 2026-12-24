// Articles: the list and the article, side by side when there is room and one over the other when there is not.
import { Button, ErrorNote, IconButton, MenuItem, MenuSep, Tabs, ToastStack, UNDO_WINDOW_MS } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { call, keepTextSize, openAddress, readTextSize } from "../api";
import { articleId, type Highlight, type MarkedArticle } from "../core/highlights";
import { marksIn } from "../core/match";
import type { Found, Post, SavedPage, Site } from "../core/types";
import { AddDialog } from "./AddDialog";
import type { Jump } from "./ArticleHighlights";
import { ArticlePane, type ArticleActs } from "./ArticlePane";
import { Bringer, useBringer } from "./bring";
import { BringDialog } from "./BringDialog";
import { BringLine } from "./BringLine";
import { Cover } from "./Cover";
import { holdPlace } from "./holdPlace";
import { HighlightsLink, HighlightsPage } from "./HighlightsPage";
import { Sun } from "./marks";
import { useLabSwitch } from "./labSwitch";
import { MoreMenu } from "./Menu";
import { placeOfTitle, usePageSettles, type From } from "./motion";
import { Fewer } from "./Fewer";
import { inOrder, NewTab } from "./NewTab";
import { keyOf, placeOf, type Reading, type Tab } from "./params";
import { SavedTab } from "./SavedTab";
import { SearchBar, SearchResults } from "./Search";
import { keepSearchable, readingOf, SearchRun, useSearchRun } from "./searchRun";
import { Shortcuts } from "./Shortcuts";
import { FROM, ShortRun, useShortRun } from "./shortRun";
import { latest, ShortVersion } from "./ShortVersion";
import { SitePage, SitesTab } from "./SitesTab";
import { RowSkeletons } from "./Skeletons";
import { Store, useStore } from "./store";
import { takeSites } from "./takeSites";
import { mine } from "./words";
import { useSize } from "./useSize";
import { LeftPage, WordsPage } from "./WordsPage";

const TABS: { value: Tab; label: string }[] = [{ value: "new", label: "New" }, { value: "saved", label: "Saved" }, { value: "sites", label: "Sites" }];
const editable = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const covered = () => !!document.querySelector('[role="dialog"], .mini-menu');

export function App() {
  const store = useMemo(() => new Store(), []);
  const state = useStore(store);
  const bringer = useMemo(() => new Bringer(store), []);
  const bring = useBringer(bringer);
  const [bringing, setBringing] = useState(false);
  const root = useRef<HTMLElement>(null), list = useRef<HTMLDivElement>(null);
  const size = useSize(root);
  const wide = size === "l" || size === "xl";
  const [tab, setTab] = useState<Tab>("new");
  const [siteId, setSiteId] = useState<string | null>(null);
  /** "Highlights", under Saved. */
  const [marksOn, setMarksOn] = useState(false);
  const inMarks = marksOn && tab === "saved";
  const [jump, setJump] = useState<Jump | null>(null);
  const short = useMemo(() => new ShortRun(), []), shortOn = useLabSwitch("labsShort");
  const inShort = useShortRun(short).open && shortOn && tab === "new";
  const search = useMemo(() => new SearchRun(), []), inSearch = useSearchRun(search).open;
  const [searchAsked, setSearchAsked] = useState(0);
  const [reading, setReading] = useState<Reading | null>(null);
  const [add, setAdd] = useState<{ url: string; page: boolean } | null>(null);
  const [keys, setKeys] = useState(false);
  const [textStep, setTextStep] = useState(0);
  const from = useRef<From | null>(null);
  const acts = useRef<ArticleActs | null>(null);
  const now = useRef({ reading, tab, siteId, wide, state, inShort, inSearch, inMarks });
  now.current = { reading, tab, siteId, wide, state, inShort, inSearch, inMarks };
  const site = tab === "sites" && siteId ? state.sites.find((s) => s.id === siteId) : undefined;
  const bare = state.ready && !state.error && !state.sites.length && !mine(state.saved).length && !state.marked.length && !bring;
  const next = useMemo(() => {
    if (reading?.kind !== "post" || reading.find) return null;
    const all = inShort ? latest(short.posts(), state) : inOrder(state), at = all.findIndex((p) => p.id === reading.id);
    return at < 0 ? null : all.slice(at + 1).find((p) => !p.readAt) ?? all.find((p) => !p.readAt && p.id !== reading.id) ?? null;
  }, [reading, state.news, state.sites, inShort]);

  const rowOf = (key: string) => list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`) ?? null;
  const read = useCallback((to: Reading) => {
    from.current = placeOfTitle(rowOf(keyOf(to)));
    setJump(null);
    setReading(to);
  }, []);
  const openPost = useCallback((p: Post) => {
    read({ kind: "post", siteId: p.siteId, id: p.id });
    if (!p.readAt) void store.mark([p], true);
  }, []);
  const openPage = useCallback((p: Pick<SavedPage, "id">) => read({ kind: "page", id: p.id }), []);

  const openFound = useCallback((f: Found) => {
    // Found by its site or its author alone, there is nothing in it to mark.
    read(readingOf(f, f.line || marksIn(f.title, search.state.of).length ? search.state.of : undefined));
    if (f.kind === "post" && f.siteId) void store.mark([{ siteId: f.siteId, id: f.id }], true);
  }, []);
  /** To the passage: in the saved copy, else in the post while its site keeps it, else on the page itself. */
  const openHighlight = useCallback(async (a: MarkedArticle, h: Highlight) => {
    const { reading, state } = now.current, go = (to: Reading) => { if (!reading || keyOf(reading) !== keyOf(to)) read(to); setJump((j) => ({ id: h.id, n: (j?.n ?? 0) + 1 })); };
    if (state.saved.some((p) => p.id === a.id)) { go({ kind: "page", id: a.id }); return; }
    if (a.post) {
      try {
        const { post } = await call("articles.post.get.v1", { siteId: a.post.siteId, id: a.post.id });
        go({ kind: "post", siteId: post.siteId, id: post.id });
        if (!post.readAt) void store.mark([post], true);
        return;
      } catch { /* it made room for newer posts */ }
    }
    store.toast({ text: "The text is not kept here any more, so its page was opened." });
    void openAddress(a.url).catch((e) => store.failed("Could not open the page.", e));
  }, []);
  /** The highlight a link into Articles names (Notes' "Your sources"), as soon as what is kept is known. */
  const [asked, setAsked] = useState<{ article: string; id: string } | null>(null);
  useEffect(() => {
    if (!asked || !state.ready) return;
    setAsked(null);
    const a = state.marked.find((x) => x.id === asked.article), h = a?.items.find((x) => x.id === asked.id);
    if (a && h) void openHighlight(a, h);
    else store.toast({ text: "This highlight is not here any more." });
  }, [asked, state.ready]);
  const toMarks = () => { search.close(); store.go(null); setTab("saved"); setSiteId(null); setMarksOn(true); if (list.current) list.current.scrollTop = 0; if (!now.current.wide) setReading(null); };

  /** To the row the article was opened from, with the keyboard on it. Beside the list the article stays until the next Escape. */
  const toRow = useRef<string | null>(null);
  const back = useCallback((keep = false) => {
    const { reading } = now.current;
    if (!reading) return;
    const row = keep ? rowOf(keyOf(reading)) : null;
    if (row) { row.focus(); return; }
    toRow.current = keyOf(reading);
    setReading(null);
  }, []);
  useLayoutEffect(() => {
    if (reading || !toRow.current) return;
    const row = rowOf(toRow.current);
    toRow.current = null;
    row?.focus({ preventScroll: true });
    row?.scrollIntoView?.({ block: "nearest" });
  }, [reading]);
  const closeSite = () => { toSite.current = siteId; setSiteId(null); };
  const toSite = useRef<string | null>(null);
  useLayoutEffect(() => { if (!siteId && toSite.current) { rowOf(`site:${toSite.current}`)?.focus(); toSite.current = null; } }, [siteId]);
  // The keyboard goes where the person went: into the short version, and back to the control that opened it.
  const wasShort = useRef({ inShort, tab });
  useLayoutEffect(() => {
    const was = wasShort.current;
    wasShort.current = { inShort, tab };
    if (was.inShort === inShort || was.tab !== tab) return;
    list.current?.querySelector<HTMLElement>(inShort ? ".brief-title" : ".to-short, [data-row]")?.focus({ preventScroll: true });
    if (list.current) list.current.scrollTop = 0;
  }, [inShort, tab]);
  // The search stands in the place of the list, and each is left and found where it was.
  const listAt = useRef(0), wasSearch = useRef(inSearch);
  const openSearch = () => {
    const { inSearch, reading, wide, state } = now.current;
    if (!state.ready || state.error) return;
    if (reading && !wide) setReading(null); // the article lies over the list
    if (!inSearch) { listAt.current = list.current?.scrollTop ?? 0; search.open(); }
    setSearchAsked((n) => n + 1);
  };
  const closeSearch = () => { search.scroll = list.current?.scrollTop ?? 0; search.close(); };
  useLayoutEffect(() => {
    if (wasSearch.current === inSearch) return;
    wasSearch.current = inSearch;
    if (list.current) list.current.scrollTop = inSearch ? search.scroll : listAt.current;
    if (!inSearch) root.current?.querySelector<HTMLElement>(".to-search button")?.focus({ preventScroll: true });
  }, [inSearch]);
  const wasMarks = useRef({ inMarks, tab });
  useLayoutEffect(() => {
    const was = wasMarks.current;
    wasMarks.current = { inMarks, tab };
    if (inMarks && !was.inMarks) list.current?.querySelector<HTMLElement>(".marks .site-title")?.focus({ preventScroll: true });
    else if (was.inMarks && !inMarks && was.tab === tab) list.current?.querySelector<HTMLElement>(".to-marks button, [data-row]")?.focus({ preventScroll: true });
  }, [inMarks, tab]);
  // A page about words takes the list's place, and gives the keyboard back to what opened it.
  const wasPlace = useRef(state.place);
  useLayoutEffect(() => {
    const was = wasPlace.current, box = list.current;
    wasPlace.current = state.place;
    if (was === state.place || !box) return;
    if (state.place) { if (!wide) setReading(null); box.scrollTop = 0; return; }
    const to = [...(was?.at === "left" ? [".to-left"] : []), ".to-words", ".site-bar .btn[aria-haspopup]", "[data-row]"].map((q) => box.querySelector<HTMLElement>(q)).find(Boolean);
    to?.focus();
  }, [state.place]);
  useEffect(() => { if (bare && state.place) store.go(null); }, [bare, state.place]);
  // "Fewer like this" may take the row it was opened from: the keyboard goes on with the one that is there now.
  const fewerAt = useRef(-1);
  useLayoutEffect(() => {
    const rows = () => [...(list.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];
    if (state.fewer) { fewerAt.current = rows().findIndex((r) => r.dataset.row === keyOf({ kind: "post", siteId: state.fewer?.siteId ?? "", id: state.fewer?.id ?? "" })); return; }
    const at = fewerAt.current;
    fewerAt.current = -1;
    if (at < 0 || reading || state.place) return;
    const t = setTimeout(() => { const all = rows(); if (!document.activeElement || document.activeElement === document.body) all[Math.min(at, all.length - 1)]?.focus({ preventScroll: true }); }, 250);
    return () => clearTimeout(t);
  }, [state.fewer]);
  const toShort = () => short.open(state.sites, state.news);
  const pick = (to: Tab) => { if (state.place) store.go(null); if (to === tab && siteId) { closeSite(); return; } setTab(to); setSiteId(null); setMarksOn(false); if (list.current) list.current.scrollTop = 0; };

  const go = useCallback((params: unknown) => {
    const place = placeOf(params);
    if (!place) return;
    if (place.tab) { search.close(); setTab(place.tab); setSiteId(place.site ?? null); setMarksOn(!!place.marks); }
    if (place.reading) { from.current = null; setReading(place.reading); if (place.reading.kind === "post") void store.mark([place.reading], true); }
    if (place.mark) { const mark = place.mark; void store.renewMarked().then(() => setAsked(mark)); }
    if (place.add) setAdd(place.add);
    if (place.bring) setBringing(true);
    store.go(place.words ? { at: "words" } : null);
  }, []);

  // Lists read again on coming back may be longer above what the person sees: the row at the top of the screen stays there.
  const putBack = useRef<(() => void) | null>(null);
  useLayoutEffect(() => { putBack.current?.(); putBack.current = null; }, [state.news, state.saved, state.sites]);
  const settled = () => !now.current.reading && (list.current?.scrollTop ?? 0) < 40;
  useEffect(() => {
    void readTextSize().then(setTextStep);
    void store.load().then(() => store.look(true, settled));
    const off = [
      mini.onViewParams((p) => go(p)),
      mini.on("visibility", (on) => { if (on) { void store.back(settled, () => { putBack.current = holdPlace(list.current); }); void store.renewMarked(); } }),
    ];
    const ready = keepSearchable();
    const line = () => store.set({ offline: !navigator.onLine });
    window.addEventListener("online", line); window.addEventListener("offline", line);
    return () => { store.stop(); short.close(); search.stop(); ready(); for (const f of off) f(); window.removeEventListener("online", line); window.removeEventListener("offline", line); };
  }, []);

  const post = reading?.kind === "post" ? state.news.find((p) => p.id === reading.id) ?? state.left.find((p) => p.id === reading.id) ?? state.bySite[reading.siteId]?.find((p) => p.id === reading.id) : undefined;
  const page = reading?.kind === "page" ? state.saved.find((p) => p.id === reading.id) : undefined;
  const heading = post?.title ?? page?.title ?? (reading?.find ? search.titleOf(reading) : undefined) ?? site?.title;
  useEffect(() => { mini.ui.setTitle(heading ?? "Articles", heading ? "Articles" : TABS.find((t) => t.value === tab)?.label); }, [heading, tab]);

  const resize = useCallback((by: number) => setTextStep((s) => { const to = Math.max(-1, Math.min(3, s + by)); if (to !== s) keepTextSize(to); return to; }), []);

  // -------------------------------------------------- the keyboard
  useEffect(() => {
    const rows = (openable: boolean) => [...(list.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])].filter((r) => !openable || !r.dataset.row?.startsWith("more:"));
    const step = (by: number) => {
      const { reading, wide } = now.current, all = rows(false);
      const inPane = !!reading && (!wide || !!document.activeElement?.closest(".pane"));
      if (inPane) {
        // While reading, J and K go straight to the next text. The list may be hidden under it, but it is still there.
        const open = rows(true), at = open.findIndex((r) => r.dataset.row === keyOf(reading)), to = open[at + by];
        if (at >= 0) to?.click();
        return;
      }
      const here = document.activeElement as HTMLElement | null, at = all.indexOf((here?.closest(".row-end")?.closest(".row")?.querySelector("[data-row]") ?? here) as HTMLElement), stop = all.findIndex((r) => r.tabIndex === 0);
      const to = at >= 0 ? all[Math.max(0, Math.min(all.length - 1, at + by))] : all[Math.max(0, stop)];
      to?.focus({ preventScroll: true });
      to?.closest(".row")?.scrollIntoView?.({ block: "nearest" });
    };
    const everyPost = () => { const s = now.current.state; return [...s.news, ...s.left, ...Object.values(s.bySite).flat()]; };
    const postOf = (r: Reading) => everyPost().find((p) => `post:${p.siteId}:${p.id}` === keyOf(r));
    const focusedPost = () => {
      const key = (document.activeElement as HTMLElement | null)?.dataset?.row;
      return key?.startsWith("post:") ? everyPost().find((p) => `post:${p.siteId}:${p.id}` === key) : undefined;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || editable(e.target) || covered()) return;
      const { reading, siteId, wide } = now.current, active = document.activeElement;
      const inPane = !!reading && (!wide || !!active?.closest(".pane"));
      const done = () => e.preventDefault();
      switch (e.key) {
        case "j": case "J": done(); step(1); break;
        case "k": case "K": done(); step(-1); break;
        // In the article the arrows scroll the text, as they do everywhere.
        case "ArrowDown": case "ArrowUp": if (!inPane) { done(); step(e.key === "ArrowDown" ? 1 : -1); } break;
        case "Escape":
          if (reading) { done(); back(wide && inPane); } else if (now.current.inSearch) { done(); closeSearch(); } else if (now.current.state.place) { done(); store.go(null); } else if (siteId) { done(); closeSite(); } else if (now.current.inShort) { done(); short.close(); } else if (now.current.inMarks) { done(); setMarksOn(false); }
          break;
        case "s": case "S": {
          done();
          const p = inPane ? undefined : focusedPost();
          const saved = p?.savedId ? now.current.state.saved.find((x) => x.id === p.savedId) : undefined;
          if (!p) acts.current?.save();
          else if (saved) void (saved.auto ? store.keepAuto(saved) : store.remove(saved));
          else void store.save({ url: p.url, title: p.title, post: p });
          break;
        }
        case "f": case "F": { const p = inPane && reading?.kind === "post" ? postOf(reading) : focusedPost(); if (p) { done(); store.set({ fewer: p }); } break; }
        case "o": case "O": done(); acts.current?.open(); break;
        case "l": case "L": if (reading) { done(); acts.current?.listen(); } break;
        case "r": case "R": done(); void store.look(); break;
        case "+": case "=": done(); resize(1); break;
        case "-": done(); resize(-1); break;
        case "/": done(); openSearch(); break;
        case "?": done(); setKeys(true); break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const unread = state.news.some((p) => !p.readAt);
  const under = !!reading && !wide;
  const pageBox = useRef<HTMLDivElement>(null);
  usePageSettles(pageBox, !state.ready || state.error || bare || state.place || inMarks || (tab === "sites" && site) ? "" : inSearch ? "search" : inShort ? "short" : tab);
  return (
    <main class="articles" ref={root} data-size={size} data-layout={bare ? "bare" : wide ? "beside" : "over"}>
      <div class="side" data-under={under ? "" : undefined} inert={under}>
        {inSearch ? <SearchBar run={search} asked={searchAsked} onClose={closeSearch} onOpen={openFound} /> : !bare && (
          <header class="top">
            <Tabs label="Articles" items={TABS} value={tab} onChange={pick} />
            <span class="grow" />
            <span class="to-search"><IconButton icon="search" label="Search" shortcut="/" onClick={openSearch} /></span>
            <MoreMenu>{(close) => <>
              {/* Nothing followed yet, nothing to look for: these come with the first site. */}
              {state.sites.length > 0 && <><MenuItem icon="refresh" shortcut="R" disabled={state.looking} onClick={() => { close(); void store.look(); }}>Look for new posts</MenuItem>
              <MenuItem icon="check" disabled={!unread} onClick={() => { close(); void store.markAll(); }}>Mark all as read</MenuItem>
              <MenuItem icon="filter" onClick={() => { close(); store.go({ at: "words" }); }}>Words to watch or leave out</MenuItem>
              <MenuSep /></>}
              <MenuItem icon="upload" disabled={bringer.busy} onClick={() => { close(); setBringing(true); }}>Bring sites from another reader</MenuItem>
              {state.sites.length > 0 && <MenuItem icon="download" onClick={() => { close(); takeSites(store); }}>Take your sites with you</MenuItem>}
              <MenuSep />
              <MenuItem icon="keyboard" shortcut="?" onClick={() => { close(); setKeys(true); }}>Keyboard shortcuts</MenuItem>
            </>}</MoreMenu>
            <Button kind="primary" icon="plus" onClick={() => setAdd({ url: "", page: false })}>Add</Button>
          </header>
        )}
        {bring && <BringLine bringer={bringer} bring={bring} />}
        <div class="scroll" ref={list} role="tabpanel" aria-label={inSearch ? "Search" : TABS.find((t) => t.value === tab)?.label}>
          <div class="page" ref={pageBox}>
            {!state.ready ? <RowSkeletons />
              : state.error ? <div class="trouble"><ErrorNote error={state.error} /><Button onClick={() => void store.load()}>Try again</Button></div>
              : bare ? <Welcome onAdd={() => setAdd({ url: "", page: false })} onBring={() => setBringing(true)} />
              : inSearch ? <SearchResults store={store} state={state} run={search} reading={reading} onOpen={openFound} />
              : state.place?.at === "words" ? <WordsPage store={store} state={state} siteId={state.place.siteId} />
              : state.place ? <LeftPage store={store} state={state} reading={reading} onOpen={openPost} />
              : inShort ? <ShortVersion store={store} state={state} run={short} reading={reading} onOpen={openPost} />
              : tab === "new" ? (state.sites.length ? <NewTab store={store} state={state} reading={reading} onOpen={openPost} onShort={shortOn && state.news.filter((p) => !p.readAt).length >= FROM ? toShort : undefined} /> : <NoSites />)
              : inMarks ? <HighlightsPage store={store} state={state} current={articleId(post?.url ?? page?.url)} onOpen={(a, h) => void openHighlight(a, h)} onBack={() => setMarksOn(false)} />
              : tab === "saved" ? <><HighlightsLink marked={state.marked} onOpen={toMarks} /><SavedTab store={store} state={state} reading={reading} onOpen={openPage} /></>
              : site ? <SitePage store={store} state={state} site={site} reading={reading} onOpen={openPost} onBack={closeSite} />
              : bring?.state === "running" && !state.sites.length ? <RowSkeletons />
              : state.sites.length ? <SitesTab store={store} state={state} onSite={(s: Site) => { setSiteId(s.id); if (list.current) list.current.scrollTop = 0; }} /> : <NoSites />}
          </div>
        </div>
      </div>
      {reading
        ? <ArticlePane key={`${keyOf(reading)} ${reading.find ?? ""}`} store={store} state={state} reading={reading} beside={wide} tight={size === "s"} from={from.current} next={next} last={!!post && !reading.find && state.news.some((p) => p.id === post.id) && !unread} textStep={textStep} onTextStep={resize} onBack={() => back()} onNext={() => { if (next) openPost(next); }} acts={acts} jump={jump} onHighlights={toMarks} />
        : wide && !bare && state.ready && !state.error && <Cover state={state} tab={tab} onPost={openPost} onPage={openPage} />}
      {add && <AddDialog store={store} state={state} start={add.url} page={add.page} onClose={() => setAdd(null)}
        onSite={(id) => { setTab("sites"); setSiteId(id); setReading(null); }} onSaved={(id) => { setTab("saved"); setSiteId(null); openPage({ id }); }} />}
      {bringing && !bringer.busy && <BringDialog sites={state.sites} onClose={() => setBringing(false)}
        onFollow={(picked) => { setBringing(false); setTab("sites"); setSiteId(null); void bringer.start(picked); }} />}
      {state.fewer && <Fewer key={state.fewer.id} store={store} state={state} post={state.fewer} />}
      {keys && <Shortcuts onClose={() => setKeys(false)} />}
      <p class="sr-only" role="status">{state.said}</p>
      <ToastStack items={state.toasts} onDismiss={(id) => store.dismiss(id)} center pauseOnHover pauseWhenHidden undoWindowMs={UNDO_WINDOW_MS} />
    </main>
  );
}

const Welcome = ({ onAdd, onBring }: { onAdd: () => void; onBring: () => void }) => (
  <div class="welcome">
    <Sun done={0} size={88} />
    <h1>A quiet place to read</h1>
    <p>Follow the sites you like, and their new posts come here. When you have read them, that is all: the list ends.</p>
    <p>You can also save any page with its pictures, and read it later without a connection.</p>
    <Button kind="primary" size="lg" icon="plus" onClick={onAdd}>Add your first site</Button>
    <Button kind="ghost" onClick={onBring}>Bring sites from another reader</Button>
  </div>
);
const NoSites = () => (
  <div class="end blank">
    <Sun done={0} size={56} />
    <h2 class="end-title">You follow no sites yet</h2>
    <p class="end-sub">Press Add and write the address of a site you like. You see its last posts before you follow it.</p>
  </div>
);
