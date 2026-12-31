// Requests (A3) logic: kinds, chains, readable detail, decisions, grouping (pure, unit tested).
import type { Actor, ApprovalRequest, Decision, QuestionAnswer, QuestionDetail, RequestKind, Risk } from "@mini/types";
import { actorIcon, actorLabel, actorSub, type AppNames } from "../common/actors";
import { dayHeading } from "../common/format";
import { numbersMasked, turnsShown } from "../../state/stainNumber";
import { cardFor, hostCard, isNetAsk, offerLabel, placeOf, saysCost } from "../../state/trustModel";
import { capabilityInfo } from "../common/capabilities";

export type PillKind = "ok" | "agent" | "warn" | "danger" | "progress" | "neutral";

export const KIND_META: Record<RequestKind, { label: string; icon: string; pill: PillKind }> = {
  action: { label: "Action", icon: "zap", pill: "neutral" },
  capability: { label: "Permission", icon: "shield", pill: "progress" },
  credential: { label: "Credential", icon: "key", pill: "warn" },
  agent_connect: { label: "New agent", icon: "link", pill: "progress" },
  install: { label: "Install", icon: "download", pill: "neutral" },
  update: { label: "Update", icon: "refresh", pill: "neutral" },
  question: { label: "Question", icon: "hand", pill: "agent" },
};

export const RISK_META: Record<Risk, { label: string; pill: PillKind }> = {
  low: { label: "Low", pill: "ok" },
  medium: { label: "Medium", pill: "warn" },
  high: { label: "High", pill: "danger" },
};

/** `ends`: a lasting yes that has an end, as every one but a network address or a saved key has. */
export function decisionLabel(d: Decision | undefined, status: ApprovalRequest["status"], ends = true): string {
  if (status === "expired") return "Expired";
  switch (d) {
    case "allow_once": return "Allowed once";
    case "allow_task": return "Allowed for the task";
    case "allow_task_site": return "Allowed on that site for the task";
    case "answer": return "Answered";
    case "allow_always": return ends ? "Allowed for a while" : "Always allowed";
    case "deny": return "Not allowed";
    default: return status === "allowed" ? "Allowed" : status === "denied" ? "Not allowed" : "Waiting";
  }
}

export function statusPill(r: ApprovalRequest): { kind: PillKind; text: string } {
  if (r.status === "pending") return { kind: "warn", text: "Waiting" };
  if (r.status === "expired") return { kind: "neutral", text: "Expired" };
  // A new agent is connected or not, and an install is allowed: neither is done "once".
  const yes = r.status === "allowed";
  const said = r.decision === "allow_once" || r.decision === "deny";
  if (said && r.kind === "agent_connect") return { kind: yes ? "ok" : "danger", text: yes ? "Connected" : "Not connected" };
  if (r.decision === "allow_once" && (r.kind === "install" || r.kind === "update")) return { kind: "ok", text: "Allowed" };
  return { kind: yes ? "ok" : "danger", text: decisionLabel(r.decision, r.status, !isNetAsk(r)) };
}

/** Who answered, for the person: "You", an admin's address as it is, and never the host's own word for the person. */
export function decidedByText(r: Pick<ApprovalRequest, "decidedBy" | "status">): string {
  const by = r.decidedBy?.trim();
  if (!by) return r.status === "expired" ? "No one. It expired." : "Unknown";
  if (by === "user") return "You";
  if (by === "system" || by === "host") return "Mini";
  if (by.startsWith("org")) return "Your organisation's admins";
  return by;
}

// ---------------------------------------------------------------- decisions

export interface DecisionButton { decision: Decision; label: string; primary?: boolean }

