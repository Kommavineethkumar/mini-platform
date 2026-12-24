// Labs: Project set-ups. The tabs, splits, folders and names that are open, kept under a name so they can be opened again.
// Pure: no DOM, no SDK. A set-up never holds a session id, output, an agent's title or anything a program printed: only where
// each pane was, what the person called it, and a command if they ticked it. What is read back from storage is checked again.
import { isSecretKey, looksSecret } from "@mini/types/callLine";
import { isSecretLine } from "./history";
import { MAX_PANES, newTabKey, pane, panes, readTabs, type Layout, type Tab } from "./layout";
import { fileName } from "./paths";

export const SETUPS_KEY = "setups/v1";
export const SETUPS_MAX = 20;
export const SETUP_TABS_MAX = 12;
/** The host runs at most this many terminals at once, so a larger set-up could never open whole. */
export const SETUP_PANES_MAX = 32;
export const SETUP_NAME_MAX = 60;
const COMMAND_MAX = 1000;
const FOLDER_MAX = 1024;

export interface SetupPane {
  /** Absent: the folder a new terminal opens in. */
  cwd?: string;
  /** The name the person gave this terminal. */
  name?: string;
  /** Put at the prompt when the set-up is opened. Never followed by Enter. */
  command?: string;
}

export interface SetupTab {
  name: string;
  /** Its pane ids are the places in `panes`: "0", "1", in reading order. */
  layout: Layout;
  focus: string;
  panes: SetupPane[];
}

export interface Setup { id: string; name: string; tabs: SetupTab[] }

// ------------------------------------------------------------------ what may be kept

