// Articles: the list and the article, side by side when there is room and one over the other when there is not.
import { Button, ErrorNote, IconButton, MenuItem, MenuSep, Tabs, ToastStack, UNDO_WINDOW_MS } from "@mini/kit";
import { useBrought, windowOpen } from "@mini/bring/brought";
import type { BroughtFile } from "@mini/bring/drop";
import { mini } from "@mini/sdk";
import { onBroughtFiles } from "@mini/sdk/broughtFile";
import { mineId } from "@mini/sdk/linked";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { call, openAddress } from "../api";
import { articleId, type Highlight, type MarkedArticle } from "../core/highlights";
import { marksIn } from "../core/match";
import { articleKey, readingKeyOf, type TeamArticle } from "../core/teamReading";
import type { Found, Post, SavedPage, Site } from "../core/types";
import { AddDialog, ArticlePane, BringDialog, HighlightsPage, Fewer, TopicsDialog, ShortVersion, SitePage, TeamPage, WordsPage } from "../later";
import type { Jump } from "./ArticleHighlights";
import type { ArticleActs } from "./ArticlePane";
import { Bringer, useBringer } from "./bring";
import { BringLine } from "./BringLine";
import { Cover } from "./Cover";
import { holdPlace } from "./holdPlace";
import { HighlightsLink } from "./HighlightsPage";
import { Sun } from "./marks";
import { useLabSwitch } from "./labSwitch";
import { MoreMenu } from "./Menu";
import { articleLeaves, listReturns, placeOfTitle, usePageSettles, type From } from "./motion";
import { FileInTopics } from "./topics/FileInTopics";
import { loadTopics } from "./topics/keep";
import { only, tally, topicsOfPage, topicsOfPost, topicsOfSite } from "./topics/model";
import { TopicBar } from "./topics/TopicBar";
import { TopicEmpty } from "./topics/TopicsDialog";
import { FrontSkeleton } from "./front/FrontPage";
import { useArranged, useLook } from "./front/look";
import { noteOpened } from "./front/opened";
import { inFrontOrder, inOrder, NewTab } from "./NewTab";
import { type Setting, useSetting } from "./page/setting";
import { readPlaces } from "./places";
import { keyOf, placeOf, type Reading, type Tab } from "./params";
import { SavedTab } from "./SavedTab";
import { SearchBar, SearchResults } from "./Search";
import { keepSearchable, readingOf, SearchRun, useSearchRun } from "./searchRun";
import { Shortcuts } from "./Shortcuts";
import { FROM, ShortRun, useShortRun } from "./shortRun";
import { latest } from "./ShortVersion";
import { SitesTab } from "./SitesTab";
import { RowSkeletons } from "./Skeletons";
import { type State, Store, useStore } from "./store";
import { takeSites } from "./takeSites";
import { TeamLink, teamRow } from "./TeamReading";
import { LIST, useLinkable, useOnShow, useTeamReading } from "./useTeamReading";
import { mine } from "./words";
import { useSize } from "./useSize";
import { LeftPage } from "./WordsPage";

const TABS: { value: Tab; label: string }[] = [{ value: "new", label: "New" }, { value: "saved", label: "Saved" }, { value: "sites", label: "Sites" }];
const editable = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
/** Every post that is at hand. */
const everyPost = (s: State) => [...s.news, ...s.left, ...Object.values(s.bySite).flat()];
const covered = () => !!document.querySelector('[role="dialog"], .mini-menu');

