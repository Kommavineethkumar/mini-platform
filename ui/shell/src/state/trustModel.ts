// Trust (TRUST-SPEC.md): the approval card's model and the ledger's sentences. Pure, no I/O, unit tested.
//
// One card for every request: four cells (What, Where, Cost, Undo) that Mini states, and the buttons the matrix in
// section 5.4 allows for the action's kind and risk. The host will build `detail.card` (spec step 2); until it does, the
// shell builds the same card from what the request already carries, and is pessimistic wherever it cannot see.
import * as MINI from "@mini/types/appIds";
import type { ActionKind, ApprovalRequest, ContextsTree, Decision, RequestBind, Risk, Rule, TrustLine as HostTrustLine } from "@mini/types";
import { cardMasked, numberKind, numberMasked, numbersMasked, turnsShown } from "./stainNumber";
import { mcpChange, mcpStart, reachText, type McpChange, type McpStart } from "./mcpConsentWords";
import { tildePath } from "../pages/settings/pathWords";
import { askSentence, askingApp } from "./askWords";
import { looksLikeSecret } from "./secretWords";

// ---------------------------------------------------------------- types (spec 5.2)

export type { ActionKind } from "@mini/types";
export type UndoState = "undoable" | "partly" | "no" | "readonly";
export type RiskClass = "read" | "write_local" | "write_external" | "send_publish" | "destructive" | "credential";
/**
 * `stained` (TRUST-HOST.md Part 2, "Stain"): the call carries text from one site that would reach another. It acts exactly like
 * `injection`: only Allow once and Don't allow. So does `private`: it would show others something only the person sees now.
 */
export type CardFlag = "injection" | "stained" | "private" | "outside_org" | "public" | "sudo" | "new_site" | "mixed_script" | "legacy_expired";
/** Flags that leave only a one-time yes (Once and Deny). */
export const ONCE_ONLY_FLAGS: readonly CardFlag[] = ["injection", "stained", "private"];
/**
 * Where stained text came from and where it would go (`detail.stain`, TRUST-HOST.md Part 2), and on a host-found stain the
 * values the host matched (`values`, at most 8, with `more` past them).
 */
export interface CardStain { from: string[]; to?: string; values?: CardStainValue[]; more?: number }
/** One value a host-found stain names (`detail.stain.values`): the token as kept, where in the input, and its sites. */
export interface CardStainValue { kind: "address" | "link" | "amount" | "iban" | "phone" | "card" | "routing"; value: string; at: string; from: string[] }

/**
 * A guest's card (TRUST-HOST.md Part 5, `card.guest`): the external agent entering a pane over MCP, the pane, the rule an Always
 * makes there (`{appprefix}.*` for that agent only), and the MCP session the call came in.
 */
export interface CardGuest { agentId: string; pane: string; pattern: string; verb: "read" | "edit"; session?: string; sessionStartedAt?: number }

export interface CardCell { text: string; sub?: string; source: "mini" | "agent"; unknown?: boolean }
export interface UndoCell extends CardCell { state: UndoState; until?: number }
export type OfferId = "once" | "task" | "always" | "deny";
export interface Offer {
  id: OfferId;
  decision: Decision;
  label: string;
  bound?: string;
  primary?: boolean;
  defaultExpiryMs?: number;
  maxExpiryMs?: number;
}
/** One short list on a card: "Sends 10 requests", their names, and how many more there are. */
export interface CardFactList { title: string; lines: string[]; more?: number }
export interface ApprovalCard {
  v: 1;
  kind: ActionKind;
  risk: Risk;
  riskClass?: RiskClass;
  title: string;
  because?: { text: string; by: "you" | "app" | "run" | "agent" | "org" };
  who: { kind: "agent" | "external" | "harness" | "app"; name: string; harness?: "claude" | "codex" | "acp" };
  what: CardCell; where: CardCell; cost: CardCell; undo: UndoCell;
  preview?: { kind: "text" | "diff" | "command" | "list" | "capabilities"; text: string; more?: number };
  /** What a call that is asked every time will do (`asks: "every-time"`, CONTRACT § 4.2): short lists, and sentences under them. */
  facts?: CardFactList[];
  factNotes?: string[];
  offers: Offer[];
  blocked?: string;
  flags: CardFlag[];
  via?: "mcp" | "cli" | "integration" | "phone";
  routedTo: string;
  expiresAt: number;
  /** The host's line under the cells for a flag that needs words (a stained call: "Has text from … that would be sent to …"). */
  note?: string;
  /** The host's line for the flag `private`: which fact, from which app, and who would see it. */
  private?: string;
  /**
   * Shell only: the request's `detail.stain`, which the card's `stained` note names. `cardFor` fills it from the request; the
   * host does not need to send it on the card.
   */
  stain?: CardStain;
  /** A guest's card: the pane an Always would cover and the MCP session (TRUST-HOST.md Part 5). */
  guest?: CardGuest;
  /** Agent IDs (Labs): who an MCP tool call signs in to its `wag` server as. Information only; it never changes the offers. */
  agentId?: CardAgentId;
}

/**
 * Agent IDs on the card (Labs `labs.agentids`): "Signs in to tickets with its own agent ID (agent/dev.mini.agent)". `outside`:
 * the agent works outside the server's workspace fence, so it gets no ID there.
 */
export interface CardAgentId { text: string; server: string; agent: string; subject?: string; workspaces?: string[]; outside?: boolean }

// ---------------------------------------------------------------- risk (spec 5.3)

const RANK: Record<Risk, number> = { low: 0, medium: 1, high: 2 };
export const maxRisk = (a: Risk, b: Risk): Risk => (RANK[a] >= RANK[b] ? a : b);

/** The host's risk for one of the Agent app's six labels, before anything raises it. */
export const RISK_OF_CLASS: Record<RiskClass, Risk> = {
  read: "low", write_local: "low", write_external: "medium", send_publish: "medium", destructive: "high", credential: "high",
};

export const RISK_CLASS_LABEL: Record<RiskClass, string> = {
  read: "Reads", write_local: "Changes in Mini", write_external: "Changes outside Mini",
  send_publish: "Sends or publishes", destructive: "Deletes", credential: "Uses credentials",
};

/** Displayed risk: never lower than what the host said, pay is always high, credential is always high. */
export function displayedRisk(kind: ActionKind, requestRisk: Risk, mapped?: Risk): Risk {
  if (kind === "pay" || kind === "credential") return "high";
  return mapped ? maxRisk(requestRisk, mapped) : requestRisk;
}

