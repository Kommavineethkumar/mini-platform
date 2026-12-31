// Settings (A7, V1, V2, V3, PM4, SET-04). Ten items in the side list (nav.ts); an item that owns several sections shows
// them as tabs under the page title. Every section keeps its id, so old links and aliases still land where the setting now lives.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, EmptyPanel, Kbd, SETTLE_SM, SubNav, Tabs, arrive, formatShortcut, settle, useLeaving } from "@mini/kit";
import { api } from "../../api/client";
import { useLoad } from "../common/hooks";
import { AppIcon, Body, Page } from "../common/ui";
import { Icon } from "@mini/kit";
import type { PageProps } from "../common/shell";
import { pageValue, parsePageValue, settingsPages, surfaces, wireSurfaces } from "../../state/surfaces";
import { SurfacePage } from "./SurfacePage";
import { About } from "./About";
import { Accounts } from "./Accounts";
import { AgentAccess } from "./AgentAccess";
import { Agents } from "./Agents";
import { LassoSettings } from "./Lasso";
import { Developer } from "./Developer";
import { Diagnostics } from "./Diagnostics";
import { Engine } from "./engine";
import { Appearance } from "./Appearance";
import { General } from "./General";
import { VoiceSettings } from "./Voice";
import { MenuBarSettings } from "./MenuBar";
import { RowChanges } from "./RowChanges";
import { TitledByLayout, focusSettingSoon } from "./SettingsUi";
import { SECTIONS, SETTINGS_NAV, firstSection, navItemById, navItemOf, sectionEntries, sectionPath, visibleTabs, type Section } from "./nav";
import { McpServers } from "./McpServers";
import { Labs } from "./Labs";
import { Shortcuts } from "./Shortcuts";
import { AppsUse } from "./AppsUse";
import { Changes } from "./Changes";
import { TabsSettings } from "./Tabs";
import { Handoff } from "./Handoff";
import { appById } from "../../state/store";
import { LABS, labCairn } from "../../state/labs";
import { Notifications } from "./Notifications";
import { Privacy } from "./Privacy";
import { Running } from "./Running";
import { Models } from "./Models";
import { Vault } from "./Vault";
import { Workspaces } from "./Workspaces";
import { RelayPanel } from "../relay";
import { ChannelsPanel } from "../channels";
import { FoundPane, FoundPlaces, foundWords, useFind, useRoomForPage, type FindState } from "./FoundPane";
import { appHit, appOf, appPlace, shortExtra, type Found } from "./findAll";
import { useAppsToSearch } from "./foundFacts";
import { listSettings, markRange, nearSettings, noSettingFor, stepIndex, type SearchableSection, type SettingsHit } from "./search";
import { useKeepKeyboard } from "./keepKeyboard";
import { hitName } from "./rowNames";
import { INSTEAD } from "./rowInstead";
import { labRowId } from "./labsGroups";
import { forgetRecent, readRecent, recentHits, rememberPick } from "./settingsRecent";
import { isTyping } from "./slashFind";
import { recordingChord } from "../../state/shortcuts";
import { currentPartRow, partFilterFrom, type PartFilter } from "./partFilter";
import { PartFilterList, PartMarks } from "./PartFilterList";

type NavItem = { group: string } | { value: string; label: string; icon: string; right?: ComponentChildren };

/** An app's settings page wears the app's own icon, in the side list and in search. */
function PageIcon({ appId, size }: { appId: string; size: number }) {
  const app = appById.value.get(appId);
  return <span class="set-app-ic" aria-hidden="true"><AppIcon appId={appId} name={app?.manifest.name} category={app?.manifest.category} size={size} /></span>;
}

/** `text` with the letters that were typed marked, so a result says why it is there. The words stay whole for a screen reader. */
function marked(text: string, q: string): ComponentChildren {
  const at = markRange(text, q);
  return at ? <>{text.slice(0, at[0])}<mark>{text.slice(at[0], at[1])}</mark>{text.slice(at[1])}</> : text;
}

