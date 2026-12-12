// Settings (A7, V1, V2, V3, PM4, SET-04). Eight groups: Appearance, General, Notifications, Voice, Agent, Workspace, Privacy and security, System.
// Every section keeps its id, so old links and aliases still land where the setting now lives.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, EmptyPanel, SubNav } from "@mini/kit";
import { api } from "../../api/client";
import { useLoad } from "../common/hooks";
import { Body, Page } from "../common/ui";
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
import { focusSettingSoon } from "./SettingsUi";
import { McpServers } from "./McpServers";
import { Labs } from "./Labs";
import { Shortcuts } from "./Shortcuts";
import { Handoff } from "./Handoff";
import { labCairn } from "../../state/labs";
import { Notifications } from "./Notifications";
import { Privacy } from "./Privacy";
import { Running } from "./Running";
import { Models } from "./Models";
import { Vault } from "./Vault";
import { Workspaces } from "./Workspaces";
import { RelayPanel } from "../relay";
import { ChannelsPanel } from "../channels";
import { searchSettings, stepIndex, type SettingsHit } from "./search";
import { currentPartRow, partFilterFrom, type PartFilter } from "./partFilter";
import { PartFilterList, PartMarks } from "./PartFilterList";

type NavItem = { group: string } | { value: string; label: string; icon: string };

/** The filter above the section list: type to narrow, ↑↓ to pick, Return to open, Escape to clear. */
function SettingsSearch({ q, setQ, hits, onPick, inputRef }: { q: string; setQ: (v: string) => void; hits: SettingsHit[]; onPick: (hit: SettingsHit) => void; inputRef: { current: HTMLInputElement | null } }) {
  const [sel, setSel] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => setSel(0), [q]);
  const cur = hits[Math.min(sel, hits.length - 1)];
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
  }, [cur?.value, q]);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setSel((i) => stepIndex(Math.min(i, hits.length - 1), hits.length, e.key === "ArrowDown" ? 1 : -1)); }
    else if (e.key === "Enter" && cur) { e.preventDefault(); onPick(cur); }
    else if (e.key === "Escape" && q) { e.preventDefault(); e.stopPropagation(); setQ(""); }
  };
  const optId = (v: string) => `set-hit-${v.replace(/[^\w-]/g, "_")}`;
  return (
    <div class="set-search">
      <div class="set-search-f">
        <Icon name="search" size={13} />
        <input ref={inputRef} type="search" class="inp" value={q} placeholder="Search settings" aria-label="Search settings" autocomplete="off" spellcheck={false}
          role="combobox" aria-expanded={!!q.trim() && hits.length > 0} aria-controls="set-hits" aria-autocomplete="list" aria-activedescendant={q.trim() && cur ? optId(cur.value) : undefined}
          onInput={(e) => setQ((e.target as HTMLInputElement).value)} onKeyDown={onKey as any} />
      </div>
      {q.trim() && (
        <div ref={list} id="set-hits" class="set-hits" role="listbox" aria-label="Matching settings">
          {hits.map((h) => (
            <button type="button" key={h.value} id={optId(h.value)} role="option" aria-selected={h === cur} tabIndex={-1} class="set-hit" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(h)}>
              <Icon name={h.icon} size={13} />
              <span class="tl"><span class="a">{h.label}</span>{h.match && <span class="b">{h.match}</span>}</span>
            </button>
          ))}
          {!hits.length && <EmptyPanel size="compact" icon={null} title={<>No settings match "{q.trim()}".</>} />}
        </div>
      )}
      <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">{q.trim() ? `${hits.length} ${hits.length === 1 ? "section matches" : "sections match"}` : ""}</span>
    </div>
  );
}

