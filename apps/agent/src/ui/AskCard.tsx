// What a run waits on, in the thread: a question the agent asked (answered right here) or a request to allow something
// (reviewed in the shell's dialog over this pane, without losing your place). The shell does the answering: see askBridge.
import { ApprovalCard, Button, Icon, LinkButton, Pill, Spinner, type ApprovalCell, type ApprovalKind, type ApprovalRisk, type ApprovalUndoState } from "@mini/kit";
import type { JSX } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { numbersMasked } from "../core/stain-number";
import type { AskQuestionPart, RiskClass, Run, Step } from "../core/types";
import { ANSWER_TEXT_MAX, answerQuestion, inShell, reviewRequest, type QuestionReply } from "./askBridge";
import { openRequests, openView, reviewFor, sendReviewToEditor, type ReviewSent } from "./common";
import type { Controller } from "./controller";
import { DiffView } from "./DiffView";
import { keptWords } from "./keptWords";
import { messageBox, useKeepFocus } from "./keyFocus";
import { StainValues } from "./StainValues";
import { landWords } from "./motion";
import { type AskPart, useAskHere } from "./team/askHere";
import { parseCut } from "./whereFromReads";
import { fetchThreadCard, type HostReader, type ThreadCard } from "./threadCard";

function expiresIn(at?: number): string {
  if (!at) return "";
  const m = Math.round((at - Date.now()) / 60_000);
  return m <= 0 ? "Expires soon." : `Expires in ${m} min.`;
}

/**
 * The call's input in a word, under the card's What line. Round two hundred and eighteen: a card or routing number in it is
 * masked before it is cut (`numbersMasked`), so the card never shows one as the model wrote it; the call itself is unchanged.
 */
export function inputHint(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const o = input as Record<string, unknown>;
  const v = o.text ?? o.url ?? o.path ?? o.title ?? o.query ?? o.id;
  if (typeof v !== "string") return "";
  const t = numbersMasked(v.replace(/\s+/g, " ").trim());
  return t.length > 90 ? `“${t.slice(0, 89)}…”` : `“${t}”`;
}

export const Dot = () => <span class="ask-dot" style={{ width: 7, height: 7, borderRadius: "var(--r-round)", background: "var(--agent)", marginTop: "var(--sp-15)", flex: "none" }} />;

// ---------------------------------------------------------------- requests

type PillKind = "ok" | "agent" | "warn" | "danger" | "progress" | "neutral";

/** How a risk class reads to a person, and what it means for them. */
export const RISK: Record<RiskClass, { label: string; kind: PillKind; effect: string; because: string }> = {
  read: { label: "Reads", kind: "neutral", effect: "Only reads; nothing changes." , because: "only reads; nothing changes" },
  write_local: { label: "Changes in Mini", kind: "agent", effect: "Changes something in Mini on this device." , because: "changes something in Mini on this device" },
  write_external: { label: "Changes outside Mini", kind: "warn", effect: "Changes something outside Mini." , because: "changes something outside Mini" },
  send_publish: { label: "Sends or publishes", kind: "warn", effect: "Sends or publishes something other people can see." , because: "sends or publishes something other people can see" },
  destructive: { label: "Deletes", kind: "danger", effect: "Deletes or overwrites something; it may not be possible to undo." , because: "deletes or overwrites something" },
  credential: { label: "Uses credentials", kind: "danger", effect: "Uses a sign-in, key or other credential." , because: "uses a sign-in, key or other credential" },
};

/** The card's kind glyph and risk word for each class (TRUST-SPEC 5): only what the class itself says. */
const RISK_KIND: Record<RiskClass, ApprovalKind> = {
  read: "read", write_local: "change", write_external: "change", send_publish: "send", destructive: "delete", credential: "change",
};
const RISK_LEVEL: Record<RiskClass, ApprovalRisk> = {
  read: "low", write_local: "low", write_external: "medium", send_publish: "medium", destructive: "high", credential: "high",
};
/**
 * The Undo cell while the host's card is not there (a legacy request, or before it is read): "Read only" for a read, and
 * otherwise "Can't be undone", because an Undo nobody stated is never shown as better than no (TRUST-SPEC 5.7, rule 9).
 */
const RISK_UNDO: Partial<Record<RiskClass, { state: ApprovalUndoState; text: string }>> = {
  read: { state: "readonly", text: "Read only" },
};
const NO_UNDO = { state: "no" as const, text: "Can't be undone" };

export function RiskPill({ risk }: { risk?: RiskClass }) {
  const r = risk ? RISK[risk] : undefined;
  if (!r) return null;
  return <Pill kind={r.kind} icon={r.kind === "danger" || r.kind === "warn" ? "warn" : undefined}>{r.label}</Pill>;
}

const previewBox: JSX.CSSProperties = { margin: 0, padding: "var(--sp-15) var(--sp-2)", borderRadius: "var(--r-md)", background: "var(--raised)", boxShadow: "inset 0 0 0 1px var(--hair)", fontFamily: "inherit", fontSize: "var(--fs-meta)", lineHeight: "var(--lh)", whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: 132, overflow: "auto" };

/**
 * What the call would send in words, a line for each field. Round two hundred and eighteen: a field that is a card or
 * routing number, or holds a card number in its words, shows it masked (`numbersMasked`), before any line is cut; the call
 * itself is unchanged.
 */
export function inputPreview(input: unknown): string {
  return previewFields(input).map((f) => (f.label === undefined ? f.text : `${f.label}:${f.text.includes("\n") ? "\n" : " "}${f.text}`)).join("\n");
}

/**
 * The fields of the call, each apart. The model writes the values, line breaks included, so the card draws every field on its
 * own with its name set off: a value whose words imitate a field ("To: …" inside a message) stays inside that value.
 */
export function previewFields(input: unknown): { label?: string; text: string }[] {
  if (input === undefined || input === null || input === "") return [];
  if (typeof input === "string") return [{ text: cutSaying(numbersMasked(input)) }];
  if (typeof input !== "object") return [{ text: numbersMasked(String(input)) }];
  const rows = Object.entries(input as Record<string, unknown>).filter(([, v]) => v !== undefined && v !== null && v !== "");
  // Who gets it comes first, whatever order the model wrote the call in.
  const first = (k: string) => { const at = RECIPIENTS.indexOf(k.toLowerCase()); return at < 0 ? RECIPIENTS.length : at; };
  const said = rows.sort(([a], [b]) => first(a) - first(b)).slice(0, PREVIEW_ROWS).map(([k, v]) => {
    const raw = valueWords(v), line = raw.replace(/\s+/g, " ");
    // A number broken over two lines is found only with the lines joined: then the joined words are shown, masked.
    const kept = numbersMasked(raw), joined = numbersMasked(line);
    const s = cutSaying(kept.replace(/\s+/g, " ") === joined ? kept : joined);
    return { label: fieldWord(k), text: s };
  });
  return rows.length > PREVIEW_ROWS ? [...said, { text: `… ${rows.length - PREVIEW_ROWS} more` }] : said;
}