/** Deny is never primary; the safest useful option is (A3 note 7). It reads "Don't allow", as on the approval card (LIB-04). */
export const DONT_ALLOW = "Don't allow";
export function decisionsFor(kind: RequestKind, r?: ApprovalRequest): DecisionButton[] {
  // One own-network address or one saved key, or a call that is asked every time: the buttons of the host's card, in its words.
  if (r && (isNetAsk(r) || hostCard(r)?.facts) && hostCard(r)) return cardFor(r).offers.map((o) => ({ decision: o.decision, label: offerLabel(cardFor(r).kind, o), ...(o.primary ? { primary: true } : {}) }));
  // A request with the host's card has that card's choices, as in the review dialog: a yes for the task names the one place it
  // covers, and one for a while is there only for a place it can be bound to. (Desktop requests narrow their own below.)
  const card = r && r.capability !== "host.desktop" && !r.action?.startsWith("cap:host.desktop.") && hostCard(r) ? cardFor(r) : undefined;
  if (card && r && (kind === "action" || kind === "capability" || kind === "credential")) {
    return card.offers.filter((o) => o.id !== "always" || !!(placeOf(r) ?? card.guest?.pane))
      .map((o) => ({ decision: o.decision, label: o.id === "always" ? "Allow for a while" : offerLabel(card.kind, o), ...(o.primary ? { primary: true } : {}) }));
  }
  switch (kind) {
    case "question":
      return []; // answered with the question form, or cancelled with its own button
    case "credential":
      return [{ decision: "deny", label: DONT_ALLOW }, { decision: "allow_once", label: "Allow once", primary: true }, { decision: "allow_task", label: "Allow for this task" }, { decision: "allow_always", label: "Allow for a while here" }];
    case "agent_connect":
      return [{ decision: "deny", label: "Don't connect" }, { decision: "allow_once", label: "Connect", primary: true }];
    case "install":
    case "update":
      return [{ decision: "deny", label: DONT_ALLOW }, { decision: "allow_once", label: "Allow", primary: true }];
    default: {
      const host = r ? taskSite(r) : undefined;
      const buttons: DecisionButton[] = [
        { decision: "deny", label: DONT_ALLOW }, { decision: "allow_once", label: "Allow once", primary: true },
        ...(host ? [{ decision: "allow_task_site" as Decision, label: `Allow ${host} for this task` }] : []),
        { decision: "allow_task", label: "Allow for this task" }, { decision: "allow_always", label: "Allow for a while" },
      ];
      if (kind !== "capability" || !r) return buttons;
      const desktopAction = r.action?.startsWith("cap:host.desktop.");
      if (r.capability !== "host.desktop" && !desktopAction) return buttons;
      // More ways must not add choices the desktop review card does not offer. Without
      // the matching capability, action and card, don't guess what the person can allow.
      if (r.capability !== "host.desktop" || !desktopAction || !hostCard(r)) return buttons.filter((b) => b.decision === "deny");
      const { offers } = cardFor(r);
      return buttons.filter((b) => (b.decision !== "allow_task" || r.task) && offers.some((o) => o.decision === b.decision));
    }
  }
}

/** The host an action request's "where" names, when it is a site and the request belongs to a task (H6b `allow_task_site`). */
export function taskSite(r: ApprovalRequest): string | undefined {
  if (r.kind !== "action" || !r.task) return undefined;
  const d = (r.detail ?? {}) as Record<string, unknown>;
  return d.whereKind === "site" && typeof d.where === "string" && d.where ? d.where : undefined;
}

// ---------------------------------------------------------------- questions (kind "question")

export const QUESTION_TEXT_MAX = 2000;
export const PASSWORD_NOTE = "Never type passwords here.";

export interface QuestionView { prompt: string; choices: { id: string; label: string }[]; allowText: boolean; waitFor?: { kind: string; label: string; appId?: string; tabId?: string } }

const WAIT_LABEL: Record<string, string> = { "sign-in": "Sign in", mfa: "Finish the verification", captcha: "Solve the check", other: "Finish what the page needs" };

/** A question request's `detail`, tolerant of missing fields. `undefined` for other kinds. */
export function questionOf(r: ApprovalRequest): QuestionView | undefined {
  if (r.kind !== "question") return undefined;
  const d = (r.detail ?? {}) as Partial<QuestionDetail>;
  const choices = Array.isArray(d.choices) ? d.choices.filter((c) => c && typeof c.id === "string").map((c) => ({ id: c.id, label: String(c.label ?? c.id) })) : [];
  const w = d.waitFor && typeof d.waitFor === "object" ? d.waitFor : undefined;
  return {
    prompt: String(d.prompt ?? r.summary), choices, allowText: !!d.allowText,
    ...(w ? { waitFor: { kind: String(w.kind), label: WAIT_LABEL[String(w.kind)] ?? WAIT_LABEL.other, appId: w.appId, tabId: w.tabId } } : {}),
  };
}

/**
 * The question as the answer forms show it (round two hundred and fifty-seven): the prompt and each choice's label, which are the
 * asker's words, with every card and routing number the shared rule finds masked ("My card •••• 1111"). Ids, `allowText` and
 * `waitFor` are kept, so a pick still answers by the choice's id; what is sent is built from the question as written (`buildAnswer`).
 */
export function questionShown(q: QuestionView): QuestionView {
  return { ...q, prompt: turnsShown(numbersMasked(q.prompt)), choices: q.choices.map((c) => ({ id: c.id, label: turnsShown(numbersMasked(c.label)) })) };
}

/** What the person typed/picked -> the `answer` body, or the plain-words reason it cannot be sent yet. */
export function buildAnswer(q: QuestionView, pick: { choiceId?: string; text?: string }): { answer?: QuestionAnswer; problem?: string } {
  const text = (pick.text ?? "").trim();
  if (q.waitFor && !q.choices.length && !q.allowText) return { answer: { done: true } };
  if (pick.choiceId) {
    if (!q.choices.some((c) => c.id === pick.choiceId)) return { problem: "Pick one of the choices." };
    return { answer: { choiceId: pick.choiceId, ...(q.allowText && text ? { text } : {}) } };
  }
  if (text) {
    if (!q.allowText) return { problem: "Pick one of the choices." };
    if (text.length > QUESTION_TEXT_MAX) return { problem: `Keep the answer under ${QUESTION_TEXT_MAX} characters.` };
    return { answer: { text } };
  }
  return { problem: q.choices.length ? (q.allowText ? "Pick a choice or write an answer." : "Pick a choice.") : "Write an answer." };
}

