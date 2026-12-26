// The Settings nav model: ten items in the side list (the SIMPLE_FIRST budget); an item that owns several sections shows them as tabs.
// Pure data and lookups, so the page, its search and the command palette all read the same names and cannot drift apart.
// Every section keeps its id: old links, aliases and search results still land where the setting lives.

import { onLinux } from "../../state/desktopWords";

export type Section = "appearance" | "general" | "tabs" | "shortcuts" | "menubar" | "notifications" | "voice" | "lasso" | "workspaces" | "changes" | "apps" | "engine" | "agent" | "models" | "agents" | "mcp-servers" | "vault" | "privacy" | "accounts" | "developer" | "diagnostics" | "running" | "about" | "relay" | "channels" | "handoff" | "labs";

export interface NavTab {
  section: Section;
  /** The tab's name; for an item with one section it is the item's own name. */
  label: string;
  /** A few everyday words that should find this section from the command palette and the settings search. */
  keywords: readonly string[];
  /** For fewer people: drawn after a divider at the end of the strip. */
  advanced?: boolean;
  /** Listed only while this lab is on (its address still opens it). */
  lab?: "cairn";
}

export interface NavItem {
  id: string;
  label: string;
  icon: string;
  tabs: readonly NavTab[];
}

export const SETTINGS_NAV: readonly NavItem[] = [
  { id: "general", label: "General", icon: "gear", tabs: [
    { section: "general", label: "General", keywords: ["start page", "layout", "login", "background", "tips", "quicklinks", "import", "launcher", "commands", "aliases", "hidden"] },
    { section: "tabs", label: "Tabs", keywords: ["tab layout", "sleep", "tidy", "tab groups", "memory"] },
    // Its own side-list item until round 2; a tab here keeps the list within ten, and its id and address are unchanged.
    { section: "shortcuts", label: "Shortcuts", keywords: ["keyboard", "keys", "hotkeys", "hyper key"] },
    { section: "changes", label: "Changes", keywords: ["settings history", "what changed", "undo a setting", "reset settings"] },
  ] },
  { id: "appearance", label: "Appearance", icon: "eye", tabs: [
    { section: "appearance", label: "Look", keywords: ["theme", "dark", "light", "sidebar", "accent", "text size", "font", "contrast", "motion", "density", "accessibility"] },
    { section: "menubar", label: onLinux("System tray", "Menu bar"), keywords: ["tray", "popover", "widgets", "quick actions"] },
  ] },
  { id: "notifications", label: "Notifications", icon: "bell", tabs: [
    { section: "notifications", label: "Notifications", keywords: ["alerts", "banners", "do not disturb"] },
  ] },
  { id: "voice", label: "Voice", icon: "mic", tabs: [
    { section: "voice", label: "Voice", keywords: ["microphone", "speech", "talk", "speak replies"] },
  ] },
  { id: "agent", label: "Agent", icon: "agent", tabs: [
    { section: "agent", label: "Access", keywords: ["rules", "approvals", "permissions", "allowed", "ask mode", "trust", "ledger", "trust ledger", "strike a yes", "restore a yes", "renew a yes"] },
    { section: "models", label: "Models", keywords: ["ai service", "providers", "api key", "ollama", "anthropic", "openai", "harness"] },
    { section: "lasso", label: "Selection shortcuts", keywords: ["lasso", "selection", "summarize", "translate", "explain"] },
    { section: "agents", label: "Connected agents", keywords: ["outside agents", "external", "cli", "mcp clients"], advanced: true },
    { section: "mcp-servers", label: "Tools for the agent", keywords: ["mcp servers", "mcp", "tools", "servers"], advanced: true },
  ] },
  { id: "privacy", label: "Privacy and security", icon: "lock", tabs: [
    { section: "privacy", label: "Privacy and data", keywords: ["encryption", "lock", "passphrase", "backup", "back up", "automatic backup", "restore", "import", "export", "history", "clipboard", "retention"] },
    { section: "apps", label: "Apps", keywords: ["app permissions", "app access", "app storage", "space", "disk space used by apps", "revoke"] },
    { section: "vault", label: "Vault", keywords: ["passwords", "secrets", "keys", "logins"] },
  ] },
  { id: "accounts", label: "Accounts", icon: "org", tabs: [
    { section: "accounts", label: "Accounts and organisations", keywords: ["portal", "join", "organisation", "organization", "sign in", "org"] },
    { section: "workspaces", label: "Workspaces", keywords: ["folders", "local"] },
  ] },
  { id: "devices", label: "Devices and remote access", icon: "laptop", tabs: [
    { section: "relay", label: "Use Mini remotely", keywords: ["mini relay", "relay", "remote access", "tunnel", "pairing", "phone", "cloudflare"] },
    { section: "channels", label: "Channels", keywords: ["telegram", "chat app", "messaging", "bot"] },
    { section: "handoff", label: "Hand-off", keywords: ["cairn", "stones", "paired devices"], lab: "cairn" },
  ] },
  { id: "advanced", label: "Advanced", icon: "cpu", tabs: [
    { section: "engine", label: "Browser engine", keywords: ["webkit", "chromium", "engine packs"] },
    { section: "running", label: "Background tasks", keywords: ["running", "services"] },
    { section: "diagnostics", label: "Diagnostics", keywords: ["logs", "memory", "processor", "disk", "system monitor"] },
    { section: "developer", label: "Developer", keywords: ["dev", "link", "publish", "install from file"] },
    { section: "labs", label: "Labs", keywords: ["experiments", "new ideas"] },
  ] },
  { id: "about", label: "About", icon: "info", tabs: [
    { section: "about", label: "About", keywords: ["version", "updates", "licence", "data folder", "uninstall"] },
  ] },
];