const READ_ONLY_CMDS = new Set(["ls", "cat", "pwd", "rg", "head", "tail", "wc"]);
const READ_ONLY_GIT = new Set(["status", "log", "diff", "show"]);
const PROJECT_CMDS: RegExp[] = [
  /^(npm|pnpm|yarn|bun) (run )?(test|lint|build|typecheck|check)\b/,
  /^cargo (test|check|build|clippy|fmt --check)\b/,
  /^(go test|go vet|pytest|make test|make check)\b/,
];
const META = /[|;&<>`$()\\\n\r{}*?!]/;

/** Command risk (spec 5.3): low only for one read-only command, medium for a project test or build, high otherwise. */
export function commandRisk(command: string | undefined): Risk {
  const c = (command ?? "").trim().replace(/\s+/g, " ");
  if (!c) return "high";
  if (!META.test(c)) {
    const [head, sub] = c.split(" ");
    if (READ_ONLY_CMDS.has(head)) return "low";
    if (head === "git" && sub && READ_ONLY_GIT.has(sub)) return "low";
  }
  // `&&` is the only joiner a project command may use; every part must be on the project list.
  const parts = c.split(" && ");
  if (parts.every((p) => !META.test(p) && PROJECT_CMDS.some((re) => re.test(p)))) return "medium";
  return "high";
}

// ---------------------------------------------------------------- kind (spec 5.3, "ActionKind is chosen in this order")

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function wordsOf(action: string): string[] {
  return action.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !/^v\d+$/.test(w));
}

const W_CREDENTIAL = new Set(["vault", "secret", "secrets", "credential", "credentials", "password", "passwords", "token", "tokens", "apikey", "keychain"]);
const W_DELETE = new Set(["delete", "remove", "rm", "drop", "destroy", "wipe", "purge", "erase", "truncate"]);
const W_PAY = new Set(["pay", "payment", "purchase", "buy", "checkout", "charge", "transfer", "tip"]);
const W_SHARE = new Set(["share", "upload", "publish", "export", "release"]);
const W_SEND = new Set(["send", "post", "email", "mail", "reply", "notify", "broadcast", "invite", "webhook", "tweet", "message"]);
const W_RUN = new Set(["run", "exec", "execute", "shell", "command", "spawn", "terminal", "bash"]);
const W_SITE = new Set(["open", "navigate", "click", "type", "fill", "submit", "goto", "browse", "tab"]);
const W_EDIT = new Set(["write", "edit", "create", "update", "save", "rename", "move", "append", "replace", "set", "patch"]);
const W_READ = new Set(["read", "get", "list", "search", "find", "query", "show", "view", "fetch", "lookup", "snapshot", "status", "describe", "count", "stat", "inspect"]);

const KINDS: ActionKind[] = ["send", "pay", "delete", "edit", "run", "site", "share", "install", "guest", "credential", "connect", "update", "other"];
export const isActionKind = (v: unknown): v is ActionKind => typeof v === "string" && (KINDS as string[]).includes(v);

/** The action's kind from what the request carries: a declared hint, the request kind, then the words of the action id. */
export function kindOf(r: Pick<ApprovalRequest, "kind" | "action" | "capability" | "detail" | "via"> & Partial<Pick<ApprovalRequest, "risk">>): ActionKind {
  const d = isRecord(r.detail) ? r.detail : {};
  if (isActionKind(d.cardKind)) return d.cardKind;
  switch (r.kind) {
    case "install": return "install";
    case "update": return "update";
    case "credential": return "credential";
    case "agent_connect": return "connect";
    default: break;
  }
  const words = wordsOf(r.action ?? r.capability ?? "");
  const app = words[0];
  const verbs = words.slice(1);
  const has = (set: Set<string>) => verbs.some((w) => set.has(w));
  if (words.some((w) => W_CREDENTIAL.has(w))) return "credential";
  if (has(W_PAY) || app === "pay" || app === "wallet") return "pay";
  if (has(W_DELETE)) return "delete";
  if (has(W_SHARE)) return "share";
  if (has(W_SEND) || app === "webhook") return "send";
  if (app === "terminal" || app === "shell" || has(W_RUN)) return "run";
  if (app === "browser" || has(W_SITE)) return r.via === "mcp" && app !== "browser" ? "guest" : "site";
  if (r.via === "mcp" && (has(W_READ) || has(W_EDIT))) return "guest";
  if (has(W_EDIT) || app === "editor" || app === "files" || app === "notes") return "edit";
  // A small change to the person's own lists, that stays on this computer (`low` is what the host gives such a call).
  if (r.kind === "action" && r.risk === "low" && r.via !== "mcp" && isSmallChange(r.action ?? "")) return "edit";
  return "other";
}

/**
 * Small changes to the person's own lists, by the last word of the action: write one down, tick it off, plan it. A port of
 * `is_small_change` in `crates/mini-host/src/trust_model.rs`; change both together.
 */
const W_SMALL = new Set(["add", "addmany", "tick", "done", "paid", "mark", "log", "record", "star", "tag", "plan", "lend", "returned", "complete", "reopen", "putoff", "talked"]);
const W_NOT_SMALL = new Set([
  "access", "admin", "agent", "allow", "app", "bot", "device", "domain", "grant", "group", "host", "hook", "key", "member", "members", "org", "origin", "permission",
  "permissions", "policy", "recipes", "role", "routine", "rule", "rules", "schedule", "server", "sharedcosts", "site", "stain", "team", "teamboard", "trust", "user", "users",
]);
export function isSmallChange(action: string): boolean {
  const words = wordsOf(action);
  return words.length > 1 && W_SMALL.has(words[words.length - 1]) && !words.some((w) => W_NOT_SMALL.has(w));
}

/** The Agent app's label for the header, mapped from the kind (the host will send its own). */
export function riskClassOf(kind: ActionKind, actionWords: string[] = []): RiskClass | undefined {
  switch (kind) {
    case "send": case "share": return "send_publish";
    case "pay": case "credential": return "credential";
    case "delete": return "destructive";
    case "edit": return actionWords.slice(1).some((w) => W_READ.has(w)) ? "read" : "write_local";
    case "run": case "site": case "install": case "update": return "write_external";
    default: return undefined;
  }
}

// ---------------------------------------------------------------- offers (spec 5.4)

/** One cell of the matrix: which offers exist. `T*` is the task yes bound to the Where place. */
type Cell = "" | "O D" | "O T* D" | "O T A D" | "O T* A D";
const MATRIX: Record<ActionKind, Record<Risk, Cell>> = {
  send:       { low: "",        medium: "O T* D",   high: "O D" },
  pay:        { low: "",        medium: "",         high: "O D" },
  delete:     { low: "",        medium: "O T* D",   high: "O D" },
  edit:       { low: "O T A D", medium: "O T* A D", high: "O D" },
  run:        { low: "O T A D", medium: "O T* D",   high: "O D" },
  site:       { low: "O T* A D", medium: "O T* D",  high: "O D" },
  share:      { low: "",        medium: "O T* D",   high: "O D" },
  install:    { low: "",        medium: "O D",      high: "O D" },
  guest:      { low: "O T A D", medium: "O T* A D", high: "O D" },
  credential: { low: "O T* D",  medium: "O T* D",   high: "O T* D" },
  connect:    { low: "O D",     medium: "O D",      high: "O D" },
  update:     { low: "O D",     medium: "O D",      high: "O D" },
  other:      { low: "O D",     medium: "O D",      high: "O D" },
};

/** The matrix as text, for the table test and for docs: "O T· D" or "-" when the risk cannot occur for the kind. */
export function matrixCell(kind: ActionKind, risk: Risk): string {
  const c = MATRIX[kind][risk];
  return c ? c.replace("T*", "T·") : "-";
}

/** A risk the kind cannot have is raised to the nearest one it can (pay is always high; send is never low). */
export function riskForKind(kind: ActionKind, risk: Risk): Risk {
  if (MATRIX[kind][risk]) return risk;
  const order: Risk[] = ["low", "medium", "high"];
  for (let i = RANK[risk] + 1; i < order.length; i++) if (MATRIX[kind][order[i]]) return order[i];
  return "high";
}

const DAY = 86_400_000;
/** Default and longest expiry of an Always line made from a card (spec 6.4). High risk has none from a card. */
export function expiryFor(risk: Risk): { defaultMs: number; maxMs: number } | undefined {
  if (risk === "low") return { defaultMs: 90 * DAY, maxMs: 90 * DAY };
  if (risk === "medium") return { defaultMs: 30 * DAY, maxMs: 30 * DAY };
  return undefined;
}
export const EXPIRY_CHOICES = [1, 7, 30, 90].map((d) => d * DAY);

export interface OfferOpts {
  flags?: CardFlag[];
  blocked?: boolean;
  /** The place the task yes is bound to, in words ("northwind.example", "~/Downloads/old"). */
  bound?: string;
  /**
   * The bound place is a site host (label "Allow {host} for this task" and decision allow_task_site). Otherwise the place is
   * a folder, a recipient or a command the host named in `detail.bind` (label "Allow for this task, {place} only", allow_task_where).
   */
  boundIsSite?: boolean;
  /** A harness card ("Allow for this conversation"). */
  harness?: boolean;
  /** The request belongs to a task; without one there is no task yes to give. */
  task?: boolean;
}

/**
 * The buttons for a card, in tab order (Don't allow first, the safest first). Once and Deny are always there unless the card
 * is blocked. High risk never offers a task or a lasting yes; pay and install never do; send, pay, delete, share and install
 * never offer Always. `injection` and `stained` leave Once and Deny; `blocked` leaves Deny.
 */
export function offersFor(kind: ActionKind, risk: Risk, opts: OfferOpts = {}): Offer[] {
  const deny: Offer = { id: "deny", decision: "deny", label: kind === "connect" ? "Don't connect" : "Don't allow" };
  if (opts.blocked) return [deny];
  risk = riskForKind(kind, risk);
  const cell = MATRIX[kind][risk];
  const out: Offer[] = [deny, { id: "once", decision: "allow_once", label: kind === "connect" ? "Connect" : "Allow once" }];
  const flagged = (opts.flags ?? []).some((f) => ONCE_ONLY_FLAGS.includes(f));
  if (!flagged && (opts.task ?? true)) {
    if (cell.includes("T*")) {
      // A bound task yes needs a place to bind to; without one there is no task yes (never an unbound one in its stead).
      if (opts.bound) {
        const label = opts.harness ? "Allow for this conversation"
          : opts.boundIsSite ? `Allow ${numbersMasked(opts.bound)} for this task` : `Allow for this task, ${middleEllipsis(numbersMasked(opts.bound), 40)} only`;
        out.push({ id: "task", decision: opts.boundIsSite ? "allow_task_site" : "allow_task_where", label, bound: opts.bound });
      }
    } else if (cell.includes("T")) {
      out.push({ id: "task", decision: "allow_task", label: opts.harness ? "Allow for this conversation" : "Allow for this task" });
    }
  }
  const exp = expiryFor(risk);
  if (!flagged && cell.includes("A") && exp && !opts.harness) {
    out.push({ id: "always", decision: "allow_always", label: "Always for this…", defaultExpiryMs: exp.defaultMs, maxExpiryMs: exp.maxMs });
  }
  // Primary: the task yes at low risk, once at medium and high. Deny is never primary.
  const primary = risk === "low" ? out.find((o) => o.id === "task") ?? out.find((o) => o.id === "once") : out.find((o) => o.id === "once");
  if (primary) primary.primary = true;
  return out;
}

/**
 * What a choice is called wherever the person sees it (the review dialog and the Requests page): one choice, one name. Only the
 * words: which choices there are, and which one is the default, stay the host's (`offersFor`). "Allow for a while…" says that it ends,
 * and its dots that a press asks for a place and an end first; a lasting yes with no end keeps "Always allow".
 */
export function offerLabel(kind: ActionKind, o: Pick<Offer, "id" | "label" | "maxExpiryMs">): string {
  if (o.id === "always") return o.maxExpiryMs !== undefined ? "Allow for a while…" : o.label;
  if (o.id === "once" && (kind === "install" || kind === "update")) return "Allow";
  return o.label;
}

/**
 * The choices in sight and the ones behind "More ways to allow": the no, the one-time yes and the card's own default show, every
 * longer or wider yes waits. Splits only: nothing is added, left out or made the default here.
 */
export function splitOffers<T extends Pick<Offer, "decision" | "primary">>(offers: readonly T[]): { main: T[]; more: T[] } {
  const inSight = (o: T) => o.decision === "deny" || o.decision === "allow_once" || Boolean(o.primary) || offers.length <= 2;
  return { main: offers.filter(inSight), more: offers.filter((o) => !inSight(o)) };
}

/** Words that mean money may move: deliberately wide, since a cost nobody can see is worth saying when it might be one. */
const MONEY = /\b(?:pay|pays|paid|paying|payments?|buy|buys|bought|purchas\w*|orders?|ordering|checkout|subscri\w*|donat\w*|invoic\w*|refund\w*|transfer\w*|bill|bills|billing|charg\w*|tips?|rent|rents|book|books|booking|reserv\w*|pric\w*|costs?|fees?|money|cards?|bank\w*|credits?|wallet|sell|sells|trades?|bids?|hire|plans?|upgrad\w*|renew\w*|amount)\b|[€£$¥₹₩]\s?\d|\d\s?(?:EUR|USD|GBP|JPY|INR|KRW|CHF)\b/i;

/**
 * Whether a card says its Cost. A cost Mini cannot see is worth a line only where money may be involved: a payment, or a request whose
 * own words speak of money. For the rest "Not stated" told the person nothing. Any cost that is known is always said.
 */
export function saysCost(card: { kind?: unknown; title?: unknown; cost?: Partial<CardCell>; what?: Partial<CardCell>; where?: Partial<CardCell>; because?: { text?: unknown }; preview?: { text?: unknown } }): boolean {
  if (!card.cost?.text) return false;
  if (!card.cost.unknown || card.cost.text !== "Not stated" || card.kind === "pay") return true;
  return [card.title, card.what?.text, card.what?.sub, card.where?.text, card.because?.text, card.preview?.text].some((t) => typeof t === "string" && MONEY.test(t));
}

// ---------------------------------------------------------------- copy helpers (spec 5.5)

/**
 * Middle ellipsis so a path keeps its file name and an address keeps its domain. Between words the cut falls on a space, so no part of
 * a word is left on either side of it; a path, an address or a long word has none near and is cut where it is. A hidden
 * number ("•••• 4242") keeps its dots: the space in it is no place to cut. Never longer than `max`.
 */
export function middleEllipsis(s: string, max = 40): string {
  const t = String(s ?? "");
  if (t.length <= max) return t;
  const keep = max - 1;
  const tail = Math.ceil(keep * 0.6);
  let head = keep - tail, end = t.length - tail;
  if (t[head] !== " ") { const i = t.lastIndexOf(" ", head - 1); if (i > 0 && i * 2 >= head) head = i; }
  if (t[end - 1] !== " ") { const i = t.indexOf(" ", end); if (i >= 0 && t[i - 1] !== "•" && (i - end) * 2 <= tail) end = i; }
  return `${t.slice(0, head).replace(/ +$/, "")}…${t.slice(end).replace(/^ +/, "")}`;
}

export { looksLikeSecret };
export const SECRET_HIDDEN = "(looks like a secret, hidden)";
/** A value for a cell or a preview: never a secret. */
export const safeText = (text: string): string => (looksLikeSecret(text) ? SECRET_HIDDEN : text);

/**
 * Round two hundred and twenty-one: a value from the call as the card shows it, never a secret, and a card or routing number
 * masked (./stainNumber.ts `numbersMasked`), always before it is cut (`middleEllipsis`), so a cut never leaves a part of one.
 * Only for what is shown: what the call sends is never read through this.
 */
export const shownText = (text: string): string => numbersMasked(safeText(text));

/** Several lines with a card or routing number masked in each (`numbersMasked`), so a line that is only a routing number is read as one,
 *  and a character that turns the text around it as a mark (`turnsShown`). */
export const linesMasked = (text: string): string => turnsShown(text.split("\n").map(numbersMasked).join("\n"));

/**
 * Round two hundred and twenty-one: a request's detail as the review dialog's "Request details" and the Requests page show
 * it, every string in it (each line) and every whole number with a card or routing number masked (`numbersMasked`,
 * `numberMasked`), at any depth, keys and shape as they are. Only for what is shown: the request is never read through this.
 */
export function detailMasked(v: unknown, depth = 0): unknown {
  if (typeof v === "string") return linesMasked(v);
  if (typeof v === "number") return Number.isInteger(v) ? numberMasked(String(v)) ?? v : v;
  if (!v || typeof v !== "object" || depth > 32) return v;
  if (Array.isArray(v)) return v.map((x) => detailMasked(x, depth + 1));
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, detailMasked(x, depth + 1)]));
}

/** A name with mixed scripts or a punycode label: shown raw and flagged (spec 5.5 rule 4). */
export function isMixedScript(host: string): boolean {
  if (/(^|\.)xn--/i.test(host)) return true;
  const latin = /[a-z]/i.test(host);
  const other = /[^\p{ASCII}]/u.test(host);
  return latin && other;
}

/** Control characters made visible, so a command in the preview is the exact thing (spec 5.5 rule 6). */
export const visibleControls = (s: string): string =>
  s.replace(/(?![\t\n\u0080-\u009f])\p{Cc}/gu, (c) => (c === "\x1b" ? "␛" : `^${String.fromCharCode((c.charCodeAt(0) + 64) & 0x7f)}`));

export const UNDO_GLYPH: Record<UndoState, string> = { undoable: "↺", partly: "◐", no: "⚠", readonly: "·" };
export const UNDO_TONE: Record<UndoState, "ok" | "warn" | "danger" | "neutral"> = { undoable: "ok", partly: "warn", no: "danger", readonly: "neutral" };

// ---------------------------------------------------------------- the card from a request

/** An action on the person's own tabs (Browser: tidy tabs into groups) is about no one site. */
export const isTabAction = (action?: string): boolean => /^browser\.tabs\./.test(action ?? "");

/** Whether an edit is of a file: Files, the Editor, or a harness's own tool (which names no action). Any other app changes its own things. */
const editsFile = (action?: string): boolean => !action || (action !== "actions.invoke/together" && action !== "cap:apps.records.change" && (/^(?:files|editor|cap:|mcp)\b/.test(action) || !/\.v\d+$/.test(action)));
/** The kind's words for the review dialog: a tab action is not "Open site", and a new task on Board is not "Edit file". */
export const kindTitleFor = (kind: ActionKind, action?: string): string =>
  (kind === "site" && isTabAction(action) ? "Your tabs" : kind === "edit" && !editsFile(action) ? "Make a change" : KIND_TITLE[kind]);

const tabUndo = (action: string): UndoCell | undefined => {
  if (!isTabAction(action)) return undefined;
  if (/\.close\./.test(action)) return undoCell("no", "Can't be undone");
  if (/\.(group|tidy)\./.test(action)) return undoCell("partly", "Ungroup by hand", "The tabs stay open");
  return undoCell("readonly", "Read only");
};

export const KIND_TITLE: Record<ActionKind, string> = {
  send: "Send message", pay: "Pay", delete: "Delete", edit: "Edit file", run: "Run command", site: "Open site", share: "Share data",
  install: "Install", guest: "Guest enters a pane", credential: "Use a saved login", connect: "Connect an agent", update: "Update", other: "Action",
};

interface Seen { where?: string; whereKind?: string; app?: string; command?: string; cwd?: string; url?: string; host?: string; path?: string; to?: string[]; amount?: string; count?: number; title?: string; bytes?: number }

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function hostOf(v: string | undefined): string | undefined {
  if (!v) return undefined;
  try { return new URL(v.includes("://") ? v : `https://${v}`).hostname || undefined; } catch { return undefined; }
}

