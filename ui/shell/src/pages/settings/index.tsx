// Settings (A7, V1, V2, V3, PM4): General, Agent and access, Models, Vault, Connected agents,
// Accounts and organisations, Workspaces, Developer.
import { useEffect, useState } from "preact/hooks";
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

export type Section = "general" | "notifications" | "workspaces" | "engine" | "agent" | "models" | "agents" | "mcp-servers" | "vault" | "privacy" | "accounts" | "developer" | "diagnostics" | "running" | "about";
const SECTIONS: Section[] = ["general", "notifications", "workspaces", "engine", "agent", "models", "agents", "mcp-servers", "vault", "privacy", "accounts", "developer", "diagnostics", "running", "about"];
const ALIAS: Record<string, Section> = { notification: "notifications", alerts: "notifications", "privacy-and-data": "privacy", data: "privacy", encryption: "privacy", account: "accounts", organisation: "accounts", organization: "accounts", orgs: "accounts", dev: "developer", "agent-access": "agent", access: "agent", mcp: "agents", "mcp-client": "mcp-servers", servers: "mcp-servers", providers: "models", browser: "engine", engines: "engine", "browser-engine": "engine", diagnose: "diagnostics", "system-monitor": "diagnostics", resources: "diagnostics", services: "running", background: "running", "background-tasks": "running" };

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

  // The organisation's policy can warn (this Mini is older than `devices.minVersion`); a failed load shows nothing.
  const policy = useLoad(() => api.policy().catch(() => undefined), []);
  const warnings = policy.data?.warnings ?? [];
  const pages = settingsPages(surfaces.value);
  const nav = pages.length ? [...NAV, { group: "Apps" }, ...pages.map((p) => ({ value: pageValue(p), label: p.surface.title, icon: "grid" }))] : NAV;
  const picked = parsePageValue(section);
  const page = picked ? pages.find((p) => p.appId === picked.appId && p.surface.id === picked.surface) : undefined;
  const View = { general: General, notifications: Notifications, workspaces: Workspaces, engine: Engine, agent: AgentAccess, models: Models, agents: Agents, "mcp-servers": McpServers, vault: Vault, privacy: Privacy, accounts: Accounts, developer: Developer, diagnostics: Diagnostics, running: Running, about: About }[(picked ? "general" : section) as Section];
  return (
    <Page>
      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <SubNav<string> title="Settings" items={nav} value={section} onChange={go} />
        <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column" }}>
          <Body max={920} gap={20}>
            {warnings.map((w) => (
              <div role="status" style={{ display: "flex", gap: 10, padding: "10px 12px", borderRadius: 10, background: "var(--progress-wash)", fontSize: 13 }}>
                <Icon name="org" size={15} /><span>{w.message}</span>
              </div>
            ))}
            {picked ? (page ? <SurfacePage key={section} page={page} /> : <div class="muted" style={{ fontSize: 13 }}>That page is not available. The app may be off, or its page switched off in the Library.</div>) : <View key={section} {...props} />}
          </Body>
        </div>
      </div>
    </Page>
  );
}
