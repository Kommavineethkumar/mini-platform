// Settings (A7, V1, V2, V3, PM4): General, Agent and access, Models, Vault, Connected agents,
// Accounts and organisations, Workspaces, Developer.
import { useEffect, useRef, useState } from "preact/hooks";
import { SubNav } from "@mini/kit";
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
import { Developer } from "./Developer";
import { Diagnostics } from "./Diagnostics";
import { Engine } from "./engine";
import { General } from "./General";
import { McpServers } from "./McpServers";
import { Notifications } from "./Notifications";
import { Privacy } from "./Privacy";
import { Running } from "./Running";
import { Models } from "./Models";
import { Vault } from "./Vault";
import { Workspaces } from "./Workspaces";
import { RelayPanel } from "../relay";
import { searchSettings, stepIndex, type SettingsHit } from "./search";

type NavItem = { group: string } | { value: string; label: string; icon: string };

/** The filter above the section list: type to narrow, ↑↓ to pick, Return to open, Escape to clear. */
function SettingsSearch({ q, setQ, hits, onPick, inputRef }: { q: string; setQ: (v: string) => void; hits: SettingsHit[]; onPick: (value: string) => void; inputRef: { current: HTMLInputElement | null } }) {
  const [sel, setSel] = useState(0);
  useEffect(() => setSel(0), [q]);
  const cur = hits[Math.min(sel, hits.length - 1)];
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setSel((i) => stepIndex(Math.min(i, hits.length - 1), hits.length, e.key === "ArrowDown" ? 1 : -1)); }
    else if (e.key === "Enter" && cur) { e.preventDefault(); onPick(cur.value); }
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
        <div id="set-hits" class="set-hits" role="listbox" aria-label="Matching settings">
          {hits.map((h) => (
            <button type="button" key={h.value} id={optId(h.value)} role="option" aria-selected={h === cur} tabIndex={-1} class="set-hit" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(h.value)}>
              <Icon name={h.icon} size={13} />
              <span class="tl"><span class="a">{h.label}</span>{h.match && <span class="b">{h.match}</span>}</span>
            </button>
          ))}
          {!hits.length && <div class="set-none">No settings match "{q.trim()}".</div>}
        </div>
      )}
      <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">{q.trim() ? `${hits.length} ${hits.length === 1 ? "section matches" : "sections match"}` : ""}</span>
    </div>
  );
}

export type Section = "general" | "notifications" | "workspaces" | "engine" | "agent" | "models" | "agents" | "mcp-servers" | "vault" | "privacy" | "accounts" | "developer" | "diagnostics" | "running" | "about" | "relay";
const SECTIONS: Section[] = ["general", "notifications", "workspaces", "engine", "agent", "models", "agents", "mcp-servers", "vault", "privacy", "accounts", "developer", "diagnostics", "running", "about", "relay"];
const ALIAS: Record<string, Section> = { appearance: "general", "text-size": "general", notification: "notifications", alerts: "notifications", "privacy-and-data": "privacy", data: "privacy", encryption: "privacy", account: "accounts", organisation: "accounts", organization: "accounts", orgs: "accounts", dev: "developer", "agent-access": "agent", access: "agent", mcp: "agents", "mcp-client": "mcp-servers", servers: "mcp-servers", providers: "models", browser: "engine", engines: "engine", "browser-engine": "engine", diagnose: "diagnostics", "system-monitor": "diagnostics", resources: "diagnostics", services: "running", background: "running", "background-tasks": "running" };

export function sectionOf(raw: unknown): Section {
  const s = typeof raw === "string" ? raw.toLowerCase() : "";
  return (SECTIONS as string[]).includes(s) ? (s as Section) : ALIAS[s] ?? "general";
}

