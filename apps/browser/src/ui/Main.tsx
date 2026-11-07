import { effect, signal, untracked } from "@preact/signals";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, MenuItem, MenuSep, Pill, Spinner } from "@mini/kit";
import { isReadable, type Article } from "../core/reader";
import { findBookmark } from "../core/bookmarks";
import { tabsToSleep } from "../core/tabs";
import { KV } from "../core/types";
import { displayUrl, hostOf, isInternal, isWebUrl, internalPage } from "../core/url";
import { MiniApiError } from "@mini/sdk";
import { isVisible, mini, standalone, viewParams } from "../mini";
import { cover, control, evalIn, fetchArticle, findIn, frameRef, iframeSrc, mode, onFrameLoad, pages, navigate, scheduleBounds, setContainer, setZoom, sleepTab, startPageEffects, visible } from "../pages";
import { resume, startRpcServer, stopAgent, takeOver } from "../agent";
import { activeTab, bm, bookmarks, dispatch, homeUrl, instanceId, mutateBookmarks, ready, refreshTabs, settings, tabs, uid } from "../state";
import { activate, closeTab, copyText, newTab, openTab, useOverlay } from "../tabActions";
import { BookmarksPage, HistoryPage, StartPage } from "./Pages";
import { Omnibox, type OmniApi } from "./Omnibox";
import { DEFAULT_READER, ReaderControls, ReaderView, type ReaderPrefs } from "./Reader";
import { Popup, SiteTile, titleOf } from "./common";
import { TabStrip } from "./TabStrip";

type ReaderState = { state: "loading" } | { state: "ready"; article: Article & { url: string }; at: string } | { state: "error"; message: string };
const readers = signal<Record<string, ReaderState>>({});
const setReader = (id: string, r: ReaderState | null) => {
  const { [id]: _o, ...rest } = readers.value;
  readers.value = r ? { ...rest, [id]: r } : rest;
};