/** Line separators and the marks that turn text round: a command could read differently from what would run. */
export const MISLEADS = /[\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
export const hasControl = (s: string): boolean => {
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c < 32 || (c >= 127 && c < 160)) return true; }
  return false;
};
/** Programs that take a password glued to a short option (`mysql -phunter2`), and one whose whole point is a password. */
const GLUED = /(?:^|[\s/;&|])(?:mysql\w*|mariadb\w*|mongo\w*|redis-cli|smbclient|curl|wget|sqlcmd|7z)\s(?:.*\s)?-(?:p|P|a|U|u)\S/;
const PASSWORD_TOOLS = /(?:^|[\s/;&|])(?:sshpass\s|htpasswd\s.*-\w*b|sudo\s(?:.*\s)?(?:-\w*S|--stdin)(?:\s|$))/;
/** Programs whose option for a password takes it as the next word (`redis-cli -a hunter2`). */
const NEXT_WORD = new RegExp(`(?:^|[\\s/;&|])(?:${[
  "\\S+\\s(?:.*\\s)?login\\s(?:.*\\s)?-p", "mongo\\w*\\s(?:.*\\s)?-p", "redis-cli\\s(?:.*\\s)?-a", "(?:sqlcmd|bcp|zip|unzip)\\s(?:.*\\s)?-P", "ldap\\w+\\s(?:.*\\s)?-w",
  "openssl\\s(?:.*\\s)?-(?:k|K|pass|passin|passout)", "(?:rar|unrar)\\s(?:.*\\s)?-h?p", "curl\\s(?:.*\\s)?(?:-b|--cookie)", "smbclient\\s.*%",
].join("|")})[\\s=]*\\S`);
/** `--pass x`, a cookie, or a key in an address (`?key=…`). */
const NAMED = /\s--?pass(?:[=\s]|$)|\bcookie\s*:|[?&](?:key|sig|signature|auth|code|pass|pwd)=/i;
const USER_AND_PASSWORD = /\s(?:-u|-U|--user|--proxy-user)[\s=]*["']?[^\s:"']+:\S/;

/** A command that can be kept and put back: one line, not too long, and nothing in it that reads as a secret. Null otherwise. */
export function keepableCommand(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s || s.length > COMMAND_MAX || hasControl(s) || MISLEADS.test(s)) return null;
  if (isSecretLine(s) || PASSWORD_TOOLS.test(s) || GLUED.test(s) || NEXT_WORD.test(s) || NAMED.test(s) || USER_AND_PASSWORD.test(s)) return null;
  for (const word of s.split(/[\s"'`;&|(){},]+/)) {
    const eq = word.indexOf("=");
    const key = eq > 0 ? word.slice(0, eq) : word.startsWith("-") ? word : "";
    if (key && isSecretKey(key)) return null;
    // A name and its value apart: `X-Api-Key: abc`, `set -x TOKEN abc`, `config set aws_secret_access_key abc`.
    const named = word.split(":").slice(0, -1).some(isSecretKey) || (/_|^[A-Z]+$/.test(word) && isSecretKey(word.replace(/^.*[:/$]/, "")));
    if (named) return null;
    if (looksSecret(word) || (eq > 0 && looksSecret(word.slice(eq + 1)))) return null;
    // A key inside an address: https://host/hook?token=… or /services/<long random part>.
    if (word.includes("/") && word.split(/[/?&=:@]+/).some((part) => looksSecret(part))) return null;
  }
  return s;
}

const words = (raw: unknown, max: number): string => (typeof raw === "string" && !hasControl(raw) ? raw.trim().slice(0, max).trim() : "");
const folder = (raw: unknown): string => (typeof raw === "string" && raw.length <= FOLDER_MAX && !hasControl(raw) ? raw : "");
export const setupName = (raw: unknown): string => words(raw, SETUP_NAME_MAX);

function readPane(raw: unknown): SetupPane {
  const o = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const cwd = folder(o.cwd), name = words(o.name, 80), command = keepableCommand(o.command);
  return { ...(cwd ? { cwd } : {}), ...(name ? { name } : {}), ...(command ? { command } : {}) };
}

// ------------------------------------------------------------------ saving

/** The same splits with other pane ids; a pane `to` has no id for is left out and its neighbour takes the space. */
export function mapLayout(l: Layout, to: (id: string) => string | undefined): Layout | null {
  if (l.kind === "pane") { const id = to(l.id); return id === undefined ? null : pane(id); }
  const a = mapLayout(l.a, to), b = mapLayout(l.b, to);
  return a && b ? { ...l, a, b } : a ?? b;
}

/** The open tabs as a set-up would keep them. `left` counts the tabs that do not fit. */
export function capture(tabs: readonly Tab[], look: (id: string) => SetupPane): { tabs: SetupTab[]; left: number } {
  const out: SetupTab[] = [];
  let total = 0;
  for (const t of tabs) {
    const ids = panes(t.layout);
    if (out.length === SETUP_TABS_MAX || ids.length > MAX_PANES || total + ids.length > SETUP_PANES_MAX) continue;
    const layout = mapLayout(t.layout, (id) => String(ids.indexOf(id)));
    if (!layout) continue;
    total += ids.length;
    out.push({ name: words(t.name, 80), layout, focus: String(Math.max(0, ids.indexOf(t.focus))), panes: ids.map((id) => readPane(look(id))) });
  }
  return { tabs: out, left: tabs.length - out.length };
}

/** Which commands to keep: "tab:pane". */
export const commandKey = (tab: number, at: number): string => `${tab}:${at}`;

/** The tabs with only the ticked commands. */
export const onlyTicked = (tabs: readonly SetupTab[], ticked: ReadonlySet<string>): SetupTab[] =>
  tabs.map((t, i) => ({ ...t, panes: t.panes.map(({ command, ...p }, k) => (command && ticked.has(commandKey(i, k)) ? { ...p, command } : p)) }));

export const sameName = (a: string, b: string): boolean => setupName(a).toLowerCase() === setupName(b).toLowerCase();

/** Add a set-up, or put it in the place of the one with its name. Null when the list is full. */
export function withSetup(list: readonly Setup[], s: Setup): Setup[] | null {
  const at = list.findIndex((x) => sameName(x.name, s.name));
  if (at >= 0) return list.map((x, i) => (i === at ? { ...s, id: x.id } : x));
  return list.length >= SETUPS_MAX ? null : [...list, s];
}

// ------------------------------------------------------------------ reading back

function readTab(raw: unknown): SetupTab | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.panes)) return null;
  // The splits go through the same check as the arrangement Terminal restores.
  const [t] = readTabs([{ key: "setup", name: words(o.name, 80), layout: o.layout, focus: o.focus }]);
  if (!t) return null;
  const ids = panes(t.layout);
  if (ids.length > MAX_PANES || ids.length !== o.panes.length || ids.some((id, i) => id !== String(i))) return null;
  return { name: t.name, layout: t.layout, focus: ids.includes(t.focus) ? t.focus : "0", panes: o.panes.map(readPane) };
}

