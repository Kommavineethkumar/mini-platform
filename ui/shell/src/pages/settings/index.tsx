// Settings (A7, V1, V2, V3, PM4): General, Agent and access, Models, Vault, Connected agents,
// Accounts and organisations, Workspaces, Developer.
import { useEffect, useState } from "preact/hooks";
import { SubNav } from "@mini/kit";
import { Body, Page } from "../common/ui";
import type { PageProps } from "../common/shell";
import { Accounts } from "./Accounts";
import { AgentAccess } from "./AgentAccess";
import { Agents } from "./Agents";
import { Developer } from "./Developer";
import { Engine } from "./engine";
import { General } from "./General";
import { Models } from "./Models";
import { Vault } from "./Vault";
import { Workspaces } from "./Workspaces";

export type Section = "general" | "workspaces" | "engine" | "agent" | "models" | "agents" | "vault" | "accounts" | "developer";
const SECTIONS: Section[] = ["general", "workspaces", "engine", "agent", "models", "agents", "vault", "accounts", "developer"];
const ALIAS: Record<string, Section> = { account: "accounts", organisation: "accounts", organization: "accounts", orgs: "accounts", dev: "developer", "agent-access": "agent", access: "agent", mcp: "agents", providers: "models", browser: "engine", engines: "engine", "browser-engine": "engine" };

export function sectionOf(raw: unknown): Section {
  const s = typeof raw === "string" ? raw.toLowerCase() : "";
  return (SECTIONS as string[]).includes(s) ? (s as Section) : ALIAS[s] ?? "general";
}

const NAV = [
  { group: "Mini" },
  { value: "general" as Section, label: "General", icon: "gear" },
  { value: "workspaces" as Section, label: "Workspaces", icon: "layers" },
  { value: "engine" as Section, label: "Browser engine", icon: "globe" },
  { group: "Agent" },
  { value: "agent" as Section, label: "Agent and access", icon: "agent" },
  { value: "models" as Section, label: "Models", icon: "cpu" },
  { value: "agents" as Section, label: "Connected agents", icon: "link" },
  { group: "Data" },
  { value: "vault" as Section, label: "Vault", icon: "key" },
  { group: "Account" },
  { value: "accounts" as Section, label: "Accounts and organisations", icon: "org" },
  { group: "Build" },
  { value: "developer" as Section, label: "Developer", icon: "code" },
];

export function SettingsPage(props: PageProps) {
  const fromRoute = sectionOf(props.params?.section ?? props.params?.sub);
  const [section, setSection] = useState<Section>(fromRoute);
  useEffect(() => setSection(fromRoute), [fromRoute]);
  const go = (s: Section) => { setSection(s); props.navigate("settings", { section: s }); };

  const View = { general: General, workspaces: Workspaces, engine: Engine, agent: AgentAccess, models: Models, agents: Agents, vault: Vault, accounts: Accounts, developer: Developer }[section];
  return (
    <Page>
      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <SubNav<Section> title="Settings" items={NAV} value={section} onChange={go} />
        <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column" }}>
          <Body max={920} gap={20}>
            <View key={section} {...props} />
          </Body>
        </div>
      </div>
    </Page>
  );
}