/** Looks like the person is about to type a secret into a free-text answer (a warning, not a block: the note says never to). */
export const looksSecret = (text: string) => /\b(pass(word|code)?|pin|otp|2fa|secret|token)\b\s*[:=]/i.test(text);

/**
 * Text for the decided view: what was answered. Only shown, never sent. The choice's label is the asker's words and is shown masked
 * as the form showed it (`questionShown`); the answer text is the person's own words and stays as written.
 */
export function answerText(r: ApprovalRequest): string | undefined {
  const q = questionOf(r);
  const a = ((r.detail ?? {}) as Partial<QuestionDetail>).answer;
  if (!q || !a) return undefined;
  if (a.done) return "Done";
  const label = a.choiceId ? questionShown(q).choices.find((c) => c.id === a.choiceId)?.label ?? numbersMasked(a.choiceId) : undefined;
  return [label, a.text].filter(Boolean).join(": ") || undefined;
}

export interface LimitChoice { for: "default" | "15m" | "1h" | "day"; where: "default" | "site" | "any" }

/** `limits` sent with a decision. Unset choices are omitted so the host applies its defaults. */
export function buildLimits(c: LimitChoice): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  if (c.for !== "default") out.expiresInMs = c.for === "15m" ? 15 * 60_000 : c.for === "1h" ? 3_600_000 : 86_400_000;
  if (c.where !== "default") out.where = c.where;
  return Object.keys(out).length ? out : undefined;
}

/**
 * The limits sent with a decision. A yes for a while covers the place the request names (`where: "site"`), as from the approval
 * card, unless the person chose any site: without one the host would let it hold everywhere. One saved key, one address and an
 * agent let into a pane name all they cover already.
 */
export function limitsFor(r: ApprovalRequest, decision: Decision, c: LimitChoice): Record<string, unknown> | undefined {
  if (decision === "deny") return undefined;
  const bind = decision === "allow_always" && c.where === "default" && !!placeOf(r) && !isNetAsk(r) && !cardFor(r).guest;
  return buildLimits(bind ? { ...c, where: "site" } : c);
}

/** The limits a decision carried, in words for the person (never raw JSON): "15 minutes · only shop.example". */
export function limitsText(l: unknown): string {
  if (!l || typeof l !== "object") return "";
  const parts: string[] = [];
  for (const [k, v] of Object.entries(l as Record<string, unknown>)) {
    if (k === "expiresInMs" && typeof v === "number") parts.push(v === 15 * 60_000 ? "15 minutes" : v === 3_600_000 ? "1 hour" : v === 86_400_000 ? "24 hours" : `${Math.max(1, Math.round(v / 60_000))} minutes`);
    else if (k === "expiresAt" && typeof v === "number") parts.push(`until ${new Date(v).toLocaleString()}`);
    else if (k === "where" && v === "site") parts.push("only this site");
    else if (k === "where" && v === "any") parts.push("any site");
    else if ((k === "where" || k === "whereValue") && typeof v === "string") parts.push(`only ${v}`);
    else if (v !== undefined && v !== null && v !== "") parts.push(`${k.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`);
  }
  return parts.join(" · ");
}

/** Whether the request names a site or host the person can narrow the grant to. */
export function siteOf(r: ApprovalRequest): string | undefined {
  const d = (r.detail ?? {}) as Record<string, any>;
  const v = d.site ?? d.host ?? d.domain ?? d.item?.site ?? d.input?.url ?? d.args?.url;
  if (typeof v !== "string" || !v) return undefined;
  try { return new URL(v.includes("://") ? v : `https://${v}`).hostname; } catch { return v; }
}

// ---------------------------------------------------------------- chain

export interface ChainNode { icon: string; label: string; sub?: string; /** The exact id behind a plain name, for the tooltip. */ exact?: string }