export function Main() {
  const omni = useRef<OmniApi | null>(null);
  const [menu, setMenu] = useState<null | "more" | "site" | "reader">(null);
  const [find, setFind] = useState<{ open: boolean; text: string; idx: number; count: number; msg?: string }>({ open: false, text: "", idx: 0, count: 0 });
  const [prefs, setPrefsState] = useState<ReaderPrefs>(DEFAULT_READER);
  const setPrefs = (p: ReaderPrefs) => { setPrefsState(p); void mini.kv.set(KV.readerPrefs, p).catch(() => {}); };
  const [narrow, setNarrow] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [sidebarAlive, setSidebarAlive] = useState(false);
  const findInput = useRef<HTMLInputElement>(null);
  const iAmFocus = useRef(true);
  useOverlay(menu !== null);
  useEffect(() => { if (find.open) { findInput.current?.focus(); findInput.current?.select(); } }, [find.open]);
  // The sidebar view forwards agent actions here (the shell may hand them to either frame).
  useEffect(() => (sidebarAlive ? startRpcServer(() => iAmFocus.current) : undefined), [sidebarAlive]);

  const tab = activeTab.value;
  const info = tab ? pages.value[tab.id] : undefined;
  const rd = tab ? readers.value[tab.id] : undefined;
  const internal = tab ? internalPage(tab.url) : null;
  const web = !!tab && isWebUrl(tab.url);
  const covered = !!internal || !!rd;

  // --- one-time wiring
  useEffect(() => {
    const stops = startPageEffects();
    stops.push(effect(() => { cover.value = !!(activeTab.value && (isInternal(activeTab.value.url) || readers.value[activeTab.value.id])); }));
    stops.push(effect(() => {
      const t = activeTab.value;
      if (!t) { mini.ui.setTitle("Browser", `${tabs.value.tabs.length} tabs`); return; }
      const g = tabs.value.groups.find((x) => x.id === t.group);
      mini.ui.setTitle(titleOf(t), `${t.private ? "Private" : g?.name ?? "Browser"} · ${tabs.value.tabs.filter((x) => !x.private).length} tabs`);
    }));
    stops.push(effect(() => {
      // Keep at least one tab, and always a selected one.
      if (!ready.value || !visible.value) return; // a hidden instance (agent work) never invents tabs
      const s = tabs.value;
      if (s.tabs.length === 0) { void openTab(homeUrl()); return; }
      if (!s.activeId) {
        const pick = [...s.tabs].sort((a, b) => b.lastActive - a.lastActive)[0];
        if (pick) void dispatch({ type: "activate", id: pick.id, now: Date.now() });
      }
    }));
    stops.push(effect(() => {
      // Reader off when the page moves on.
      const t = activeTab.value; const r = t && readers.value[t.id];
      if (t && r && r.state === "ready" && r.article.url !== t.url && !sameDoc(r.article.url, t.url)) setReader(t.id, null);
    }));
    visible.value = isVisible(); // the shell reports visibility right after init, before this view mounted
    const offVis = mini.on("visibility", (v: boolean) => { visible.value = v; if (v) scheduleBounds(); });
    const offRect = mini.on("rect", () => scheduleBounds());
    const offCmd = mini.on("command", (c: { name: string }) => runCommand(c.name));
    const onResize = () => { setNarrow(innerWidth < 520); scheduleBounds(); };
    onResize();
    addEventListener("resize", onResize);
    // Opened beside with a URL
    mini.kv.get<ReaderPrefs>(KV.readerPrefs).then((p) => { if (p && p.font && p.theme && p.size) setPrefsState({ ...DEFAULT_READER, ...p }); }).catch(() => {});
    const url = viewParams().url;
    if (typeof url === "string") void openTab(url);

    const me = instanceId();
    let lastNav = 0, lastInteract = Date.now(), tick = 0, offered = false;
    const touch = () => { lastInteract = Date.now(); };
    for (const ev of ["pointerdown", "keydown", "focus"]) addEventListener(ev, touch, true);
    // Tell the sidebar right away which tab this view shows.
    stops.push(effect(() => {
      const id = activeTab.value?.id ?? null;
      untracked(() => { if (ready.value && visible.value) void mini.kv.set(KV.focus, { instance: me, tabId: id, at: Date.now() }).catch(() => {}); });
    }));
    const poll = async () => {
      if (!visible.value) return;
      tick++;
      try {
        await refreshTabs();
        const nav = await mini.kv.get<{ target: string; tabId: string; n: number }>(KV.nav);
        if (nav && nav.n > lastNav) {
          lastNav = nav.n;
          if (nav.target === me && tabs.value.tabs.some((t) => t.id === nav.tabId)) await dispatch({ type: "activate", id: nav.tabId, now: Date.now() });
        }
        const alive = await mini.kv.get<number>(KV.sidebarAlive);
        const live = !!alive && Date.now() - alive < 8000;
        setSidebarAlive(live);
        if (!live && !offered && tick > 1) {
          // First run: show the tab list in the sidebar panel once (the person can close it for good).
          offered = true;
          if (!(await mini.kv.get(KV.sidebarOffered))) { await mini.kv.set(KV.sidebarOffered, Date.now()); mini.ui.openView({ view: "sidebar", slot: "sidebar-panel" }); }
        }
        if (tick % 2 === 0) {
          const f = await mini.kv.get<{ instance: string; at: number }>(KV.focus);
          iAmFocus.current = !f || f.instance === me || Date.now() - f.at > 6000;
          if (!f || f.instance === me || Date.now() - f.at > 6000 || Date.now() - lastInteract < 2500) await mini.kv.set(KV.focus, { instance: me, tabId: activeTab.value?.id ?? null, at: Date.now() });
        }
      } catch { /* host busy: next tick */ }
    };
    const pt = setInterval(poll, 1200);
    void poll();
    const sleepT = setInterval(() => {
      const mins = settings.value.sleepAfterMinutes;
      for (const id of tabsToSleep(tabs.value, Date.now(), mins)) {
        const t = tabs.value.tabs.find((x) => x.id === id);
        if (t && !isInternal(t.url) && (pages.value[id]?.wvId || iframeSrc.value[id])) void sleepTab(id);
      }
    }, 30_000);
    const onKey = (e: KeyboardEvent) => shortcut(e);
    addEventListener("keydown", onKey);
    return () => {
      stops.forEach((s) => s()); offVis(); offRect(); offCmd(); clearInterval(pt); clearInterval(sleepT);
      removeEventListener("resize", onResize); removeEventListener("keydown", onKey);
      for (const ev of ["pointerdown", "keydown", "focus"]) removeEventListener(ev, touch, true);
    };
  }, []);

  // --- commands
  function runCommand(name: string) {
    switch (name) {
      case "browser.newTab": void newTab(); setTimeout(() => omni.current?.focus(), 50); break;
      case "browser.newPrivateTab": void newTab({ private: true }); setTimeout(() => omni.current?.focus(), 50); break;
      case "browser.focusAddress": omni.current?.focus(); break;
      case "browser.find": openFind(); break;
      case "browser.reload": if (tab) void control(tab.id, "reload").catch(toastErr); break;
      case "browser.closeTab": if (tab) void closeTab(tab.id); break;
      case "browser.reader": void toggleReader(); break;
    }
  }
  function shortcut(e: KeyboardEvent) {
    const mod = e.metaKey || e.ctrlKey;
    if (!mod) return;
    const k = e.key.toLowerCase();
    if (k === "t" && !e.shiftKey) { e.preventDefault(); runCommand("browser.newTab"); }
    else if (k === "n" && e.shiftKey) { e.preventDefault(); runCommand("browser.newPrivateTab"); }
    else if (k === "w" && !e.shiftKey) { e.preventDefault(); runCommand("browser.closeTab"); }
    else if (k === "l") { e.preventDefault(); runCommand("browser.focusAddress"); }
    else if (k === "f" && !e.shiftKey) { e.preventDefault(); runCommand("browser.find"); }
    else if (k === "r" && e.altKey) { e.preventDefault(); runCommand("browser.reader"); }
    else if (k === "r") { e.preventDefault(); runCommand("browser.reload"); }
    else if (k === "d") { e.preventDefault(); void toggleBookmark(); }
    else if (e.key === "[") { e.preventDefault(); if (tab) void control(tab.id, "back").catch(toastErr); }
    else if (e.key === "]") { e.preventDefault(); if (tab) void control(tab.id, "forward").catch(toastErr); }
  }
  const toastErr = (e: unknown) => setNote((e as Error).message);

  // --- page actions
  const bookmarked = tab ? findBookmark(bookmarks.value, tab.url) : undefined;
  async function toggleBookmark() {
    const t = activeTab.value;
    if (!t || !isWebUrl(t.url)) return;
    const ex = findBookmark(bookmarks.value, t.url);
    await mutateBookmarks((s) => (ex ? bm.remove(s, ex.id) : bm.add(s, { id: uid("b"), url: t.url, title: t.title || hostOf(t.url), at: Date.now() })));
    mini.ui.toast(ex ? "Bookmark removed" : "Bookmarked");
  }

  async function toggleReader() {
    const t = activeTab.value;
    if (!t || !isWebUrl(t.url)) return;
    if (readers.value[t.id]) { setReader(t.id, null); return; }
    setReader(t.id, { state: "loading" });
    try {
      const article = await fetchArticle(t.id);
      if (!isReadable(article)) { setReader(t.id, null); setNote("This page doesn't look like an article, so there's nothing to simplify."); return; }
      setReader(t.id, { state: "ready", article, at: t.url });
    } catch (e) { setReader(t.id, null); setNote((e as Error).message); }
  }

  function openFind() {
    if (!web) return;
    setFind((f) => ({ ...f, open: true }));
    if (find.open) { findInput.current?.focus(); findInput.current?.select(); }
  }
  const findSeq = useRef(0);
  const findTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function typeFind(text: string) {
    setFind((f) => ({ ...f, text }));
    if (findTimer.current) clearTimeout(findTimer.current);
    findTimer.current = setTimeout(() => void runFind(text, false, true), 140);
  }
  async function runFind(text: string, backwards = false, fresh = false) {
    if (!tab) return;
    const seq = ++findSeq.current;
    try {
      const r = await findIn(tab.id, text, backwards);
      if (seq !== findSeq.current) return; // a newer search superseded this one
      // Selecting a match can pull keyboard focus into the page; keep typing in the find field.
      if (document.activeElement !== findInput.current) findInput.current?.focus({ preventScroll: true });
      setFind((f) => {
        let idx = r.count === 0 ? 0 : fresh ? 1 : backwards ? (f.idx <= 1 ? r.count : f.idx - 1) : f.idx >= r.count ? 1 : f.idx + 1;
        if (r.count === 0) idx = 0;
        return { ...f, count: r.count, idx, msg: undefined };
      });
    } catch (e) { setFind((f) => ({ ...f, msg: (e as MiniApiError).message, count: 0, idx: 0 })); }
  }
  function closeFind() { setFind({ open: false, text: "", idx: 0, count: 0 }); if (tab) void findIn(tab.id, "").catch(() => {}); }

  function go(url: string) {
    const t = activeTab.value;
    if (!t) { void openTab(url); return; }
    setReader(t.id, null);
    void navigate(t.id, url);
  }
  const beside = (url: string) => mini.ui.openView({ view: "main", slot: "pane", params: { url } });
  const ask = (q: string, article?: Article & { url: string }) => mini.ui.openView({ app: "dev.mini.agent", view: "panel", slot: "pane", params: article ? { prompt: q, page: { url: article.url, title: article.title, text: article.text } } : { prompt: q } });

  const zoomed = tab?.zoom ?? 1;
  const agentDriving = !!tab?.agent && tab.control !== "person";
  const agentPaused = !!tab?.agent && tab.control === "person";
  const showStrip = !sidebarAlive;

  return (
    <div class="br" onKeyDown={(e) => { if (e.key === "Escape" && find.open && !menu) closeFind(); }}>
      <div class="br-head">
        {!narrow && <>
          <IconButton icon="left" label="Back" onClick={() => tab && control(tab.id, "back").catch(toastErr)} disabled={!web} />
          <IconButton icon="right" label="Forward" onClick={() => tab && control(tab.id, "forward").catch(toastErr)} disabled={!web} />
        </>}
        <IconButton icon={info?.loading ? "x" : "refresh"} label={info?.loading ? "Stop loading" : "Reload"} onClick={() => tab && control(tab.id, info?.loading ? "stop" : "reload").catch(toastErr)} disabled={!web} />
        <Omnibox tab={tab} loading={!!info?.loading} apiRef={omni} onGo={go} onBeside={beside} onAsk={ask} onSwitch={(id) => void activate(id)} />
        {agentDriving && !narrow && <span class="agent-pill"><span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--agent)" }} />Agent is using this tab</span>}
        {rd?.state === "ready" && <button type="button" class="chip" aria-label="Reader settings" onClick={() => setMenu("reader")} style={{ border: 0 }}><Icon name="reader" size={12} />Reader</button>}
        <IconButton icon="reader" label={rd ? "Leave reader mode" : "Reader mode"} active={!!rd} onClick={() => void toggleReader()} disabled={!web} />
        <IconButton icon="star" label={bookmarked ? "Remove bookmark" : "Bookmark this page"} active={!!bookmarked} color={bookmarked ? "var(--agent)" : undefined} onClick={() => void toggleBookmark()} disabled={!web} />
        <IconButton icon="search" label="Find in page" onClick={openFind} disabled={!web} />
        <IconButton icon="shield" label="Site information" onClick={() => setMenu(menu === "site" ? null : "site")} disabled={!web} />
        <IconButton icon="more" label="More" onClick={() => setMenu(menu === "more" ? null : "more")} />

        {menu === "more" && (
          <Popup label="More" onClose={() => setMenu(null)} style={{ right: 8, top: 40, width: 244 }}>
            <MenuItem icon="plus" shortcut="⌘T" onClick={() => { setMenu(null); runCommand("browser.newTab"); }}>New tab</MenuItem>
            <MenuItem icon="eyeoff" shortcut="⇧⌘N" onClick={() => { setMenu(null); runCommand("browser.newPrivateTab"); }}>New private tab</MenuItem>
            <MenuSep />
            <MenuItem icon="history" onClick={() => { setMenu(null); void openInternal("history"); }}>History</MenuItem>
            <MenuItem icon="bookmark" onClick={() => { setMenu(null); void openInternal("bookmarks"); }}>Bookmarks</MenuItem>
            <MenuSep />
            {web && (
              <div class="row" style={{ justifyContent: "space-between" }}>
                <span style={{ display: "flex", color: "var(--muted)" }}><Icon name="search" size={14} /></span>
                <span class="t">Zoom</span>
                <IconButton icon="minus" label="Zoom out" onClick={() => tab && void setZoom(tab.id, zoomed - 0.1)} />
                <button type="button" class="num" aria-label="Reset zoom" onClick={() => tab && void setZoom(tab.id, 1)} style={{ border: 0, background: "transparent", minWidth: 42, fontSize: 12 }}>{Math.round(zoomed * 100)}%</button>
                <IconButton icon="plus" label="Zoom in" onClick={() => tab && void setZoom(tab.id, zoomed + 0.1)} />
              </div>
            )}
            <MenuItem icon="link" onClick={async () => { setMenu(null); if (tab) mini.ui.toast((await copyText(tab.url)) ? "Link copied" : "Couldn't copy the link"); }}>Copy link</MenuItem>
            <MenuItem icon="popout" onClick={() => { setMenu(null); if (tab && web) window.open(tab.url, "_blank", "noopener"); }}>Open in system browser</MenuItem>
            <MenuItem icon="search" shortcut="⌘F" onClick={() => { setMenu(null); openFind(); }}>Find in page</MenuItem>
            {tabs.value.tabs.some((t) => t.private) && <><MenuSep /><MenuItem icon="eyeoff" danger onClick={() => { setMenu(null); void dispatch({ type: "closePrivate" }); }}>Close all private tabs</MenuItem></>}
          </Popup>
        )}
        {menu === "site" && tab && <SitePanel tab={tab} onClose={() => setMenu(null)} />}
        {menu === "reader" && (
          <Popup label="Reader settings" onClose={() => setMenu(null)} style={{ right: 8, top: 40 }}>
            <ReaderControls prefs={prefs} onChange={setPrefs} onAsk={() => { setMenu(null); if (rd?.state === "ready") ask(`Summarise "${rd.article.title}"`, rd.article); }} />
          </Popup>
        )}
      </div>

      {showStrip && <TabStrip />}

      {find.open && (
        <div class="find-bar" role="search">
          <Icon name="search" size={14} />
          <input ref={findInput} class="inp" aria-label="Find in page" placeholder="Find in page" value={find.text}
            onInput={(e) => typeFind((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void runFind(find.text, e.shiftKey); } else if (e.key === "Escape") { e.stopPropagation(); closeFind(); } }} />
          <span class="num muted" aria-live="polite" style={{ fontSize: 12, minWidth: 64 }}>{find.msg ? "" : find.text ? (find.count ? `${find.idx} of ${find.count}` : "No matches") : ""}</span>
          <IconButton icon="up" label="Previous match" onClick={() => void runFind(find.text, true)} disabled={!find.count} />
          <IconButton icon="down" label="Next match" onClick={() => void runFind(find.text)} disabled={!find.count} />
          {find.msg && <span class="muted" style={{ fontSize: 12, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{find.msg}</span>}
          <span style={{ flex: 1 }} />
          <IconButton icon="x" label="Close find" onClick={closeFind} />
        </div>
      )}

      <div class={`br-page ${agentDriving ? "agent" : ""}`} ref={(el) => setContainer(el)}>
        {mode.value === "iframe" && tabs.value.tabs.filter((t) => iframeSrc.value[t.id] && !t.sleeping).map((t) => (
          <iframe key={t.id} ref={frameRef(t.id)} title={titleOf(t)} src={iframeSrc.value[t.id]} onLoad={() => onFrameLoad(t.id)}
            sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads allow-same-origin"
            style={{ display: t.id === tab?.id && !covered ? "block" : "none", zoom: t.zoom ?? 1 }} />
        ))}
        {internal === "newtab" && <StartPage privateTab={!!tab?.private} onOpen={go} />}
        {internal === "history" && <HistoryPage onOpen={(u) => void openTab(u, { after: tab?.id })} />}
        {internal === "bookmarks" && <BookmarksPage onOpen={(u) => void openTab(u, { after: tab?.id })} />}
        {rd?.state === "ready" && !internal && <ReaderView article={rd.article} prefs={prefs} />}
        {rd?.state === "loading" && <div class="int" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}><Spinner color="var(--muted)" /> <span class="muted">Simplifying the page</span></div>}
        {info?.failed && web && !covered && <div class="int" style={{ display: "flex", alignItems: "center", justifyContent: "center" }}><div style={{ maxWidth: 360, textAlign: "center" }}><div style={{ fontWeight: 600, marginBottom: 6 }}>This page didn't open</div><div class="muted">{info.failed}</div></div></div>}
        {!tab && <StartPage privateTab={false} onOpen={go} />}
      </div>

      {mode.value === "iframe" && web && !standalone && (
        <div class="br-note"><Icon name="info" size={13} />Preview mode: pages open in a frame. Some sites refuse to be embedded, and the page can't be read or searched. The Mini desktop app shows them natively.</div>
      )}
      {mode.value === "iframe" && web && standalone && (
        <div class="br-note"><Icon name="info" size={13} />Dev preview: some sites block embedding in a frame.</div>
      )}
      {note && <div class="br-note" role="status"><Icon name="info" size={13} /><span style={{ flex: 1 }}>{note}</span><IconButton icon="x" label="Dismiss" size={12} onClick={() => setNote(null)} /></div>}

      {agentDriving && tab && (
        <div class="agent-bar" role="region" aria-label="Agent activity">
          <Spinner />
          <b>The agent is using this tab</b>
          <span class="sub">Your typing and clicks are paused here. Other tabs are yours.</span>
          <Button size="sm" icon="hand" onClick={() => void takeOver(tab.id)}>Take over</Button>
          <Button size="sm" icon="stop" onClick={() => { void stopAgent(tab.id); mini.ui.toast("Agent stopped. The tab is yours now."); }}>Stop</Button>
        </div>
      )}
      {agentPaused && tab && (
        <div class="agent-bar" role="region" aria-label="Agent paused" style={{ background: "var(--fill)", borderTopColor: "var(--hair)" }}>
          <Icon name="hand" size={14} />
          <b>You took over this tab</b>
          <span class="sub">The agent is paused here until you hand it back.</span>
          <Button size="sm" icon="play" onClick={() => void resume(tab.id)}>Resume agent</Button>
          <Button size="sm" icon="stop" onClick={() => { void stopAgent(tab.id); }}>Stop</Button>
        </div>
      )}
    </div>
  );

  async function openInternal(page: "history" | "bookmarks") {
    const url = `mini://${page}`;
    const existing = tabs.value.tabs.find((t) => t.url === url && !t.private);
    if (existing) await activate(existing.id); else await openTab(url, { after: tab?.id });
  }
}

const sameDoc = (a: string, b: string) => { try { const x = new URL(a), y = new URL(b); return x.origin + x.pathname + x.search === y.origin + y.pathname + y.search; } catch { return a === b; } };

function SitePanel({ tab, onClose }: { tab: { id: string; url: string; title: string; private: boolean }; onClose(): void }) {
  const host = hostOf(tab.url);
  const secure = tab.url.startsWith("https://");
  const [logins, setLogins] = useState<{ id: string; title: string; username?: string }[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const native = mode.value === "native";
  useEffect(() => {
    if (!native) return;
    mini.vault.list({ site: host }).then((arr) => {
      setLogins(arr.map((i: any) => ({ id: String(i.id), title: String(i.title ?? i.name ?? host), username: i.username ? String(i.username) : undefined })));
    }).catch((e: MiniApiError) => { setLogins([]); if (e.code !== "capability_not_granted") setMsg(e.message); });
  }, [host, native]);
  const fill = async (id: string) => {
    const wv = pages.value[tab.id]?.wvId;
    if (!wv) return;
    try { await mini.vault.fill({ webviewId: wv, itemId: id }); mini.ui.toast("Login filled"); onClose(); } catch (e) { setMsg((e as Error).message); }
  };
  return (
    <Popup label="Site information" onClose={onClose} style={{ right: 8, top: 40, width: 300, padding: 0 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", padding: "12px 14px" }}>
        <SiteTile url={tab.url} title={tab.title} size={24} />
        <div style={{ minWidth: 0 }}><div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis" }}>{host}</div>
          <div class="muted" style={{ fontSize: 12 }}>{secure ? "Connection is secure" : "Connection is not secure"}</div></div>
      </div>
      <div style={{ borderTop: "1px solid var(--hair)", padding: "10px 14px", display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}><span>Third-party cookies</span><Pill kind={settings.value.blockThirdPartyCookies ? "ok" : "warn"}>{settings.value.blockThirdPartyCookies ? "Blocked" : "Allowed"}</Pill></div>
        <div class="muted" style={{ fontSize: 12 }}>Change this in the Browser's settings.{tab.private ? " This private tab keeps no cookies after it closes." : ""}</div>
      </div>
      {native && (
        <div style={{ borderTop: "1px solid var(--hair)", padding: "8px 8px 6px" }}>
          <div class="sec-title">Saved logins</div>
          {logins === null && <div class="muted" style={{ padding: "4px 8px", fontSize: 12.5 }}>Looking…</div>}
          {logins?.length === 0 && <div class="muted" style={{ padding: "4px 8px", fontSize: 12.5 }}>No saved login for {host}.</div>}
          {logins?.map((l) => <MenuItem key={l.id} icon="key" sub={l.username} onClick={() => void fill(l.id)}>{l.title}</MenuItem>)}
          {msg && <div style={{ padding: "4px 8px", fontSize: 12, color: "var(--danger-ink)" }}>{msg}</div>}
        </div>
      )}
      <div style={{ borderTop: "1px solid var(--hair)", padding: 4 }}>
        <MenuItem icon="link" onClick={async () => { onClose(); mini.ui.toast((await copyText(tab.url)) ? "Link copied" : "Couldn't copy the link"); }}>Copy link</MenuItem>
        <div class="muted" style={{ padding: "4px 8px 6px", fontSize: 11.5 }} title={tab.url}>{displayUrl(tab.url)}</div>
      </div>
    </Popup>
  );
}

void evalIn;
