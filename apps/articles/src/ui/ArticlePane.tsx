// The article: site and date, title, byline, the text at a comfortable measure, and a way on to the next post.
import { BusyButton, Button, ErrorNote, formatShortcut, Icon, IconButton, MenuItem, useDelayed, useMakeApp } from "@mini/kit";
import { MAKE_APP_LABEL, makeAppRequest, mini } from "@mini/sdk";
import { MAKE_CARDS_LABEL } from "@mini/sdk/makeCards";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { explain, noConnection, openAddress, readSpeed } from "../api";
import { readingMinutes } from "../core/cadence";
import type { Post } from "../core/types";
import { episodeText, lengthText } from "../core/plays";
import { articleId } from "../core/highlights";
import { sharedAddress } from "../core/teamReading";
import { readArticle, type Article, type Short } from "./article";
import { ArticleHighlights, type Jump } from "./ArticleHighlights";
import { Blocks } from "./Blocks";
import { FindBar, useFinding } from "./FindBar";
import { ListenBar, ListenLight } from "./ListenBar";
import { canListen, Listener, passagesOf, useListening } from "./listening";
import { makeAppFrom } from "./makeAppFrom";
import { askForCards, makeCardsFrom } from "./makeCards";
import { Sun } from "./marks";
import { MoreMenu, MoreRows } from "./Menu";
import { growTitle, type From } from "./motion";
import { useOrigin } from "./origin";
import { copyLink, openPage } from "./links";
import { keyOf, type Reading } from "./params";
import { LookPanel, WIDTH } from "./page/LookPanel";
import { holdText, paperClass, type Setting } from "./page/setting";
import { keepPlace, placeIn } from "./places";
import { PlaysPart } from "./PlaysPart";
import { ArticleSkeleton } from "./Skeletons";
import type { State, Store } from "./store";
import { ShareDialog, TeamLine, TeamRead } from "./TeamReading";
import type { TeamReading } from "./useTeamReading";
import { getWholePost } from "./whole";
import { fullDate, iso, markWords, plural } from "./words";

/** What the bar's buttons and the keyboard do to the open article. */
export interface ArticleActs { save: () => void; open: () => void; listen: () => void; focus: () => void; /** Opens the panel with how the text is set. */ look: () => void; /** The text is about to be set another way: the line that is read stays where it is. */ hold: () => void }

const WHY: Record<Short, string> = {
  partial: "This site sends only the start of each post.",
  gone: "The text of this post is not kept here.",
  cut: "This post is very long, and only its first part is kept.",
  bare: "The text of this post is on its site.",
};
const DONE = 0.97;
/** The most rows a menu shows at once (docs/dev/SIMPLE_FIRST.md). */
const MENU_MOST = 10;
/** How far down the text the pane is, 0 to 1. A text that fits is read. */
export function progressOf(el: { scrollTop: number; scrollHeight: number; clientHeight: number }): number {
  const way = el.scrollHeight - el.clientHeight;
  return way <= 4 ? 1 : Math.min(1, Math.max(0, el.scrollTop / way));
}

export interface ArticlePaneProps {
  store: Store; state: State; reading: Reading;
  /** Beside the list, or over it with a Back button. */
  beside: boolean;
  /** Too narrow for every button: Open page is under More. */
  tight: boolean;
  from: From | null;
  next: Post | null;
  /** This was the last unread post of the edition. */
  last: boolean;
  setting: Setting;
  onSetting: (to: Partial<Setting>) => void;
  onBack: () => void;
  onNext: () => void;
  acts: { current: ArticleActs | null };
  /** The highlight it was opened at. */
  jump: Jump | null;
  /** To the list of highlights. */
  onHighlights: () => void;
  /** The team's reading list, in a team workspace or project. */
  team: TeamReading | undefined;
  onTeam: () => void;
}