/** who -> agent -> resource, so delegation is visible (A3 note 4). */
export function chain(r: ApprovalRequest, apps: AppNames, appNameOf?: (id: string) => string | undefined, titleOf?: (r: ApprovalRequest) => string | undefined): ChainNode[] {
  const nodes: ChainNode[] = [{ icon: "user", label: "You", sub: actorSub({ kind: "user" } as Actor) }];
  const a: Actor = r.actor;
  if (a.kind !== "user") nodes.push({ icon: actorIcon(a), label: actorLabel(a, apps), sub: actorSub(a) });
  const d = (r.detail ?? {}) as Record<string, any>;
  if (r.kind === "credential") {
    // Round two hundred and thirty-three: the vault item's name is shown with a card or routing number in it masked
    // (`numbersMasked`: "Vault · Visa •••• 4242"); the request and the item it fills are unchanged.
    const t = d.item?.title ?? d.item?.site ?? d.title;
    nodes.push({ icon: "key", label: `Vault${t ? ` · ${numbersMasked(String(t))}` : ""}` });
  } else if (r.kind === "agent_connect") {
    nodes.push({ icon: "agent", label: "Mini", sub: "Your apps and data" });
  } else if (r.kind === "install" || r.kind === "update") {
    nodes.push({ icon: "box", label: String(d.app?.name ?? r.appId ?? "App"), sub: d.app?.version ? `Version ${d.app.version}` : undefined });
  } else if (r.capability) {
    const title = titleOf?.(r);
    nodes.push({ icon: "shield", label: title ?? r.capability, ...(title ? { exact: r.capability } : {}), sub: r.appId ? (apps[r.appId] ?? r.appId) : undefined });
  } else if (r.action) {
    const title = titleOf?.(r);
    nodes.push({ icon: "zap", label: title ?? r.action, ...(title ? { exact: r.action } : {}), sub: r.appId ? (apps[r.appId] ?? appNameOf?.(r.appId) ?? r.appId) : undefined });
  }
  return nodes;
}

// ---------------------------------------------------------------- readable detail

const plainObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

export interface DetailView {
  text?: string;
  rows: [string, string][];
  checks: { ok: boolean | "warn"; text: string }[];
  /** Ids and other exact values nobody decides on: kept behind "Technical details". Left out when there are none. */
  tech?: [string, string][];
}

/** An id Mini made ("ag_01a2…", "acct_…/ws_…"): true, but not something a person can read. */
const MADE_ID = /^(?:[a-z]{2,6}_[0-9a-f]{16,}\/?)+$/i;
/** The host's approval card inside a request, as the rows a person decides on; its wire form is never shown. */
function cardRows(card: unknown): [string, string][] {
  if (!plainObject(card)) return [];
  const said = (k: string): string => { const c = card[k]; return plainObject(c) && typeof c.text === "string" ? c.text.trim() : ""; };
  return ([["Where", said("where")], ["Undo", said("undo")], ["Cost", saysCost(card) ? said("cost") : ""]] as [string, string][]).filter(([, v]) => v);
}

const TITLE: Record<string, string> = { taskTitle: "Task", actionTitle: "Action", appName: "App", input: "Input", args: "Arguments", constraints: "Limits asked for", item: "Item", sideEffect: "Effect", site: "Site", host: "Site", domain: "Site", field: "Field", fields: "Fields", name: "Name", kind: "Kind", reason: "Why", path: "Path", url: "Address", command: "Command", capabilities: "Capabilities", newCapabilities: "New permissions", usedBy: "Used by", loggedTo: "Logged to" };
const TEXT_KEYS = ["explanation", "description", "message", "text", "why"];
const SECRET = /pass(word)?|secret|token|api[-_]?key|otp|totp/i;
const SKIP = new Set(["checks", ...TEXT_KEYS]);

const EFFECT: Record<string, string> = { none: "Reads or computes", local: "Changes data in Mini", external: "Sends data out of Mini", destructive: "Deletes or overwrites" };
const label = (k: string) => TITLE[k] ?? k.replace(/([A-Z])/g, " $1").replace(/[_-]/g, " ").replace(/^./, (c) => c.toUpperCase()).replace(/(?<=\S) [A-Z](?=[a-z]|$)/g, (c) => c.toLowerCase());

export function scalar(v: unknown, depth = 0): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return v.map((x) => scalar(x, depth + 1)).join(", ");
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (depth > 1) return JSON.stringify(v);
    return Object.entries(o).filter(([k]) => !SECRET.test(k)).map(([k, x]) => `${k}: ${scalar(x, depth + 1)}`).join(" · ");
  }
  return String(v);
}

/** Rows Mini keeps for its own books (ids, the card it draws the request from): true, but no help in deciding. */
const TECHNICAL = new Set(["card", "context", "bind", "invocation", "whereKind", "kinFrom", "runId", "via"]);
const TECHNICAL_LABELS = new Set([...TECHNICAL].flatMap((k) => [label(k), `${label("input")} · ${label(k)}`]));

/**
 * The words that make a call's field one a person decides by, whatever Mini's card already says: who it goes to, how much, which
 * file, folder, page or command, what would be sent or written, who could see it, and what makes it reach further. A field with one
 * of them in its name (`recipientEmail`, `target_path`, `isPublic`) is always in sight.
 */