export type Section = "appearance" | "general" | "shortcuts" | "menubar" | "notifications" | "voice" | "lasso" | "workspaces" | "engine" | "agent" | "models" | "agents" | "mcp-servers" | "vault" | "privacy" | "accounts" | "developer" | "diagnostics" | "running" | "about" | "relay" | "channels" | "handoff" | "labs";
const SECTIONS: Section[] = ["appearance", "general", "shortcuts", "menubar", "notifications", "voice", "lasso", "workspaces", "engine", "agent", "models", "agents", "mcp-servers", "vault", "privacy", "accounts", "developer", "diagnostics", "running", "about", "relay", "channels", "handoff", "labs"];
// "appearance" and "text-size" used to land in General; the theme, motion and text size now live in Appearance, so they land there.
const ALIAS: Record<string, Section> = { channel: "channels", telegram: "channels", "hand-off": "handoff", cairn: "handoff", stones: "handoff", devices: "handoff", keys: "shortcuts", keyboard: "shortcuts", "keyboard-shortcuts": "shortcuts", hotkeys: "shortcuts", hyper: "shortcuts", "hyper-key": "shortcuts", "menu-bar": "menubar", tray: "menubar", popover: "menubar", lab: "labs", experiments: "labs", "text-size": "appearance", theme: "appearance", accessibility: "appearance", a11y: "appearance", notification: "notifications", alerts: "notifications", microphone: "voice", speech: "voice", "privacy-and-data": "privacy", data: "privacy", encryption: "privacy", account: "accounts", organisation: "accounts", organization: "accounts", orgs: "accounts", dev: "developer", "agent-access": "agent", access: "agent", mcp: "agents", "mcp-client": "mcp-servers", servers: "mcp-servers", providers: "models", browser: "engine", engines: "engine", "browser-engine": "engine", diagnose: "diagnostics", "system-monitor": "diagnostics", resources: "diagnostics", services: "running", background: "running", "background-tasks": "running" };

export function sectionOf(raw: unknown): Section {
  const s = typeof raw === "string" ? raw.toLowerCase() : "";
  return (SECTIONS as string[]).includes(s) ? (s as Section) : ALIAS[s] ?? "general";
}

type Item = { value: Section; label: string; icon: string };
/** The eight groups. A group of one is its own item; a group of several gets a heading over them. */
export const GROUPS: { id: string; label: string; items: Item[] }[] = [
  { id: "appearance", label: "Appearance", items: [{ value: "appearance", label: "Appearance", icon: "eye" }] },
  { id: "general", label: "General", items: [
    { value: "general", label: "General", icon: "gear" },
    { value: "shortcuts", label: "Shortcuts", icon: "keyboard" },
    { value: "menubar", label: "Menu bar", icon: "dock" },
  ] },
  { id: "notifications", label: "Notifications", items: [{ value: "notifications", label: "Notifications", icon: "bell" }] },
  { id: "voice", label: "Voice", items: [{ value: "voice", label: "Voice", icon: "mic" }] },
  { id: "agent", label: "Agent", items: [
    { value: "agent", label: "Agent and access", icon: "agent" },
    { value: "models", label: "Models", icon: "cpu" },
    { value: "lasso", label: "Selection shortcuts", icon: "wand" },
    { value: "agents", label: "Connected agents", icon: "link" },
    { value: "mcp-servers", label: "Tools for the agent", icon: "server" },
  ] },
  { id: "workspace", label: "Workspace", items: [
    { value: "workspaces", label: "Workspaces", icon: "layers" },
    { value: "engine", label: "Browser engine", icon: "globe" },
  ] },
  { id: "privacy-security", label: "Privacy and security", items: [
    { value: "privacy", label: "Privacy and data", icon: "lock" },
    { value: "vault", label: "Vault", icon: "key" },
    { value: "accounts", label: "Accounts and organisations", icon: "org" },
  ] },
  { id: "system", label: "System", items: [
    { value: "relay", label: "Use Mini remotely", icon: "link" },
    { value: "channels", label: "Channels", icon: "send" },
    { value: "handoff", label: "Hand-off", icon: "laptop" },
    { value: "running", label: "Background tasks", icon: "refresh" },
    { value: "diagnostics", label: "Diagnostics", icon: "cpu" },
    { value: "about", label: "About", icon: "info" },
    { value: "developer", label: "Developer", icon: "code" },
    { value: "labs", label: "Labs", icon: "wand" },
  ] },
];
/**
 * Simple first (docs/dev/SIMPLE_FIRST.md): the sections most people never need sit under "More settings", closed until the
 * person opens it (remembered on this device) or one of them is the open section. GROUPS keeps them in place, so search
 * (which runs over every section), links, aliases and the part filter still reach every one.
 */