const NAV = [
  { group: "Mini" },
  { value: "general" as Section, label: "General", icon: "gear" },
  { value: "notifications" as Section, label: "Notifications", icon: "bell" },
  { value: "workspaces" as Section, label: "Workspaces", icon: "layers" },
  { value: "engine" as Section, label: "Browser engine", icon: "globe" },
  { value: "relay" as Section, label: "Mini Relay", icon: "link" },
  { value: "diagnostics" as Section, label: "Diagnostics", icon: "cpu" },
  { value: "running" as Section, label: "Running", icon: "refresh" },
  { value: "about" as Section, label: "About", icon: "info" },
  { group: "Agent" },
  { value: "agent" as Section, label: "Agent and access", icon: "agent" },
  { value: "models" as Section, label: "Models", icon: "cpu" },
  { value: "agents" as Section, label: "Connected agents", icon: "link" },
  { value: "mcp-servers" as Section, label: "MCP servers", icon: "server" },
  { group: "Data" },
  { value: "vault" as Section, label: "Vault", icon: "key" },
  { value: "privacy" as Section, label: "Privacy and data", icon: "lock" },
  { group: "Account" },
  { value: "accounts" as Section, label: "Accounts and organisations", icon: "org" },
  { group: "Build" },
  { value: "developer" as Section, label: "Developer", icon: "code" },
];

export function SettingsPage(props: PageProps) {
  useEffect(() => { wireSurfaces(); }, []);
  const raw = props.params?.section ?? props.params?.sub;
  // An app's settings page (a `settings-page` surface, CONTRACT § 3.14) is addressed as `page:<appId>/<surfaceId>`.
  const fromRoute: Section | string = parsePageValue(raw) ? String(raw) : sectionOf(raw);
  const [section, setSection] = useState<string>(fromRoute);
  useEffect(() => setSection(fromRoute), [fromRoute]);
  const go = (s: string) => { setSection(s); props.navigate("settings", { section: s }); };
  const [q, setQ] = useState("");
  const search = useRef<HTMLInputElement>(null);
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
  const fullNav: NavItem[] = pages.length ? [...NAV, { group: "Apps" }, ...pages.map((p) => ({ value: pageValue(p), label: p.surface.title, icon: "grid" }))] : NAV;
  const hits = searchSettings(fullNav.filter((n): n is { value: string; label: string; icon: string } => !("group" in n)), q);
  // While searching, the results list (with the setting that matched) takes the place of the section list.
  const nav = q.trim() ? [] : fullNav;
  const picked = parsePageValue(section);
  const page = picked ? pages.find((p) => p.appId === picked.appId && p.surface.id === picked.surface) : undefined;
  const View = { general: General, notifications: Notifications, workspaces: Workspaces, engine: Engine, agent: AgentAccess, models: Models, agents: Agents, "mcp-servers": McpServers, vault: Vault, privacy: Privacy, accounts: Accounts, developer: Developer, diagnostics: Diagnostics, running: Running, about: About, relay: RelayPanel }[(picked ? "general" : section) as Section];
  return (
    <Page>
      <div class="set-layout" style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <SubNav<string> items={nav} value={section} onChange={go}
          header={<><h2 class="set-title">Settings</h2><SettingsSearch q={q} setQ={setQ} hits={hits} inputRef={search} onPick={(v) => { go(v); setQ(""); }} /></>} />
        <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column" }}>
          <Body max={920} gap={20}>
            {warnings.map((w) => (
              <div role="status" style={{ display: "flex", gap: 10, padding: "10px 12px", borderRadius: 10, background: "var(--progress-wash)", fontSize: "var(--fs-body)" }}>
                <Icon name="org" size={15} /><span>{w.message}</span>
              </div>
            ))}
            {picked ? (page ? <SurfacePage key={section} page={page} /> : <div class="muted" style={{ fontSize: "var(--fs-body)" }}>That page is not available. The app may be off, or its page switched off in the Library.</div>) : <View key={section} {...props} />}
          </Body>
        </div>
      </div>
    </Page>
  );
}