/** What the shell can see in a request's detail, read only from known keys. */
export function seenOf(r: Pick<ApprovalRequest, "detail">): Seen {
  const d = isRecord(r.detail) ? r.detail : {};
  const input = isRecord(d.input) ? d.input : isRecord(d.args) ? d.args : {};
  const url = str(input.url) ?? str(d.url);
  const site = str(d.site) ?? str(d.host) ?? str(d.domain) ?? (isRecord(d.item) ? str(d.item.site) : undefined);
  const toRaw = input.to ?? input.recipients ?? input.recipient ?? input.email ?? d.to;
  const to = Array.isArray(toRaw) ? toRaw.filter((x): x is string => typeof x === "string" && !!x) : str(toRaw) ? [str(toRaw)!] : undefined;
  const amount = typeof input.amount === "number" || typeof input.amount === "string" ? String(input.amount) : undefined;
  const currency = str(input.currency);
  return {
    where: str(d.where), whereKind: str(d.whereKind), app: str(d.appName),
    command: str(input.command) ?? str(input.cmd), cwd: str(input.cwd) ?? str(input.dir),
    url, host: hostOf(site) ?? hostOf(url) ?? (str(d.whereKind) === "site" ? str(d.where) : undefined),
    path: str(input.path) ?? str(input.filePath) ?? str(input.file),
    to, amount: amount && currency ? `${amount} ${currency}` : undefined,
    count: Array.isArray(input.paths) ? input.paths.length : Array.isArray(input.ids) ? input.ids.length : undefined,
    title: str(input.title) ?? str(input.name),
    bytes: [input.size, input.bytes].find((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0),
  };
}

/** The place the host can bind a task yes to (`detail.bind`, TRUST-HOST.md), if it has the shape this version knows. */
export function bindOf(r: Pick<ApprovalRequest, "detail">): RequestBind | undefined {
  const b = isRecord(r.detail) ? r.detail.bind : undefined;
  if (!isRecord(b) || (b.kind !== "site" && b.kind !== "path" && b.kind !== "recipient" && b.kind !== "command")) return undefined;
  const value = str(b.value);
  return value ? { kind: b.kind, value } : undefined;
}

/** Which bind kinds a task yes of each kind may take. Credential takes none: it is always high, and the host gives it no task yes. */
const BIND_KINDS: Partial<Record<ActionKind, RequestBind["kind"][]>> = {
  send: ["recipient"], delete: ["path"], edit: ["path"], run: ["command"], site: ["site"], share: ["site", "recipient"],
  guest: ["site", "path", "recipient"],
};

/**
 * The host's bind, kept only when it fits the kind and agrees with what the shell itself sees (a site equal to the host it
 * sees, a single recipient equal to the one it sees, a path equal to the path or folder it sees). Otherwise no bind, and so
 * no task yes: the button must never name a place other than the Where cell's.
 */
function bindFor(kind: ActionKind, b: RequestBind | undefined, s: Seen): RequestBind | undefined {
  if (!b || !BIND_KINDS[kind]?.includes(b.kind)) return undefined;
  const same = (x: string | undefined) => x !== undefined && x.toLowerCase() === b.value.toLowerCase();
  if (b.kind === "site") return !s.host || same(s.host) ? b : undefined;
  // A yes for a command covers that command only, never whatever else runs in the same folder.
  if (b.kind === "command") return s.command && b.value.startsWith(s.command) ? b : undefined;
  if (b.kind === "recipient") return s.to?.length === 1 && same(s.to[0]) ? b : undefined;
  return (!s.path && !s.cwd) || b.value === s.path || b.value === s.cwd ? b : undefined;
}

function sizeWords(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

const cell = (text: string, sub?: string, extra: Partial<CardCell> = {}, max = 40): CardCell => ({ text: middleEllipsis(shownText(text), max), ...(sub ? { sub: middleEllipsis(shownText(sub), 80) } : {}), source: "mini", ...extra });
const undoCell = (state: UndoState, text: string, sub?: string, extra: Partial<UndoCell> = {}): UndoCell => ({ ...cell(text, sub), state, ...extra });
const NO_UNDO = (sub = "Mini can't tell what this changes"): UndoCell => undoCell("no", "Can't be undone", sub, { unknown: true });

function whoOf(r: Pick<ApprovalRequest, "actor" | "via">, appName?: string): ApprovalCard["who"] {
  const a = (r.actor ?? { kind: "system" }) as ApprovalRequest["actor"];
  if (a.kind === "external") return { kind: "external", name: a.name || "An external agent" };
  if (a.kind === "agent") return { kind: r.via === "mcp" ? "external" : "agent", name: "Agent" };
  // The app that asks, never the one it asks (`detail.appName` is the action's own app).
  if (a.kind === "app") return { kind: "app", name: askingApp(a.appId) };
  if (a.kind === "user") return { kind: "app", name: "You" };
  return { kind: "app", name: appName ?? "Mini" };
}

/**
 * The card for a request that carries none (spec 5.2 "Old rows"): kind other, cells from the summary and the detail's where,
 * Undo "Can't be undone" marked unknown, offers Once and Deny only.
 */
export function cardFromLegacy(r: ApprovalRequest): ApprovalCard {
  const s = seenOf(r);
  const place = s.where && s.where !== "*" ? s.where : undefined;
  const mcp = mcpStart(r);
  if (mcp) return mcpStartCard(r, mcp, s.app);
  const changed = mcpChange(r);
  if (changed) return mcpChangeCard(r, changed, s.app);
  return {
    v: 1, kind: "other", risk: r.risk, title: middleEllipsis(numbersMasked(r.summary || "Allow an action"), 60),
    who: whoOf(r, s.app),
    what: cell(r.summary || "An action", undefined, { unknown: !r.summary }),
    where: place ? cell(s.app ? `${s.app} · ${numbersMasked(place)}` : place) : cell(s.app ?? "Not shown", undefined, { unknown: true }),
    cost: cell("Not stated", "Mini can't see what this costs", { unknown: true }),
    undo: NO_UNDO(),
    offers: offersFor("other", r.risk, { task: !!r.task }),
    flags: [], routedTo: r.routedTo, expiresAt: r.expiresAt,
    ...(r.via ? { via: r.via } : {}),
  };
}

/**
 * The card for the request that asks to start a tool the person set up (an MCP server): the exact command or address in the
 * preview (the same words as Settings' "Allow and start"), where it runs, and how to stop it. Once and Don't allow only: the
 * host asks once per tool and does not take a lasting yes for it.
 */
function mcpStartCard(r: ApprovalRequest, m: McpStart, app?: string): ApprovalCard {
  const stdio = m.transport === "stdio";
  const text = (stdio ? m.command : m.url) ?? "";
  return {
    v: 1, kind: "other", risk: r.risk, title: middleEllipsis(numbersMasked(r.summary || `Start the ${m.server} tool`), 60),
    who: whoOf(r, app),
    what: cell(`Start the ${m.server} tool`, stdio ? (m.sandbox ? "Runs a program, kept to its own folder" : "Runs a program on this computer") : m.host ? `Connects to ${m.host}` : "Connects over the network", {}, 60),
    where: cell(stdio ? "On this computer" : m.host ?? "Over the network"),
    cost: cell("Not stated", "Mini can't see what this costs", { unknown: true }),
    undo: undoCell("undoable", "Stop it in Settings"),
    preview: { kind: "command", text: visibleControls(linesMasked(safeText(text))) },
    ...(stdio ? { facts: [{ title: "How far it reaches", lines: [reachText(m.sandbox, (m.change ?? []).map((p) => tildePath(shownText(p))))] }] } : {}),
    offers: withPrimary(offersFor("other", r.risk, { task: false }).filter((o) => o.id === "once" || o.id === "deny")),
    flags: [], routedTo: r.routedTo, expiresAt: r.expiresAt,
    ...(r.via ? { via: r.via } : {}),
  };
}

/**
 * The card for tools that are new or different since the person allowed the source they come from: each with what it said
 * before and what it says now, in full, because that text is what the person is agreeing to.
 */
function mcpChangeCard(r: ApprovalRequest, m: McpChange, app?: string): ApprovalCard {
  const n = m.tools.length;
  const shown = (t: string) => visibleControls(linesMasked(safeText(t)));
  return {
    v: 1, kind: "other", risk: r.risk, title: middleEllipsis(numbersMasked(r.summary || `Use changed tools of ${m.server}`), 60),
    who: whoOf(r, app),
    what: cell(n === 1 ? `Use a changed tool of ${m.server}` : `Use ${n} changed tools of ${m.server}`, "They are different since you allowed them", {}, 60),
    where: cell(m.server),
    cost: cell("Not stated", "Mini can't see what this costs", { unknown: true }),
    undo: undoCell("undoable", "Turn a tool off in Settings"),
    facts: m.tools.map((t) => ({ title: `${shown(t.title)} · ${t.isNew ? "New" : "Changed"}`, lines: t.lines.map(shown) })),
    factNotes: [`These are the words of whoever makes ${m.server}, not Mini's.`],
    // Not "once": what the person allows here stays allowed until it changes again.
    offers: withPrimary(offersFor("other", r.risk, { task: false }).filter((o) => o.id === "once" || o.id === "deny")).map((o) => (o.id === "once" ? { ...o, label: "Allow" } : o)),
    flags: [], routedTo: r.routedTo, expiresAt: r.expiresAt,
    ...(r.via ? { via: r.via } : {}),
  };
}

const HOST_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;
const isHost = (v: unknown): v is string => typeof v === "string" && v.length <= 253 && HOST_RE.test(v);

/**
 * The request's stain (`detail.stain`: `{ from: string[], to?: string }`, TRUST-HOST.md Part 2), if it has the shape the host
 * accepts: 1 to 8 lower-case hosts, and an optional host it would reach. Anything else is read as no stain.
 */
export function stainOf(r: Pick<ApprovalRequest, "detail">): CardStain | undefined {
  const st = isRecord(r.detail) ? r.detail.stain : undefined;
  if (!isRecord(st) || !Array.isArray(st.from) || st.from.length < 1 || st.from.length > 8 || !st.from.every(isHost)) return undefined;
  const values = stainValuesOf(st);
  const more = values && typeof st.more === "number" && Number.isInteger(st.more) && st.more > 0 ? st.more : undefined;
  return { from: [...st.from], ...(isHost(st.to) ? { to: st.to } : {}), ...(values ? { values } : {}), ...(more ? { more } : {}) };
}

/** The kinds the host lists; a card number comes as its last four digits only (`•••• 4242`), a routing number masked
 * (`•••••• 021`, `••-34-56`), never their digits. */
const STAIN_VALUE_KINDS = new Set(["address", "link", "amount", "iban", "phone", "card", "routing"]);
/** The most values a stain lists, and the longest value or path the host keeps (its `MAX_STAIN_LISTED`, `MAX_STAIN_VALUE_CHARS`). */
const STAIN_LISTED_MAX = 8;
const STAIN_VALUE_CHARS = 120;
const isStainText = (v: unknown): v is string => typeof v === "string" && v.length > 0 && [...v].length <= STAIN_VALUE_CHARS;

/**
 * A host-found stain's `values` (Labs Stain: the values the host matched to a page), when the list has the shape the host
 * writes: 1 to 8 entries of a known kind, a value and a path of at most 120 characters, and 1 to 8 source hosts. Any entry
 * of another shape drops the whole list, so the card never names a value the host did not.
 */
function stainValuesOf(st: Record<string, unknown>): CardStainValue[] | undefined {
  const list = st.values;
  if (!Array.isArray(list) || list.length < 1 || list.length > STAIN_LISTED_MAX) return undefined;
  const out: CardStainValue[] = [];
  for (const v of list) {
    if (!isRecord(v) || !STAIN_VALUE_KINDS.has(v.kind as string) || !isStainText(v.value) || !isStainText(v.at)) return undefined;
    if (!Array.isArray(v.from) || v.from.length < 1 || v.from.length > 8 || !v.from.every(isHost)) return undefined;
    // Round two hundred and twelve: a value the host lists as another kind that reads as a card number (./stainNumber.ts)
    // is a card number on the card too, masked by its last four as the host masks one, so no line shows its digits.
    const card = v.kind !== "card" && v.kind !== "routing" && numberKind(v.value) === "card";
    out.push({ kind: card ? "card" : v.kind as CardStainValue["kind"], value: card ? cardMasked(v.value) : v.value, at: v.at, from: [...v.from] });
  }
  return out;
}

/**
 * The lines under a stained note that name the host's matched values (TRUST-HOST.md, Stain): "Marked: {value} in {path},
 * from {sites}", one a value, then "and {n} more" past the eighth. Plain text: no value is a link. None without `values`.
 */
export function stainValueLines(st: CardStain | undefined): string[] {
  if (!st?.values?.length) return [];
  const lines = st.values.slice(0, STAIN_LISTED_MAX).map((v) => `Marked: ${v.value} in ${v.at}, from ${v.from.join(", ")}`);
  return st.more ? [...lines, `and ${st.more} more`] : lines;
}

// ---------------------------------------------------------------- the Stain hint outside the card (Labs Stain)

/** The longest site a Stain hint names. A longer one keeps its end (the part that says whose it is) after a "…". */
export const STAIN_HINT_SITE_MAX = 32;

/** A site cut to `max` characters from the left, so "…pay.example" still ends in the site's own name. */
function shortSite(site: string, max: number): string {
  const chars = [...site];
  return chars.length <= max ? site : `…${chars.slice(chars.length - Math.max(1, max - 1)).join("")}`;
}

/**
 * The short line a surface outside the approval card shows for a request that carries a value a page showed (Labs Stain), so
 * the person knows before they open the card: "Carries a value from shop.example", "Carries 3 values from shop.example and 1
 * more site". Only with the lab on (`labOn`) and the values the host matched (`stain.values`); it names the site a value came
 * from and never a value. Worded as the host's `stain_hint` (crates/mini-host/src/card.rs) for the phone and notifications.
 * Display only: it changes no offer.
 */
export function stainHint(st: CardStain | undefined, labOn: boolean, siteMax = STAIN_HINT_SITE_MAX): string | undefined {
  if (!labOn || !st?.values?.length) return undefined;
  const sites: string[] = [];
  for (const v of st.values) for (const s of v.from) if (!sites.includes(s)) sites.push(s);
  const [first] = sites;
  if (!first) return undefined;
  const n = st.values.length + (st.more ?? 0);
  const others = sites.length - 1;
  const what = n === 1 ? "a value" : `${n} values`;
  return `Carries ${what} from ${shortSite(first, siteMax)}${others ? ` and ${others} more ${others === 1 ? "site" : "sites"}` : ""}`;
}

/** {@link stainHint} for a request, read from its `detail.stain` as the card reads it (`stainOf`). */
export const requestStainHint = (r: Pick<ApprovalRequest, "detail">, labOn: boolean, siteMax?: number): string | undefined =>
  (labOn ? stainHint(stainOf(r), true, siteMax) : undefined);

// ---------------------------------------------------------------- "Send to my address instead" (Labs Stain, Mini's own card)

/** One swap the host lists on a waiting request (`detail.stainSwapped`): the marked address (lower case) and what replaced it. */
export interface CardStainSwap { from: string; to: string }

/** The most own addresses Mini's card offers in place of a marked one. */
export const OWN_SWAP_MAX = 3;
/** The app id of Mini's own Agent, whose card holds its own swaps (the host's `stain_origins::AGENT_APP`). */
const MINI_AGENT_APP = MINI.agent;
const ADDRESS_MAX = 320;
const isAddress = (v: unknown): v is string => typeof v === "string" && v.length <= ADDRESS_MAX && /^[^\s@",;<>]+@[^\s@",;<>]+$/.test(v);

/**
 * The swaps the host lists on a request (`detail.stainSwapped`, at most 8), when the list has the shape the host writes; any
 * entry of another shape drops the whole list, so the card never says a swap the host did not make.
 */
export function stainSwapsOf(r: Pick<ApprovalRequest, "detail">): CardStainSwap[] {
  const list = isRecord(r.detail) ? r.detail.stainSwapped : undefined;
  if (!Array.isArray(list) || list.length > STAIN_LISTED_MAX) return [];
  const out: CardStainSwap[] = [];
  for (const v of list) {
    if (!isRecord(v) || !isAddress(v.from) || !isAddress(v.to)) return [];
    out.push({ from: v.from, to: v.to });
  }
  return out;
}

/**
 * The person's own addresses as Mini's card may offer them: each signed-in Portal account's address, in lower case, once, at
 * most three, in the order the accounts are listed. The host checks the one picked against the same accounts (`card::own_of`).
 */
export function ownAddressesOf(tree: Pick<ContextsTree, "accounts"> | null | undefined): string[] {
  const out: string[] = [];
  for (const a of tree?.accounts ?? []) {
    const e = typeof a.user?.email === "string" ? a.user.email.trim().toLowerCase() : "";
    if (isAddress(e) && !out.includes(e)) out.push(e);
    if (out.length === OWN_SWAP_MAX) break;
  }
  return out;
}

/**
 * Whether Mini's own card swaps addresses on this request (`POST /requests/{id}/stain-swap`): a waiting action the person decides
 * themselves, made by any caller but Mini's own Agent, which shows the send on its own card with its own swaps (two surfaces
 * rewriting one send would each show a send the other changed). A guest, or another app's agent, has no card Mini knows.
 */
export function swapsOnMiniCard(r: Pick<ApprovalRequest, "actor" | "kind" | "status" | "routedTo">): boolean {
  if (r.kind !== "action" || r.status !== "pending" || r.routedTo !== "user") return false;
  return !(r.actor.kind === "agent" && r.actor.appId === MINI_AGENT_APP);
}

/** One row under a stained note: a marked value, with the own addresses it may be swapped for, or a swap already made. */
export type StainValueRow =
  | { kind: "marked"; text: string; value?: string; swapTo: string[] }
  | { kind: "swapped"; text: string; to: string }
  | { kind: "more"; text: string };

/**
 * The rows Mini's card shows under a stained note (Labs Stain): each value the host marked ("Marked: {value} in {path}, from
 * {sites}"), with the person's own addresses it may be swapped for when it is an address and `canSwap`; then each swap made on
 * the send ("Swapped for {to} on this send. Mini still asks you to allow it."); then "and {n} more". An address that is already
 * one of the person's own is offered nothing.
 */
export function stainValueRows(st: CardStain | undefined, swaps: readonly CardStainSwap[], own: readonly string[], canSwap: boolean): StainValueRow[] {
  const lines = stainValueLines(st);
  const values = st?.values?.slice(0, STAIN_LISTED_MAX) ?? [];
  const rows: StainValueRow[] = values.map((v, i) => {
    const mine = v.value.toLowerCase();
    const swapTo = canSwap && v.kind === "address" && !own.includes(mine) ? own.slice(0, OWN_SWAP_MAX) : [];
    return { kind: "marked", text: lines[i] ?? "", ...(v.kind === "address" ? { value: v.value } : {}), swapTo };
  });
  for (const s of swaps) rows.push({ kind: "swapped", text: `Swapped for ${s.to} on this send. Mini still asks you to allow it.`, to: s.to });
  if (st?.more && values.length) rows.push({ kind: "more", text: `and ${st.more} more` });
  return rows;
}

const SWAP_REFUSALS: Record<string, string> = {
  not_marked: "Mini didn't mark that address on this send, so it can't be swapped here.",
  not_carried: "This send no longer has that address.",
  not_own: "That isn't one of your own signed-in addresses.",
  stained_value: "A web page in this run showed that address, so it can't stand in for one.",
  same_value: "That is already the address on this send.",
  not_swapped: "Nothing was swapped on this send.",
  not_stained: "This send has no marked values.",
  decided: "This request is already decided.",
  agent_card: "Mini's Agent shows this send on its own card. Swap the address there.",
  routed: "An admin of your organisation decides this request.",
};

/** A refused swap or undo in one plain line: the host's reason in Mini's words, or what the error says. */
export function swapRefusalText(e: unknown, otherwise: (e: unknown) => string): string {
  const d = (e as { detail?: unknown } | null)?.detail;
  const reason = isRecord(d) ? d.reason : undefined;
  const known = typeof reason === "string" && Object.hasOwn(SWAP_REFUSALS, reason) ? SWAP_REFUSALS[reason] : undefined;
  const [first = ""] = (known ?? otherwise(e)).split("\n");
  return first.slice(0, 200);
}

/**
 * The `stained` flag's note: "Has text from {from} that would be sent to {to}" (TRUST-HOST.md Part 2), worded exactly as the
 * host's `stain_note` in card.rs, for a card the host did not build.
 */
export function stainNote(st: CardStain): string {
  return `Has text from ${st.from.join(", ")} that would be sent to ${st.to ?? "another site"}`;
}

const OFFER_IDS: OfferId[] = ["once", "task", "always", "deny"];
const DECISIONS_OF: Record<OfferId, Decision[]> = {
  deny: ["deny"], once: ["allow_once"], task: ["allow_task", "allow_task_site", "allow_task_where"], always: ["allow_always"],
};

/**
 * A host-built card under `detail.card`, if it has the shape this version knows. Offers of a shape it does not know are
 * dropped; flags it does not know are kept (they change no offer here, and they keep the card out of a compact surface).
 */
export function hostCard(r: Pick<ApprovalRequest, "detail">): ApprovalCard | undefined {
  const c = isRecord(r.detail) ? r.detail.card : undefined;
  if (!isRecord(c) || c.v !== 1 || !isActionKind(c.kind) || !Array.isArray(c.offers)) return undefined;
  if (c.risk !== "low" && c.risk !== "medium" && c.risk !== "high") return undefined;
  for (const k of ["what", "where", "cost", "undo"]) if (!isRecord(c[k]) || typeof c[k].text !== "string") return undefined;
  const offers = c.offers.filter((o): o is Offer => isRecord(o) && OFFER_IDS.includes(o.id as OfferId) && typeof o.label === "string"
    && DECISIONS_OF[o.id as OfferId].includes(o.decision as Decision));
  const flags = Array.isArray(c.flags) ? c.flags.filter((f): f is CardFlag => typeof f === "string") : [];
  const { agentId, facts, factNotes, ...rest } = c;
  const lists = (Array.isArray(facts) ? facts : []).flatMap((f): CardFactList[] => (isRecord(f) && typeof f.title === "string" && Array.isArray(f.lines)
    ? [{ title: f.title, lines: f.lines.filter((l): l is string => typeof l === "string"), ...(typeof f.more === "number" && f.more > 0 ? { more: f.more } : {}) }] : []));
  const notes = (Array.isArray(factNotes) ? factNotes : []).filter((n): n is string => typeof n === "string");
  const id = isRecord(agentId) && typeof agentId.text === "string" && typeof agentId.server === "string" && typeof agentId.agent === "string"
    ? { agentId: agentId as unknown as CardAgentId } : {};
  return { ...(rest as unknown as ApprovalCard), offers, flags, ...id, ...(lists.length ? { facts: lists } : {}), ...(notes.length ? { factNotes: notes } : {}) }; // the shape was checked field by field above
}

/**
 * A host card's offers, never wider than the matrix allows for its kind, risk and flags (the shell can only narrow, TRUST-HOST.md
 * Part 2). An offer is kept only when the matrix has one with the same id and a decision of the same reach: a task yes on a
 * bound cell must be bound (site or where, with a place), never a bare `allow_task`; an Always keeps the host's end only within
 * the risk's longest. Deny is never primary.
 */
function narrowHostOffers(host: ApprovalCard, risk: Risk): Offer[] {
  const cellNow = MATRIX[host.kind][riskForKind(host.kind, risk)];
  const allowed = new Set(offersFor(host.kind, risk, { flags: host.flags, blocked: !!host.blocked, bound: "x", task: true }).map((o) => o.id));
  const exp = expiryFor(riskForKind(host.kind, risk));
  const out: Offer[] = [];
  for (const o of host.offers) {
    if (!allowed.has(o.id)) continue;
    if (o.id === "task" && cellNow.includes("T*") && (o.decision === "allow_task" || !o.bound)) continue;
    if (o.id === "task" && !cellNow.includes("T*") && o.decision !== "allow_task") continue;
    if (o.id === "always") {
      if (!exp) continue;
      const maxExpiryMs = Math.min(o.maxExpiryMs ?? exp.maxMs, exp.maxMs);
      const defaultExpiryMs = Math.min(o.defaultExpiryMs ?? exp.defaultMs, maxExpiryMs);
      if (!out.some((x) => x.id === "always")) out.push({ ...o, maxExpiryMs, defaultExpiryMs });
      continue;
    }
    if (o.id === "deny") { if (!out.some((x) => x.id === "deny")) out.unshift(o.primary ? { ...o, primary: false } : o); continue; }
    if (!out.some((x) => x.id === o.id)) out.push(o);
  }
  // Don't allow is always there, first (a refusal never widens anything).
  if (!out.some((o) => o.id === "deny")) out.unshift(offersFor(host.kind, risk, { blocked: true })[0]);
  else if (out[0].id !== "deny") out.unshift(...out.splice(out.findIndex((o) => o.id === "deny"), 1));
  return withPrimary(out);
}

/** When narrowing took the primary button away, Allow once becomes the primary (it is at medium and high risk anyway). */
function withPrimary(offers: Offer[]): Offer[] {
  if (offers.some((o) => o.primary)) return offers;
  return offers.map((o) => (o.id === "once" ? { ...o, primary: true } : o));
}

/**
 * One own-network address, one saved key sent to one server, or one source of website data (crates/mini-host/src/net_ask.rs). The request names
 * everything a yes covers, so the host offers Always at any risk, with no end and no place to pick: its own card decides.
 */
export const isNetAsk = (r: Pick<ApprovalRequest, "capability" | "action">): boolean =>
  (r.capability === "net.fetch.local" || r.capability === "vault.send" || r.capability === "web.data.source" || r.capability === "shared.data.set" || r.capability === "apps.records.change" || r.capability === "web.api.read" || r.capability === "web.api.change") && r.action === `cap:${r.capability}`;

/**
 * The card to show. A host card is used as the host built it, except that offers are never wider than the matrix allows
 * for its kind and risk (the shell can only narrow), and a stain on the request flags it `stained` even if the host card did
 * not. Without one, the shell builds a card from what the request carries for the kinds whose cells it can state, and falls
 * back to `cardFromLegacy` for the rest.
 */
export function cardFor(asked: ApprovalRequest): ApprovalCard {
  return cardTurnsShown(cardOf(asked));
}

/** Every word of a card that the call, or whoever asks, has a hand in, with `turnsShown`: what is read is what is there. */
function cardTurnsShown(c: ApprovalCard): ApprovalCard {
  const one = <C extends CardCell>(x: C): C => ({ ...x, text: turnsShown(x.text), ...(typeof x.sub === "string" ? { sub: turnsShown(x.sub) } : {}) });
  return {
    ...c,
    title: turnsShown(c.title), what: one(c.what), where: one(c.where), cost: one(c.cost), undo: one(c.undo),
    ...(typeof c.who?.name === "string" ? { who: { ...c.who, name: turnsShown(c.who.name) } } : {}),
    ...(typeof c.because?.text === "string" ? { because: { ...c.because, text: turnsShown(c.because.text) } } : {}),
    ...(c.facts ? { facts: c.facts.map((f) => ({ ...f, title: turnsShown(f.title), lines: f.lines.map(turnsShown) })) } : {}),
    ...(typeof c.preview?.text === "string" ? { preview: { ...c.preview, text: turnsShown(c.preview.text) } } : {}),
  };
}

function cardOf(asked: ApprovalRequest): ApprovalCard {
  // The asking app by name, not by id, wherever the card reads the summary (./askWords.ts).
  const r = asked.actor?.kind === "app" ? { ...asked, summary: askSentence(asked) } : asked;
  const stain = stainOf(r);
  const built = hostCard(r);
  const host = built && askedByApp(built, r);
  if (host) {
    const risk = displayedRisk(host.kind, maxRisk(host.risk, r.risk));
    const flags: CardFlag[] = stain && !host.flags.includes("stained") ? [...host.flags, "stained"] : host.flags;
    const card: ApprovalCard = { ...hostShown(host), risk, flags, ...(stain ? { stain } : {}) };
    if (isNetAsk(r) && !stain) return { ...card, offers: card.offers.filter((o) => o.id !== "task") };
    return { ...card, offers: narrowHostOffers(card, risk) };
  }
  const kind = kindOf(r);
  const card = kind === "other" ? cardFromLegacy(r) : buildCard(r, kind);
  if (!stain) return card;
  const flags: CardFlag[] = card.flags.includes("stained") ? card.flags : [...card.flags, "stained"];
  return { ...card, flags, stain, offers: withPrimary(card.offers.filter((o) => o.id === "once" || o.id === "deny")) };
}

/**
 * A host card for a request another app raised. The host names the action's own app as who asks (`who_of` in card.rs reads
 * `detail.appName`), so the asker is named here from the request's actor, which the host vouches for. A title that only repeats
 * the action's says who wants what instead ("Check-ins wants to add a task to your Board: “…”"); one the host worded itself
 * ("Send an email to …") stays, and so does every cell.
 */
function askedByApp(c: ApprovalCard, r: ApprovalRequest): ApprovalCard {
  if (r.actor?.kind !== "app") return c;
  const title = r.kind === "action" && r.summary && c.title === c.what.text ? safeText(r.summary) : c.title;
  return { ...c, title, who: whoOf(r) };
}

/** A host cell as the card shows it (`numbersMasked`): the host already cut it, so only what it kept can be masked. */
function cellShown<C extends CardCell>(c: C): C {
  return { ...c, text: numbersMasked(c.text), ...(typeof c.sub === "string" ? { sub: numbersMasked(c.sub) } : {}) };
}

/**
 * Round two hundred and twenty-one: a host-built card as the review dialog, the toasts and the island show it, its title,
 * four cells, because line and preview with every card or routing number masked (`numbersMasked`; the preview line by line).
 * The host's offers, flags, stain and bind are as it sent them; the request and its decision are never changed.
 */
function hostShown(c: ApprovalCard): ApprovalCard {
  return {
    ...c,
    title: numbersMasked(c.title),
    what: cellShown(c.what), where: cellShown(c.where), cost: cellShown(c.cost), undo: cellShown(c.undo),
    ...(c.because && typeof c.because.text === "string" ? { because: { ...c.because, text: numbersMasked(c.because.text) } } : {}),
    ...(c.facts ? { facts: c.facts.map((f) => ({ ...f, title: numbersMasked(f.title), lines: f.lines.map(numbersMasked) })) } : {}),
    ...(c.factNotes ? { factNotes: c.factNotes.map(numbersMasked) } : {}),
    ...(c.preview && typeof c.preview.text === "string" ? { preview: { ...c.preview, text: linesMasked(c.preview.text) } } : {}),
  };
}

/** The Where of a web search, which has no site yet. */
export const SEARCH_WHERE = "Browser · your search engine";
/** The dialog's line for what kind of action a card is: a search is not "Open site". */
export const kindLabel = (c: Pick<ApprovalCard, "kind" | "where">, action?: string): string => (c.kind === "site" && c.where.text === SEARCH_WHERE ? "Search the web" : kindTitleFor(c.kind, action));

function buildCard(r: ApprovalRequest, kind: ActionKind): ApprovalCard {
  const s = seenOf(r);
  const app = s.app ?? (r.action ? r.action.split(".")[0] : undefined);
  const App = app ? app.charAt(0).toUpperCase() + app.slice(1) : "Mini";
  const flags: CardFlag[] = [];
  let blocked: string | undefined;
  let mapped: Risk | undefined;
  let what = cell(r.summary || KIND_TITLE[kind]);
  // Round two hundred and twenty-one: each value from the call is masked on its own before it joins other words (a routing
  // number is read only as a whole value) and before any cut (`shownText`); the request itself is never changed.
  let where: CardCell = cell(s.where && s.where !== "*" ? `${App} · ${numbersMasked(s.where)}` : App, undefined, s.where ? {} : { unknown: true });
  let cost = cell("Free");
  let undo: UndoCell = NO_UNDO();
  let bound: string | undefined;
  let boundIsSite = false;
  let preview: ApprovalCard["preview"];
  let narrow = false; // an unknown cell that limits offers to once
  let guest: CardGuest | undefined;
  // The host names the place a task yes binds to (detail.bind); without it, a T· cell offers no task yes.
  const bind = bindFor(kind, bindOf(r), s);
  if (bind) { bound = bind.value; boundIsSite = bind.kind === "site"; }

  switch (kind) {
    case "send": {
      const n = s.to?.length ?? 0;
      if (n) {
        const first = s.to![0];
        where = cell(`${App} · ${middleEllipsis(shownText(first), 32)}${n > 1 ? ` +${n - 1} others` : ""}`, undefined, {}, 60);
        if (n > 1) preview = { kind: "list", text: (s.to ?? []).map(shownText).join("\n") };
      } else { where = cell("Recipient not shown", undefined, { unknown: true }); narrow = true; }
      undo = undoCell("no", "Can't be undone", "It leaves your computer");
      mapped = "medium";
      break;
    }
    case "pay": {
      if (!s.amount) { blocked = "Mini won't let anything spend without a stated amount."; cost = cell("Amount not stated", undefined, { unknown: true }); }
      else cost = cell(s.amount);
      what = cell(s.amount ? `Pay ${numbersMasked(s.amount)}` : "Pay");
      where = cell(s.host ? `${App} · ${s.host}` : App, undefined, s.host ? {} : { unknown: true });
      undo = undoCell("partly", "Refund request only");
      mapped = "high";
      break;
    }
    case "delete": {
      what = cell(s.count !== undefined ? `Delete ${s.count} ${s.count === 1 ? "item" : "items"}` : r.summary || "Delete");
      const place = s.path ?? (s.where && s.where !== "*" ? s.where : undefined);
      if (place) where = cell(`${App} · ${middleEllipsis(shownText(place), 40)}`, undefined, {}, 60);
      else { where = cell(App); narrow = true; }
      if (s.count === undefined && !s.path) narrow = true;
      undo = undoCell("no", "Can't be undone");
      // Recoverability is not visible from the shell, so delete stays high (spec 5.3: medium only for one recoverable item),
      // unless a host that binds task yes (detail.bind) itself rated one item medium.
      mapped = bind && r.risk !== "high" && (s.count === 1 || (s.count === undefined && !!s.path)) ? undefined : "high";
      break;
    }
    case "edit": {
      const place = s.path ? s.path.replace(/\/[^/]*$/, "") || s.path : s.where && s.where !== "*" ? s.where : undefined;
      if (place) where = cell(`${App} · ${middleEllipsis(shownText(place), 40)}`, undefined, {}, 60);
      undo = undoCell("partly", "May be possible to undo", "Mini can't be sure from here");
      const readish = riskClassOf("edit", wordsOf(r.action ?? "")) === "read";
      if (readish) undo = undoCell("readonly", "Read only");
      mapped = "low";
      break;
    }
    case "run": {
      mapped = commandRisk(s.command);
      what = cell(s.command ? `Run: ${linesMasked(s.command)}` : "Run a command", undefined, s.command ? {} : { unknown: true });
      if (s.command) preview = { kind: "command", text: visibleControls(linesMasked(safeText(s.command))) };
      if (/(^|\s|;|&&|\|)sudo\s/.test(` ${s.command ?? ""}`)) flags.push("sudo");
      where = s.cwd ? cell(`Terminal · ${numbersMasked(s.cwd)}`, "On this computer") : cell("Terminal · on this computer", "Mini can't see which folder", { unknown: true });
      if (!s.command) narrow = true;
      undo = mapped === "low" ? undoCell("readonly", "Read only") : undoCell("no", "Can't be undone", "Commands can change anything on this computer");
      break;
    }
    case "site": {
      const host = s.host;
      if (host) {
        if (isMixedScript(host)) flags.push("mixed_script");
        where = cell(`Browser · ${host}`, undefined, {}, 60);
        // An older host without detail.bind binds a task yes to a site only for an action whose `where` is that site
        // (allow_task_site, H6b).
        if (!bind && s.whereKind === "site" && s.where) { bound = s.where; boundIsSite = true; }
      } else if (isTabAction(r.action)) {
        // An action on the person's own tabs (tidy them into groups) is about no one site, so nothing is missing from the card.
        where = cell("Browser · your open tabs");
        narrow = true;
      } else if (wordsOf(r.action ?? "").slice(1).includes("search")) {
        // A search has no site yet: it goes to the person's own search engine, so that is a place, not a gap.
        where = cell(SEARCH_WHERE, undefined, {}, 60); narrow = true;
      } else { where = cell("Browser · site not shown", undefined, { unknown: true }); narrow = true; }
      const verbs = wordsOf(r.action ?? "").slice(1);
      const submits = verbs.some((w) => w === "submit" || w === "click" || w === "type" || w === "fill");
      undo = tabUndo(r.action ?? "") ?? (submits ? undoCell("no", "Can't be undone") : undoCell("undoable", "Close the tab"));
      mapped = submits ? "medium" : "low";
      break;
    }
    case "share": {
      const target = s.host ?? s.to?.[0] ?? (s.where && s.where !== "*" ? s.where : undefined);
      if (target) where = cell(`${App} · ${middleEllipsis(shownText(target), 40)}`, undefined, {}, 60);
      else { where = cell("Recipient not shown", undefined, { unknown: true }); narrow = true; }
      // An unknown size is once only (spec 5.6 Share, "Unknown size").
      if (s.bytes !== undefined) cost = cell(sizeWords(s.bytes), "Sends data off this computer");
      else { cost = cell("Size not stated", "Sends data off this computer", { unknown: true }); narrow = true; }
      undo = undoCell("no", "Can't be undone");
      mapped = "medium";
      break;
    }
    case "install":
    case "update": {
      where = cell("Library · this workspace");
      undo = undoCell("undoable", kind === "install" ? "Uninstall removes it" : "Roll back in Library", kind === "install" ? "and its data too" : undefined);
      mapped = "medium";
      break;
    }
    case "guest": {
      const place = s.where && s.where !== "*" ? s.where : undefined;
      where = cell(place ? `${App} · ${numbersMasked(place)}` : App, undefined, place ? {} : { unknown: true }, 60);
      undo = undoCell("undoable", "Closes when the task ends", "Revoke any time");
      const who = whoOf(r);
      const prefix = r.action?.split(".")[0];
      if (who.kind === "external" && prefix) {
        const verb = wordsOf(r.action ?? "").slice(1).some((w) => W_READ.has(w)) ? "read" : "edit";
        what = cell(`Let ${who.name} ${verb} in ${App}`, r.summary || undefined);
        guest = guestOf(r, App, `${prefix}.*`, verb);
      }
      break;
    }
    case "credential": {
      const host = s.host;
      what = cell(r.summary || "Fill a saved login");
      where = cell(host ? `Vault · ${host}` : "Vault · site not shown", "The agent never sees the value", host ? {} : { unknown: true });
      if (host && isMixedScript(host)) flags.push("mixed_script");
      undo = undoCell("no", "Can't be undone", "The site receives the login");
      break;
    }
    case "connect": {
      what = cell(`Connect ${whoOf(r).name} as a guest`);
      where = cell("Mini · lists apps only until you allow each pane", undefined, {}, 60);
      undo = undoCell("undoable", "Revoke any time");
      break;
    }
    default: break;
  }

  const risk = riskForKind(kind, displayedRisk(kind, r.risk, mapped));
  const offers = offersFor(kind, risk, { flags, blocked: !!blocked, bound: narrow ? undefined : bound, boundIsSite, task: !!r.task && !narrow });
  return {
    v: 1, kind, risk, riskClass: riskClassOf(kind, wordsOf(r.action ?? "")),
    title: middleEllipsis(shownText(r.summary || KIND_TITLE[kind]), 60),
    who: whoOf(r, s.app), what, where, cost, undo,
    ...(preview ? { preview } : {}),
    offers: narrow ? offers.filter((o) => o.id === "once" || o.id === "deny") : offers,
    ...(blocked ? { blocked } : {}),
    flags, routedTo: r.routedTo, expiresAt: r.expiresAt,
    ...(r.via ? { via: r.via } : {}),
    ...(guest ? { guest } : {}),
  };
}

/** A guest card's pane and session, for a card the host did not build (the host's `card.guest` has the same shape). */
function guestOf(r: ApprovalRequest, pane: string, pattern: string, verb: CardGuest["verb"]): CardGuest | undefined {
  const a = r.actor as ApprovalRequest["actor"] | undefined;
  if (a?.kind !== "external" || r.via !== "mcp") return undefined;
  const d = isRecord(r.detail) ? r.detail : {};
  const started = typeof d.sessionStartedAt === "number" ? d.sessionStartedAt : undefined;
  return { agentId: a.agentId, pane, pattern, verb, ...(r.task ? { session: r.task } : {}), ...(started !== undefined ? { sessionStartedAt: started } : {}) };
}

/** The line under a guest's buttons: "{agent} is waiting" (spec 5.6, "External agent enters a pane"). */
export const guestWaiting = (c: Pick<ApprovalCard, "who">): string | undefined => (c.who.kind === "external" ? `${c.who.name} is waiting` : undefined);

/** The time left before a request lapses, as the guest's waiting line says it: "4:05 left", "1 h 12 min left", "Ended". */
export function waitLeft(expiresAt: number, now: number): string {
  const s = Math.floor((expiresAt - now) / 1000);
  if (s <= 0) return "Ended";
  if (s >= 3600) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min left`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} left`;
}

/** The words of the Guest badge: "Guest · {agent} · via MCP" (the channel only when the call came over one). */
export function guestBadge(c: Pick<ApprovalCard, "who" | "via">): string | undefined {
  if (c.who.kind !== "external") return undefined;
  return `Guest · ${c.who.name}${c.via === "mcp" ? " · via MCP" : c.via === "cli" ? " · via CLI" : ""}`;
}

/**
 * Whether a compact surface (a toast, the island, the menu bar) may allow once in place: a card whose cells are all known,
 * risk below high, a once offer, nothing blocked or flagged (spec 5.11). Where the lasting yes leads (an own-network address, asked
 * about once), once in place would ask again at every call, so the full card is shown. A card with lists is decided on what they
 * say, so it is always shown whole.
 */
export function inPlace(c: ApprovalCard): boolean {
  if (c.risk === "high" || c.blocked || c.flags.length || c.facts?.length) return false;
  if ([c.what, c.where, c.cost, c.undo].some((x) => x.unknown)) return false;
  return c.offers.some((o) => o.id === "once") && !c.offers.some((o) => o.id === "always" && o.primary);
}

/** Cells as a screen reader hears them (spec 5.10). */
export function spokenCells(c: ApprovalCard): string {
  const part = (k: string, x: CardCell) => `${k}: ${x.text}${x.sub ? `, ${x.sub}` : ""}.`;
  return [part("What", c.what), part("Where", c.where), part("Cost", c.cost), part("Undo", c.undo)].join(" ");
}

export const RISK_WORD: Record<Risk, string> = { low: "Low risk", medium: "Medium risk", high: "High risk" };

/** The milliseconds during which grant buttons stay disabled after the card mounts or changes (spec 5.10). */
export const CLICK_GUARD_MS = 500;
/** What identifies a card's content: when it changes under the pointer, the guard starts again. */
export const cardKey = (c: ApprovalCard): string => [c.title, c.what.text, c.where.text, c.cost.text, c.undo.text, c.offers.map((o) => o.id).join(","), ...(c.facts ? [JSON.stringify([c.facts, c.factNotes])] : [])].join("|");

/** Where the host can bind a lasting yes: the request's own place (`limits.where: "site"`). Without one, Always is not offered. */
export const placeOf = (r: Pick<ApprovalRequest, "detail">): string | undefined => {
  const w = isRecord(r.detail) ? r.detail.where : undefined;
  return typeof w === "string" && w && w !== "*" ? w : undefined;
};

/**
 * Whether a request's place (`detail.where`) is a site, the way the host reads it (TRUST-HOST.md "Decide"): `detail.whereKind`
 * when present, otherwise a bare name with no slash that does not start like a path.
 */
export function placeIsSite(r: Pick<ApprovalRequest, "detail">): boolean {
  const d = isRecord(r.detail) ? r.detail : {};
  const k = str(d.whereKind);
  if (k) return k === "site";
  const w = str(d.where) ?? "";
  return !!w && !/^[/~.]/.test(w) && !/[/\\]/.test(w);
}

// Two-label names that are a registry's, not anyone's own domain ("co.uk", "com.au"): never offered as a parent.
const REGISTRY_SECOND = new Set(["co", "com", "net", "org", "gov", "edu", "ac", "or", "ne", "go", "gob", "nic", "ltd", "plc", "sch", "mil"]);
const PARENTS_MAX = 3;

/**
 * The places an Always line may be bound to, from the request's own place (spec 5.9, Where chip): the exact place first, then
 * the parents the host accepts as `whereValue` (TRUST-HOST.md "Decide"). For a site: each parent domain that still has a dot of
 * its own (never a bare top-level name, nor a registry's two-label name like "co.uk"), lower-cased. For a path: each ancestor
 * folder, but never the root, `~` or a folder right under the root. No `*`, no `..`, at most three parents.
 */
export function placeChoices(place: string, isSite: boolean): string[] {
  const p = place.trim();
  if (!p || p === "*" || /[*?]/.test(p)) return p && p !== "*" ? [p] : [];
  const out = [p];
  if (isSite) {
    const host = p.toLowerCase().replace(/\.$/, "");
    if (/^\d+(\.\d+){3}$/.test(host) || host.includes(":")) return out;
    const labels = host.split(".");
    for (let i = 1; i < labels.length - 1 && out.length <= PARENTS_MAX; i++) {
      const rest = labels.slice(i);
      if (rest.length === 2 && rest[1].length === 2 && REGISTRY_SECOND.has(rest[0])) break;
      out.push(rest.join("."));
    }
    return out;
  }
  if (p.split(/[/\\]/).includes("..") || p.includes("\\")) return out;
  let cur = p.replace(/\/+$/, "");
  while (out.length <= PARENTS_MAX) {
    const cut = cur.lastIndexOf("/");
    if (cut <= 0) break;
    const parent = cur.slice(0, cut);
    // Never the whole disk or the whole home folder, or a folder right under the root ("/Users").
    if (parent === "~" || parent === "." || (parent.startsWith("/") && !parent.slice(1).includes("/"))) break;
    out.push(parent);
    cur = parent;
  }
  return out;
}

/**
 * The limits sent with an Always yes from the scope sheet (spec 5.9), within what the host accepts (TRUST-HOST.md "Decide":
 * `{ expiresInMs?, where?: "site" | "any", whereValue? }`): `expiresInMs`, clamped to the offer's longest, and either
 * `where: "site"` to bind the rule to the request's own place, or `whereValue` for a parent place the person chose on the Where
 * chip (which the host checks is a parent). It never sends `where: "any"`. The host clamps again.
 */
export function alwaysLimits(o: Offer, expiresInMs: number, bindToPlace: boolean, parent?: string): Record<string, unknown> {
  const ms = Math.min(expiresInMs, o.maxExpiryMs ?? expiresInMs);
  if (parent) return { expiresInMs: ms, whereValue: parent };
  return { expiresInMs: ms, ...(bindToPlace ? { where: "site" } : {}) };
}

// ---------------------------------------------------------------- a refused decision (TRUST-HOST.md "Decide", Part 2)

/** The reasons the host gives when it refuses a decision on a request (`invalid_input`, `detail.reason`). */
export type DecideRefusalReason =
  | "blocked" | "stained" | "private" | "lasting_needs_ledger" | "task_yes_not_offered" | "task_yes_needs_place" | "no_place_to_bind" | "where_not_a_parent"
  | "once_only_here" | "needs_full_card";

/** A refused decision: what to say on the card, and the offers still left (Don't allow always among them). */
export interface DecideRefusal { reason: DecideRefusalReason; text: string; keep: readonly OfferId[] }

const ALL_OFFERS: readonly OfferId[] = ["deny", "once", "task", "always"];
const DECIDE_REFUSALS: Record<DecideRefusalReason, Omit<DecideRefusal, "reason">> = {
  // A blocked card (pay with no stated amount) has only Don't allow.
  blocked: { text: "Mini won't let anything spend without a stated amount. This can only be declined.", keep: ["deny"] },
  // A stained request acts like `injection`: only Allow once and Don't allow.
  stained: { text: "This has text from other sites, so it can only be allowed once.", keep: ["deny", "once"] },
  private: { text: "This shows others something private, so it can only be allowed once.", keep: ["deny", "once"] },
  lasting_needs_ledger: { text: "A lasting permission for this is added in Settings › Agent. You can allow it once here.", keep: ["deny", "once", "task"] },
  task_yes_not_offered: { text: "This can only be allowed once.", keep: ["deny", "once"] },
  task_yes_needs_place: { text: "Mini can't name the one place this reaches, so it can only be allowed once.", keep: ["deny", "once", "always"] },
  no_place_to_bind: { text: "Mini can't name the one place this reaches, so it can only be allowed once.", keep: ["deny", "once", "always"] },
  where_not_a_parent: { text: "The place must be where this goes, or a folder or site that holds it. Pick another place.", keep: ALL_OFFERS },
  // A surface outside the main window (menu bar, island, phone, Dashboard) asked for a task or lasting yes (spec 5.11, safety
  // rule 7). The host's own words (dispatch.rs `check_surface`).
  once_only_here: { text: "From here this can be allowed once or not at all. A longer yes is made in Mini's main window.", keep: ["deny", "once"] },
  // The Dashboard shows a title only, so it may not allow at medium or high risk.
  needs_full_card: { text: "Open this in Mini to see what it does before you allow it.", keep: ["deny"] },
};

/**
 * A decision the host refused, in plain words, with the offers it leaves (TRUST-HOST.md "Decide" and Part 2). `undefined` for
 * any other error, which is shown as usual. The same pattern as the ledger's `restoreRefusal` and `lineRefusal`.
 */
export function decideRefusal(e: unknown): DecideRefusal | undefined {
  const d = (e as { detail?: unknown } | null)?.detail;
  const reason = isRecord(d) ? d.reason : undefined;
  if (typeof reason !== "string" || !Object.hasOwn(DECIDE_REFUSALS, reason)) return undefined;
  return { reason: reason as DecideRefusalReason, ...DECIDE_REFUSALS[reason as DecideRefusalReason] };
}

/** The card after a refusal: only the offers the refusal leaves, Don't allow first, Allow once primary if the primary went. */
export function narrowForRefusal(card: ApprovalCard, r: DecideRefusal | undefined): ApprovalCard {
  if (!r) return card;
  const offers = card.offers.filter((o) => r.keep.includes(o.id));
  if (!offers.some((o) => o.id === "deny")) offers.unshift(offersFor(card.kind, card.risk, { blocked: true })[0]);
  return { ...card, offers: r.keep.length === 1 ? offers.map((o) => ({ ...o, primary: false })) : withPrimary(offers) };
}

// ---------------------------------------------------------------- the ledger (spec 6)

export type TrustSource = "you" | "task" | "harness" | "guest" | "org" | "app" | "vouch";
export type TrustStatus = "active" | "expiring" | "expired" | "revoked" | "ended" | "overridden";

/**
 * A ledger line as the shell shows it: the host's line (`GET /api/v1/trust`, the wire type in @mini/types) plus its sentence,
 * the org's name and a status worked out against the clock. Lines built from rules on an older host leave out what only the
 * read model knows (scope, risk, uses).
 */
export interface TrustLine extends Omit<HostTrustLine, "source" | "who" | "status" | "locked" | "scope" | "risk"> {
  source: TrustSource;
  who: HostTrustLine["who"];
  sentence: string;
  locked?: { orgId: string; orgName: string };
  status: TrustStatus;
  scope?: HostTrustLine["scope"];
  risk?: Risk;
  /** The line came from the host's read model, so strike and restore go through `/api/v1/trust/{id}`. */
  fromHost?: boolean;
}

const VERB: Record<ActionKind, string> = {
  send: "send messages", pay: "pay", delete: "delete", edit: "edit", run: "run commands", site: "use sites", share: "share data",
  install: "install apps", guest: "work", credential: "fill saved logins", connect: "connect", update: "update apps", other: "use",
};
const WHO_NAME: Record<Rule["actorKind"], string> = { agent: "the agent", external: "external agents", user: "you", any: "anyone" };

/** The object of a rule's action, in words: `notes.*` → "anything in Notes", `mail.send.v1` → "mail.send". */
function objectOf(action: string): string {
  const a = action.replace(/\.v\d+$/, "");
  if (a === "*") return "anything";
  if (a.endsWith(".*")) { const app = a.slice(0, -2); return `anything in ${app.charAt(0).toUpperCase()}${app.slice(1)}`; }
  return a;
}

/** One sentence for a line, the same words on the scope sheet and in the ledger (spec 6.2 `sentenceFor`). */
export function sentenceFor(l: { decision: TrustLine["decision"]; who: string; kind: ActionKind; action: string; whereLabel: string }): string {
  const lead = l.decision === "allow" ? "Let" : l.decision === "ask" ? "Ask before" : "Never let";
  // A guest's connection, and a guest's pane scope (TRUST-HOST.md Part 5): "Let Claude Code edit in Notes".
  if (l.kind === "connect" && l.action === "connect" && l.decision === "allow") return `Let ${l.who} connect as a guest`;
  // `notes.*`, or one made app or connected tool: `local.crm.*`, `mcp.github.*`.
  const pane = /^(?:(?:local|mcp)\.)?([a-z0-9_-]+)\.\*$/i.exec(l.action);
  if (l.kind === "guest" && pane && l.decision === "allow") return `Let ${l.who} edit in ${pane[1].charAt(0).toUpperCase()}${pane[1].slice(1)}`;
  // One own-network address, or a saved key to one server (net_ask.rs): the place is what the yes is about.
  const at = l.whereLabel === "Anywhere" ? "" : l.whereLabel;
  const can = l.decision === "ask" ? "can " : "";
  if (l.action === "cap:vault.send") {
    const named = /^(\S+) \((“.+”)\)$/u.exec(at);
    return `${lead} ${l.who} ${can}send ${named ? `your saved ${named[2]} to ${named[1]}` : `a saved key or password${at && ` to ${at}`}`}`;
  }
  if (l.action === "cap:web.data.source") {
    const named = /^(\S+) \((“.+”)\)$/u.exec(at);
    return `${lead} ${l.who} ${can}read ${named ? `${named[2]} from ${named[1]}` : `data from websites${at && ` such as ${at}`}`}`;
  }
  if (l.action === "cap:web.api.read") return `${lead} ${l.who} ${can}read from ${at.split(" ")[0] || "websites"} as you`;
  if (l.action === "cap:web.api.change") {
    const named = /^(\S+) \((“.+”)\)$/u.exec(at);
    return `${lead} ${l.who} ${can}${named ? `do ${named[2]} on ${named[1]}` : `change something on ${at || "websites"}`} as you`;
  }
  if (l.action === "cap:shared.data.set") {
    const named = /^(.+) \((“.+”)\)$/u.exec(at);
    return `${lead} ${l.who} ${can}read ${named ? `${named[2]} from ${named[1]}` : "data other apps share"}`;
  }
  if (l.action === "cap:apps.records.change") {
    const named = /^(.+) \((“.+”)\)$/u.exec(at);
    return `${lead} ${l.who} ${can}change ${named ? `${named[2]} in ${named[1]}` : "what another app keeps"}`;
  }
  if (l.action === "cap:net.fetch.local") return `${lead} ${l.who} ${can}reach ${at || "addresses"} on your own network`;
  const obj = objectOf(l.action);
  const verb = l.kind === "other" || obj.startsWith("anything") ? (obj.startsWith("anything") ? `do ${obj}` : `use ${obj}`) : `${VERB[l.kind]} (${obj})`;
  // "Anywhere" is said by the place chip beside the sentence; the sentence names a place only when there is one.
  const where = l.whereLabel === "Anywhere" ? "" : ` in ${l.whereLabel}`;
  if (l.decision === "ask") return `${lead} ${l.who} can ${verb}${where}`;
  return `${lead} ${l.who} ${verb}${where}`;
}

const DAYS_3 = 3 * DAY;
export function statusOf(expiresAt: number | null, now: number, revokedAt?: number): TrustStatus {
  if (revokedAt) return "revoked";
  if (expiresAt === null) return "active";
  if (expiresAt <= now) return "expired";
  if (expiresAt - now <= DAYS_3) return "expiring";
  return "active";
}

/** Who a line is for, in the sentence's words: the kinds Mini names itself, or the guest's or app's own name. */
function whoName(who: HostTrustLine["who"]): string {
  if (who.kind === "agent" || who.kind === "user" || who.kind === "any") return WHO_NAME[who.kind];
  if (who.kind === "external") return who.name || WHO_NAME.external;
  if (who.kind === "harness") return who.name || "the agent";
  return who.name || "an app";
}

/** What the person did on a vouch record's send: "Vouched", "Washed" (a wash only, no vouch count) or "Vouched and washed". */
export function vouchVerb(v: NonNullable<HostTrustLine["vouch"]>): string {
  const vouched = typeof v.count === "number";
  if (v.washed && vouched) return "Vouched and washed";
  return v.washed ? "Washed" : "Vouched";
}

/**
 * A vouch record's sentence (Labs Stain, moonshots.html#stain): "Vouched by you from harbourferries.example: the agent's send to
 * claims.example", "Washed by you from …" for a wash, or "Vouched and washed by you from …" for both. A record of one send,
 * not a yes, so it never starts with "Let".
 */
export function vouchSentence(v: NonNullable<HostTrustLine["vouch"]>, who: string, whereLabel: string): string {
  const to = v.to ?? (whereLabel === "Anywhere" ? "another site" : whereLabel);
  return `${vouchVerb(v)} by you from ${v.from.join(", ")}: ${who}'s send to ${to}`;
}

/**
 * A vouch record's counts in words, for its details: "You vouched for 1 of its 2 marked values" and "You washed 2 of its 2
 * marked values", each only when the record has it.
 */
export function vouchCountRows(v: NonNullable<HostTrustLine["vouch"]>): [string, string][] {
  const rows: [string, string][] = [];
  if (typeof v.count === "number" && typeof v.of === "number") rows.push(["Vouched for", `You vouched for ${v.count} of its ${v.of} marked values`]);
  if (v.washed) rows.push(["Washed", `You washed ${v.washed.count} of its ${v.washed.of} marked values`]);
  return rows;
}

/** A ledger line from the host's read model (TRUST-HOST.md). The status is worked out again against `now`. */
export function lineFromHost(h: HostTrustLine, now: number, orgNameOf?: (id: string) => string | undefined): TrustLine {
  const kind = isActionKind(h.kind) ? h.kind : "other";
  const who = whoName(h.who);
  const expiresAt = typeof h.expiresAt === "number" ? h.expiresAt : null;
  const revokedAt = h.status === "revoked" ? h.revokedAt ?? h.givenAt : undefined;
  const whereLabel = h.whereLabel || (!h.where || h.where === "*" ? "Anywhere" : h.where);
  const { locked, scope, risk, ...rest } = h;
  return {
    ...rest, kind, whereLabel, expiresAt,
    who: { ...h.who, name: who },
    sentence: h.source === "vouch" && h.vouch ? vouchSentence(h.vouch, who, whereLabel) : sentenceFor({ decision: h.decision, who, kind, action: h.action, whereLabel }),
    ...(locked ? { locked: { orgId: locked.orgId, orgName: orgNameOf?.(locked.orgId) ?? "your organisation" } } : {}),
    ...(scope ? { scope } : {}), ...(risk ? { risk } : {}),
    status: statusOf(expiresAt, now, revokedAt),
    ...(revokedAt ? { revokedAt } : {}),
    fromHost: true,
  };
}

/** A ledger line from a rule the host already keeps. `expiries` is the kv `core:rule-expiry` map when the shell has it. */
export function lineFromRule(rule: Rule, now: number, opts: { orgNameOf?: (id: string) => string | undefined; expiresAt?: number | null; revokedAt?: number } = {}): TrustLine {
  const org = rule.source !== "local";
  const orgId = rule.source.replace(/^org:/, "");
  const kind = kindOf({ kind: "action", action: rule.actionPattern.replace(/\*/g, ""), detail: {} } as Parameters<typeof kindOf>[0]);
  const whereLabel = !rule.where || rule.where === "*" ? "Anywhere" : rule.where;
  const who = WHO_NAME[rule.actorKind] ?? "the agent";
  const expiresAt = opts.expiresAt === undefined ? rule.expiresAt ?? null : opts.expiresAt;
  return {
    id: `rule:${rule.id}`, ref: { store: "rule", id: rule.id },
    source: org ? "org" : rule.actorKind === "external" ? "guest" : "you",
    decision: rule.decision, who: { kind: rule.actorKind, name: who }, kind, action: rule.actionPattern,
    sentence: sentenceFor({ decision: rule.decision, who, kind, action: rule.actionPattern, whereLabel }),
    where: rule.where || "*", whereLabel, givenAt: rule.createdAt, expiresAt,
    revocable: org ? "admin-only" : "now",
    ...(org ? { locked: { orgId, orgName: opts.orgNameOf?.(orgId) ?? "your organisation" } } : {}),
    status: statusOf(expiresAt, now, opts.revokedAt),
    ...(opts.revokedAt ? { revokedAt: opts.revokedAt } : {}),
  };
}