const labName = (row: string): string | undefined => LABS.find((l) => labRowId(l.id) === row)?.name;

/** Sections with a search of their own: "/" goes to that one, so the hint in Search settings would not be true there. */
const OWN_FIND: ReadonlySet<string> = new Set(["about", "shortcuts", "vault"]);

const optId = (h: SettingsHit) => `set-hit-${(h.row ? `${h.value}-${h.row}` : h.value).replace(/[^\w-]/g, "_")}`;

/**
 * The filter above the section list: type to narrow, ↑↓ to pick, Return to open, Escape to clear. Empty and with the keyboard in it,
 * it lists the settings opened from it lately, over the section list, which does not move: a press on a section still lands on it.
 */
function SettingsSearch({ q, setQ, hits, near, none, slash, sections, onPick: open, inputRef, find, onLook }: {
  q: string; setQ: (v: string) => void; hits: SettingsHit[];
  /** Nothing matched: `hits` are the settings closest to what was typed. */
  near: boolean;
  /** Mini has no setting for what was typed: the line that says so. `hits`, if any, come closest. */
  none?: string;
  /** Show the "/" that jumps here. */
  slash: boolean;
  /** The sections that can be opened now: a recent one that is gone is not offered. */
  sections: readonly SearchableSection[];
  onPick: (hit: SettingsHit) => void; inputRef: { current: HTMLInputElement | null };
  /** The results as a page beside this field, where there is room for one: then they are not listed here too. */
  find: FindState;
  /** The keyboard came to the field: what a search needs is read now, before the first letter. */
  onLook: () => void;
}) {
  const [sel, setSel] = useState(0);
  const [recent, setRecent] = useState(readRecent);
  const [here, setHere] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const leaving = useLeaving<HTMLDivElement>();
  // One opened from the results' own page was kept by it.
  useEffect(() => { const kept = here ? readRecent() : []; if (kept.length) setRecent(kept); }, [here]);
  const typed = !!q.trim();
  const recents = !typed && here ? recentHits(recent, sections) : [];
  const paged = find.on;
  const rows = paged ? [] : typed ? hits : recents;
  // Results start on the first one; of the recent ones none is chosen until an arrow key asks for one, so Return does nothing by surprise.
  useEffect(() => setSel(typed ? 0 : -1), [q, here]);
  const cur: SettingsHit | undefined = rows[Math.min(typed ? Math.max(sel, 0) : sel, rows.length - 1)];
  const curId = cur && optId(cur);
  const onPick = (h: SettingsHit) => { setRecent(rememberPick(h)); setHere(false); open(h); };
  useLayoutEffect(() => {
    const box = list.current, active = box?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!box || !active) return;
    const keepVisible = () => {
      const outer = box.getBoundingClientRect(), inner = active.getBoundingClientRect();
      if (inner.top < outer.top) box.scrollTop += inner.top - outer.top;
      else if (inner.bottom > outer.bottom) box.scrollTop += inner.bottom - outer.bottom;
    };
    keepVisible();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(keepVisible);
    observer.observe(box);
    return () => observer.disconnect();
  }, [curId, q]);
  const onKey = (e: KeyboardEvent) => {
    if (paged && find.key(e)) { e.preventDefault(); return; }
    // A pick with no row of its own leaves the keyboard here: asking for the search again lists the recent ones again.
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "f") setHere(true);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!typed && !here) { setHere(true); return; }
      setSel((i) => stepIndex(Math.min(i, rows.length - 1), rows.length, e.key === "ArrowDown" ? 1 : -1));
    } else if (e.key === "Enter" && cur) { e.preventDefault(); onPick(cur); }
    else if (e.key === "Escape" && (q || recents.length)) { e.preventDefault(); e.stopPropagation(); if (q) setQ(""); else setHere(false); }
  };
  const option = (h: SettingsHit) => { const app = appOf(h.value) ?? parsePageValue(h.value)?.appId, name = appOf(h.value) ? h.match : hitName(h, labName); return (
    <button type="button" key={optId(h)} id={optId(h)} role="option" aria-selected={h === cur} tabIndex={-1} class="set-hit" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(h)}>
      {app ? <PageIcon appId={app} size={16} /> : <Icon name={h.icon} size={14} />}
      <span class="tl"><span class="a">{marked(name ?? h.label, q)}</span>{name && <span class="b">{h.label}</span>}</span>
    </button>
  ); };
  return (
    <div class="set-search" onFocusOut={(e) => { const to = e.relatedTarget as Node | null; if (!to || !e.currentTarget.contains(to)) setHere(false); }}>
      <div class="set-search-f">
        <Icon name="search" size={13} />
        <input ref={inputRef} type="search" class="inp" value={q} placeholder="Search settings" aria-label="Search settings" autocomplete="off" spellcheck={false}
          role="combobox" aria-haspopup={paged ? "grid" : "listbox"} aria-expanded={paged ? !!find.cur : rows.length > 0} aria-controls={paged ? (find.cur ? "set-found" : undefined) : rows.length > 0 ? (typed ? "set-hits" : "set-recents") : undefined} aria-autocomplete="list" aria-activedescendant={paged ? find.cur : curId}
          onFocus={() => { setHere(true); onLook(); }} onClick={() => setHere(true)}
          onInput={(e) => { setHere(true); setQ((e.target as HTMLInputElement).value); }} onKeyDown={onKey as any} />
        {slash && !q && <span class="set-search-k" title="Press / to search settings" aria-hidden="true"><Kbd>/</Kbd></span>}
      </div>
      {/* Only options live in the listbox. With no match, a plain panel takes its place (same box, so the side list stays
          hidden while searching) and says what to try next. */}
      {paged && <FoundPlaces find={find} />}
      {!paged && none && <div class={hits.length ? "set-near" : "set-hits set-near"}>{none}</div>}
      {!paged && q.trim() && hits.length > 0 && near && <div class="set-near">No setting is called “{q.trim()}”. Did you mean:</div>}
      {!paged && q.trim() && hits.length > 0 && (
        <div ref={list} id="set-hits" class="set-hits" role="listbox" aria-label={near || none ? "Closest settings" : "Matching settings"}>
          {hits.map(option)}
        </div>
      )}
      {recents.length > 0 && (
        // biome-ignore lint/a11y/noStaticElementInteractions: a press on Clear keeps the keyboard in the field (WebKit gives a pressed button no focus, which would close the list first)
        <div ref={leaving} class="set-recent" onMouseDown={(e) => e.preventDefault()}>
          <div class="set-recent-h"><span>Opened lately</span><Button size="sm" kind="ghost" label="Clear settings opened lately" onClick={() => { forgetRecent(); setRecent([]); inputRef.current?.focus({ preventScroll: true }); }}>Clear</Button></div>
          <div ref={list} id="set-recents" class="set-recent-l" role="listbox" aria-label="Settings opened lately">{recents.map(option)}</div>
        </div>
      )}
      {!paged && q.trim() && !hits.length && !none && (
        <div class="set-hits">
          <EmptyPanel size="compact" icon={null} title={<>No settings match "{q.trim()}".</>} body={`Try a shorter word, or search all of Mini with ${formatShortcut("Mod+K")}.`} />
        </div>
      )}
      <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">{!q.trim() ? "" : paged ? foundWords(find) : none ? none : near && hits.length ? `Nothing matches exactly. ${hits.length} close ${hits.length === 1 ? "setting" : "settings"}.` : `${hits.length} ${hits.length === 1 ? "setting matches" : "settings match"}`}</span>
    </div>
  );
}