/** Stored set-ups. A tab that does not read is left out, and so is a set-up with no name or no tab left. */
export function readSetups(raw: unknown): Setup[] {
  if (!Array.isArray(raw)) return [];
  const out: Setup[] = [];
  for (const r of raw) {
    if (out.length === SETUPS_MAX) break;
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const id = words(o.id, 64), name = setupName(o.name);
    if (!id || !name || !Array.isArray(o.tabs) || out.some((s) => s.id === id)) continue;
    const tabs: SetupTab[] = [];
    let total = 0;
    for (const x of o.tabs.slice(0, SETUP_TABS_MAX)) {
      const t = readTab(x);
      if (!t || total + t.panes.length > SETUP_PANES_MAX) continue;
      total += t.panes.length;
      tabs.push(t);
    }
    if (tabs.length) out.push({ id, name, tabs });
  }
  return out;
}

// ------------------------------------------------------------------ opening

/** A tab of a set-up while it opens: `ids` says which session each pane got. */
export interface OpeningTab { key: string; tab: SetupTab; ids: Map<string, string> }

/**
 * Put a new session in its place. The first pane of a tab adds the tab at the end; the next ones join it. If the person closed
 * the tab, or put another terminal in it meanwhile, theirs is left alone and the pane gets a tab of its own.
 */
export function placePane(tabs: readonly Tab[], at: OpeningTab, slot: string, id: string): Tab[] {
  const t = tabs.find((x) => x.key === at.key);
  const held = t ? panes(t.layout) : [];
  const ours = new Map([...at.ids].filter(([, x]) => held.includes(x)));
  if (t && held.length === ours.size) {
    ours.set(slot, id);
    const layout = mapLayout(at.tab.layout, (s) => ours.get(s));
    if (layout) return tabs.map((x) => (x === t ? { ...x, layout, focus: slot === at.tab.focus ? id : x.focus } : x));
  }
  return [...tabs, { key: t ? newTabKey() : at.key, name: at.tab.name, layout: pane(id), focus: id }];
}

// ------------------------------------------------------------------ words

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
export const folderName = (cwd: string | undefined): string => (cwd ? fileName(cwd) || cwd : "Default folder");
export const tabName = (t: SetupTab): string => t.name || (t.panes.length === 1 && t.panes[0]?.name) || folderName(t.panes[Number(t.focus)]?.cwd);

/** "3 tabs · web, api and 2 more · 1 command". */
export function setupLine(s: Setup): string {
  const all = s.tabs.flatMap((t) => t.panes);
  const names = [...new Set(all.map((p) => folderName(p.cwd)))];
  const shown = names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(", ");
  const commands = all.filter((p) => p.command).length;
  return [count(s.tabs.length, "tab"), shown, commands ? count(commands, "command") : ""].filter(Boolean).join(" · ");
}

/** Everything in it, one pane a line, for the row's tooltip. */
export const setupDetail = (s: Setup): string => s.tabs.flatMap((t) => t.panes.map((p) => [p.cwd ?? "Default folder", p.command].filter(Boolean).join("  ·  "))).join("\n");

export interface Opened { name: string; tabs: number; panes: number; asked: number; gone: string[] }

/** What to say once a set-up has opened: how much of it, and which folders were gone. */
export function openedWords(o: Opened): string {
  if (!o.panes) return `“${o.name}” could not be opened`;
  const out = [o.panes === o.asked ? `Opened “${o.name}”: ${count(o.tabs, "tab")}` : `Opened ${o.panes} of the ${count(o.asked, "terminal")} in “${o.name}”`];
  const gone = [...new Set(o.gone)];
  if (gone.length === 1) out.push(`${gone[0]} is gone or can't be opened, so the default folder was used`);
  else if (gone.length) out.push(`${gone.length} folders are gone or can't be opened, so the default folder was used`);
  return out.join(". ");
}

/** Said later, when a shell never showed its prompt or had something typed at it already. */
export const unputWords = (name: string, n: number): string => `${count(n, "command")} of “${name}” could not be put at the prompt`;