export const MORE_SECTIONS: ReadonlySet<string> = new Set<Section>(["lasso", "agents", "mcp-servers", "engine", "relay", "channels", "handoff", "running", "diagnostics", "developer", "labs"]);
const MORE_KEY = "mini.settings.more";
const readMoreOpen = () => { try { return localStorage.getItem(MORE_KEY) === "1"; } catch { return false; } };
const writeMoreOpen = (on: boolean) => { try { if (on) localStorage.setItem(MORE_KEY, "1"); else localStorage.removeItem(MORE_KEY); } catch { /* private mode: only this visit remembers */ } };
/** A group of one is its own item; a group of several gets a heading over them. */
const flatten = (groups: { label: string; items: Item[] }[]): NavItem[] => groups.flatMap((g): NavItem[] => (g.items.length > 1 ? [{ group: g.label }, ...g.items] : g.items));
/** Hand-off is Cairn's page: listed (and found by search) only while the Cairn lab is on. Its address still opens it. */
const listed = (cairn: boolean) => (i: Item) => cairn || i.value !== "handoff";
/** Every section, for search and labels. */
const navFor = (cairn: boolean): NavItem[] => flatten(GROUPS.map((g) => ({ label: g.label, items: g.items.filter(listed(cairn)) })));
/** The section list as drawn: the everyday sections in their groups, then (when shown) the rest under "More". */
export function visibleNav(cairn: boolean, showMore: boolean): NavItem[] {
  const base = flatten(GROUPS.map((g) => ({ label: g.label, items: g.items.filter((i) => listed(cairn)(i) && !MORE_SECTIONS.has(i.value)) })).filter((g) => g.items.length));
  if (!showMore) return base;
  const more = GROUPS.flatMap((g) => g.items.filter((i) => listed(cairn)(i) && MORE_SECTIONS.has(i.value)));
  return [...base, { group: "More" }, ...more];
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
  const moveFocus = useRef<"list" | "page" | null>(null);
  // A search result can name a row: the page opens on its section, scrolls to the row and lights it up (once, however it was reached).
  const [jump, setJump] = useState<{ section: string; row: string; n: number } | null>(() => (props.params?.row ? { section: fromRoute, row: String(props.params.row), n: 0 } : null));
  // A row named by a link from another section (Privacy's "Where your data lives" → About) arrives as a new route, not a search pick.
  const routeRow = props.params?.row ? String(props.params.row) : "";
  useEffect(() => {
    if (routeRow) setJump((j) => (j && j.section === fromRoute && j.row === routeRow ? j : { section: fromRoute, row: routeRow, n: Date.now() }));
  }, [fromRoute, routeRow]);
  const body = useRef<HTMLDivElement>(null);
  useNavScrollCue(body);
  const go = (s: string, row?: string) => {
    if (drilling()) moveFocus.current = "page";
    setDrill("page");
    setSection(s);
    setJump(row ? { section: s, row, n: Date.now() } : null);
    props.navigate("settings", row ? { section: s, row } : { section: s });
  };
  useEffect(() => {
    if (!jump || jump.section !== section) return;
    return focusSettingSoon(jump.row, body.current ?? document);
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
  // ⌘F / Ctrl+F finds a setting (G4).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === "f" || e.key === "F")) { e.preventDefault(); search.current?.focus(); search.current?.select(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The organisation's policy can warn (this Mini is older than `devices.minVersion`); a failed load shows nothing.
  const policy = useLoad(() => api.policy().catch(() => undefined), []);
  const warnings = policy.data?.warnings ?? [];
  const pages = settingsPages(surfaces.value);
  const appNav: NavItem[] = pages.length ? [{ group: "Apps" }, ...pages.map((p) => ({ value: pageValue(p), label: p.surface.title, icon: "grid" }))] : [];
  const fullNav: NavItem[] = [...navFor(labCairn.value), ...appNav];
  const hits = searchSettings(fullNav.filter((n): n is { value: string; label: string; icon: string } => !("group" in n)), q);
  // "More settings" opens on the person's word (remembered here) or because the open section is one of them.
  const [moreOpen, setMoreOpen] = useState(readMoreOpen);
  const moreHere = MORE_SECTIONS.has(section);
  const toggleMore = () => { const on = !moreOpen; setMoreOpen(on); writeMoreOpen(on); };
  // While searching, the results list (with the setting that matched) takes the place of the section list.
  const nav = q.trim() || partF ? [] : [...visibleNav(labCairn.value, moreOpen || moreHere), ...appNav];
  // The toggle hides itself while it could not close anything (the open section is one of the "More" ones).
  const moreToggle = nav.length && !(moreHere && !moreOpen) ? (
    <button type="button" class="set-more" aria-expanded={moreOpen} onClick={toggleMore}>
      <Icon name={moreOpen ? "up" : "down"} size={12} />
      <span>{moreOpen ? "Fewer settings" : "More settings"}</span>
    </button>
  ) : null;
  const labelOf = (v: string) => fullNav.find((n): n is { value: string; label: string; icon: string } => !("group" in n) && n.value === v)?.label ?? "Settings";
  const partRow = partF ? currentPartRow(partF, section, jump && jump.section === section ? jump.row : routeRow || undefined) : undefined;
  const picked = parsePageValue(section);
  const page = picked ? pages.find((p) => p.appId === picked.appId && p.surface.id === picked.surface) : undefined;
  const View = { appearance: Appearance, general: General, shortcuts: Shortcuts, menubar: MenuBarSettings, voice: VoiceSettings, lasso: LassoSettings, notifications: Notifications, workspaces: Workspaces, engine: Engine, agent: AgentAccess, models: Models, agents: Agents, "mcp-servers": McpServers, vault: Vault, privacy: Privacy, accounts: Accounts, developer: Developer, diagnostics: Diagnostics, running: Running, about: About, relay: RelayPanel, channels: ChannelsPanel, handoff: Handoff, labs: Labs }[(picked ? "general" : section) as Section];
  return (
    <Page>
      <div class="set-responsive" data-drill={drill}>
        <div class="set-layout" style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex" }}>
          <SubNav<string> items={nav} value={section} onChange={go} tail={moreToggle}
            header={<><h2 class="set-title">Settings</h2><SettingsSearch q={q} setQ={setQ} hits={hits} inputRef={search} onPick={(h) => { go(h.value, h.row); setQ(""); }} />
              {partF && !q.trim() && <PartFilterList f={partF} current={{ section, row: partRow }} labelOf={labelOf} onPick={(r) => go(r.section, r.row)} onClear={clearPart} />}</>} />
          <div ref={body} class="set-pane">
            <div class="set-back-bar"><button ref={back} type="button" class="btn ghost set-back" aria-label="Back to Settings" onClick={toList}>‹ Settings</button></div>
            <Body max={920} gap={20}>
              {warnings.map((w) => (
                <Banner role="status" icon="org">{w.message}</Banner>
              ))}
              {partF && !picked && <PartMarks f={partF} section={section} root={body} />}
              {picked ? (page ? <SurfacePage key={section} page={page} /> : <div class="muted" style={{ fontSize: "var(--fs-body)" }}>That page is not available. The app may be off, or its page switched off in the Library.</div>) : <View key={section} {...props} />}
            </Body>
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