const PREVIEW_ROWS = 20;
/** The most of one field the card shows. The box scrolls, so a whole mail fits; past this it says how much is left out. */
const PREVIEW_TEXT = 4000;
const cutSaying = (s: string): string => (s.length > PREVIEW_TEXT ? `${s.slice(0, PREVIEW_TEXT)}…\n(${(s.length - PREVIEW_TEXT).toLocaleString("en-US")} more characters are not shown here)` : s);
const RECIPIENTS: readonly string[] = ["to", "recipient", "recipients", "cc", "bcc"];
/** A field of the call as a person names it; any other is its own name in words ("sourceTitle" reads "Source title"). */
const FIELD_WORDS: Readonly<Record<string, string>> = {
  cc: "Copy to (Cc)", bcc: "Hidden copy to (Bcc)", body: "Text", markdown: "Text", content: "Text", url: "Web address", path: "File", cmd: "Command", cwd: "In folder", id: "ID",
  permanent: "Delete for good",
};
function fieldWord(key: string): string {
  const known = Object.hasOwn(FIELD_WORDS, key) ? FIELD_WORDS[key] : undefined;
  if (known) return known;
  const words = key.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}
/** One thing of a list in a line: its name first, then what else is said of it, and last the ids, which say nothing to a person. */
function recordWords(o: Record<string, unknown>): string | null {
  const fields = Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== "" && v !== false);
  if (!fields.length || fields.some(([, v]) => typeof v === "object")) return null;
  const rank = (k: string) => (/^(?:title|name|text)$/.test(k) ? 0 : /^id$|Id$/.test(k) ? 2 : 1);
  return fields.sort(([a], [b]) => rank(a) - rank(b)).map(([k, v]) => (rank(k) === 0 ? oneLine(v) : v === true ? fieldWord(k).toLowerCase() : said(k, v))).join(", ");
}
/** One small field of a thing in a list: "at 09:30", "60 min", any other by its name. */
const said = (k: string, v: unknown): string => (k === "start" ? `at ${oneLine(v)}` : k === "minutes" ? `${oneLine(v)} min` : `${fieldWord(k).toLowerCase()} ${oneLine(v)}`);
const oneLine = (v: unknown): string => String(v).replace(/\s+/g, " ").trim();
/** "2026-12-26" as "Sat, Dec 26, 2026", and with its time when it has one. Any other text is not a day. */
function dayWords(v: string): string | undefined {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::00)?)?$/.exec(v.trim());
  if (!m) return undefined;
  const [y, mo, d, h, min] = m.slice(1).map(Number) as [number, number, number, number, number], at = new Date(y, mo - 1, d, h || 0, min || 0);
  if (at.getMonth() !== mo - 1 || at.getDate() !== d) return undefined;
  const day = at.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  return m[4] === undefined ? day : `${day}, ${at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}
/** A field's value as words: text as it is written, a list of texts parted by commas, a list of things with a line each, yes and no; anything else as data. */
function valueWords(v: unknown): string {
  if (typeof v === "string") return dayWords(v) ?? v.replace(/\r\n?/g, "\n").trim();
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (Array.isArray(v) && !v.length) return "none";
  if (Array.isArray(v) && v.length && v.every((x) => typeof x === "string")) return v.join(", ");
  if (Array.isArray(v) && v.length && v.every((x) => typeof x === "object" && x !== null && !Array.isArray(x))) {
    const lines = v.map((x) => recordWords(x as Record<string, unknown>));
    if (lines.every((l) => l !== null)) return lines.map((l) => `• ${l}`).join("\n");
  }
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}

/** The title or name an app gave the item with this id, in one result: the first record found, a few levels down. */
function nameIn(output: unknown, id: string): string | undefined {
  const queue: [unknown, number][] = [[output, 0]];
  for (let seen = 0; queue.length && seen < 2000; seen++) {
    const [v, depth] = queue.shift() ?? [];
    if (!v || typeof v !== "object" || depth === undefined) continue;
    const o = v as Record<string, unknown>;
    if (!Array.isArray(v) && o.id === id) {
      const name = [o.title, o.name].find((x): x is string => typeof x === "string" && !!x.trim());
      if (name) return name.replace(/\s+/g, " ").trim();
    }
    if (depth < 5) for (const x of Object.values(o)) queue.push([x, depth + 1]);
  }
  return undefined;
}

/**
 * Which item a waiting call is about, when the call itself holds only an id: the name the same app gave that id in what this
 * chat's runs read before (newest first). Only that app's own results count, so another tool cannot name it. Undefined when
 * none did: the card then says that it cannot tell, and never guesses.
 */
export function askedItem(step: Pick<Step, "action" | "input">, runs: readonly Run[]): string | undefined {
  const id = step.input && typeof step.input === "object" ? (step.input as { id?: unknown }).id : undefined;
  const app = step.action?.split(".")[0];
  // An MCP server's tools all begin with "mcp", whoever wrote them.
  if (typeof id !== "string" || !id || !app || app === "mcp") return undefined;
  for (const run of [...runs].sort((a, b) => b.startedAt - a.startedAt)) {
    for (const s of [...run.steps].reverse()) {
      if (s.kind !== "tool" || s.status !== "ok" || s.simulated || s.action?.split(".")[0] !== app) continue;
      const name = nameIn(s.output, id);
      if (name) return name;
    }
  }
  return undefined;
}
/** The What line of a call that names its item by an id nobody can read, when it changes or deletes something. */
export const ITEM_UNKNOWN = "Not named here. Ask the agent which one if you are not sure";

/**
 * The host's card for a waiting request, read once per request (`threadCard.ts`) and again each time the host rewrote the
 * request (`rev`: the Stain swaps made on it), so the card never keeps naming an address the call no longer carries.
 * Undefined until it is read, and for a request that has none.
 */
function useThreadCard(c: Controller, requestId: string | undefined, rev = 0): ThreadCard | undefined {
  const [card, setCard] = useState<{ id?: string; rev?: number; card?: ThreadCard }>({});
  const host = (c as Partial<Controller>).mini as HostReader | undefined;
  useEffect(() => {
    let live = true;
    void fetchThreadCard(host, requestId).then((got) => { if (live) setCard({ id: requestId, rev, card: got }); });
    return () => { live = false; };
  }, [requestId, rev]);
  return card.id === requestId && card.rev === rev ? card.card : undefined;
}

/**
 * The input a request waits with on the host, where the step does not hold it: after the person swapped an address on its
 * card (Stain, `rev` swaps), and when the call was too long to keep whole with the chat (`cut`). Undefined for any other,
 * until it is read, and when the read fails.
 */
function useHostInput(c: Controller, requestId: string | undefined, rev: number, cut: boolean): unknown {
  const [got, setGot] = useState<{ id?: string; rev?: number; input?: unknown }>({});
  const host = (c as Partial<Controller>).mini as HostReader | undefined;
  useEffect(() => {
    if (!requestId || !(rev || cut) || typeof host?.request !== "function") return;
    let live = true;
    void host.request("GET", `/api/v1/requests/${encodeURIComponent(requestId)}`)
      .then((r) => { if (live) setGot({ id: requestId, rev, input: (r as { detail?: { input?: unknown } } | undefined)?.detail?.input }); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [requestId, rev, cut]);
  return got.id === requestId && got.rev === rev ? got.input : undefined;
}

/**
 * A request to allow an action, in the thread's compact form (TRUST-SPEC 5.11): the title, who asks and the risk label, the
 * What and Where lines and the Undo glyph, from the host's card when the request has one, then Review. The shell decides,
 * never this pane: the only button is Review, which opens the shell's dialog over this pane (`request.review`).
 */
/**
 * Who asks, as the card's badge names it after "Agent": a sub-agent's name (`source`), a bot's in its own chat, else
 * "Agent" again, because the kit's badge always prints a name after the who-word.
 */
export function requestSource(c: Pick<Controller, "state"> | undefined, source?: string): string {
  const named = source?.trim();
  if (named) return named;
  const conv = (c?.state as Controller["state"] | undefined)?.conv;
  return conv?.bot ? conv.title.trim() || "This bot" : "Agent";
}

/**
 * Why a change inside Mini still asks in a chat set to make changes (Vibe): the host uses the stricter of the chat's mode and
 * Mini's own agent mode, which starts as Ask, and rules can ask too. The run's own drop to Ask first (a page tried to
 * instruct it) has its own words elsewhere.
 */
export const heldByMini = (run: Pick<Run, "mode" | "guard"> | undefined, risk: RiskClass | undefined): boolean =>
  run?.mode === "full" && !run.guard?.downgradedFrom && risk === "write_local";

/** Says no to this request and gives the agent something else to do, in one go. */
const STEER_LABEL = "No, do this instead…";
/** Over the fields a waiting call carries. */
export const PREVIEW_LABEL = "What it would use";
/** Said while the chat has only the start of a long call and Mini has not given the rest. */
export const NOT_WHOLE = "This is only the start of it. Review shows all of it.";
/** The start of a call's JSON, when it was too long to keep whole with the chat (`storable`). */
const keptShort = (input: unknown): string | undefined => {
  const o = input as { _truncated?: unknown; preview?: unknown } | null | undefined;
  return o && typeof o === "object" && o._truncated === true && typeof o.preview === "string" ? o.preview : undefined;
};
/** The line under a request card: where else it is waiting. */
export const REQUEST_NOTE = "This is also in Requests. If nobody answers in time, it is not done.";
/** The card's one primary button. This pane never decides: the button says that the answer is given in the review it opens. */
const REVIEW_LABEL = "Review to allow or deny";

/**
 * Whether a What cell only says the card's title again ("What: Create a note" under "Create a note"): such a row is left
 * out. A cell with a second line of its own (what the call carries) is kept.
 */
export function sameAsTitle(cell: ApprovalCell, title: string): boolean {
  const norm = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().toLowerCase() : undefined);
  if (typeof cell === "object" && cell !== null && !Array.isArray(cell) && "text" in cell && !("props" in cell)) {
    const parts = cell as { text: unknown; sub?: unknown };
    if (parts.sub != null && parts.sub !== false && parts.sub !== "") return false;
    return norm(parts.text) !== undefined && norm(parts.text) === norm(title);
  }
  return norm(cell) !== undefined && norm(cell) === norm(title);
}

export function RequestCard({ step, c, runId, source }: { step: Step; c: Controller; runId?: string; /** Who asks, for a sub-agent's request. */ source?: string }) {
  // Stain (labs): a swap rewrote the waiting call on the host, so the card and the preview are read again from the host;
  // until that read is back the step's own (now old) input is not shown.
  const swaps = step.request && typeof (c as Partial<Controller>).stainSwapsOf === "function" ? c.stainSwapsOf(step.request).length : 0;
  const card = useThreadCard(c, step.request, swaps);
  const short = keptShort(step.input);
  const held = useHostInput(c, step.request, swaps, short !== undefined);
  const asked = swaps ? held : short === undefined ? step.input : held ?? parseCut(short) ?? {};
  const missing = !swaps && short !== undefined && held === undefined;
  const [steering, paintSteering] = useState(false);
  const steerOpen = useRef(false);
  const steerField = useRef<HTMLInputElement>(null);
  const [steerComposing, paintSteerComposing] = useState(false);
  const composingDirection = useRef(false);
  const composeDirection = (active: boolean) => { composingDirection.current = active; paintSteerComposing(active); };
  const setSteering = (open: boolean) => {
    steerOpen.current = open;
    composeDirection(false);
    paintSteering(open);
  };
  const [text, setText] = useState("");
  const [said, setSaid] = useState("");
  // Round two hundred and eighteen: the step's title as the card shows it, a card or routing number in it masked.
  const stepTitle = numbersMasked(step.title);
  const what = stepTitle.split(" · ")[0].replace(/^./, (x) => x.toLowerCase());
  const fields = step.diff ? [] : previewFields(asked);
  // "Review in Editor": the proposed change with where the request came from, shown read-only in the Editor.
  // One send at a time (a double click sends once); the Editor also shows a step id only once.
  const review = reviewFor(step, runId, c.state?.conv, (c as Partial<Controller>).mini?.context);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<ReviewSent | null>(null);
  const toEditor = async () => {
    if (!review || sending) return;
    setSending(true);
    try { setSent(await sendReviewToEditor(c, review)); } finally { setSending(false); }
  };
  // "No, do this instead" stops the run and sends a new direction, so it is offered only for the run this pane's session is on.
  const session = (c as Partial<Controller>).session;
  const chat = c.state?.conv;
  const scopeKey = () => {
    const context = (c as Partial<Controller>).mini?.context;
    return JSON.stringify([c.state?.conv?.id, context?.account, context?.org, context?.workspace, context?.project]);
  };
  const scope = scopeKey();
  const sameChat = () => scopeKey() === scope && c.session === session;
  const deciding = useRef(false);
  const claim = () => {
    if (deciding.current || !runId || !sameChat() || session?.snapshot.running !== true || session.snapshot.runId !== runId) return false;
    // The same run can move on before this card redraws. Only act on the request this card showed.
    const run = c.state.runs[runId];
    if (run?.status !== "waiting") return false;
    const waiting = run.steps.find((pending) => pending.status === "waiting");
    if (!waiting || waiting.id !== step.id || waiting.request !== step.request || waiting.action !== step.action) return false;
    deciding.current = true;
    return true;
  };
  // Escape in the direction box gives the keyboard back to its button; once the card is settled it goes to the message box.
  const root = useRef<HTMLDivElement>(null);
  useKeepFocus(root, () => [...root.current?.querySelectorAll<HTMLElement>("button[aria-expanded]") ?? []].find((b) => b.textContent?.startsWith(STEER_LABEL)) ?? messageBox(),
    { only: ".ask-text, .req", whenBack: true });
  const canSteer = !!runId && typeof (c as Partial<Controller>).send === "function" && typeof session?.stop === "function" && typeof session.idle === "function" && session.snapshot?.running === true && session.snapshot.runId === runId;
  const steer = async (form: HTMLFormElement) => {
    const field = steerField.current;
    const t = field?.form === form ? field.value.trim() : "";
    // Closing or composing takes effect before repaint; submit uses the input the person just finished.
    if (!steerOpen.current || composingDirection.current || !t || !canSteer || !session || said || !claim()) return;
    setSteering(false);
    setSaid("You said no. Sending what you wrote instead…");
    // A run that waits on a request cannot be steered, and a message sent while it stops would stay queued:
    // stop it, wait until it has ended, then send the new direction as the next message.
    session.stop();
    try {
      await session.idle();
      if (!sameChat() || session.snapshot.running) {
        setSaid("The original run was stopped. Your direction was not sent. Send it from the original chat.");
        return;
      }
      const ok = await c.send(`Instead, do: ${t}`, { literal: true });
      setSaid(ok ? "You said no, and the agent has what you wrote." : "The run was stopped, but your direction could not be sent. Send it from the composer.");
    } catch {
      setSaid("The run was stopped, but your direction could not be sent. Send it from the composer.");
    }
  };
  // "Always say no in this chat": a deny rule for this action in this chat (it only ever narrows what the agent may do), then the run
  // stops; allowing stays with the shell's review.
  // Not for a list of changes: a rule against lists would only make Mini ask about each change by itself.
  const canBlock = canSteer && !!step.action && !step.together && typeof (c as Partial<Controller>).addPermissionRule === "function";
  const block = async () => {
    const actionPattern = step.action;
    if (!canBlock || !session || !actionPattern || said || !claim()) return;
    setSaid("Blocked in this chat. Stopping the run…");
    try {
      session.stop();
      await session.idle();
      if (!sameChat() || session.snapshot.running) {
        setSaid("The original run was stopped. No permission rule was saved.");
        return;
      }
      await c.addPermissionRule({ actionPattern, decision: "deny", scope: chat?.bot ? "bot" : "chat", note: "Blocked from the request card" });
      setSaid(`Blocked: the agent will not ${what} in this chat. Remove the rule under Inspector › Context.`);
    } catch (e) {
      setSaid(`The run was stopped, but the rule could not be saved: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  // Without the host's card the cells carry only what the step already says; a cell without data is left out, never guessed.
  const hint = inputHint(asked);
  // The app by its own name ("Notes"); the id's first word only when the catalog does not hold the action.
  const app = step.action && step.kind === "tool" ? c.state?.actions?.find((a) => a.id === step.action)?.appName || step.action.split(".")[0] : undefined;
  const placed = review?.path ?? step.diff?.path;
  const place = placed === undefined ? undefined : numbersMasked(placed);
  const where: ApprovalCell | undefined = place ? (app ? { text: place, sub: app } : place) : app;
  const undo = (step.risk ? RISK_UNDO[step.risk] : undefined) ?? NO_UNDO;
  const expires = expiresIn(step.requestExpiresAt);
  const riskClass = card?.riskClass ?? step.risk;
  const title = card?.title ?? stepTitle.split(" · ")[0];
  // The compact card draws no sub line: a What that only repeats the title gives its place to the words of the input, or
  // is left out when all the input holds is an id (the review shows the item itself).
  const words = hint && typeof asked === "object" ? inputHint({ ...asked, id: undefined }) : "";
  // Which item, when the call holds only its id, and the words it carries, when the host's What only repeats the title.
  const here = (runId ? c.state?.runs?.[runId]?.conversationId : undefined) ?? c.state?.conv?.id;
  const item = askedItem({ action: step.action, input: asked }, Object.values(c.state?.runs ?? {}).filter((r): r is Run => !!r && r.conversationId === here));
  const onlyId = !!asked && typeof asked === "object" && "id" in asked && !words;
  const named = item ? numbersMasked(item) : "";
  const about = named ? `“${named}”${words && !words.includes(named) ? `, ${words}` : ""}` : words || (onlyId && riskClass && riskClass !== "read" ? ITEM_UNKNOWN : "");
  const whatCell: ApprovalCell = card
    ? (sameAsTitle(card.what.text, title) ? about || card.what.text : named && !card.what.text.includes(named) ? `${card.what.text}: “${named}”` : card.what.text)
    : sameAsTitle(stepTitle, title) ? about || stepTitle : hint ? { text: stepTitle, sub: hint } : stepTitle;
  // The box under the card: every field the call carries, unless the title or the What line already shows the only one whole.
  const only = fields.length === 1 ? fields[0]?.text ?? "" : "";
  const inTitle = only.length > 0 && !only.includes("\n") && (title.includes(`“${only}”`) || title.includes(`'${only}'`) || title.endsWith(` ${only}`));
  const whole = fields.length === 1 && !fields[0]?.text.includes("\n") && (onlyId || inTitle || (!!words && !words.endsWith("…”") && whatCell === about));
  // A row that only starts what the box under the card shows in full is left out: the words are read there.
  // So is one whose words the title already has.
  const inBox = !!words && whatCell === words && ((fields.length === 1 && only.includes("\n")) || title.includes(words.replace(/^“|”$/g, "")));
  return (
    // biome-ignore lint/a11y/useSemanticElements: a named group, not a form's fieldset
    <div ref={root} class="req-thread req-card" role="group" aria-label={`${requestSource(c, source)} asks to: ${title}${app && !title.includes(app) ? `, in ${app}` : ""}`} tabIndex={-1} data-waits={step.id}>
      <ApprovalCard class="req" variant="compact" who="agent" source={requestSource(c, source)} title={title}
        kind={card?.kind ?? (step.risk ? RISK_KIND[step.risk] : undefined)} risk={card?.risk ?? (step.risk ? RISK_LEVEL[step.risk] : undefined)}
        riskLabel={riskClass ? RISK[riskClass].label : undefined}
        what={inBox || sameAsTitle(whatCell, title) ? undefined : whatCell} where={card ? card.where.text : where}
        undo={card ? card.undo.text : undo.text} undoState={card ? card.undo.state : undo.state}
        expires={expires || undefined} expiresAt={step.requestExpiresAt ? new Date(step.requestExpiresAt).toISOString() : undefined}
        attrs={{ "data-card": card ? "host" : "step" }}
        decisions={[]} onDecide={() => undefined} onReview={() => reviewRequest(c, step.request)} reviewLabel={REVIEW_LABEL}
        note={<>
          {card?.agentId && (
            <span class="req-agent-id" data-outside={card.agentId.outside ? "" : undefined} title={card.agentId.agent}>
              <span class="sr-only">Agent ID: </span>{card.agentId.text}
            </span>
          )}
          {REQUEST_NOTE}
        </>}
        actions={canSteer && !said ? <>
          <Button size="sm" kind="ghost" expanded={steering} onClick={() => setSteering(!steerOpen.current)}>{STEER_LABEL}</Button>
          {canBlock && <Button size="sm" kind="ghost" label={`Always say no in this chat: ${what}`} onClick={() => void block()}>Always say no in this chat</Button>}
        </> : undefined} />
      {heldByMini(runId ? c.state?.runs?.[runId] : undefined, riskClass) && (
        <div class="muted" role="note" style={{ fontSize: "var(--fs-meta)" }}>
          This chat may make changes, but Mini's own agent setting or a rule asks first.{" "}
          <LinkButton onClick={() => openView(c, { app: "core", view: "settings", params: { section: "agent", row: "agent-mode" } })}>Open the setting</LinkButton>
        </div>
      )}
      {/* Round two hundred and twenty-one: the diff is what the call would write; a card or routing number in it is shown masked. */}
      {step.diff && <DiffView diff={step.diff} collapsedLines={12} maskNumbers />}
      <StainValues step={step} c={c} runId={runId} />
      {review && (
        <div class="ask-acts" style={{ alignItems: "center" }}>
          <Button size="sm" kind="ghost" icon="code" disabled={sending} label={`Show the proposed change to ${numbersMasked(review.path)} in the Editor (read-only)`} onClick={() => void toEditor()}>
            {sending ? "Sending…" : "Review in Editor"}
          </Button>
          {sent && <span role={sent.ok ? "status" : "alert"} class="muted" style={{ fontSize: "var(--fs-meta)" }}>
            {sent.ok ? (sent.status === "duplicate" ? "Already in the Editor. Allow or deny it here." : "Shown in the Editor. Nothing is applied until you allow it here.") : sent.error}
          </span>}
        </div>
      )}
      {card?.private && <div class="req-private" role="note"><Icon name="warn" size={14} /><span>{card.private}</span></div>}
      {missing && !step.diff && <div class="muted" role="note">{NOT_WHOLE}</div>}
      {fields.length > 0 && !whole && <div class="req-what">
        <div class="muted">{PREVIEW_LABEL}</div>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the box scrolls, and the keyboard must reach what is past its edge */}
        {/* biome-ignore lint/a11y/useSemanticElements: a named box to scroll, not a section of the page */}
        <pre class="req-preview" role="region" tabIndex={0} aria-label={PREVIEW_LABEL} style={previewBox}>
          {fields.map((f, i) => <span key={i} class="req-field">{f.label !== undefined && <><b>{`${f.label}:`}</b>{f.text.includes("\n") ? "\n" : " "}</>}{f.text}</span>)}
        </pre>
      </div>}
      {steering && !said && (
        <form class="ask-text" onSubmit={(e) => { e.preventDefault(); void steer(e.currentTarget); }}>
          <input class="inp" aria-label="What the agent should do instead" placeholder="Instead, do…" value={text} maxLength={ANSWER_TEXT_MAX}
            ref={(el) => { steerField.current = el; if (el && !el.dataset.focused) { el.dataset.focused = "1"; el.focus(); } }}
            onInput={(e) => { if (steerOpen.current) setText(e.currentTarget.value); }}
            onCompositionStart={() => { if (steerOpen.current) composeDirection(true); }}
            onCompositionEnd={(e) => {
              if (steerOpen.current) { composeDirection(false); setText(e.currentTarget.value); }
            }}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.stopPropagation();
              if (!e.isComposing && e.keyCode !== 229 && !composingDirection.current) setSteering(false);
            }} />
          <Button type="submit" size="sm" disabled={steerComposing || !text.trim()}>Say no and send this</Button>
        </form>
      )}
      <div role="status" class={said ? "muted ask-note" : "visually-hidden"}>{said}</div>
    </div>
  );
}