export function App() {
  const store = useMemo(() => new Store(), []);
  const state = useStore(store);
  /** The topic that is read now, for this visit: `seen` is what the lists show of it, `state` stays all there is. */
  const [topicId, setTopicId] = useState<string | null>(null), topic = state.topics.topics.find((t) => t.id === topicId);
  const part = useMemo(() => (topic ? only(state.topics, topic.id, state) : null), [topic, state.topics, state.sites, state.news, state.saved]);
  const seen = useMemo<State>(() => (part ? { ...state, sites: part.from, news: part.news, saved: part.saved } : state), [state, part]);
  /** The window with all topics: true, or the topic whose things are chosen. */
  const [topicsOpen, setTopicsOpen] = useState<boolean | string>(false);
  const bringer = useMemo(() => new Bringer(store), []);
  const bring = useBringer(bringer);
  const [bringing, setBringing] = useState(false), [brought, setBrought] = useState<BroughtFile[]>();
  useBrought((take) => onBroughtFiles(mini, take), (files) => {
    if (!state.ready) return false;
    if (bringer.busy) return "Articles is still bringing in the sites from before.";
    if (!bringing && windowOpen()) return "Finish what is open in Articles first.";
    setBrought(files);
    setBringing(true);
    return undefined;
  });
  const root = useRef<HTMLElement>(null), list = useRef<HTMLDivElement>(null), pageBox = useRef<HTMLDivElement>(null);
  const size = useSize(root);
  const [tab, setTab] = useState<Tab>("new");
  const [siteId, setSiteId] = useState<string | null>(null);
  /** The page that is open under Saved: "Highlights", or what the team shares. */
  const [sub, setSub] = useState<"marks" | "team" | null>(null);
  const team = useTeamReading(), underSaved = tab !== "saved" || (sub === "team" && !team) ? null : sub;
  const inMarks = underSaved === "marks", inTeam = underSaved === "team";
  const [jump, setJump] = useState<Jump | null>(null);
  const short = useMemo(() => new ShortRun(), []), shortOn = useLabSwitch("labsShort");
  const inShort = useShortRun(short).open && shortOn && tab === "new";
  const search = useMemo(() => new SearchRun(), []), inSearch = useSearchRun(search).open;
  // The front page and the cards have the whole window, and an article opens over them; the list stands beside its article when there is room.
  const look = useLook(), front = useArranged(seen.news, seen.sites, look.now), known = state.ready && look.now !== null;
  const paged = tab === "new" && !inSearch && !inShort && !state.place && !state.error && (look.now === "front" || look.now === "cards") && (!!front || !state.ready);
  const wide = (size === "l" || size === "xl") && !paged;
  const [searchAsked, setSearchAsked] = useState(0);
  const [reading, setReading] = useState<Reading | null>(null);
  const [add, setAdd] = useState<{ url: string; page: boolean } | null>(null);
  const [keys, setKeys] = useState(false);
  const setting = useSetting();
  const from = useRef<From | null>(null);
  const acts = useRef<ArticleActs | null>(null);
  const now = useRef({ reading, tab, siteId, wide, paged, state, inShort, inSearch, under: underSaved, team });
  now.current = { reading, tab, siteId, wide, paged, state, inShort, inSearch, under: underSaved, team };
  const site = tab === "sites" && siteId ? state.sites.find((s) => s.id === siteId) : undefined;
  const bare = state.ready && !state.error && !state.sites.length && !mine(state.saved).length && !state.marked.length && !team?.articles?.length && !inTeam && !bring;
  const next = useMemo(() => {
    if (reading?.kind !== "post" || reading.find) return null;
    const all = inShort ? latest(short.posts(), state) : paged && front ? inFrontOrder(seen, front) : inOrder(seen), at = all.findIndex((p) => p.id === reading.id);
    return at < 0 ? null : all.slice(at + 1).find((p) => !p.readAt) ?? all.find((p) => !p.readAt && p.id !== reading.id) ?? null;
  }, [reading, seen.news, seen.sites, inShort, paged, front]);

  const rowOf = (key: string) => list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`) ?? null;
  /** The row of an article in the list that is on screen. The team's list has its own, whichever copy of the article opened. */
  const rowKey = (r: Reading): string => {
    if (now.current.under !== "team") return keyOf(r);
    return teamRow((r.kind === "post" ? articleId(everyPost(now.current.state).find((p) => keyOf({ kind: "post", siteId: p.siteId, id: p.id }) === keyOf(r))?.url) : r.id) ?? "");
  };
  const read = useCallback((to: Reading) => {
    from.current = placeOfTitle(rowOf(rowKey(to)));
    setJump(null);
    setReading(to);
  }, []);
  const openPost = useCallback((p: Post) => {
    read({ kind: "post", siteId: p.siteId, id: p.id });
    if (!p.readAt) { noteOpened(p.siteId); void store.mark([p], true); }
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
  /** From the team's list: the copy that is kept here, else the post of a site the person follows, else the page itself. */
  const openTeam = useCallback((a: TeamArticle) => {
    const { state } = now.current, kept = state.saved.some((p) => p.id === a.id), post = kept ? undefined : everyPost(state).find((p) => articleId(p.url) === a.id);
    if (post) openPost(post);
    else read(kept ? { kind: "page", id: a.id } : { kind: "shared", id: a.id, url: a.url, title: a.title, site: a.site });
  }, []);
  /** What a teammate's link names, as soon as the list is known. */
  const [askedTeam, setAskedTeam] = useState<string | null>(null), toArticle = useRef(false);
  /** One of the person's own saved pages, from what it is linked to in another app. */
  const [linked, setLinked] = useState<string | null>(null);
  useEffect(() => mini.shared?.onOpen?.((key) => { const id = mineId(key); if (id) setLinked(id); else setAskedTeam(key); }), []);
  /** A link does not take away what is half written, in a window or as a word to watch for: it says so, and everything stays. */
  const inTheWay = () => {
    const on = !!document.querySelector('[role="dialog"]') || [...document.querySelectorAll<HTMLInputElement>(".words-add input")].some((i) => i.value.trim());
    if (on) store.toast({ text: "Finish or close what is open in Articles first." });
    return on;
  };
  useEffect(() => {
    if (!linked || !state.ready) return;
    setLinked(null);
    void store.renewSaved().then(() => { if (store.state.saved.some((p) => p.id === linked && !p.auto)) { if (!inTheWay()) go({ saved: linked }); } else if (!store.state.error) store.toast({ text: "This article is not here any more." }); });
  }, [linked, state.ready]);
  useEffect(() => {
    if (!askedTeam || !state.ready || !team?.articles) return;
    setAskedTeam(null);
    if (inTheWay()) return;
    toSub("team");
    const k = readingKeyOf(askedTeam), a = k?.kind === "a" ? team.find(k.article) : undefined;
    toArticle.current = !!a;
    if (a) openTeam(a);
    else if (askedTeam !== LIST.key) store.toast({ text: "This article is not on the list any more." });
  }, [askedTeam, state.ready, team?.articles]);
  /** The highlight a link into Articles names (Notes' "Your sources"), as soon as what is kept is known. */
  const [asked, setAsked] = useState<{ article: string; id: string } | null>(null);
  useEffect(() => {
    if (!asked || !state.ready) return;
    setAsked(null);
    const a = state.marked.find((x) => x.id === asked.article), h = a?.items.find((x) => x.id === asked.id);
    if (a && h) void openHighlight(a, h);
    else store.toast({ text: "This highlight is not here any more." });
  }, [asked, state.ready]);
  const toSub = (to: "marks" | "team") => { search.close(); store.go(null); setTab("saved"); setSiteId(null); setSub(to); if (list.current) list.current.scrollTop = 0; if (!now.current.wide) setReading(null); };

  /** To the row the article was opened from, with the keyboard on it. Beside the list the article stays until the next Escape. */
  const toRow = useRef<string | null>(null);
  /** The article lay over the list until the press on Back. */
  const wasOver = useRef(false);
  const back = useCallback((keep = false) => {
    const { reading } = now.current;
    if (!reading) return;
    const row = keep ? rowOf(rowKey(reading)) : null;
    if (row) { row.focus(); return; }
    toRow.current = rowKey(reading);
    if (!now.current.wide) { wasOver.current = true; articleLeaves(root.current?.querySelector<HTMLElement>(":scope > .pane:not([data-exit])")); }
    setReading(null);
  }, []);
  useLayoutEffect(() => {
    if (reading || !toRow.current) return;
    const row = rowOf(toRow.current);
    toRow.current = null;
    row?.focus({ preventScroll: true });
    row?.scrollIntoView?.({ block: "nearest" });
    if (wasOver.current) listReturns(pageBox.current);
    wasOver.current = false;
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
  const wasUnder = useRef({ under: underSaved, tab });
  useLayoutEffect(() => {
    const was = wasUnder.current, box = list.current;
    wasUnder.current = { under: underSaved, tab };
    // A link to one article leaves the keyboard in the article.
    const inArticle = toArticle.current;
    toArticle.current = false;
    if (was.under === underSaved || inArticle) return;
    if (underSaved) box?.querySelector<HTMLElement>(".marks .site-title")?.focus({ preventScroll: true });
    else if (was.tab === tab) (box?.querySelector<HTMLElement>(`.to-marks[data-to="${was.under}"] button`) ?? box?.querySelector<HTMLElement>("[data-row]"))?.focus({ preventScroll: true });
  }, [underSaved, tab]);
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
  const toShort = () => short.open(seen.sites, seen.news);
  const pick = (to: Tab) => { if (state.place) store.go(null); if (to === tab && siteId) { closeSite(); return; } setTab(to); setSiteId(null); setSub(null); if (list.current) list.current.scrollTop = 0; };

  const go = useCallback((params: unknown) => {
    const place = placeOf(params);
    if (!place) return;
    if (place.tab) { search.close(); setTab(place.tab); setSiteId(place.site ?? null); setSub(place.marks ? "marks" : null); }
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
    void readPlaces();
    void store.load().then(() => store.look(true, settled));
    const again = () => store.back(settled, () => { putBack.current = holdPlace(list.current); });
    // Left open and in sight over midnight: "Today" is another day then, and what is new is looked at as on coming back.
    let day = new Date().toDateString();
    const minute = window.setInterval(() => { const now = new Date().toDateString(); if (now === day) return; day = now; store.set({}); if (mini.visible) void again(); }, 60_000);
    const off = [
      () => window.clearInterval(minute),
      mini.onViewParams((p) => go(p)),
      mini.on("visibility", (on) => { if (on) { void again(); void store.renewMarked(); void loadTopics(store); } }),
    ];
    const ready = keepSearchable();
    const line = () => store.set({ offline: !navigator.onLine });
    window.addEventListener("online", line); window.addEventListener("offline", line);
    return () => { store.stop(); short.close(); search.stop(); ready(); for (const f of off) f(); window.removeEventListener("online", line); window.removeEventListener("offline", line); };
  }, []);

  const post = reading?.kind === "post" ? state.news.find((p) => p.id === reading.id) ?? state.left.find((p) => p.id === reading.id) ?? state.bySite[reading.siteId]?.find((p) => p.id === reading.id) : undefined;
  const page = reading && reading.kind !== "post" ? state.saved.find((p) => p.id === reading.id) : undefined;
  const heading = post?.title ?? page?.title ?? (reading?.kind === "shared" ? reading.title : undefined) ?? (reading?.find ? search.titleOf(reading) : undefined) ?? site?.title;
  useEffect(() => { mini.ui.setTitle(heading ?? "Articles", heading ? "Articles" : TABS.find((t) => t.value === tab)?.label); }, [heading, tab]);

  // Only what the whole team can open is named to it: an article on the list while it is on screen, or the list itself.
  const openId = articleId(post?.url ?? page?.url ?? (reading?.kind === "shared" ? reading.url : undefined)), openShared = reading ? team?.find(openId) : undefined;
  useOnShow(openShared ? { key: articleKey(openShared.id), title: openShared.title } : !reading && inTeam ? LIST : null);

  const own = state.saved.find((p) => !p.auto && p.id === (reading?.kind === "post" ? post?.savedId : reading?.id));
  useLinkable(own?.id, own?.title);

  const setPage = (to: Partial<Setting>) => { acts.current?.hold(); setting.change(to); }, resize = (by: number) => setPage({ size: setting.now.size + by });

  // -------------------------------------------------- the keyboard
  useEffect(() => {
    const rows = (openable: boolean) => [...(list.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])].filter((r) => !openable || !r.dataset.row?.startsWith("more:"));
    const step = (by: number) => {
      const { reading, wide } = now.current, all = rows(false);
      const inPane = !!reading && (!wide || !!document.activeElement?.closest(".pane"));
      if (inPane) {
        // While reading, J and K go straight to the next text. The list may be hidden under it, but it is still there.
        const open = rows(true), at = open.findIndex((r) => r.dataset.row === rowKey(reading)), to = open[at + by];
        if (at >= 0) to?.click();
        return;
      }
      const here = document.activeElement as HTMLElement | null, at = all.indexOf((here?.closest(".row-end")?.closest(".row")?.querySelector("[data-row]") ?? here) as HTMLElement), stop = all.findIndex((r) => r.tabIndex === 0);
      const to = at >= 0 ? all[Math.max(0, Math.min(all.length - 1, at + by))] : all[Math.max(0, stop)];
      to?.focus({ preventScroll: true });
      to?.closest(".row")?.scrollIntoView?.({ block: "nearest" });
    };
    const postOf = (r: Reading) => everyPost(now.current.state).find((p) => `post:${p.siteId}:${p.id}` === keyOf(r));
    const focusedPost = () => {
      const key = (document.activeElement as HTMLElement | null)?.dataset?.row;
      return key?.startsWith("post:") ? everyPost(now.current.state).find((p) => `post:${p.siteId}:${p.id}` === key) : undefined;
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
        // Posts that stand side by side: to the one before and after.
        case "ArrowRight": case "ArrowLeft": if (!inPane && now.current.paged) { done(); step(e.key === "ArrowRight" ? 1 : -1); } break;
        case "Escape":
          if (reading) { done(); back(wide && inPane); } else if (now.current.inSearch) { done(); closeSearch(); } else if (now.current.state.place) { done(); store.go(null); } else if (siteId) { done(); closeSite(); } else if (now.current.inShort) { done(); short.close(); } else if (now.current.under) { done(); setSub(null); }
          break;
        case "s": case "S": {
          done();
          const p = inPane ? undefined : focusedPost();
          if (p) store.keepOrRemove(p); else acts.current?.save();
          break;
        }
        case "m": case "M": {
          const p = inPane && reading?.kind === "post" ? postOf(reading) : focusedPost();
          if (!p) break;
          done();
          if (e.shiftKey) void store.markAll(everyPost(now.current.state).filter((x, i, all) => x.siteId === p.siteId && all.findIndex((y) => y.id === x.id) === i));
          else void store.mark([p], !p.readAt);
          break;
        }
        case "f": case "F": { const p = inPane && reading?.kind === "post" ? postOf(reading) : focusedPost(); if (p) { done(); store.set({ fewer: p }); } break; }
        case "o": case "O": done(); acts.current?.open(); break;
        case "l": case "L": if (reading) { done(); acts.current?.listen(); } break;
        case "t": case "T": if (reading) { done(); acts.current?.look(); } break;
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

  const unread = seen.news.some((p) => !p.readAt);
  const under = !!reading && !wide;
  const barOn = known && !bare && !state.error && state.topics.topics.length > 0 && !inShort && (inSearch || (!state.place && !site && !underSaved));
  const counts = useMemo(() => {
    if (!barOn || inSearch) return undefined;
    const { topics: t, sites } = state, got = tally(tab === "new" ? state.news.filter((p) => !p.readAt).map((p) => topicsOfPost(t, p, sites)) : tab === "saved" ? mine(state.saved).map((p) => topicsOfPage(t, p, sites)) : sites.map((s) => topicsOfSite(t, s.id)));
    for (const x of t.topics) if (!got.has(x.id)) got.set(x.id, 0);
    return got;
  }, [barOn, inSearch, tab, state.news, state.saved, state.sites, state.topics]);
  // Try again is gone once the sites are here: the keyboard goes on with the first post, else with what there is to press.
  const troubled = useRef(false);
  useLayoutEffect(() => {
    const was = troubled.current;
    troubled.current = !!state.error;
    if (was && !state.error && document.hasFocus() && (!document.activeElement || document.activeElement === document.body)) pageBox.current?.querySelector<HTMLElement>("[data-row],button")?.focus({ preventScroll: true });
  }, [state.error]);
  usePageSettles(pageBox, !state.ready || state.error || bare || state.place || underSaved || (tab === "sites" && site) ? "" : inSearch ? "search" : inShort ? "short" : paged ? `new ${look.now}` : tab);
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
              <MenuItem icon="check" disabled={!unread} onClick={() => { close(); void store.markAll(seen.news); }}>{topic ? `Mark all in ${topic.name} as read` : "Mark all as read"}</MenuItem>
              <MenuItem icon="filter" onClick={() => { close(); store.go({ at: "words" }); }}>Words to watch or leave out</MenuItem></>}
              {(state.sites.length > 0 || state.topics.topics.length > 0) && <><MenuItem icon="tag" onClick={() => { close(); setTopicsOpen(true); }}>Topics</MenuItem>
              <MenuSep /></>}
              <MenuItem icon="upload" disabled={bringer.busy} onClick={() => { close(); setBringing(true); }}>Bring sites from another reader</MenuItem>
              {state.sites.length > 0 && <MenuItem icon="download" onClick={() => { close(); takeSites(store); }}>Take your sites with you</MenuItem>}
              <MenuSep />
              <MenuItem icon="keyboard" shortcut="?" onClick={() => { close(); setKeys(true); }}>Keyboard shortcuts</MenuItem>
            </>}</MoreMenu>
            <Button kind="primary" icon="plus" onClick={() => setAdd({ url: "", page: false })}>Add</Button>
          </header>
        )}
        {barOn && <TopicBar topics={state.topics} now={topic?.id ?? null} counts={counts} what={inSearch ? "" : tab === "new" ? "unread" : tab === "saved" ? "saved" : "sites"} onEdit={() => setTopicsOpen(true)}
          onPick={(id) => { setTopicId(id); if (list.current) list.current.scrollTop = 0; }} />}
        {bring && <BringLine bringer={bringer} bring={bring} />}
        <div class="scroll" ref={list} role="tabpanel" aria-label={inSearch ? "Search" : TABS.find((t) => t.value === tab)?.label}>
          <div class={paged ? "page page-wide" : "page"} ref={pageBox}>
            {!known ? (paged && look.now ? <FrontSkeleton look={look.now} /> : <RowSkeletons />)
              : state.error ? <div class="trouble"><ErrorNote error={state.error} /><Button onClick={() => void store.load()}>Try again</Button></div>
              : bare ? <Welcome onAdd={() => setAdd({ url: "", page: false })} onBring={() => setBringing(true)} />
              : inSearch ? <SearchResults store={store} state={state} topic={topic} onAll={() => setTopicId(null)} run={search} reading={reading} onOpen={openFound} />
              : state.place?.at === "words" ? <WordsPage store={store} state={state} siteId={state.place.siteId} />
              : state.place ? <LeftPage store={store} state={state} reading={reading} onOpen={openPost} />
              : inShort ? <ShortVersion store={store} state={state} run={short} reading={reading} onOpen={openPost} />
              : topic && !site && (tab === "sites" ? !part?.sites.length : tab === "new" && !part?.sites.length && !topic.words?.length) ? <TopicEmpty topic={topic} what="sites" onFill={() => setTopicsOpen(topic.id)} />
              : topic && tab === "saved" && !underSaved && !mine(seen.saved).length ? <TopicEmpty topic={topic} what="saved pages" onFill={() => setTopicsOpen(topic.id)} />
              : tab === "new" ? (state.sites.length ? <NewTab store={store} state={seen} reading={reading} front={paged ? front : null} look={look.now ?? "list"} onLook={look.choose} onOpen={openPost} onSite={(id) => { setTab("sites"); setSiteId(id); if (list.current) list.current.scrollTop = 0; }} onShort={shortOn && seen.news.filter((p) => !p.readAt).length >= FROM ? toShort : undefined} /> : <><TeamLink team={team} onOpen={() => toSub("team")} /><NoSites /></>)
              : inMarks ? <HighlightsPage store={store} state={state} current={openId} onOpen={(a, h) => void openHighlight(a, h)} onBack={() => setSub(null)} />
              : inTeam && team ? <TeamPage store={store} team={team} current={openShared?.id ?? null} onOpen={openTeam} onBack={() => setSub(null)} />
              : tab === "saved" ? <><TeamLink team={team} onOpen={() => toSub("team")} /><HighlightsLink marked={state.marked} onOpen={() => toSub("marks")} /><SavedTab store={store} state={topic ? { ...state, saved: seen.saved } : state} reading={reading} onOpen={openPage} /></>
              : site ? <SitePage store={store} state={state} site={site} reading={reading} onOpen={openPost} onBack={closeSite} />
              : bring?.state === "running" && !state.sites.length ? <RowSkeletons />
              : state.sites.length ? <SitesTab store={store} state={part ? { ...state, sites: part.sites } : state} onSite={(s: Site) => { setSiteId(s.id); if (list.current) list.current.scrollTop = 0; }} /> : <NoSites />}
          </div>
        </div>
      </div>
      {reading
        ? <ArticlePane key={`${keyOf(reading)} ${reading.find ?? ""}`} store={store} state={state} reading={reading} beside={wide} tight={size === "s"} from={from.current} next={next} last={!!post && !reading.find && state.news.some((p) => p.id === post.id) && !unread} setting={setting.now} onSetting={setPage} onBack={() => back()} onNext={() => { if (next) openPost(next); }} acts={acts} jump={jump} onHighlights={() => toSub("marks")} team={team} onTeam={() => toSub("team")} />
        : wide && !bare && known && !state.error && <Cover state={seen} tab={tab} onPost={openPost} onPage={openPage} />}
      {add && <AddDialog store={store} state={state} start={add.url} page={add.page} onClose={() => setAdd(null)}
        onSite={(id) => { setTab("sites"); setSiteId(id); setReading(null); }} onSaved={(id) => { setTab("saved"); setSiteId(null); openPage({ id }); }} />}
      {bringing && !bringer.busy && <BringDialog sites={state.sites} brought={brought} onClose={() => { setBringing(false); setBrought(undefined); }}
        onFollow={(picked) => { setBringing(false); setBrought(undefined); setTab("sites"); setSiteId(null); void bringer.start(picked); }} />}
      {state.fewer && <Fewer key={state.fewer.id} store={store} state={state} post={state.fewer} />}
      {state.filing && <FileInTopics key={state.filing.id} store={store} state={state} filing={state.filing} />}
      {topicsOpen && <TopicsDialog store={store} state={state} fill={topicsOpen === true ? undefined : topicsOpen} onClose={() => setTopicsOpen(false)} />}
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
    <Button kind="primary" size="lg" icon="plus" onClick={onAdd}>Add a site or a page</Button>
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