/** Every section id, in nav order. */
export const SECTIONS: readonly Section[] = SETTINGS_NAV.flatMap((i) => i.tabs.map((t) => t.section));

const BY_SECTION: ReadonlyMap<string, { item: NavItem; tab: NavTab }> = new Map(SETTINGS_NAV.flatMap((item) => item.tabs.map((tab) => [tab.section, { item, tab }] as const)));

export const isSection = (v: unknown): v is Section => typeof v === "string" && BY_SECTION.has(v);

/** The side-list item that owns a section. */
export function navItemOf(section: string): NavItem | undefined { return BY_SECTION.get(section)?.item; }
/** A section's tab. */
export function navTabOf(section: string): NavTab | undefined { return BY_SECTION.get(section)?.tab; }
export function navItemById(id: string): NavItem | undefined { return SETTINGS_NAV.find((i) => i.id === id); }

/** Which labs are on, as far as the nav cares. */
export interface NavFlags { cairn: boolean }

/**
 * The tabs an item shows: a lab's tab only while its lab is on, except when it is the section being shown (its address
 * still opens it, and the strip must then have it selected).
 */
export function visibleTabs(item: NavItem, flags: NavFlags, current?: string): NavTab[] {
  return item.tabs.filter((t) => !t.lab || flags[t.lab] || t.section === current);
}

/** The section an item opens on when picked from the side list: its first tab. */
export function firstSection(item: NavItem, flags: NavFlags): Section {
  return (visibleTabs(item, flags)[0] ?? item.tabs[0]).section;
}

/** A section's own name: its tab's name ("Models"); an item with one section has the item's name ("General"). */
export function sectionLabel(section: string): string | undefined { return navTabOf(section)?.label; }

/** Where a section is, in words: "Agent › Models", or "General" for an item with one section or a tab named as its item. */
export function sectionPath(section: string): string | undefined {
  const at = BY_SECTION.get(section);
  if (!at) return undefined;
  return at.item.tabs.length > 1 && at.tab.label !== at.item.label ? `${at.item.label} › ${at.tab.label}` : at.item.label;
}

/** The names a section answers to in the nav: its tab's and its item's. Search matches these as it matches the title. */
export function sectionNames(section: string): string[] {
  const at = BY_SECTION.get(section);
  if (!at) return [];
  return at.item.label === at.tab.label ? [at.tab.label] : [at.tab.label, at.item.label];
}

export interface SectionEntry { section: Section; item: NavItem; tab: NavTab; label: string; path: string; icon: string; names: string[]; keywords: readonly string[] }

/** One entry per section that is listed now (search, the command palette), in nav order. */
export function sectionEntries(flags: NavFlags): SectionEntry[] {
  return SETTINGS_NAV.flatMap((item) => visibleTabs(item, flags).map((tab) => ({ section: tab.section, item, tab, label: tab.label, path: sectionPath(tab.section)!, icon: item.icon, names: sectionNames(tab.section), keywords: tab.keywords })));
}