const DECIDES = new Set((
  "to cc bcc from recipient recipients email emails address addresses phone phones number numbers iban account accounts payee amount amounts total price currency cost cents quantity count " +
  "path paths file files folder folders dir directory cwd destination dest target source command cmd args script code sql url urls uri link links href host hosts server site domain origin port query search branch remote repo repository " +
  "name title subject body text message content contents note notes caption comment description markdown html prompt question answer value " +
  "visibility public private access role roles permission permissions share shared people person user users member members guest guests attendees channel workspace project " +
  "force recursive permanent permanently overwrite replace delete all when at date time start end due until schedule items attachment attachments"
).split(" "));
const decides = (field: string): boolean => field.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).some((w) => DECIDES.has(w));
/** A value written for a program: an object, a list of them, or text that is JSON. */
const forPrograms = (v: unknown): boolean => {
  if (Array.isArray(v)) return v.some((x) => x !== null && typeof x === "object");
  if (v !== null && typeof v === "object") return true;
  return typeof v === "string" && /^\s*[[{][\s\S]*[\]}]\s*$/.test(v);
};

/**
 * The labels of the raw call fields that wait under Technical details, for a request whose card says in Mini's own plain words what
 * will happen. Without such a card (none, or one Mini could not fill in, or one in the agent's words) nothing is put away: the
 * fields are then all the person has. A field they decide by stays, except a body that is JSON, which nobody reads.
 */
function putAway(detail: unknown): Set<string> {
  const out = new Set<string>();
  const card = plainObject(detail) ? detail.card : undefined;
  if (!plainObject(detail) || !plainObject(card)) return out;
  const what = card.what;
  if (!plainObject(what) || typeof what.text !== "string" || !what.text.trim() || what.unknown || what.source === "agent") return out;
  for (const k of ["input", "args"]) {
    const call = detail[k];
    if (!plainObject(call)) continue;
    for (const [field, v] of Object.entries(call)) {
      if (!decides(field) || (/^(?:body|content|contents|value|text)$/i.test(field) && forPrograms(v))) out.add(`${label(k)} · ${label(field)}`);
    }
  }
  return out;
}

/** The rows a person decides by, and the ones that wait under Technical details. Nothing is left out. `detail`: the request's own, so its card can stand for its raw call. */
export function splitDetailRows(rows: DetailView["rows"], detail?: unknown): { plain: DetailView["rows"]; technical: DetailView["rows"] } {
  const away = putAway(detail);
  const technical = ([k]: [string, string]) => TECHNICAL_LABELS.has(k) || away.has(k);
  return { plain: rows.filter((r) => !technical(r)), technical: rows.filter(technical) };
}

/** A call field's label in front of a person: "Input · To" is "To", unless another row already has that name. */
export const plainRowLabel = (k: string, rows: DetailView["rows"]): string => {
  const bare = /^(?:Input|Arguments) · (.+)$/.exec(k)?.[1];
  return bare && !rows.some(([x]) => x === bare) ? bare : k;
};

/** Render a request's free-form `detail` as a sentence, key/value rows and checks. Secret-looking fields are never shown. */
export function detailView(detail: unknown): DetailView {
  const out: DetailView = { rows: [], checks: [] };
  if (detail === null || detail === undefined) return out;
  if (typeof detail === "string") return { rows: [], checks: [], text: detail };
  if (typeof detail !== "object") return { rows: [["Detail", String(detail)]], checks: [] };
  const d = detail as Record<string, any>;
  for (const k of TEXT_KEYS) if (typeof d[k] === "string" && d[k]) { out.text = d[k]; break; }
  if (Array.isArray(d.checks)) {
    for (const c of d.checks) {
      if (typeof c === "string") out.checks.push({ ok: true, text: c });
      else if (c && typeof c === "object") out.checks.push({ ok: c.ok === "warn" || c.status === "warn" ? "warn" : c.ok === false || c.status === "fail" ? false : true, text: String(c.text ?? c.label ?? c.message ?? "") });
    }
  }
  const tech: [string, string][] = [];
  const connect = plainObject(d.card) && d.card.kind === "connect";
  for (const [k, v] of Object.entries(d)) {
    if (k === "card" && plainObject(v)) { out.rows.unshift(...cardRows(v)); out.rows.push([label(k), scalar(v)]); continue; } // its words first; the card itself waits under Technical details
    if (typeof v === "string" && (MADE_ID.test(v) || (connect && k === "kind"))) { tech.push([label(k), v]); continue; }
    if (connect && k === "name") continue; // the heading and the chain already name it
    if (SKIP.has(k) || v === null || v === undefined || v === "") continue;
    if (SECRET.test(k)) continue;
    if (d.whereKind === "address" && (k === "constraints" || k === "where")) { tech.push([label(k), scalar(v)]); continue; } // the card says both in words
    if (k === "input" || k === "args" || k === "item" || k === "constraints") {
      if (v && typeof v === "object" && !Array.isArray(v)) {
        for (const [ik, iv] of Object.entries(v as Record<string, unknown>)) {
          if (SECRET.test(ik) || iv === null || iv === undefined || iv === "") continue;
          out.rows.push([`${label(k)} · ${label(ik)}`, scalar(iv)]);
        }
        continue;
      }
    }
    out.rows.push([label(k), k === "sideEffect" ? EFFECT[String(v)] ?? scalar(v) : scalar(v)]);
  }
  if (tech.length) out.tech = tech;
  return out;
}