export type { Section } from "./nav";
// "appearance" and "text-size" used to land in General; the theme, motion and text size now live in Appearance, so they land there.
const ALIAS: Record<string, Section> = { channel: "channels", telegram: "channels", "hand-off": "handoff", cairn: "handoff", stones: "handoff", devices: "handoff", keys: "shortcuts", keyboard: "shortcuts", "keyboard-shortcuts": "shortcuts", hotkeys: "shortcuts", hyper: "shortcuts", "hyper-key": "shortcuts", "menu-bar": "menubar", tray: "menubar", popover: "menubar", lab: "labs", experiments: "labs", "text-size": "appearance", theme: "appearance", accessibility: "appearance", a11y: "appearance", notification: "notifications", alerts: "notifications", microphone: "voice", speech: "voice", "privacy-and-data": "privacy", data: "privacy", encryption: "privacy", account: "accounts", organisation: "accounts", organization: "accounts", orgs: "accounts", dev: "developer", "agent-access": "agent", access: "agent", mcp: "agents", "mcp-client": "mcp-servers", servers: "mcp-servers", providers: "models", browser: "engine", engines: "engine", "browser-engine": "engine", diagnose: "diagnostics", "system-monitor": "diagnostics", resources: "diagnostics", services: "running", background: "running", "background-tasks": "running" };