// ---------------------------------------------------------------- questions

const WAIT_LABEL: Record<string, string> = { "sign-in": "Sign in", mfa: "Finish the second factor", captcha: "Solve the captcha", other: "Do what it asks" };

/**
 * Typed text that looks like a key or other secret: an API key or token (`sk-…`, `ghp_…`, `github_pat_…`, `AKIA…`,
 * `xox…-`, `AIza…`), a private key block, a JWT, or "password: …". The answer goes to the model as plain text.
 */
const SECRET_RE = /\b(?:sk-[A-Za-z0-9_-]{16,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:pass(?:word|code)?|pin|otp|2fa|secret|token|api[ _-]?key)\b\s*[:=]/i;
export const looksLikeSecret = (text: string): boolean => SECRET_RE.test(text);

type Picks = Record<string, string[]>;
type Texts = Record<string, string>;
const MAX_PARTS = 4;
/** The most one typed answer of a multi-question card may hold, so that all of them fit one reply. */
const PART_TEXT_MAX = 300;

const partChoices = (q: AskQuestionPart) => (q.choices ?? []).filter((x) => x && typeof x.id === "string" && typeof x.label === "string").slice(0, 12);
const partAllowsMultiple = (q: AskQuestionPart, choices = partChoices(q)) => q.multiSelect === true && choices.length > 1;
const partAnswered = (q: AskQuestionPart, picks: Picks, texts: Texts) => (picks[q.id]?.length ?? 0) > 0 || !!texts[q.id]?.trim();

/**
 * The answers to several questions as one typed reply (the shell's channel carries one choice and one text):
 * a numbered line per question with what was picked and what was written.
 */
export function formatAnswers(parts: AskQuestionPart[], picks: Picks, texts: Texts): string {
  const short = (s: string, n: number) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
  const lines = (promptMax: number) => parts.map((q, i) => {
    const labels = partChoices(q).filter((ch) => picks[q.id]?.includes(ch.id)).map((ch) => ch.label);
    const said = [labels.join(", "), short(texts[q.id] ?? "", PART_TEXT_MAX)].filter(Boolean).join(" — ");
    return `${i + 1}. ${short(q.prompt, promptMax)}: ${said || "(no answer)"}`;
  }).join("\n");
  for (const max of [160, 80, 40]) {
    const out = lines(max);
    if (out.length <= ANSWER_TEXT_MAX) return out;
  }
  // Let the form detect overflow instead of dropping someone's selections or final answers.
  return lines(40);
}

const picked: JSX.CSSProperties = { background: "var(--agent-wash)", color: "var(--agent-ink)", boxShadow: "inset 0 0 0 1.5px var(--agent)" };
const mark: JSX.CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", width: 13, height: 13, flex: "none", border: "1.5px solid currentColor" };

function QuestionPart({ q, n, total, picks, texts, busy, readOnly, onPick, onText, onCompose }: {
  q: AskQuestionPart; n: number; total: number; picks: string[]; texts: string; busy: boolean; readOnly: boolean;
  onPick: (id: string) => void; onText: (t: string) => void; onCompose: (on: boolean) => void;
}) {
  const choices = partChoices(q);
  const multi = partAllowsMultiple(q, choices);
  const labelId = useId();
  // Radios are one tab stop: the arrows move through them (and pick), as in a native group.
  const arrows = (e: KeyboardEvent) => {
    if (multi) return;
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    const all = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = all[(at + step + all.length) % all.length];
    if (!next) return;
    e.preventDefault();
    next.focus();
    next.click();
  };
  return (
    <div class="ask-part" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-15)", minWidth: 0 }}>
      <div id={labelId} style={{ fontSize: "var(--fs-sm)", fontWeight: "var(--fw-semibold)", overflowWrap: "anywhere" }}>
        {total > 1 && <span class="num muted" style={{ fontWeight: "var(--fw-medium)", marginRight: "var(--sp-15)" }}>{n} of {total}</span>}
        {numbersMasked(q.prompt)}
        {multi && <span class="muted" style={{ fontWeight: "var(--fw-regular)" }}> (pick any)</span>}
      </div>
      {choices.length > 0 && (
        <div class="ask-choices" role={multi ? "group" : "radiogroup"} aria-labelledby={labelId} onKeyDown={arrows}>
          {choices.map((ch, i) => {
            const on = picks.includes(ch.id);
            const tab = multi || on || (!picks.length && i === 0) ? 0 : -1;
            return (
              <button key={ch.id} type="button" class="ask-choice ask-option" role={multi ? "checkbox" : "radio"} aria-checked={on} tabIndex={tab} disabled={busy}
                style={{ ...(on ? picked : {}), ...(ch.description ? { borderRadius: "var(--r-xl)", alignItems: "flex-start" } : {}) }} onClick={() => onPick(ch.id)}>
                <span aria-hidden="true" style={{ ...mark, borderRadius: multi ? 3 : "50%", marginTop: ch.description ? 2 : 0 }}>
                  {on && (multi ? <Icon name="check" size={9} stroke={2} /> : <span style={{ width: 5, height: 5, borderRadius: "var(--r-round)", background: "currentColor" }} />)}
                </span>
                <span style={{ display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
                  <span>{numbersMasked(ch.label)}{ch.recommended && <span class="ask-rec" style={{ marginLeft: "var(--sp-15)", fontSize: "var(--fs-micro)", fontWeight: "var(--fw-semibold)", color: "var(--ok-ink)" }}>Recommended</span>}</span>
                  {ch.description && <span class="muted" style={{ fontSize: "var(--fs-meta)", whiteSpace: "normal" }}>{numbersMasked(ch.description)}</span>}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {q.allowText === true && (
        <div class="ask-text">
          <input class="inp" aria-label={`${choices.length ? "Or write an answer" : "Your answer"}: ${numbersMasked(q.prompt)}`} placeholder={choices.length ? "Or write an answer" : "Your answer"} value={texts} maxLength={PART_TEXT_MAX} disabled={busy && !readOnly} readOnly={readOnly}
            onInput={(e) => onText(e.currentTarget.value.slice(0, PART_TEXT_MAX))}
            onCompositionStart={() => onCompose(true)}
            onCompositionEnd={(e) => { onText(e.currentTarget.value.slice(0, PART_TEXT_MAX)); onCompose(false); }} />
        </div>
      )}
    </div>
  );
}

function questionScope(c: Controller): string {
  const ctx = (c as Partial<Controller>).mini?.context;
  return JSON.stringify([c.state?.conv?.id, ctx?.account, ctx?.org, ctx?.workspace, ctx?.project]);
}

interface Written { text: string; picks: Picks; texts: Texts }
const NOTHING_WRITTEN: Written = { text: "", picks: {}, texts: {} };
/** Answers begun and not sent, by question: the card goes when the person opens another chat to look something up. */
const unsentAnswers = keptWords<Written>();

/** The model asked you something (ask_user): its choices as chips, a short answer box, Cancel. Answered through the shell. */
export function AskCard({ step, c }: { step: Step; c: Controller }) {
  const scope = questionScope(c);
  const id = JSON.stringify([scope, step.id, step.request]);
  return <QuestionCard key={id} id={id} step={step} c={c} scope={scope} />;
}

function QuestionCard({ id, step, c, scope }: { id: string; step: Step; c: Controller; scope: string }) {
  const active = useRef(true);
  const owner = useRef(c);
  owner.current = c;
  useLayoutEffect(() => {
    active.current = true;
    const off = (c as Partial<Controller>).mini?.on?.("context", () => {
      if (questionScope(c) !== scope) active.current = false;
    });
    return () => { active.current = false; off?.(); };
  }, [c, scope]);
  const current = () => active.current && owner.current === c && questionScope(c) === scope;
  const requests = () => { if (current()) openRequests(c, step.request); };
  const ask = step.ask;
  const kind = ask?.waitFor?.kind;
  const choices = (ask?.choices ?? []).filter((x) => x && typeof x.id === "string" && typeof x.label === "string").slice(0, 12);
  // Several questions travel back as one typed reply, so they are shown only when the question takes text; otherwise the
  // headline question stands alone, as on hosts that show only one.
  const parts = ask?.allowText === true ? (ask.questions ?? []).filter((q) => q && typeof q.id === "string" && typeof q.prompt === "string").slice(0, MAX_PARTS) : [];
  const multi = parts.length > 0;
  // A hand-off (sign in, then Done) has nothing to pick or type. Text only when the question takes it: the shell refuses a
  // typed answer to any other (bridgeMsg's `allowText === true`).
  const handoff = !!kind && !choices.length && ask?.allowText !== true;
  const allowText = !handoff && ask?.allowText === true;
  const [begun] = useState(() => unsentAnswers.get(c, id) ?? NOTHING_WRITTEN);
  const [text, setText] = useState(begun.text);
  const [picks, setPicks] = useState<Picks>(begun.picks);
  const [texts, setTexts] = useState<Texts>(begun.texts);
  const [state, setState] = useState<{ busy?: string; error?: string; done?: string; unconfirmed?: { message: string; choice?: string } }>({});
  const submitted = useRef(false);
  const canEdit = () => current() && !submitted.current;
  // An answered question has nothing left to press: the keyboard goes on in the message box.
  const root = useRef<HTMLDivElement>(null);
  useKeepFocus(root, messageBox, { whenBack: true });
  const latest = useRef<{ text: string; picks: Picks; texts: Texts; composing: boolean }>({ ...begun, composing: false });
  /** What is written so far waits for the card to come back; words that look like a key or password are not held on to. */
  const keep = () => {
    const { text, picks, texts } = latest.current;
    const words = [text, ...Object.values(texts)].join("\n");
    unsentAnswers.set(c, id, looksLikeSecret(words) || (!words.trim() && !Object.values(picks).some((p) => p.length)) ? undefined : { text, picks, texts });
  };
  const [composing, setComposing] = useState(false);
  const compose = (on: boolean) => {
    if (!canEdit()) return;
    latest.current.composing = on;
    setComposing(on);
  };
  const shellHere = inShell() && !!step.request;
  const send = async (decision: "answer" | "deny", reply: QuestionReply = {}, what: string = decision) => {
    if (!step.request || !canEdit() || (decision === "answer" && latest.current.composing)) return;
    if (decision === "answer" && !reply.choiceId && !reply.done && !reply.text?.trim()) {
      setState({ error: choices.length ? "Pick a choice or write an answer." : "Write an answer." });
      return;
    }
    submitted.current = true;
    setState({ busy: what });
    const r = await answerQuestion(step.request, decision, reply);
    if (r.ok) unsentAnswers.set(c, id, undefined);
    if (!current()) return;
    if (r.ok) setState({ done: decision === "deny" ? "Cancelled. The agent carries on without an answer." : "Answered. The agent carries on…" });
    else if (r.unconfirmed && !ask?.waitFor) {
      // Keep this card claimed. Being unable to confirm an answer is not permission to send it or cancel again.
      setState({ unconfirmed: {
        message: decision === "deny" ? "Mini could not confirm the cancellation." : "Mini could not confirm the answer.",
        choice: choices.find(ch => ch.id === reply.choiceId)?.label,
      } });
    } else {
      submitted.current = false;
      setState({ error: r.error });
      if (r.fallback) requests();
    }
  };
  const readOnly = !!state.unconfirmed;
  const busy = !!state.busy || !!state.done || readOnly;
  const clearError = () => { if (state.error) setState({}); };
  const pick = (q: AskQuestionPart, id: string) => {
    if (!canEdit()) return;
    const prev = latest.current.picks;
    const had = prev[q.id] ?? [];
    setPicked(q, !partAllowsMultiple(q) ? [id] : had.includes(id) ? had.filter(x => x !== id) : [...had, id]);
  };
  const setPicked = (q: AskQuestionPart, selected: string[]) => {
    if (!canEdit()) return;
    const next = { ...latest.current.picks, [q.id]: selected };
    latest.current.picks = next;
    setPicks(next);
    keep();
    clearError();
  };
  const writeText = (value: string) => {
    if (!canEdit()) return;
    latest.current.text = value.slice(0, ANSWER_TEXT_MAX);
    setText(latest.current.text);
    keep();
    clearError();
  };
  const writePart = (id: string, value: string) => {
    if (!canEdit()) return;
    latest.current.texts = { ...latest.current.texts, [id]: value };
    setTexts(latest.current.texts);
    keep();
    clearError();
  };
  const unanswered = (picked: Picks, written: Texts) =>
    parts.filter(q => (partChoices(q).length > 0 || q.allowText === true) && !partAnswered(q, picked, written)).length;
  const missing = unanswered(picks, texts);
  const sendAll = () => {
    if (!canEdit() || latest.current.composing) return;
    const { picks, texts } = latest.current;
    const stillMissing = unanswered(picks, texts);
    if (stillMissing) {
      setState({ error: parts.length === 1 ? "Pick a choice or write an answer." : `Answer every question first (${parts.length - stillMissing} of ${parts.length} answered).` });
      return;
    }
    const text = formatAnswers(parts, picks, texts);
    if (text.length > ANSWER_TEXT_MAX) {
      setState({ error: "These answers are too long to send together. Shorten the text or select fewer options. This reply was not sent." });
      return;
    }
    void send("answer", { text }, "all");
  };
  // In a team, a teammate can be asked too. What they answer is filled in here for the person to send, never sent for them.
  const askParts: AskPart[] = multi ? parts.map((q) => ({ id: q.id, prompt: q.prompt, choices: partChoices(q), many: partAllowsMultiple(q), text: q.allowText === true }))
    : [{ prompt: ask?.prompt ?? "", choices, many: false, text: allowText }];
  const team = useAskHere(c, step, askParts, shellHere && !state.done && !kind, (part, reply) => {
    const picked = (reply.picks ?? []).flatMap((i) => part.choices[i] ?? []), ids = picked.map((x) => x.id);
    if (part.id === undefined) {
      // A choice with a remark goes in as words, whole: the remark alone would lose what they chose.
      if (reply.text) { writeText([...picked.map((x) => x.label), reply.text].join(". ")); const box = root.current?.querySelector<HTMLInputElement>(".ask-text input"); box?.focus(); landWords(box); }
      return;
    }
    const q = parts.find((x) => x.id === part.id);
    if (!q) return;
    if (ids.length) setPicked(q, ids);
    landWords(root.current?.querySelectorAll<HTMLElement>(".ask-part")[parts.indexOf(q)]);
    if (part.text && reply.text) writePart(q.id, reply.text.replace(/\s+/g, " ").slice(0, PART_TEXT_MAX));
  });
  const typed = multi ? Object.values(texts).join("\n") : text;
  // Round two hundred and fifty-four: the agent's own words (its question, each part's question, every choice's label and
  // description) are shown with a card or routing number masked (`numbersMasked`), as the request card shows a call's; the
  // choice sent is its id and a typed reply quotes them as written (`formatAnswers`), so nothing the shell is sent changes.
  const prompt = ask?.prompt === undefined ? undefined : numbersMasked(ask.prompt);
  // A question in paragraphs: the first is the question, the rest says more under it.
  const [head, ...more] = prompt?.split(/\n\s*\n/) ?? [];
  const sub = [kind ? `${WAIT_LABEL[kind] ?? "Needs you"}${handoff ? ", then press Done." : ", then answer to let it carry on."}` : "", shellHere ? expiresIn(step.requestExpiresAt) : `Answer in Requests. ${expiresIn(step.requestExpiresAt)}`].filter(Boolean).join(" ");
  return (
    <div ref={root} class="req ask-card" role="group" aria-label={`The agent asks: ${prompt ?? "a question"}`} tabIndex={-1} data-waits={step.id}>
      <Dot />
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
        <div>
          <div class="q">{head ?? "The agent has a question"}</div>
          {more.map((t) => <div key={t} class="ask-more">{t}</div>)}
          {sub.trim() && <div class="sub">{sub}</div>}
        </div>
        {shellHere && !state.done && multi && (
          <form class="ask-parts" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }} onSubmit={(e) => { e.preventDefault(); sendAll(); }}>
            {parts.map((q, i) => (
              <QuestionPart key={q.id} q={q} n={i + 1} total={parts.length} picks={picks[q.id] ?? []} texts={texts[q.id] ?? ""} busy={busy} readOnly={readOnly} onPick={(id) => pick(q, id)}
                onText={(t) => writePart(q.id, t)} onCompose={compose} />
            ))}
            <div class="ask-acts">
              <Button type="submit" size="sm" kind="primary" disabled={busy || composing}>{state.busy === "all" ? "Sending…" : parts.length === 1 ? "Send answer" : "Send answers"}</Button>
              <Button size="sm" kind="ghost" disabled={busy} onClick={() => void send("deny", {}, "deny")}>{state.busy === "deny" ? "Cancelling…" : "Cancel"}</Button>
              {team.button}
              {parts.length > 1 && <span class="muted num" style={{ fontSize: "var(--fs-meta)" }}>{parts.length - missing} of {parts.length} answered</span>}
              <span style={{ flex: 1 }} />
              <LinkButton onClick={requests}>Open in Requests</LinkButton>
            </div>
          </form>
        )}
        {shellHere && !state.done && !multi && (
          <>
            {choices.length > 0 && (
              <div class="ask-choices" role="group" aria-label="Choices">
                {choices.map((ch) => (
                  <button type="button" class="ask-choice" disabled={busy || composing} aria-busy={state.busy === `choice:${ch.id}` || undefined}
                    onClick={() => {
                      const text = latest.current.text;
                      void send("answer", { choiceId: ch.id, ...(allowText && text.trim() ? { text } : {}) }, `choice:${ch.id}`);
                    }}>
                    {state.busy === `choice:${ch.id}` && <Spinner size={10} />}{numbersMasked(ch.label)}
                  </button>
                ))}
              </div>
            )}
            {allowText && (
              <form class="ask-text" onSubmit={(e) => { e.preventDefault(); void send("answer", { text: latest.current.text }, "text"); }}>
                <input class="inp" aria-label={choices.length ? "Or write an answer" : "Your answer"} placeholder={choices.length ? "Or write an answer" : "Your answer"} value={text} maxLength={ANSWER_TEXT_MAX} disabled={busy && !readOnly} readOnly={readOnly}
                  onInput={(e) => writeText(e.currentTarget.value)}
                  onCompositionStart={() => compose(true)}
                  onCompositionEnd={(e) => { writeText(e.currentTarget.value); compose(false); }} />
                <Button type="submit" size="sm" kind="primary" disabled={busy || composing || !text.trim()}>{state.busy === "text" ? "Sending…" : "Send"}</Button>
              </form>
            )}
            <div class="ask-acts">
              {handoff && <Button size="sm" kind="primary" disabled={busy} onClick={() => void send("answer", { done: true }, "done")}>{state.busy === "done" ? "Sending…" : "Done"}</Button>}
              <Button size="sm" kind="ghost" disabled={busy} onClick={() => void send("deny", {}, "deny")}>{state.busy === "deny" ? "Cancelling…" : "Cancel"}</Button>
              {team.button}
              <span style={{ flex: 1 }} />
              <LinkButton onClick={requests}>Open in Requests</LinkButton>
            </div>
          </>
        )}
        {shellHere && !state.done && allowText && (multi ? parts.some((q) => q.allowText === true) : true) && (looksLikeSecret(typed)
          ? <div class="ask-note ask-warn" role="status"><Icon name="warn" size={12} /> This looks like a key or password. The agent sees it as plain text: send it only if you mean to.</div>
          : <div class="muted ask-note">Never type passwords here.</div>)}
        {team.below}
        {state.done && <div class="muted ask-note" role="status"><Icon name="check" size={12} /> {state.done}</div>}
        {state.error && <div class="ask-error" role="alert">{state.error}</div>}
        {state.unconfirmed && <div class="ask-error" role="alert">
          {state.unconfirmed.message}{state.unconfirmed.choice && <div>Choice: {numbersMasked(state.unconfirmed.choice)}</div>}
          <div>Check the request before answering again.</div>
        </div>}
      </div>
      {!shellHere && <Button kind="primary" size="sm" onClick={requests}>Answer</Button>}
    </div>
  );
}