// ---------------------------------------------------------------- what an install asks for

/** One permission line of an install request, in the words the Library's install review uses (`capabilityInfo`). */
export interface InstallLine { id: string; title: string; sentence: string; sensitive: boolean; reason?: string; perUse: boolean }

export interface InstallAsk {
  /** The lines in sight: every sensitive one, filled up to `INSTALL_LINES_SHOWN` with the others in the app's order. */
  lines: InstallLine[];
  /** The lines behind the disclosure, none of them sensitive unless the list is longer than `INSTALL_LINES_MAX`. */
  rest: InstallLine[];
  /** Lines past `INSTALL_LINES_MAX`: counted, not listed ("and N more"). */
  more: number;
  /** The app's own one-line description. */
  description?: string;
  /** Said for an app that came with a Mini update (`detail.reason === "bundled_addition"`). */
  note?: string;
  /** What is left of the detail (version, publisher, checksum), for "Technical details". */
  rows: [string, string][];
}

export const INSTALL_LINES_SHOWN = 4;
export const INSTALL_LINES_MAX = 24;
/** No more entries than this are read from a request: the detail is whatever the asker sent. */
const INSTALL_LINES_READ = 200;
const INSTALL_TEXT_MAX = 300;
/** The detail keys the install view says in its own way, so they are not repeated as raw rows. */
const INSTALL_SAID = ["capabilities", "reason", "app", "name", "description"];

/** Plain names for the rows under "Technical details". */
const INSTALL_ROW: Record<string, string> = { "Package id": "App id", Sha256: "Checksum" };

const clip = (t: string, max = INSTALL_TEXT_MAX): string => (t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t);

/** One entry of `detail.capabilities` as a line, or nothing when it is not an object with a permission id. */
function installLine(c: unknown): InstallLine | undefined {
  if (!plainObject(c) || typeof c.id !== "string" || !c.id.trim() || c.id.length > 120) return undefined;
  const reason = typeof c.reason === "string" && c.reason.trim() ? clip(c.reason.trim()) : undefined;
  const info = capabilityInfo(c.id, { ...(plainObject(c.constraints) ? c.constraints : {}), reason });
  return { id: c.id, title: info.title, sentence: info.sentence, sensitive: info.sensitive, ...(reason ? { reason } : {}), perUse: c.perUse === true };
}

/** The sentence for an app that came with a Mini update. Saying no installs nothing; the Library still has the app. */
export const bundledNote = (name?: string): string =>
  `${name ?? "This app"} is part of Mini and was added in an update. If you choose ${DONT_ALLOW}, nothing changes, and you can still add it from the Library.`;

/**
 * What an install request would let the app do, read from its untyped `detail`: the permission lines an install review shows
 * (sensitive ones first), the app's description, and a sentence for an app that came with a Mini update. Undefined for any
 * other kind, and for a detail with no usable permission line: the page then shows the request as it always has.
 */
export function installAsk(kind: RequestKind, detail: unknown): InstallAsk | undefined {
  if (kind !== "install" || !plainObject(detail) || !Array.isArray(detail.capabilities)) return undefined;
  const read = detail.capabilities.slice(0, INSTALL_LINES_READ).map(installLine).filter((l): l is InstallLine => Boolean(l));
  if (!read.length) return undefined;
  const hot = read.filter((l) => l.sensitive);
  const sorted = [...hot, ...read.filter((l) => !l.sensitive)];
  const kept = sorted.slice(0, INSTALL_LINES_MAX);
  const front = Math.min(kept.length, Math.max(INSTALL_LINES_SHOWN, hot.length));
  const app = plainObject(detail.app) ? detail.app : {};
  const name = [app.name, detail.name].find((x): x is string => typeof x === "string" && Boolean(x.trim()));
  const description = typeof detail.description === "string" && detail.description.trim() ? clip(detail.description.trim()) : undefined;
  const others = Object.fromEntries(Object.entries(detail).filter(([k]) => !INSTALL_SAID.includes(k)));
  return {
    lines: kept.slice(0, front), rest: kept.slice(front),
    more: sorted.length - kept.length + Math.max(0, detail.capabilities.length - INSTALL_LINES_READ),
    ...(description ? { description } : {}),
    ...(detail.reason === "bundled_addition" ? { note: bundledNote(name ? clip(name.trim(), 80) : undefined) } : {}),
    rows: detailView(others).rows.map(([k, v]) => [INSTALL_ROW[k] ?? k, v]),
  };
}

/** The disclosure over the lines not in sight: "5 more permissions". */
export const morePermissionsLabel = (n: number): string => (n === 1 ? "1 more permission" : `${n} more permissions`);