export function sectionOf(raw: unknown): Section {
  const s = typeof raw === "string" ? raw.toLowerCase() : "";
  return (SECTIONS as readonly string[]).includes(s) ? (s as Section) : ALIAS[s] ?? "general";
}

export function SettingsPage(props: PageProps) {
  useEffect(() => { wireSurfaces(); }, []);
  const raw = props.params?.section ?? props.params?.sub;
  // An app's settings page (a `settings-page` surface, CONTRACT § 3.14) is addressed as `page:<appId>/<surfaceId>`.
  const fromRoute: Section | string = parsePageValue(raw) ? String(raw) : sectionOf(raw);
  const [section, setSection] = useState<string>(fromRoute);
  // A phone-width Settings (flow SET-37) shows one thing at a time: the section list, or one section under "‹ Settings". Opened
  // with no section named, it starts on the list; a link that names a section opens on that section. Wider, both show and this is
  // only remembered (styles.css draws the drill-down under the 440px container query).
  const [drill, setDrill] = useState<"list" | "page">(raw ? "page" : "list");
  useEffect(() => { setSection(fromRoute); if (raw) setDrill("page"); }, [fromRoute]);
  const back = useRef<HTMLButtonElement>(null);
  /** The drill-down is in use only where its back bar is drawn (a narrow Settings; it is still drawn, inside the hidden section,
   *  while the list shows): only then does focus follow it. */
  const drilling = () => { const bar = back.current?.parentElement; return !!bar && typeof getComputedStyle === "function" && getComputedStyle(bar).display !== "none"; };
  const moveFocus = useRef<"list" | "page" | "search" | null>(null);
  // A search result can name a row: the page opens on its section, scrolls to the row and lights it up (once, however it was reached).
  // `focus`: the jump came from a search pick, so the keyboard follows the eye to the row's control (a link only shows it).
  const [jump, setJump] = useState<{ section: string; row: string; n: number; focus?: boolean } | null>(() => (props.params?.row ? { section: fromRoute, row: String(props.params.row), n: 0 } : null));
  // A row named by a link from another section (Privacy's "Where your data lives" → About) arrives as a new route, not a search pick.
  const routeRow = props.params?.row ? String(props.params.row) : "";
  // The same row asked for again (picked twice in the command bar) carries a new `rowAt`, and jumps again.
  const rowAt = typeof props.params?.rowAt === "number" ? props.params.rowAt : 0;
  const lastRowAt = useRef(rowAt);
  useEffect(() => {
    const again = rowAt > 0 && rowAt !== lastRowAt.current;
    lastRowAt.current = rowAt;
    if (!routeRow) return;
    setJump((j) => (!again && j && j.section === fromRoute && j.row === routeRow ? j : { section: fromRoute, row: routeRow, n: Date.now() }));
    setDrill("page"); // a narrow Settings may be showing its list, also when the section is the same
  }, [fromRoute, routeRow, rowAt]);
  const body = useRef<HTMLDivElement>(null);
  useNavScrollCue(body);
  const sectionBox = useRef<HTMLDivElement>(null), foundBox = useRef<HTMLDivElement>(null);
  // Another section settles under the head and the side list, which stay still. Where a narrow Settings shows one or the other, the one that
  // comes settles whole: the section under its back button, or the list again. Never on the page's first paint.
  const stood = useRef({ section, drill });
  useLayoutEffect(() => {
    const was = stood.current;
    stood.current = { section, drill };
    const turned = was.drill !== drill && drilling();
    const el = turned ? (drill === "page" ? body.current : body.current?.parentElement?.querySelector<HTMLElement>(":scope > nav")) : was.section !== section ? sectionBox.current : null;
    if (el) settle(el, SETTLE_SM);
  }, [section, drill]);
  useKeepKeyboard(sectionBox);
  /** Open a section (and a row in it). A tab press keeps the keyboard on the tab strip; any other way in, a narrow Settings moves it to "‹ Settings".
   *  `focus` (a search pick) then moves the keyboard on to the row's first control once the row is there. */
  const go = (s: string, row?: string, { fromTab = false, focus = false }: { fromTab?: boolean; focus?: boolean } = {}) => {
    if (drilling() && !fromTab) moveFocus.current = "page";
    setDrill("page");
    setSection(s);
    setJump(row ? { section: s, row, n: Date.now(), focus } : null);
    props.navigate("settings", row ? { section: s, row } : { section: s });
  };
  useEffect(() => {
    if (!jump || jump.section !== section) return;
    // Said to who asked just now; a page that Mini opens again after a restart still carries its row, and only lights the nearest one.
    const other = INSTEAD[jump.row], asked = jump.n > 0 || Date.now() - rowAt < 10_000;
    return focusSettingSoon(jump.row, body.current ?? document, { focus: jump.focus, ...(other ? { instead: { at: other.at, said: () => { if (asked) props.toast(other.why); } } } : {}) });
  }, [jump, section]);
  const toList = () => { moveFocus.current = drilling() ? "list" : null; setDrill("list"); };
  // After a step of the drill-down, the keyboard lands where the eye goes: the back button on a section, the section's own
  // row on the list. Escape on a section goes back to the list. A layout effect, so the keyboard moves in the same commit as the
  // view and never rests for a frame on the control that was just hidden.
  useLayoutEffect(() => {
    const to = moveFocus.current;
    moveFocus.current = null;
    const scope = body.current?.parentElement;
    if (to === "page") back.current?.focus({ preventScroll: true });
    else if (to === "list") scope?.querySelector<HTMLElement>(":scope > nav button.row[aria-current]")?.focus({ preventScroll: true });
    else if (to === "search") { search.current?.focus(); search.current?.select(); }
    else {
      // Another section opened by a link or a search while the keyboard was on the tab strip: it goes on to the tab that is now
      // chosen, so the ring is never drawn round one tab while another is open.
      const at = document.activeElement;
      if (at?.matches('.set-tabs [role="tab"][aria-selected="false"]') && scope?.contains(at)) scope.querySelector<HTMLElement>('.set-tabs [role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
    }
  }, [drill, section]);
  // Escape on a drilled-into section (not in a field or a dialog, which keep their own Escape) goes back to the list.
  const toListRef = useRef(toList);
  toListRef.current = toList;
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || !drilling() || (e.target as HTMLElement | null)?.closest?.("input, textarea, select, [role=dialog]")) return;
      e.preventDefault();
      toListRef.current();
    };
    el.addEventListener("keydown", onKey);
    return () => el.removeEventListener("keydown", onKey);
  }, []);
  const [q, setQ] = useState("");
  const search = useRef<HTMLInputElement>(null);
  // Opened from a part (Change it by pointing): only that part's rows are listed until the person shows all settings. A route that
  // names no part (a step through the part's own rows, a section picked) leaves the filter as it is; the same part opened again
  // from its panel (a new `partAt`) shows its rows again.
  const [partF, setPartF] = useState<PartFilter | null>(() => partFilterFrom(props.params));
  const partKey = `${String(props.params?.part ?? "")}@${String(props.params?.partAt ?? "")}`;
  useEffect(() => { const f = partFilterFrom(props.params); if (f) setPartF(f); }, [partKey]);
  const showAll = useRef(false);
  const clearPart = () => { showAll.current = true; setPartF(null); };
  useEffect(() => {
    if (partF || !showAll.current) return;
    showAll.current = false;
    body.current?.parentElement?.querySelector<HTMLElement>(":scope > nav button.row[aria-current]")?.focus({ preventScroll: true });
  }, [partF]);
  // ⌘F / Ctrl+F finds a setting (G4), and so does "/" where nothing takes text and the section has no search of its own (that one hears
  // the key first, slashFind.ts). A narrow Settings showing a section goes back to the list, where the search is.
  const toSearch = useRef(() => {});
  toSearch.current = () => {
    if (drill === "page" && drilling()) { moveFocus.current = "search"; setDrill("list"); return; }
    search.current?.focus(); search.current?.select();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === "f" || e.key === "F")) { e.preventDefault(); toSearch.current(); return; }
      if (e.key !== "/" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || recordingChord.peek() || document.querySelector('[aria-modal="true"]')) return;
      const at = document.activeElement;
      if (at && at !== document.body && !body.current?.parentElement?.contains(at)) return; // the keyboard is in another part of the window
      e.preventDefault(); toSearch.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The organisation's policy can warn (this Mini is older than `devices.minVersion`); a failed load shows nothing.
  const policy = useLoad(() => api.policy().catch(() => undefined), []);
  const warnings = policy.data?.warnings ?? [];
  const pages = settingsPages(surfaces.value);
  const flags = { cairn: labCairn.value };
  // The side list: the ten items, then the pages apps add under "Apps".
  const sideNav: NavItem[] = [
    ...SETTINGS_NAV.map((i) => ({ value: i.id, label: i.label, icon: i.icon })),
    ...(pages.length ? [{ group: "Apps" }, ...pages.map((p) => ({ value: pageValue(p), label: p.surface.title, icon: "grid", right: <PageIcon appId={p.appId} size={16} /> }))] : []),
  ];
  // Search looks through every section (one entry per tab, named by where it is: "Agent › Models") and every app page.
  const searchable = [
    ...sectionEntries(flags).map((e) => ({ value: e.section as string, label: e.path, icon: e.icon })),
    ...pages.map((p) => ({ value: pageValue(p), label: p.surface.title, icon: "grid" })),
  ];
  const layout = useRef<HTMLDivElement>(null), room = useRoomForPage(layout);
  /** The words whose result was opened, and where it led: the way back to them stands over that page only. */
  const [came, setCame] = useState({ q: "", at: "" });
  /** An app keeps its own settings on its page in the Library: they open there, at the row. */
  const goApp = (appId: string, key: string) => props.navigate("library", { appId, section: "settings", row: key, at: Date.now() });
  const openFound = (f: Found) => {
    const words = q.trim();
    if ("appId" in f.at) { const { appId, key } = f.at; if (f.def) rememberPick(appHit({ id: appId, name: "" }, f.def)); goApp(appId, key); return; }
    rememberPick({ value: f.at.section, row: f.at.row, match: f.name });
    go(f.at.section, f.at.row, { focus: true });
    setQ("");
    setCame({ q: words, at: f.at.section });
  };
  const [looking, setLooking] = useState(false);
  const apps = useAppsToSearch(looking || !!q.trim());
  const find = useFind({ q, on: room && !!q.trim(), sections: searchable, apps, toast: props.toast, onPick: openFound });
  // The short list, where there is no room for the page.
  const short = !find.on && !!q.trim();
  const none = short ? noSettingFor(searchable, q) : undefined, plain = short && !none ? listSettings(searchable, q) : [];
  const extra = short ? shortExtra({ sections: searchable, apps }, q, plain) : { first: [], apps: [] };
  // What an app has under that name answers better than a line that Mini has none.
  const missing = extra.apps.length ? undefined : none;
  const exact = missing ? missing.hits : [...plain, ...extra.first, ...extra.apps];
  // A typing slip or a word a setting does not use: offer the closest ones instead of an empty list.
  const near = short && !missing && !exact.length;
  const hits = near ? nearSettings(searchable, q) : exact;
  // While searching, the results list (with the setting that matched) takes the place of the section list.
  const nav = (find.on ? !!find.all.total || !!find.direct : !!q.trim()) || partF ? [] : sideNav;
  // The results take the place of the section list with the first letter, and give it back: what comes fades in where it stands. The letters
  // after the first move nothing.
  const finding = !!q.trim(), found = useRef(finding);
  useLayoutEffect(() => {
    if (found.current === finding) return;
    found.current = finding;
    const side = body.current?.parentElement?.querySelector(":scope > nav");
    for (const el of side?.querySelectorAll<HTMLElement>(finding ? ".set-hits, .set-near, .found-places" : ".mini-subnav-items") ?? []) arrive(el);
  }, [finding]);
  useLayoutEffect(() => { if (find.on && foundBox.current) settle(foundBox.current, SETTLE_SM); }, [find.on]);
  const labelOf = (v: string) => sectionPath(v) ?? searchable.find((n) => n.value === v)?.label ?? "Settings";
  const item = navItemOf(section);
  const tabs = item ? visibleTabs(item, flags, section) : [];
  // The first of an item's less-used tabs stands after a divider (settingsUi.css draws it from this mark).
  const firstAdvanced = tabs.find((t) => t.advanced)?.section;
  /** A side-list pick: an item opens on its first tab, an app's page on itself. */
  const pick = (v: string) => { setQ(""); setCame({ q: "", at: "" }); const it = navItemById(v); go(it ? firstSection(it, flags) : v); };
  const partRow = partF ? currentPartRow(partF, section, jump && jump.section === section ? jump.row : routeRow || undefined) : undefined;
  const picked = parsePageValue(section);
  const page = picked ? pages.find((p) => p.appId === picked.appId && p.surface.id === picked.surface) : undefined;
  const View = { appearance: Appearance, general: General, tabs: TabsSettings, shortcuts: Shortcuts, menubar: MenuBarSettings, voice: VoiceSettings, lasso: LassoSettings, notifications: Notifications, workspaces: Workspaces, engine: Engine, agent: AgentAccess, models: Models, agents: Agents, "mcp-servers": McpServers, vault: Vault, privacy: Privacy, apps: AppsUse, changes: Changes, accounts: Accounts, developer: Developer, diagnostics: Diagnostics, running: Running, about: About, relay: RelayPanel, channels: ChannelsPanel, handoff: Handoff, labs: Labs }[(picked ? "general" : section) as Section];
  return (
    <Page>
      <div class="set-responsive" data-drill={drill}>
        <div ref={layout} class="set-layout" style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex" }}>
          <SubNav<string> items={nav} value={item?.id ?? section} onChange={pick} roving
            header={<><h2 class="set-title">Settings</h2><SettingsSearch q={q} setQ={setQ} hits={hits} near={near} none={missing?.say} find={find} onLook={() => setLooking(true)} sections={[...searchable, ...apps.map((a) => ({ value: appPlace(a.id), label: a.name, icon: "grid" }))]} slash={!OWN_FIND.has(section)} inputRef={search} onPick={(h) => { const app = appOf(h.value); if (app && h.row) goApp(app, h.row); else go(h.value, h.row, { focus: true }); setQ(""); }} />
              {partF && !q.trim() && <PartFilterList f={partF} current={{ section, row: partRow }} labelOf={labelOf} onPick={(r) => go(r.section, r.row)} onClear={clearPart} />}</>} />
          <div ref={body} class="set-pane">
            <div class="set-back-bar"><button ref={back} type="button" class="btn ghost set-back" aria-label="Back to Settings" onClick={toList}><Icon name="left" size={14} />Settings</button></div>
            {find.on && (
              // biome-ignore lint/a11y/noStaticElementInteractions: Escape from a switch in the results goes back to the field they came from
              <div ref={foundBox} class="found-pane" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); search.current?.focus(); } }}>
                <Body max={920}><FoundPane find={find} q={q} setQ={(v) => { setQ(v); search.current?.focus(); }} toast={props.toast} /></Body>
              </div>
            )}
            {/* The page under the results stays as it was, so what was typed on it is there again once they go. */}
            <div class="set-under" hidden={find.on}>
              {room && came.q && came.at === section && <div class="found-back"><Button kind="ghost" size="sm" icon="left" onClick={() => { setQ(came.q); search.current?.focus(); }}>Results for “{came.q}”</Button></div>}
              <Body max={920} gap={20}>
                {warnings.map((w) => (
                  <Banner role="status" icon="org">{w.message}</Banner>
                ))}
                {partF && !picked && <PartMarks f={partF} section={section} root={body} />}
                {/* The page title is the side-list item's name; its tabs name the sections under it. */}
                {!picked && item && (
                  <div class="set-head" data-tabs={tabs.length > 1 ? "" : undefined}>
                    <h1 class="t-head">{item.label}</h1>
                    {tabs.length > 1 && (
                      <div class="set-tabs">
                        <Tabs<string> label={`${item.label} settings`} value={section} onChange={(v) => go(v, undefined, { fromTab: true })}
                          items={tabs.map((t) => ({ value: t.section, label: t.section === firstAdvanced && t !== tabs[0] ? <span class="set-tab-adv">{t.label}</span> : t.label }))} />
                      </div>
                    )}
                  </div>
                )}
                {/* Another section picked (side list, tab, search, link) replaces the body under the page head: it settles into place while
                    the side list and the head stay still (above; never on the page's first paint). */}
                <div ref={sectionBox} class="set-section">
                  {picked ? (page ? <SurfacePage key={section} page={page} /> : <div class="muted" style={{ fontSize: "var(--fs-body)" }}>That page is not available. The app may be off, or its page switched off in the Library.</div>) : <TitledByLayout.Provider value={true}><RowChanges key={section} section={section} toast={props.toast}>{(turn) => <View key={turn} {...props} />}</RowChanges></TitledByLayout.Provider>}
                </div>
              </Body>
            </div>
          </div>
        </div>
      </div>
    </Page>
  );
}

/**
 * The section list scrolls when it is taller than its pane (a frame with a dock or a tall top bar, a short window). An
 * overlay scrollbar shows only while scrolling, so the list says it has more itself: `data-more` on the nav is `below`,
 * `above` or `both`, and settingsUi.css fades that edge.
 */
function useNavScrollCue(body: { current: HTMLElement | null }) {
  useEffect(() => {
    const nav = body.current?.parentElement?.querySelector<HTMLElement>(":scope > nav");
    if (!nav) return;
    const update = () => {
      const above = nav.scrollTop > 2;
      const below = nav.scrollTop + nav.clientHeight < nav.scrollHeight - 2;
      const v = above && below ? "both" : above ? "above" : below ? "below" : "";
      if ((nav.dataset.more ?? "") !== v) { if (v) nav.dataset.more = v; else delete nav.dataset.more; }
    };
    update();
    nav.addEventListener("scroll", update, { passive: true });
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(update) : undefined;
    ro?.observe(nav);
    for (const c of Array.from(nav.children)) ro?.observe(c);
    return () => { nav.removeEventListener("scroll", update); ro?.disconnect(); };
  }, []);
}