export function ArticlePane({ store, state, reading, beside, tight, from, next, last, setting, onSetting, onBack, onNext, acts, jump, onHighlights, team, onTeam }: ArticlePaneProps) {
  const known = reading.kind === "post" ? state.news.find((p) => p.id === reading.id) ?? state.left.find((p) => p.id === reading.id) ?? state.bySite[reading.siteId]?.find((p) => p.id === reading.id) : undefined;
  const [got, setGot] = useState<Article | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);
  const [notWhole, setNotWhole] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const scroller = useRef<HTMLElement>(null), title = useRef<HTMLHeadingElement>(null), bar = useRef<HTMLElement>(null);
  const slow = useDelayed(!got && !error);
  const finding = useFinding(scroller, reading.find), finds = useRef(false);
  finds.current = finding.open > 0;

  const post = known ?? got?.post;
  const page = reading.kind !== "post" ? state.saved.find((p) => p.id === reading.id) ?? got?.page : post?.savedId ? state.saved.find((p) => p.id === post.savedId) ?? got?.page : undefined;
  const site = post && state.sites.find((s) => s.id === post.siteId);
  const given = reading.kind === "shared" ? reading : undefined;
  const name = post?.title ?? page?.title ?? given?.title ?? "", url = post?.url ?? page?.url ?? given?.url ?? "", source = site?.title ?? page?.site ?? given?.site;
  const shared = team?.find(articleId(url)), [sharing, setSharing] = useState(false);
  const mayShare = !!team?.articles && team.mayWrite && !!sharedAddress(url);
  useOrigin({ url, title: name }, scroller);
  const marked = state.marked.find((a) => a.id === articleId(url))?.items.length ?? 0;
  const aloud = useRef<Range | null>(null), jumped = useRef(0);
  const words = got?.words ?? got?.page?.words ?? post?.words ?? page?.words ?? 0;
  const isSaved = !!page && !page.auto;
  /** Something to watch or to hear: none of what belongs to a text (its minutes, how far it was read, reading it aloud). */
  const plays = post?.plays ?? page?.plays, keptAt = got?.pageId, savedHere = plays ? undefined : keptAt;

  /** A post that is not saved keeps its place too, on this device. */
  const mark = !keptAt && post && got && !got.short && !plays ? keyOf({ kind: "post", siteId: post.siteId, id: post.id }) : undefined, holds = !!savedHere || !!mark;

  const load = useCallback(() => {
    setError(null);
    let live = true;
    readArticle(reading).then((a) => { if (live) setGot(a); }, (e) => { if (live) setError(noConnection(e) ? "There is no connection, and this article is not kept on this device." : explain(e)); });
    return () => { live = false; };
  }, []);
  useEffect(load, [load]);

  useLayoutEffect(() => {
    title.current?.focus({ preventScroll: true });
    if (title.current && from) growTitle(title.current, from, beside);
  }, []);

  // -------------------------------------------------- where the person is in a saved page
  const place = useRef({ at: 0, told: 0, timer: 0 });
  const tell = useCallback(() => {
    const p = place.current;
    clearTimeout(p.timer);
    if (!holds || Math.abs(p.at - p.told) < 0.01) return;
    p.told = p.at;
    if (savedHere) void store.progress(savedHere, p.at, p.at >= DONE);
    else if (mark) keepPlace(mark, p.at > 0.02 && p.at < DONE ? p.at : 0);
  }, [savedHere, mark]);
  useLayoutEffect(() => {
    const el = scroller.current, start = mark ? placeIn(mark) : got?.page?.progress ?? 0;
    if (!holds || !el) return;
    // Opened where words were found, it stays there.
    if (!finds.current && !got?.page?.finishedAt && start > 0.02 && start < DONE) el.scrollTop = start * (el.scrollHeight - el.clientHeight);
    place.current.at = place.current.told = start;
    if (bar.current) bar.current.style.transform = `scaleX(${finds.current || (progressOf(el) === 1 && start < DONE) ? start : progressOf(el)})`;
    return tell;
  }, [savedHere, mark]);
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    setScrolled(el.scrollTop > 96);
    // Jumping from match to match, or to a highlight, is not reading: how far the person got stays as it was.
    if (!holds || finds.current || performance.now() < jumped.current) return;
    const p = place.current;
    p.at = progressOf(el);
    if (bar.current) bar.current.style.transform = `scaleX(${p.at})`;
    clearTimeout(p.timer);
    p.timer = window.setTimeout(tell, 900);
  };

  // -------------------------------------------------- how it is set
  const held = useRef<(() => void) | null>(null), looks = useRef<HTMLSpanElement>(null), [lookAt, setLookAt] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => { held.current?.(); held.current = null; }, [setting]);
  const look = () => {
    const button = looks.current?.querySelector("button"), r = button?.getBoundingClientRect();
    if (!button || !r) return;
    button.focus({ preventScroll: true }); // the keyboard comes back here from the panel
    setLookAt((at) => (at ? null : { x: Math.max(8, r.right - WIDTH), y: r.bottom + 4 }));
  };

  // -------------------------------------------------- what can be done with it
  const saving = url in state.saving ? state.saving[url] ?? { pictures: 0, of: 0 } : null;
  const isSaving = url in state.saving;
  const save = () => {
    if (isSaving || !url) return;
    if (page?.auto) { void store.keepAuto(page); return; }
    if (page) { void store.remove(page); if (reading.kind === "page") onBack(); return; }
    // The start of a post is not worth keeping: without its text the whole page is fetched and saved.
    void store.save({ url, title: name, ...(post ? { post } : {}), ...(got && !got.short ? { blocks: got.blocks } : {}) });
  };
  const play = () => {
    if (!plays) return;
    void openAddress(plays.url).then(() => { if (keptAt && isSaved) void store.progress(keptAt, 1, true); }, (e) => store.failed("Could not open it.", e));
  };
  const open = () => { void openPage(store, url); };

  // -------------------------------------------------- reading aloud: for as long as this article is open and on screen
  const listener = useMemo(() => new Listener(() => store.say("That was the whole article")), []);
  const listening = useListening(listener), speed = useRef(1);
  aloud.current = listening ? listener.passage()?.range ?? null : null;
  const listen = async () => {
    if (listener.now) { listener.toggle(); return; }
    const el = scroller.current, art = el?.querySelector(".art");
    if (!el || !art || !got || plays) return;
    // From where the person is: the first paragraph that is still on screen.
    const list = passagesOf(art), top = el.getBoundingClientRect().top + 8;
    const why = await listener.start(list, el.scrollTop < 40 ? 0 : Math.max(0, list.findIndex((p) => (p.range.getBoundingClientRect?.().bottom ?? 0) > top)), speed.current);
    if (why) store.toast({ text: why, kind: "warn", icon: "warn", duration: 8000 });
  };
  if (listening) speed.current = listening.speed;
  useEffect(() => {
    void readSpeed().then((n) => { speed.current = n; });
    const stop = () => listener.stop(), hidden = mini.on("visibility", (on) => { if (!on) listener.pause(); });
    window.addEventListener("pagehide", stop);
    return () => { stop(); hidden(); window.removeEventListener("pagehide", stop); };
  }, []);
  useLayoutEffect(() => () => listener.stop(), [got]);
  acts.current = { save, open, listen: () => void listen(), focus: () => title.current?.focus(), look, hold: () => { held.current = holdText(scroller.current); } };
  useEffect(() => () => { acts.current = null; }, []);
  const getWhole = async () => {
    setFetching(true); setNotWhole(null);
    try {
      const w = await getWholePost(url, name);
      setGot((a) => ({ ...(a?.post ? { post: a.post } : {}), ...w }));
      store.say("The whole post is here");
    } catch (e) { setNotWhole(noConnection(e) ? "There is no connection right now. Try again later." : explain(e)); }
    finally { setFetching(false); }
  };
  /** The button goes with what it brought: the keyboard goes to the top of the text, unless the person has gone on meanwhile, here or in another part of Mini. */
  const toText = () => { requestAnimationFrame(() => { if (document.hasFocus() && (!document.activeElement || document.activeElement === document.body)) title.current?.focus({ preventScroll: true }); }); };
  // A post found on its site's page is only a headline here, so its text is fetched without asking. Once: after that there is a button.
  const bare = got?.short === "bare";
  useLayoutEffect(() => { if (bare) void getWhole(); }, [bare]);
  const copy = () => copyLink(store, url);
  const cards = useMemo(() => (got && !got.short ? makeCardsFrom(url, name, got.blocks) : null), [got, name, url]);
  const makesApp = useMakeApp(), seed = useMemo(() => (makesApp && got ? makeAppFrom(reading, name, got.blocks) : null), [makesApp, got, name]);
  const makeApp = () => {
    const failed = (e: unknown) => store.failed("Could not make an app from this article.", e);
    // The shell says every outcome but a send that breaks.
    if (seed) try { mini.intents.send(makeAppRequest(seed)).catch(failed); } catch (e) { failed(e); }
  };

  // The page of a video is what its button opens. Two buttons for one thing would be one too many.
  const samePage = plays?.url === url;
  // A channel is its own author; its name stands above already.
  const by = post?.author || page?.byline;
  return (
    <section class={`pane${paperClass(setting.paper)}`} aria-label="Article" data-text={setting.size} data-face={setting.face} data-lines={setting.lines} data-width={setting.width} data-paper={setting.paper === "mini" ? undefined : setting.paper}>
      <div class="top" data-scrolled={scrolled ? "" : undefined}>
        {!beside && <Button kind="ghost" icon="left" onClick={onBack}>Back</Button>}
        <span class="top-title ell" aria-hidden="true">{name}</span>
        <Button kind="ghost" icon={isSaved && !isSaving ? "check" : "bookmark"} pressed={isSaved && !isSaving} disabled={isSaving || !url} onClick={save} title={isSaved ? "Remove from Saved" : "Keep this on your device"}>
          {isSaving ? (saving?.of ? `Saving ${saving.pictures} of ${saving.of}` : "Saving…") : isSaved ? "Saved" : "Save"}
        </Button>
        {!tight && !samePage && <Button kind="ghost" icon="globe" disabled={!url} onClick={open}>Open page</Button>}
        <span ref={looks} class="to-looks"><IconButton icon="text" label="Look" shortcut="T" haspopup="dialog" expanded={!!lookAt} onClick={look} /></span>
        <MoreMenu label="More for this article">{(close) => <>
          {tight && !samePage && <MenuItem icon="globe" shortcut="O" disabled={!url} onClick={() => { close(); open(); }}>Open page</MenuItem>}
          {post && <MenuItem icon="mail" shortcut="M" onClick={() => { close(); void store.mark([post], !post.readAt); }}>{markWords(post)}</MenuItem>}
          {canListen() && !plays && <MenuItem icon={listening ? "stop" : "speaker"} shortcut={listening ? undefined : "L"} disabled={!got} onClick={() => { close(); if (listening) listener.stop(); else void listen(); }}>{listening ? "Stop reading aloud" : "Read aloud"}</MenuItem>}
          {post && site && <MenuItem icon="filter" shortcut="F" onClick={() => { close(); store.set({ fewer: post }); }}>Fewer like this</MenuItem>}
          <MenuItem icon="search" shortcut={formatShortcut("Mod+F")} disabled={!got} onClick={() => { close(); finding.start(); }}>Find in this article</MenuItem>
          {marked > 0 && <MenuItem icon="edit" sub={String(marked)} onClick={() => { close(); onHighlights(); }}>Highlights</MenuItem>}
          <MenuItem icon="link" onClick={() => { close(); void copy(); }}>Copy link</MenuItem>
          {shared && team ? <MenuItem icon="users" onClick={() => { close(); onTeam(); }}>{`See what ${team.place} shares`}</MenuItem>
            : mayShare && <MenuItem icon="share" onClick={() => { close(); setSharing(true); }}>{`Share with ${team.place}…`}</MenuItem>}
          <MoreRows long={[tight && !samePage, post, canListen() && !plays, post && site, true, marked > 0, true, shared || mayShare, holds, true, makesApp].filter(Boolean).length > MENU_MOST}>
            {holds && <MenuItem icon="up" onClick={() => { close(); scroller.current?.scrollTo({ top: 0 }); }}>Back to the start</MenuItem>}
            <MenuItem icon="layers" disabled={!cards} onClick={() => { close(); if (cards) void askForCards(store, cards); }}>{MAKE_CARDS_LABEL}</MenuItem>
            {makesApp && <MenuItem icon="puzzle" disabled={!seed} onClick={() => { close(); makeApp(); }}>{MAKE_APP_LABEL}</MenuItem>}
          </MoreRows>
        </>}</MoreMenu>
        {holds && <span class="reached" aria-hidden="true"><i ref={bar} /></span>}
      </div>
      {lookAt && <LookPanel x={lookAt.x} y={lookAt.y} now={setting} narrow={tight} onChange={onSetting} onClose={() => setLookAt(null)} />}
      {finding.open > 0 && <FindBar finding={finding} scroller={scroller} text={got} />}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the text scrolls, so the keyboard needs to reach it */}
      <section class="scroll" ref={scroller} onScroll={onScroll} onKeyUp={(e) => { if (e.key === "Tab" && e.target === e.currentTarget) e.currentTarget.dataset.ring = ""; }} onBlur={(e) => { delete e.currentTarget.dataset.ring; }} tabIndex={0} aria-label="Article text">
        <article class="art">
          <header>
            <p class="art-from">
              <span>{source}</span>
              {post ? <time dateTime={iso(post.at)}>{fullDate(post.at)}</time> : page && <span>{`Saved ${fullDate(page.savedAt)}`}</span>}
            </p>
            <h1 ref={title} tabIndex={-1} dir="auto">{name}</h1>
            <p class="art-by">{by && !(plays && by === source) && <span dir="auto">{by}</span>}{plays && episodeText(plays) && <span>{episodeText(plays)}</span>}{plays?.seconds !== undefined && <span>{lengthText(plays.seconds)}</span>}{words > 0 && !got?.short && !plays && <span>{plural(readingMinutes(words), "minute")}</span>}</p>
            {team && shared && <TeamLine team={team} a={shared} />}
          </header>
          {error && <div class="art-error"><ErrorNote error={error} /><Button onClick={() => { load(); toText(); }}>Try again</Button></div>}
          {!got && !error && slow && <ArticleSkeleton />}
          {got && plays && <PlaysPart plays={plays} blocks={got.blocks} pageId={keptAt} onPlay={play} />}
          {got && !plays && (
            <div class="art-body" key={got.short ?? "whole"}>
              <Blocks blocks={got.blocks} pageId={got.pageId} />
            </div>
          )}
          {got?.short && (
            <aside class="short">
              <p>{WHY[got.short]}</p>
              {notWhole && <ErrorNote error={notWhole} />}
              <BusyButton icon="download" busy={fetching} busyLabel="Getting the page…" onClick={() => void getWhole().then(toText)}>Get the whole post</BusyButton>
            </aside>
          )}
          {got && team && shared && <TeamRead store={store} team={team} a={shared} />}
          {got && next && (
            <footer class="next">
              <button type="button" class="next-go" onClick={onNext}>
                <span class="next-k">Next</span>
                <span class="next-t" dir="auto">{next.title}</span>
                <span class="next-s">{state.sites.find((s) => s.id === next.siteId)?.title}</span>
                <Icon name="right" size={16} />
              </button>
            </footer>
          )}
          {got && !next && last && <p class="last"><Sun done={1} /><span>That's everything new.</span></p>}
        </article>
        {listening && <ListenLight listener={listener} now={listening} scroller={scroller} />}
        <ArticleHighlights store={store} state={state} scroller={scroller} text={got} short={got?.short} jump={jump} aloud={aloud} onWhole={() => void getWhole()} onJump={() => { jumped.current = performance.now() + 700; }}
          of={{ url, title: name, ...(source ? { site: source } : {}), ...(post ? { post: { siteId: post.siteId, id: post.id } } : {}) }} />
      </section>
      {listening && <ListenBar listener={listener} now={listening} scroller={scroller} />}
      {sharing && team && <ShareDialog store={store} team={team} article={{ url, title: name, site: source ?? "" }} onClose={() => setSharing(false)} onList={onTeam} />}
    </section>
  );
}