// ---------------------------------------------------------------- lists

export interface Group { heading: string; items: ApprovalRequest[] }

export const waiting = (rs: ApprovalRequest[]) => rs.filter((r) => r.status === "pending").sort((a, b) => a.expiresAt - b.expiresAt);

/** Round two hundred and ninety-eight: the most requests one read of the page brings, the host's own default for its read. */
export const REQUESTS_READ_MAX = 200;

/**
 * Round two hundred and ninety-eight: the requests the page holds after a read, so a request it showed is not lost when newer ones
 * push it out of the host's newest `max` (as round two hundred and ninety-five did for Activity). Every request the read brings is
 * taken from the read, in the read's place (its status may have changed); a held request the read does not bring is kept, with its
 * very object, only where the read came back full and the request is no newer than the read's oldest, so it lies past what one read
 * reaches. A read that is not full is the whole list, so it is taken as it is (a request the host no longer has is gone), and a held
 * request newer than the read's oldest that the read lacks is gone from the host too. A held waiting request past the read is kept
 * only while the shell's own read of what waits (`waitingNow`) still lists it, and as that read has it; one no longer waiting there
 * leaves, since its decision was not read. Newest first, each request once; the read itself back when nothing held is kept.
 */
export function mergeRequests(held: readonly ApprovalRequest[] | undefined, read: ApprovalRequest[], waitingNow: readonly ApprovalRequest[] = [], max = REQUESTS_READ_MAX): ApprovalRequest[] {
  if (!held?.length || read.length < max) return read;
  const ids = new Set<string>();
  let oldest = Infinity;
  for (const r of read) { ids.add(r.id); if (r.createdAt < oldest) oldest = r.createdAt; }
  let still: Map<string, ApprovalRequest> | undefined;
  const kept: ApprovalRequest[] = [];
  for (const r of held) {
    if (ids.has(r.id) || r.createdAt > oldest) continue;
    ids.add(r.id);
    if (r.status !== "pending") { kept.push(r); continue; }
    still ??= new Map(waitingNow.map((w) => [w.id, w]));
    const w = still.get(r.id);
    if (w?.status === "pending") kept.push(w);
  }
  return kept.length ? [...read, ...kept.sort((a, b) => b.createdAt - a.createdAt)] : read;
}

export function decidedGroups(rs: ApprovalRequest[], now = Date.now()): Group[] {
  const done = rs.filter((r) => r.status !== "pending").sort((a, b) => (b.decidedAt ?? b.createdAt) - (a.decidedAt ?? a.createdAt));
  const groups: Group[] = [];
  for (const r of done) {
    const h = dayHeading(r.decidedAt ?? r.createdAt, now);
    const g = groups.find((x) => x.heading === h);
    if (g) g.items.push(r); else groups.push({ heading: h, items: [r] });
  }
  return groups;
}

/** Row title: "Agent · Post the summary". */
export function rowTitle(r: ApprovalRequest, apps: AppNames): string {
  const who = actorLabel(r.actor, apps);
  const d = (r.detail ?? {}) as Record<string, any>;
  const t = [d.taskTitle, d.task, r.task].find((x) => typeof x === "string" && x && !/^(run|task|inv)_/i.test(x));
  return r.actor.kind === "agent" && t ? `${who} · ${t}` : who;
}

// `decidable` and `routeRequestId` live in ./route, a leaf the frame can import without loading this page's logic.
export { decidable, routeRequestId } from "./route";

/** The number in the Requests heading's badge: the count as it is, zero included ("0", never "00"), as the other counts read. */
export function pendingCountLabel(n: number): string {
  return String(Math.max(0, Math.trunc(n) || 0));
}

// ---------------------------------------------------------------- filters (NTF-03)

/** The three ways to narrow the list: the app a request is about, the agent that asked, and where it stands. */
export type FacetKind = "app" | "agent" | "status";
export const FACET_KINDS: readonly FacetKind[] = ["app", "agent", "status"];
export const FACET_LABEL: Record<FacetKind, string> = { app: "App", agent: "Agent", status: "Status" };

/** One value of one facet, as a chip: `App: Terminal 2`. */
export interface FacetChip { kind: FacetKind; key: string; label: string; count: number }

/** The chosen value of each facet; facets combine (a request must match every one chosen). */
export type RequestFilter = Partial<Record<FacetKind, string>>;

export const STATUS_LABEL: Record<string, string> = { waiting: "Waiting", admins: "With admins", allowed: "Allowed", answered: "Answered", denied: "Not allowed", expired: "Expired" };

/** The app a request is about: the one it names, else the app that asked (an agent's own app is not "the app"). */
export function requestApp(r: Pick<ApprovalRequest, "appId" | "actor">, apps: AppNames): { key: string; label: string } | undefined {
  const id = r.appId ?? (r.actor.kind === "app" ? r.actor.appId : undefined);
  return id ? { key: id, label: apps[id] ?? actorLabel({ kind: "app", appId: id }, apps) } : undefined;
}

/** The agent that asked: Mini's own Agent or another app's agent (by its app), or an outside agent (by its name). */
export function requestAgent(r: Pick<ApprovalRequest, "actor">, apps: AppNames): { key: string; label: string } | undefined {
  const a = r.actor;
  if (a.kind === "agent") return { key: `agent:${a.appId}`, label: apps[a.appId] ?? "Agent" };
  if (a.kind === "external") return { key: `ext:${a.agentId}`, label: a.name || "External agent" };
  return undefined;
}

/** Where a request stands, in the words its chip uses. */
export function requestStatus(r: Pick<ApprovalRequest, "status" | "routedTo" | "decision">): { key: string; label: string } {
  const key = r.status === "pending" ? (r.routedTo === "user" ? "waiting" : "admins")
    : r.status === "allowed" ? (r.decision === "answer" ? "answered" : "allowed")
    : r.status;
  return { key, label: STATUS_LABEL[key] ?? key };
}

function facetOf(kind: FacetKind, r: ApprovalRequest, apps: AppNames): { key: string; label: string } | undefined {
  return kind === "app" ? requestApp(r, apps) : kind === "agent" ? requestAgent(r, apps) : requestStatus(r);
}

/** Whether `r` matches every facet chosen in `f`, leaving out `skip` (for counting that facet's own chips). */
export function matchesFilter(r: ApprovalRequest, f: RequestFilter, apps: AppNames, skip?: FacetKind): boolean {
  for (const k of FACET_KINDS) {
    const want = f[k];
    if (!want || k === skip) continue;
    if (facetOf(k, r, apps)?.key !== want) return false;
  }
  return true;
}

export const filterRequests = (rs: ApprovalRequest[], f: RequestFilter, apps: AppNames): ApprovalRequest[] => rs.filter((r) => matchesFilter(r, f, apps));

/**
 * The chips for `rs` (the rows of the tab on screen). Each chip counts the rows it would show with the other facets as
 * chosen, so the counts always add up to what pressing gives. A facet is offered only where it can narrow the list (two or
 * more values) or one of its values is chosen, so a lone "Status: Waiting" never sits there doing nothing.
 */
export function requestChips(rs: ApprovalRequest[], f: RequestFilter, apps: AppNames): FacetChip[] {
  const out: FacetChip[] = [];
  for (const kind of FACET_KINDS) {
    const seen = new Map<string, FacetChip>();
    const values = new Set<string>();
    for (const r of rs) {
      const v = facetOf(kind, r, apps);
      if (!v) continue;
      values.add(v.key);
      if (!matchesFilter(r, f, apps, kind)) continue;
      const c = seen.get(v.key);
      if (c) c.count++; else seen.set(v.key, { kind, key: v.key, label: v.label, count: 1 });
    }
    const chosen = f[kind];
    if (values.size < 2 && !chosen) continue;
    if (chosen && !seen.has(chosen)) {
      const r = rs.find((x) => facetOf(kind, x, apps)?.key === chosen);
      const label = (r && facetOf(kind, r, apps)?.label) ?? (kind === "status" ? STATUS_LABEL[chosen] : kind === "app" ? apps[chosen] : undefined) ?? chosen;
      seen.set(chosen, { kind, key: chosen, label, count: 0 });
    }
    out.push(...[...seen.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)));
  }
  return out;
}

/** Press a chip: choose it, or let it go when it was already chosen. */
export const toggleFacet = (f: RequestFilter, c: Pick<FacetChip, "kind" | "key">): RequestFilter => {
  const next = { ...f };
  if (next[c.kind] === c.key) delete next[c.kind]; else next[c.kind] = c.key;
  return next;
};

/** What leads a row: the app that asked (its icon), the agent that asked (its avatar), else the request's kind. */
export type RowLead = { kind: "app"; appId: string; name: string } | { kind: "agent"; seed: string; name: string } | { kind: "kind"; icon: string };
export function rowLead(r: Pick<ApprovalRequest, "actor" | "kind">, apps: AppNames): RowLead {
  const a = r.actor;
  if (a.kind === "app") return { kind: "app", appId: a.appId, name: actorLabel(a, apps) };
  if (a.kind === "agent") return { kind: "agent", seed: a.appId, name: apps[a.appId] ?? "Agent" };
  if (a.kind === "external") return { kind: "agent", seed: `ext:${a.agentId}`, name: a.name || "External agent" };
  return { kind: "kind", icon: KIND_META[r.kind].icon };
}

// ---------------------------------------------------------------- answering from the Dashboard (NTF-05)
// In ./route, so frame/AppFrame.tsx can import it without loading this module (see src/importOrder.ui.test.ts).
export { answerInPlace, DASHBOARD_APP, routeDecision } from "./route";
