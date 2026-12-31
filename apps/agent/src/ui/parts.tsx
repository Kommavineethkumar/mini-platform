import { PROJECT_WAITS } from "../core/hook-projects";
import { costNote, costTip } from "../core/pricing";
// Shared pieces of the Agent UI: run bodies (steps, requests, streaming text, sources, retry and continue). The composer
// lives in Composer.tsx, the question and request cards in AskCard.tsx, the small helpers in common.tsx; all are
// re-exported here so older imports keep working.
import { Banner, Button, Condensed, Icon, IconButton, IconSwapButton, LinkButton, Pill, Spinner, useZoomLevel } from "@mini/kit";
import { replyForZoom } from "./zoomModel";
import { createContext, type ComponentChildren, type JSX, type RefObject } from "preact";
import { useContext, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { useLook } from "./look";
import { runFoldsWork } from "../core/chat-mode";
import type { FanoutChild, Run, Step } from "../core/types";
import { AskCard, RequestCard, RiskPill } from "./AskCard";
import { ReceiptCard } from "./ReceiptCard";
import { reviewOf } from "../core/receipt";
import { SurfaceCard } from "./SurfaceCard";
import { TogetherCard } from "./TogetherCard";
import { pieceState, starterLive, type StartedState } from "./bots/startedWork";
import { dur, kTokens, openModelSettings, openRun, openView, PlanHelp, toastError } from "./common";
import { withoutBlock } from "../core/compare";
import { plainFailure } from "../core/failureWords";
import { noAnswer, runFailure } from "./runFailure";
import { OtherModel, WaitWords } from "./run/ModelDown";
import { stepTitleWords } from "../core/virtual-names";
import { mcpFailureWords } from "../core/mcpStepWords";
import type { Controller } from "./controller";
import { copyText, replyText } from "./copy";
import { ChatAnswerShare } from "./ChatAnswerShare";
import { ReplyWithTable, tableNamesSources } from "./CompareCard";
import { ResearchReport } from "./ResearchReport";
import { isResearchReport } from "./researchCite";
import { crewOn } from "../core/crew";
import { ATTACHMENT_RETRY_REVIEW, attachmentRetryNeedsReview, isAttachmentRejection } from "../core/resilience";
import { Sources } from "./AnswerSources";
import { PutBack } from "./PutBack";
import { ComingUpCard } from "./ComingUpCard";
import { MeetingOffers } from "./MeetingOffer";
import { RecipeOffers } from "./RecipeOffer";
import { TestRuns } from "./TestRuns";
import { CrewCard, leadRunOf } from "./CrewCard";
import { AgentFace } from "./agents/AgentFace";
import { AGENT_STATE_WORD, agentName, agentStateWord, failReason, fanoutChildId, fanoutLine, plainLine, roleName, withoutEngineIds } from "./agents/family";
import { AgentTime, AgentViewContext, familyRootId } from "./agents/view";
import { answeredLine, childAskLine, childRequests, heldStep, isApprovedLine, NO_ANSWER, ranOut, shownRunStatus, stepHeldOnPerson, withoutHeldStep, type ChildRequest } from "./childRequests";
import { DiffView } from "./DiffView";
import { FailedPlaces, commandFailed } from "./FailedPlaces";
import { openFileAt } from "./openPlace";
import { NumbersMasked, childMasked, linesMasked, shownMasked, stepTitleMasked, titleMasked, valueMasked } from "./numbersShown";
import { justSent, useActedSettle, useAnswerEnds } from "./motion";
import { HaltedCard } from "./HaltedCard";
import { bringLabel, crossingLabel, customsChipText, sendBackLabel } from "../core/memory/customs";
import { isHallway, roomOfContext } from "../core/memory/rooms";
import { BACKGROUND_WALL } from "../core/customs-lab";
import { CustomsNote } from "./CustomsNote";
import { CustomsBring } from "./CustomsBring";
import { ReplayRunContext, ReplayStepActions, useReplayStep } from "./ReplayStepEntry";
import { REVEAL_STEP, SUB_SHOWN, showStep, type StepAt } from "./stepJump";
import { StepCallLine } from "./copyCall";
import { imageFromOutput } from "./images";
import { MadeChips, OpenMade, useMade, useMadeInList } from "./MadeRow";
import { Markdown } from "./markdown";
import { AgentSaid, Noticed } from "./Noticed";
import { AppsUsed, Dot, useAppsUsed } from "./AppsUsed";
import { PlanCard, type PlanActions } from "./PlanCard";
import { ReviewCard, type ReviewFixOutcome } from "./PlanReviewCards";
import { exploreCounts, familySummary, groupSegments, groupSteps, isScript, stepFamily, stepsSpan, truncationLabel, type StepGroup } from "./run/model";
import { onToNew } from "./keyFocus";
import { LiveDur, RunClock, isLiveRun } from "./run/RunClock";
import { useFlowedText } from "./flow";
import { retryWords, runSummaryLine, stepCount } from "./run/summary";
import { ledgerParams, markWords, useTrustMarks, type TrustMark } from "./trustMark";
import { appIconSrc, batchGlyph, StepLead, stepAppId, stepGlyph } from "./stepIcons";

export { PRIVATE_CHIP, TodoList, TodoStrip, attIcon, chipIcon, chipLock, dur, kTokens, openInEditor, openModelSettings, openRequests, openRun, openView, toast, todoProgress, useCtl } from "./common";
export { chatMarkdown, runMarkdown } from "./export";
export { exploreCounts, familySummary, groupSegments, groupSteps, isExplore, stepFamily, truncationLabel, type StepFamily, type StepGroup, type TimelineItem } from "./run/model";
export { LiveDur, RunClock, useNow } from "./run/RunClock";
export { AskCard, RequestCard, RiskPill } from "./AskCard";
export { BudgetCard, Composer, ContextMeter, ENSEMBLE_INFO, IMODE_INFO, Queue, ensembleText, mentionItems, unknownSlash } from "./Composer";
export { DiffView } from "./DiffView";
export { PlanCard, ReviewCard } from "./PlanReviewCards";

// ---------------------------------------------------------------- formatting

export const STATUS_LABEL: Record<string, string> = { running: "Working", waiting: "Waiting for you", interrupted: "Interrupted", done: "Done", stopped: "Stopped", error: "Failed" };
export const STATUS_KIND: Record<string, "agent" | "ok" | "neutral" | "danger"> = { running: "agent", waiting: "agent", interrupted: "danger", done: "ok", stopped: "neutral", error: "danger" };

/** A run's state as a pill. `label` names it in other words (a sub-agent's, `AGENT_STATE_WORD`). */
export function StatusPill({ status, label }: { status: string; label?: string }) {
  return <Pill kind={STATUS_KIND[status] ?? "neutral"} dot={status === "running" || status === "waiting"}>{label ?? STATUS_LABEL[status] ?? status}</Pill>;
}

/**
 * Rows inside something that already spins (the side panel's live line, a sub-agent's card, an opened explore batch)
 * show a call in hand with a still mark, not a second spinner. The kit's spinner sets its `display` inline, so no rule can
 * hide it: the row leaves it out, and its icon carries a still ring instead (`StepLead`, `.smark[data-m="quiet"]`).
 */
export const QuietLiveSteps = createContext(false);

/**
 * The steps of a block whose sub-agent's request card is drawn right under the block (`RunBody`'s `ChildAskCard`). The
 * card heads itself "Worker needs your approval", so the step's row and the sub-agent's head above it do not say
 * "Waiting for you" again: the row drops its right-hand word, the head keeps the orange dot and the time (the word stays
 * for a screen reader).
 */
const NO_STEPS: ReadonlySet<string> = new Set();
export const CardBelow = createContext<ReadonlySet<string>>(NO_STEPS);

/**
 * A step's leading icon (stepIcons.tsx): the app's own icon when the step belongs to an installed app that has one, else
 * the glyph of what it did, with its state as a mark on the corner. A step that deletes, sends or publishes always shows
 * its glyph (`stepAppId`). `small` is the size of the side panel's and a
 * sub-agent card's rows. The colours are the stylesheet's (`.sicon[data-s]`, `.smark`).
 */
export function StepIcon({ s, step, c, small }: { s: Step["status"]; step?: Step; c?: Controller; small?: boolean }) {
  const quiet = useContext(QuietLiveSteps);
  const appId = step ? stepAppId(step, c?.state?.actions) : undefined;
  const host = c?.init?.hostUrl;
  return <StepLead glyph={step ? stepGlyph(step) : "tool"} status={s} quiet={quiet} small={small} src={appId && host ? appIconSrc(host, appId) : undefined} />;
}

const shortAction = (id = "") => id.replace(/\.v\d+$/, "");
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const firstStr = (o: Record<string, unknown>, ...keys: string[]): string | undefined => {
  for (const k of keys) if (typeof o[k] === "string" && (o[k] as string).trim()) return o[k] as string;
  return undefined;
};
function asText(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (typeof v === "string") return v;
  try {
    return JSON.stringify(v, null, 2) ?? String(v);
  } catch {
    return String(v);
  }
}

// ---------------------------------------------------------------- results

function isImage(v: unknown): string | undefined {
  const img = imageFromOutput(v, true);
  return img ? `data:${img.mediaType};base64,${img.data}` : undefined;
}

const RESULT_TEXT_CHARS = 2000;
const RESULT_JSON_CHARS = 3000;
/** A box of plain text that scrolls: a named Tab stop, so that the keyboard can scroll it too. */
const scrollBox = (label: string) => ({ role: "group", "aria-label": label, tabIndex: 0 }) as const;
const truncNote = (shown: number, total: number) => <div class="out-trunc muted" role="note">{truncationLabel(shown, total)}</div>;

/**
 * A step's input or result. `masked` (round two hundred and thirty; the Inspector and the run inspector): a card or routing
 * number in it is shown masked (`linesMasked`, `valueMasked`) before it is cut; the link still opens the address as written.
 */
export function ResultView({ value, masked, label = "Result" }: { value: unknown; masked?: boolean; label?: string }) {
  if (value === undefined || value === null) return null;
  const img = isImage(value);
  if (img) return <img src={img} alt="Result" style={{ maxWidth: 240, maxHeight: 140, borderRadius: "var(--r-md)", boxShadow: "var(--canvas-shadow)" }} />;
  if (typeof value === "string") {
    const text = masked ? linesMasked(value) : value;
    const cut = text.length > RESULT_TEXT_CHARS;
    return <div class="result" {...scrollBox(label)}><pre>{cut ? `${text.slice(0, RESULT_TEXT_CHARS)}…` : text}</pre>{cut && truncNote(RESULT_TEXT_CHARS, text.length)}</div>;
  }
  const o = value as Record<string, unknown>;
  const url = typeof o.url === "string" && /^https?:/.test(o.url) ? o.url : undefined;
  let json = "";
  try {
    json = JSON.stringify(masked ? valueMasked(value) : value, null, 2);
  } catch {
    json = String(value);
  }
  const cut = json.length > RESULT_JSON_CHARS;
  const linkText = typeof o.title === "string" ? o.title : url;
  return (
    <div class="result" {...scrollBox(label)}>
      {url && <div style={{ marginBottom: "var(--sp-1)" }}><a href={url} target="_blank" rel="noopener noreferrer">{masked ? shownMasked(linkText) : linkText}</a></div>}
      <pre>{cut ? json.slice(0, RESULT_JSON_CHARS) + "\n…" : json}</pre>
      {cut && truncNote(RESULT_JSON_CHARS, json.length)}
    </div>
  );
}

const CLIP_CHARS = 20_000;

/** Long text cut to a few lines, with a way to see the rest. */
function Clip({ text, lines, more = "Show more", term }: { text: string; lines: number; more?: string; term?: boolean }) {
  const [all, setAll] = useState(false);
  const body = text.length > CLIP_CHARS ? text.slice(0, CLIP_CHARS) + "\n…" : text;
  const rows = body.split("\n");
  const cut = rows.length > lines;
  const pre: JSX.CSSProperties = term
    ? { margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontFamily: "var(--mono)", fontSize: "var(--fs-meta)", lineHeight: "var(--lh)", maxHeight: all ? 420 : undefined, overflow: "auto" }
    : { margin: 0, maxHeight: all ? 420 : undefined, overflow: "auto" };
  return (
    <>
      <pre style={pre} {...(all ? scrollBox("All of the text") : {})}>{cut && !all ? rows.slice(0, lines).join("\n") : body}</pre>
      {cut && <LinkButton tone="muted" expanded={all} style={{ alignSelf: "flex-start" }} onClick={() => setAll(!all)}>{all ? "Show less" : `${more} (${rows.length - lines} more line${rows.length - lines === 1 ? "" : "s"})`}</LinkButton>}
    </>
  );
}

/**
 * Says how much of a step's output is on screen when it was shortened ("Showing first X of Y chars") and, when the
 * whole output was kept out of band, opens it in full. The viewer's code is fetched when the button is pressed, not
 * with the chat. The button stays in place and enabled while that happens, so the viewer hands focus back to it on
 * close, and pressing it again after a failed fetch tries once more.
 *
 * `masked` (round two hundred and thirty-three): the viewer shows the output, its matching lines and what Copy copies with
 * each card or routing number masked, as the row it opens from does. It follows the row: since round two hundred and
 * thirty-six the thread's rows are masked too, so the viewer is masked wherever a row opens it; the output as stored, and
 * what is exported, keep it as written.
 */
interface OutputNoteProps { step: Step; shown: number; c?: Controller; masked?: boolean }

export function OutputNote(props: OutputNoteProps) {
  return <StepOutputNote key={props.step.outputRef ?? null} {...props} />;
}

function StepOutputNote({ step, shown, c, masked }: OutputNoteProps) {
  // undefined: closed. "loading" and "failed": the fetch of the viewer's code. Otherwise the viewer, open.
  const [view, setView] = useState<{ Viewer: typeof import("./run/OutputViewer").OutputViewer } | "loading" | "failed" | undefined>();
  const kv = c?.store?.kv;
  const label = truncationLabel(shown, step.outputChars);
  const ref = kv ? step.outputRef : undefined;
  if (!label && !ref) return null;
  const open = () => {
    if (view && view !== "failed") return;
    setView("loading");
    import("./run/OutputViewer").then((m) => setView({ Viewer: m.OutputViewer }), () => setView("failed"));
  };
  return (
    <div class="out-note" style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "var(--sp-2)", fontSize: "var(--fs-meta)" }}>
      {label && <span class="out-trunc muted" role="note" style={{ display: "inline-flex", alignItems: "center", gap: "var(--sp-1)" }}><Icon name="info" size={12} />{label}</span>}
      {ref && <LinkButton haspopup="dialog" busy={view === "loading"} onClick={open}>{view === "loading" ? "Opening…" : "View full output"}</LinkButton>}
      {view === "failed" && <span role="alert" style={{ color: "var(--danger)" }}>The full output could not be opened. Try again.</span>}
      {typeof view === "object" && ref && kv && <view.Viewer store={kv} outputRef={ref} title={masked ? stepTitleMasked(step) : step.title} totalChars={step.outputChars} masked={masked} onClose={() => setView(undefined)} />}
    </div>
  );
}

// ---------------------------------------------------------------- step views by family

const TERM_LINES = 40;
const READ_LINES = 12;

const terminalOut = (step: Step): string => {
  const o = rec(step.output);
  return typeof step.output === "string" ? step.output : [firstStr(o, "stdout"), firstStr(o, "stderr"), firstStr(o, "output", "text")].filter(Boolean).join("\n") || (step.output !== undefined && step.output !== null ? asText(step.output) : "");
};

function TerminalView({ step, masked }: { step: Step; masked?: boolean }) {
  const i = rec(step.input);
  const o = rec(step.output);
  const written = firstStr(i, "command", "cmd", "script", "text") ?? "";
  // Masked (round two hundred and thirty), the command and its output are shown masked, and so is what Copy command and
  // output copies for a person to read; Copy command alone copies the command as written, to run it again.
  const command = masked ? linesMasked(written) : written;
  const out = masked ? linesMasked(terminalOut(step)) : terminalOut(step);
  const code = [o.exitCode, o.exit_code, o.code].find((x) => typeof x === "number") as number | undefined;
  return (
    <div class="term-view" style={{ borderRadius: "var(--r-md)", background: "var(--term-bg)", color: "var(--term-ink)", padding: "var(--sp-2) var(--sp-25)", display: "flex", flexDirection: "column", gap: "var(--sp-15)", minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: "var(--sp-2)" }}>
        <code style={{ flex: 1, minWidth: 0, paddingBlock: "var(--sp-1)", fontSize: "var(--fs-meta)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}><span aria-hidden="true" style={{ opacity: 0.6 }}>$ </span>{command || shortAction(step.action)}</code>
        {code !== undefined && <Pill kind={code === 0 ? "ok" : "danger"}>exit {code}</Pill>}
        {(command || out) && <IconSwapButton icon="copy" activeIcon="check" label={out ? "Copy command and output" : "Copy command"} activeLabel="Copied" size={14} onClick={() => copyText(out ? [command && `$ ${command}`, out].filter(Boolean).join("\n") : `$ ${written}`)} />}
      </div>
      {out && <Clip text={out} lines={TERM_LINES} more="Show all" term />}
      {commandFailed(step.status, code) && <FailedPlaces command={written} output={terminalOut(step)} masked={masked} />}
    </div>
  );
}

function countOf(output: unknown): string {
  if (Array.isArray(output)) return `${output.length} item${output.length === 1 ? "" : "s"}`;
  if (typeof output === "string") {
    const n = output.split("\n").length;
    return n > 1 ? `${n} lines` : "";
  }
  const o = rec(output);
  for (const [k, noun] of [["matches", "match"], ["results", "result"], ["items", "item"], ["notes", "note"], ["files", "file"]] as const) {
    const v = o[k];
    if (Array.isArray(v)) return `${v.length} ${noun}${v.length === 1 ? "" : noun === "match" ? "es" : "s"}`;
  }
  return "";
}

function ReadView({ step, masked }: { step: Step; masked?: boolean }) {
  const i = rec(step.input);
  const written = firstStr(i, "path", "url", "query", "q", "id", "title", "name");
  const target = masked && written !== undefined ? shownMasked(written) : written;
  const count = countOf(step.output);
  const img = isImage(step.output);
  return (
    <div class="read-view" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)", minWidth: 0 }}>
      {(target || count) && (
        <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", fontSize: "var(--fs-meta)", color: "var(--muted)", minWidth: 0 }}>
          <Icon name="search" size={12} />
          {target && <span style={{ fontFamily: "var(--mono)", color: "var(--ink)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={target}>{target}</span>}
          {count && <span style={{ flex: "none", fontFamily: "var(--sans)" }}>{count}</span>}
        </div>
      )}
      {img ? <ResultView value={step.output} /> : step.output !== undefined && step.output !== null && <div class="result" style={{ display: "flex", flexDirection: "column" }}><Clip text={masked ? linesMasked(asText(valueMasked(step.output))) : asText(step.output)} lines={READ_LINES} /></div>}
    </div>
  );
}

function McpView({ step, masked }: { step: Step; masked?: boolean }) {
  const [, server = "", ...rest] = shortAction(step.action).split(".");
  const args = Object.entries(rec(step.input)).filter(([, v]) => v !== undefined && v !== null && v !== "");
  return (
    <div class="mcp-view" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-15)", minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-15)", minWidth: 0 }}>
        {server && <Pill kind="agent" icon="server">{server}</Pill>}
        <span style={{ fontFamily: "var(--mono)", fontSize: "var(--fs-meta)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{rest.join(".") || (masked ? shownMasked(step.title) : step.title)}</span>
      </div>
      {args.length > 0 && (
        <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "minmax(60px, max-content) 1fr", columnGap: "var(--sp-25)", rowGap: "var(--sp-05)", fontSize: "var(--fs-meta)" }}>
          {args.slice(0, 12).map(([k, v]) => {
            const shown = masked ? valueMasked(v) : v;
            const s = (typeof shown === "string" ? shown : asText(shown)).replace(/\s+/g, " ");
            return (
              <>
                <dt style={{ color: "var(--muted)", fontFamily: "var(--mono)" }}>{k}</dt>
                <dd style={{ margin: 0, overflowWrap: "anywhere" }}>{s.length > 200 ? s.slice(0, 199) + "…" : s}</dd>
              </>
            );
          })}
        </dl>
      )}
      {step.output !== undefined && step.output !== null && (isImage(step.output) ? <ResultView value={step.output} /> : <div class="result" style={{ display: "flex", flexDirection: "column" }}><Clip text={masked ? linesMasked(asText(valueMasked(step.output))) : asText(step.output)} lines={READ_LINES} /></div>)}
    </div>
  );
}

// Round two hundred and twenty-four: a step's diff in the thread once it ran is shown as the request card shows it, with a
// card or routing number masked (`maskNumbers`); Open in Editor still opens the real path.
function EditView({ step, run, c, masked }: { step: Step; run?: Run; c?: Controller; masked?: boolean }) {
  const open = c ? (path: string, line?: number) => { openFileAt(c, path, line, undefined, undefined, run); } : undefined;
  if (step.diff) return <DiffView diff={step.diff} onOpenInEditor={open} maskNumbers />;
  const i = rec(step.input);
  const content = firstStr(i, "content", "text", "body", "markdown");
  if (content === undefined) return <GenericView step={step} masked={masked} />;
  const isNew = /\.create\b/.test(shortAction(step.action));
  const path = firstStr(i, "path");
  return <DiffView diff={{ path: path ?? firstStr(i, "title", "name") ?? step.title, afterText: content, ...(isNew ? { isNew: true } : {}) }} onOpenInEditor={path ? open : undefined} maskNumbers />;
}

function GenericView({ step, masked }: { step: Step; masked?: boolean }) {
  return (
    <>
      {step.input !== undefined && Object.keys((step.input as object) ?? {}).length > 0 && (
        <div><div class="cap" style={{ marginBottom: 3 }}>Input</div><ResultView value={step.input} masked={masked} label="Input" /></div>
      )}
      {step.output !== undefined && <div><div class="cap" style={{ marginBottom: 3 }}>Result</div><ResultView value={step.output} masked={masked} /></div>}
    </>
  );
}

/** How many characters of a step's output its view puts on screen. */
function shownChars(step: Step, family: ReturnType<typeof stepFamily>): number {
  if (step.output === undefined || step.output === null) return 0;
  if (family === "command") return Math.min(terminalOut(step).length, CLIP_CHARS);
  if (family === "read" || family === "page" || family === "mcp") return Math.min(asText(step.output).length, CLIP_CHARS);
  return Math.min(asText(step.output).length, typeof step.output === "string" ? RESULT_TEXT_CHARS : RESULT_JSON_CHARS);
}

const SUB_LOST = "The run that started it ended before it reported back.";

/**
 * The engine's note to the parent model about a read-only sub-agent (core/subagents.ts `READ_ONLY_CHILD`, the same words;
 * a test holds them equal). It heads the stored report, so the card's report line read it instead of what the sub-agent
 * said ("The sub-agent could only read; it had none of your tools…"): it is for the model, and is left out here, as the
 * step's summary (`reportSummary`) leaves it out.
 */
export const READ_ONLY_NOTE = "The sub-agent could only read; it had none of your tools that change things. Anything it says it could not do is about its tools, not yours.";

/**
 * Where the engine cuts a sub-agent's report (core/loop.ts, through `reportSummary`): a sub-task's step summary keeps 80
 * characters of it, a parallel child's summary 200. The engine now cuts on a word and ends the cut in "…" itself; runs
 * stored before that carry the cut unmarked, often mid-word, at exactly that length.
 */
const STEP_REPORT_CHARS = 80;
const CHILD_REPORT_CHARS = 200;
/** The report line's tooltip stops here; the Agents list has the whole report. */
const SAID_TIP_CHARS = 300;

/**
 * A summary from a run stored before the engine marked its cuts: one exactly at the engine's limit that does not end a
 * sentence was cut there, so its last (likely half) word goes and the cut is marked. A summary that already ends in "…"
 * (the engine's own mark), is shorter than the limit, or ends in sentence punctuation is left as it is, so a complete
 * sentence is never marked and a marked cut is never marked twice.
 */
export function markCut(text: string, max: number): string {
  if (text.length !== max || /[.!?…)\]"'”’]$/.test(text)) return text;
  const space = text.lastIndexOf(" ");
  return `${(space > 0 ? text.slice(0, space) : text).replace(/[\s,;:]+$/, "")}…`;
}

/**
 * What a finished sub-task reported, as one line: the whole report when the step keeps it (the stylesheet ends the line
 * at the column's edge with an ellipsis), else the step's summary, whose cut is marked so it never ends mid-word.
 */
function subReport(step: Step, masked?: boolean): string {
  // Masked (round two hundred and thirty-six), a card or routing number in the report is masked before the line is cut.
  const shown = (text: string) => (masked ? shownMasked(text) : text);
  const full = (step.output as { report?: unknown } | null | undefined)?.report;
  if (typeof full === "string" && full.trim()) return withoutEngineIds(childLine(shown(full.replace(READ_ONLY_NOTE, ""))));
  if (!step.summary) return "";
  return withoutEngineIds(childLine(markCut(shown(step.summary.replace(/^\d+ steps? · /, "")), STEP_REPORT_CHARS)));
}

/** A sub-agent (or the bot a task was handed to): who it is, how it is going, its last steps, and a way to its trace. */
export function SubagentCard({ step, sub, c, all }: { step: Step; sub?: Run; c?: Controller; all?: boolean }) {
  const steps = (sub?.steps ?? []).filter((x) => x.kind === "tool");
  // The step a request card is showing for steps aside, so the request is said once.
  const shown = withoutHeldStep(all ? steps : steps.slice(-SUB_SHOWN), sub);
  // An unreadable starter is not evidence that unfinished work was lost.
  const starterId = sub?.parentRunId;
  const starter = starterId ? c?.state.runs[starterId] : undefined;
  const scopeNow = () => {
    const context = c?.mini?.context;
    return JSON.stringify([starterId, context?.account, context?.org, context?.workspace, context?.project]);
  };
  const scope = scopeNow();
  const [failedRead, setFailedRead] = useState<{ c: Controller; scope: string }>();
  const retryStarter = useRef<() => void>();
  const canRead = !!c && typeof c.loadRun === "function";
  useEffect(() => {
    if (!starterId || !canRead || starter) return;
    let live = true, pending = false;
    const current = () => live && scopeNow() === scope;
    const read = async () => {
      if (pending || !current() || c.state.runs[starterId]) return;
      pending = true;
      setFailedRead(undefined);
      let result: Run | undefined;
      try { result = await c.loadRun(starterId); } catch { /* no confirmed record */ }
      pending = false;
      if (current() && !result) setFailedRead({ c, scope });
    };
    retryStarter.current = () => void read();
    void read();
    return () => { live = false; retryStarter.current = undefined; };
  }, [c, starterId, !!starter, canRead, scope]);
  const state = pieceState(c && (starter || !starterId) ? starterLive(c.state, starter, Date.now()) : true, step.status, sub?.status);
  const unfinished = state === "running" || state === "waiting";
  const unconfirmed = unfinished && !!c && !!starterId && !starter;
  const unavailable = !canRead || (failedRead?.c === c && failedRead?.scope === scope);
  const visibleState = unconfirmed ? undefined : state;
  const going = unfinished && !unconfirmed;
  // Where numbers are masked (`NumbersMasked`: the thread, the Inspector, the run inspector), its name and report are too.
  const masked = useContext(NumbersMasked);
  // Round two hundred and fifty-one: its run's title is the task's first sentence cut on a word (core/store.ts `titleFrom`),
  // and the step's is the task cut at seventy characters, so a number either cut runs through is hidden (`titleMasked`).
  const name = masked ? (sub?.title !== undefined ? titleMasked(sub.title, rec(step.input).task) : stepTitleMasked(step)) : sub?.title ?? step.title;
  const t = sub?.tokens;
  const tokens = t ? t.inputTokens + t.outputTokens : 0;
  // The step count is drawn as a fan-out child's is ("2 steps", none at zero); tokens a screen reader still reads, on
  // screen they wait behind See steps.
  const stepCount = steps.length ? `${steps.length} step${steps.length === 1 ? "" : "s"}` : "";
  const counts = tokens > 0 ? `${kTokens(tokens)} tokens` : "";
  // Earlier steps are those before the window of last steps. The step a request card shows is left out before the
  // window is taken, so it neither takes a place in the window nor counts as an earlier one.
  const earlier = all ? 0 : Math.max(0, withoutHeldStep(steps, sub).length - SUB_SHOWN);
  const subRunId = step.subRunId;
  // Who it is, as a person reads it: the bot's name, else the role's. A role is also named only beside a bot's name.
  const who = agentName(c?.state?.convs, step.subRole, step.subBotId, step.subBotTitle);
  const role = roleName(step.subRole);
  const view = useContext(AgentViewContext);
  // Its request card is right under the block, headed "Worker needs your approval": the head keeps the dot and the time.
  const cardBelow = useContext(CardBelow);
  const quietWait = visibleState === "waiting" && cardBelow.has(step.id);
  // The list is the family of the run a person started, so a card inside a sub-agent's own steps points up to that run.
  const rootId = view && c ? familyRootId(c.state.runs, starterId ?? leadRunOf(c, step)?.id) : undefined;
  // What it reported, once it is done, as one muted line under its head (the row above it reads as the task only).
  const said = state === "done" ? subReport(step, masked) : "";
  return (
    <div class="sub-card" role="group" data-state={visibleState} data-going={going ? "" : undefined} aria-label={`${step.virtual === "handoff" ? "Handed to" : "Helper"}: ${step.subBotTitle ?? name}`}>
      <div class="sub-head">
        {c?.state
          ? <AgentFace s={c.state} role={step.subRole} botId={step.subBotId} id={step.id} kind={step.virtual === "handoff" ? "hand-off" : "sub-task"} state={visibleState} bare={unconfirmed} size="xs" />
          : <Icon name={step.virtual === "handoff" ? "agent" : "users"} size={14} color="var(--agent)" />}
        <b class="sub-name">{who}</b>
        {role && role !== who && <span class="sub-role">{role}</span>}
        {/* The state is a word, not a pill: muted, agent-ink while it waits on you, danger-ink when it failed or was lost (the stylesheet's). */}
        <span class={quietWait ? "sub-state visually-hidden" : "sub-state"} data-state={visibleState} role={unconfirmed ? "status" : undefined}>
          {unconfirmed ? unavailable ? "Status unconfirmed" : "Checking status…" : AGENT_STATE_WORD[state]}
        </span>
        {visibleState && <AgentTime class="run-clock" node={{ state: visibleState, startedAt: sub?.startedAt ?? step.startedAt, endedAt: sub?.endedAt ?? step.endedAt ?? (going ? undefined : starter?.endedAt) }} />}
        {stepCount && <span class="sub-count num">{stepCount}</span>}
        {counts && <span class="visually-hidden">{counts}</span>}
        {/* In the order they are drawn, so Tab reads them left to right: Cancel sub-agent and See steps, then View at the end. */}
        <span class="sub-acts">
          {unconfirmed && unavailable && canRead && <LinkButton tone="muted" onClick={() => retryStarter.current?.()}>Retry status</LinkButton>}
          {subRunId && c && (
            <span class="sub-more">
              {going && <LinkButton tone="muted" label={`Stop ${who}`} onClick={() => void c.requestStop(subRunId)}>Stop</LinkButton>}
              <LinkButton tone="muted" label={`See steps of ${name}`} onClick={() => openRun(c, subRunId)}>See steps</LinkButton>
            </span>
          )}
          {view && rootId && <LinkButton tone="muted" class="sub-view" label={`View ${who} in the agents list`} onClick={() => view(rootId, step.id)}>View</LinkButton>}
        </span>
      </div>
      {said && <div class="muted sub-said" title={said.length > SAID_TIP_CHARS ? `${said.slice(0, SAID_TIP_CHARS - 1)}…` : said}>{said}</div>}
      {state === "lost" && <div class="muted sub-lost">{SUB_LOST}</div>}
      {earlier > 0 && <div class="muted sub-earlier">{earlier} earlier step{earlier === 1 ? "" : "s"}</div>}
      {shown.length > 0 && (
        <div class="sub-steps" role="group" aria-label={`Steps of the helper: ${name}`}>
          <QuietLiveSteps.Provider value={true}>{shown.map((x) => <StepRow key={x.id} step={x} compact c={c} runId={sub?.id} />)}</QuietLiveSteps.Provider>
        </div>
      )}
    </div>
  );
}

const CHILD_STATE: Record<FanoutChild["status"], StartedState> = { running: "running", waiting: "waiting", interrupted: "interrupted", done: "done", error: "failed", stopped: "stopped" };

/**
 * A parallel child's state as the Agents list reads it: one that began and now asks the person waits for you, one that
 * has not begun is queued.
 */
export function fanoutChildState(child: Pick<FanoutChild, "status">, sub: Pick<Run, "status" | "steps"> | undefined): { state: StartedState; queued: boolean } {
  const said = CHILD_STATE[child.status] ?? "running";
  const state: StartedState = said === "running" && sub?.status === "waiting" ? "waiting" : said;
  return { state, queued: state === "waiting" && child.status === "waiting" && !sub?.steps.length };
}

/**
 * A sub-agent's report or progress as one plain line: markdown taken off, and the engine's own "Status: finished." lead
 * (meant for the parent model) left out; any other "Status: …" lead reads as a sentence.
 */
export function childLine(text: string | undefined): string {
  // A cut is marked on a whole word already (the engine's `reportSummary`, or `markCut` for an older run): its mark only
  // closes up to the word before it.
  const flat = plainLine(text).replace(/\s+…$/, "…");
  return flat.replace(/^((?:\d+ steps? · )?)Status: finished\.\s*/, "$1").replace(/^Status: (\S)/, (_, ch: string) => ch.toUpperCase());
}

/** One child of a parallel fan-out: its role, task, live status, steps, tokens and time, and the way to its trace. */
function FanoutChildCard({ child: given, stepId, c, rootId }: { child: FanoutChild; stepId: string; c?: Controller; rootId?: string }) {
  // Where numbers are masked (`NumbersMasked`: the thread, the Inspector, the run inspector), its task, report, last action
  // and error are too (round two hundred and thirty-nine), before the report is cut; the child itself is unchanged.
  const masked = useContext(NumbersMasked);
  const sub = given.subRunId ? c?.state.runs[given.subRunId] : undefined;
  // Round two hundred and sixty: its last action is read against its own run, so a number the engine's cut ran through is hidden.
  const child = masked ? childMasked(given, sub) : given;
  const subError = masked && sub?.error ? shownMasked(sub.error) : sub?.error;
  useEffect(() => {
    if (child.subRunId && c && !sub && typeof c.loadRun === "function") void c.loadRun(child.subRunId);
  }, [child.subRunId, !!sub]);
  const live = child.status === "running";
  const { state, queued } = fanoutChildState(child, sub);
  const steps = sub ? sub.steps.filter((x) => x.kind === "tool").length : undefined;
  const t = child.tokens ?? sub?.tokens;
  const tokens = t ? t.inputTokens + t.outputTokens : 0;
  const who = agentName(c?.state?.convs, child.role);
  const view = useContext(AgentViewContext);
  // The child as the Agents list knows it: its own id is unique only inside this step.
  const pieceId = fanoutChildId(stepId, child.id);
  // The report is clamped to a few lines here, so it is shown as plain words; the Agents list draws it in full.
  const report = childLine(child.summary && markCut(child.summary, CHILD_REPORT_CHARS));
  const acts = !!(view && rootId) || !!(child.subRunId && c);
  // Its request card is right under the block: the word is said there ("Worker needs your approval"), the dot stays here.
  const cardBelow = useContext(CardBelow);
  const quietWait = state === "waiting" && !queued && cardBelow.has(stepId);
  return (
    <li class={`fan-child ${child.status}`} data-status={child.status} aria-label={`${child.title ?? who}: ${child.task}`}>
      <div class="fan-head">
        {c?.state
          ? <AgentFace s={c.state} role={child.role} id={pieceId} state={state} queued={queued} size="xs" />
          : <Icon name="agent" size={12} color="var(--agent)" />}
        <span class="fan-name" title={child.title ? child.task : undefined}>{child.title ?? who}</span>
        <span class={quietWait ? "fan-status visually-hidden" : "fan-status"} data-state={state} data-queued={queued ? "" : undefined}>{agentStateWord({ state, queued })}</span>
      </div>
      {!child.title && <div class="fan-task" title={child.task}>{child.task}</div>}
      <div class="fan-meta muted num">
        <AgentTime class="run-clock" node={{ state, queued, startedAt: child.startedAt, endedAt: child.endedAt }} />
        {/* Counted as a single sub-agent's card counts: "2 steps", none at zero. */}
        {!!steps && <span>{steps} step{steps === 1 ? "" : "s"}</span>}
        {tokens > 0 && <span class="fan-tok">{kTokens(tokens)} tokens</span>}
      </div>
      {child.status === "error"
        // The state word beside the name says it failed: the reason line says why, without a "Failed:" of its own.
        ? <div class="fan-report error">{failReason(childLine(child.summary ?? subError)) || "The helper failed."}</div>
        : report ? <div class="fan-report">{report}</div>
        : live && child.lastAction ? <div class="fan-report muted">{withoutEngineIds(child.lastAction)}</div> : null}
      {/* The model and the links are the card's last row in every card, so the header is one line and the task starts at one height across a row of cards. */}
      {(child.model || acts) && (
        <div class="fan-foot">
          <span class="fan-model muted num" title={child.model}>{child.model}</span>
          {acts && (
            <span class="fan-acts">
              {child.subRunId && c && <LinkButton tone="muted" class="fan-trace" label={`See steps of ${child.title ?? `helper ${child.id}`}`} onClick={() => openRun(c, child.subRunId)}>See steps</LinkButton>}
              {view && rootId && <LinkButton tone="muted" label={`View ${child.title ?? who} in the agents list`} onClick={() => view(rootId, pieceId)}>View</LinkButton>}
            </span>
          )}
        </div>
      )}
    </li>
  );
}

/** `delegate_parallel`: every child side by side, each followed live. */
function FanoutCard({ step, runId, c }: { step: Step; runId?: string; c?: Controller }) {
  const kids = step.children ?? [];
  const state = c?.state;
  const parent = runId ? state?.runs[runId] : undefined;
  const now = Date.now();
  const liveStep = state && parent && parent.id === runId && step.status === "running" && starterLive(state, parent, now)
    ? parent.steps.find(s => s.id === step.id && s.status === "running") : undefined;
  // The parent's slot stays running while a child asks a question. Use only an already loaded,
  // exactly linked record for that slot; the header must not infer attention or activity from a name.
  const line = fanoutLine(kids.map(child => {
    if (child.status !== "running") return child;
    const slot = liveStep?.children?.find(k => k.id === child.id);
    const sub = child.subRunId ? state?.runs[child.subRunId] : undefined;
    if (slot?.status !== "running" || slot.subRunId !== child.subRunId || !sub || sub.id !== child.subRunId ||
        sub.parentRunId !== runId || sub.parentStepId !== step.id) return { status: "unconfirmed" };
    if (sub.status !== "waiting") return { status: sub.status };
    const pending = heldStep(sub, now);
    return { status: pending?.request && pending.ask && !pending.ask.waitFor ? "needs-answer" : "unconfirmed" };
  }));
  const view = useContext(AgentViewContext);
  const rootId = view && c ? familyRootId(c.state.runs, leadRunOf(c, step)?.id) : undefined;
  return (
    <div class="fan-card" role="group" aria-label={line ? `Helpers: ${line}` : "Helpers"}>
      <div class="fan-top">
        <Icon name="users" size={14} color="var(--agent)" />
        <b>{kids.length === 1 ? "1 helper" : `${kids.length} helpers`}</b>
        {line && <span class="muted num">{line}</span>}
      </div>
      <ul class="fan-grid">{kids.map((k) => <FanoutChildCard key={k.id} child={k} stepId={step.id} c={c} rootId={rootId} />)}</ul>
    </div>
  );
}

/**
 * Customs (labs): a step the run was stopped on at the border. Says which Room keeps the note (the person's own Room;
 * never the note itself) and offers two ways, both the person's press alone: bring that note into the run's Room, after
 * reading and editing it in a customs note (CustomsBring, round nineteen), or ask
 * in the other Room instead, through a customs note holding only their own question (CustomsNote). A stop for tool results
 * (a page or file this chat read in another Room) and replies made there says how many, and its press lets them into the
 * run's Room; once they are in, "Send it back to <Room>" walls them here again, with Undo (round thirteen).
 */
function CustomsStopRow({ step, c }: { step: Step; c?: Controller }) {
  const stop = step.customs!;
  const st = c?.state.customs?.[step.id];
  const ctxRunId = useContext(ReplayRunContext);
  const runId = ctxRunId ?? (c ? Object.values(c.state.runs).find((r) => r?.steps?.some((x) => x.id === step.id))?.id : undefined);
  const crossing = c?.state.customsCrossing?.stepId === step.id;
  // Round nineteen: a note's press opens the customs note to read and edit first (CustomsBring); results cross as before.
  const bringing = c?.state.customsBring?.stepId === step.id;
  const bring = () => (!runId ? undefined : stop.kind === "results" ? c?.bringAcross(runId, step.id) : c?.openBring(runId, step.id));
  // Round thirteen: what was brought across can be sent back; after a reload the chat on screen says whether it was.
  const results = stop.kind === "results";
  const admitted = !st && !!c && !!runId && results && !!c.customsAdmitted?.(runId, step.id);
  // Round twenty-four: a run in the hallway reads only what belongs to no Room. Every Room reads the hallway, so nothing is
  // brought into it; the one way is to ask in the Room that keeps it.
  const hallway = !!runId && isHallway(roomOfContext(c?.state.runs[runId]?.context)?.id);
  // Round twenty-six: a run no Agent window started (a schedule, a bot, another app's ask) keeps to the hallway too.
  const background = hallway && !!runId && c?.state.runs[runId]?.origin === "worker";
  // Round thirty-five: notes in Notes a run wrote in another Room are never brought across (they are Notes', not the
  // Agent's); the one way is to ask in that Room.
  // Round thirty-eight: workspace files a run wrote in another Room are the workspace's, so they are not brought across either.
  const files = stop.kind === "files";
  // Round forty-two: a tab or note the person put in another Room is theirs, in that Room; it is not brought across either.
  const panes = stop.kind === "panes";
  // Round forty-seven: a terminal session a run used in another Room stays there too.
  const terminal = stop.kind === "terminal";
  // Round fifty-three: an item in another app (a Board task, a recipe) a run wrote in another Room stays there too.
  const stores = stop.kind === "stores";
  // Round sixty-one: keys a bot kept in its working memory in another Room stay there too.
  const botmem = stop.kind === "botmem";
  const notes = stop.kind === "notes" || files || panes || terminal || stores || botmem;
  // A stop on one memory note: once the person brought it across, "Send it back to <Room>" takes the copy out of this Room
  // again, with Undo; after a reload the chip asks memory whether the copy is here (`customsBroughtNote`), reading only.
  const one = stop.kind === undefined;
  const checkRun = one && !hallway && !st ? runId : undefined;
  useEffect(() => {
    if (checkRun) void c?.customsBroughtNote?.(checkRun, step.id);
  }, [c, checkRun, step.id]);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a row of the step's note and its presses, not a form; a fieldset brings a form's box and disabled semantics
    <div class="step-customs" role="group" aria-label={results ? "Tool results kept in another room" : botmem ? "The bot's memory kept in another room" : stores ? `Items in ${stop.appName ?? "another app"} kept in another room` : terminal ? "Terminal sessions kept in another room" : panes ? `${stop.itemId === "tab" ? "Tabs" : stop.itemId === "file" ? "Workspace files" : stop.itemId === "session" ? "Terminal sessions" : "Notes"} you put in another room` : files ? "Workspace files kept in another room" : notes ? "Notes in Notes kept in another room" : "Kept in another room"}
      style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "var(--sp-15)", margin: "var(--sp-05) 0 var(--sp-15) 26px" /* style-ok: lines up with the step row's indent above */, fontSize: "var(--fs-meta)" }}>
      <Pill kind="warn" icon="lock">Other room</Pill>
      <span class="muted">{customsChipText(stop)}</span>
      {hallway
        ? <span class="muted">{background ? BACKGROUND_WALL : "A run outside your rooms reads only what belongs to no room."}</span>
        : notes
        ? null
        : st?.state === "brought" || (results && admitted)
        ? <>
            <span role="status">{st?.text ?? "Already in this room."}</span>
            {(results || one) && c && runId && <Button size="sm" kind="ghost" onClick={() => void c.sendBack(runId, step.id)}>{sendBackLabel(stop)}</Button>}
          </>
        : st?.state === "sent"
          ? <>
              <span role="status">{st.text}</span>
              {c && runId && (st.back || st.undo) && <Button size="sm" kind="ghost" onClick={() => void c.undoSendBack(runId, step.id)}>Undo</Button>}
              {c && runId && !st.back && !st.undo && !bringing && <Button size="sm" kind="ghost" onClick={() => void (one ? bring() : c.bringAcross(runId, step.id))}>{bringLabel(stop)}</Button>}
            </>
          : c && runId && !bringing && <Button size="sm" kind="ghost" disabled={st?.state === "bringing"} onClick={() => void bring()}>{bringLabel(stop)}</Button>}
      {c && runId && !crossing && <Button size="sm" kind="ghost" onClick={() => void c.openCrossing(runId, step.id)}>{crossingLabel(stop)}</Button>}
      {st?.state === "failed" && <span role="status" style={{ color: "var(--danger-ink)" }}>{st.text}</span>}
      {c && crossing && <CustomsNote c={c} />}
      {c && bringing && <CustomsBring c={c} />}
    </div>
  );
}

/**
 * A step's title, with the task a sub-agent was given cut on a word and closed with an ellipsis where the engine cut it
 * mid-word ("Explore · List every note… Report the titles o" reads "…Report the titles…"). Any other title is as it is.
 */
export function subTaskTitle(step: Pick<Step, "title" | "input" | "subRunId" | "virtual"> & Partial<Pick<Step, "kind" | "action">>): string {
  const title = stepTitleWords(step);
  if (!step.subRunId && step.virtual !== "delegate" && step.virtual !== "handoff") return title;
  const given = rec(step.input).task;
  if (typeof given !== "string") return title;
  const task = given.replace(/\s+/g, " ");
  const head = task.trimStart().slice(0, 12);
  const at = head ? title.lastIndexOf(head) : -1;
  if (at < 0) return title;
  const tail = title.slice(at);
  const whole = task.slice(task.indexOf(head));
  if (tail.length >= whole.trimEnd().length || !whole.startsWith(tail)) return title;
  // Cut inside a word: back to the space before it. Cut on a space: the words are whole already.
  const cut = whole[tail.length] === " " || tail.endsWith(" ") ? tail : tail.slice(0, Math.max(tail.lastIndexOf(" "), 0));
  const words = cut.replace(/[\s,;:.\-–—]+$/, "");
  return words ? `${title.slice(0, at)}${words}…` : title;
}

/**
 * A sub-agent's step as the task alone ("List every note and say which ones are still open…"), for a row drawn above
 * the sub-agent's own card: the card's head names who does it, how it stands and how long it took.
 */
export function subTaskOnly(step: Pick<Step, "title" | "input" | "subRunId" | "virtual"> & Partial<Pick<Step, "kind" | "action">>): string {
  const title = subTaskTitle(step);
  const given = rec(step.input).task;
  if (typeof given !== "string") return title;
  const head = given.replace(/\s+/g, " ").trimStart().slice(0, 12);
  const at = head ? title.indexOf(head) : -1;
  return at > 0 ? title.slice(at) : title;
}

const VIRTUAL_LABEL: Record<NonNullable<Step["virtual"]>, string> = { delegate: "helper", ask: "question", plan: "plan", review: "review", handoff: "hand-off", surface: "surface", together: "together" };

/**
 * One step, the same wherever it is shown (the thread, the run view, a sub-agent's card): edits with their diff,
 * commands, MCP calls, reads, the loop's own tools, sub-agents and fan-outs. `trace` shows a sub-agent's every step.
 */
/**
 * The mark left after a permission (TRUST-SPEC.md 5.9): the step ran under a line in the Trust ledger, with no card. A press
 * opens that line in Settings, or, with a split pane open, in the ledger's sheet over the pane whose app it reaches (the shell
 * decides, frame/PaneTouch.tsx `openLedgerLinkInPane`).
 */
export function TrustMarkRow({ mark, c }: { mark: TrustMark; c: Controller }) {
  const words = markWords(mark);
  return (
    <div class="step-mark">
      <button type="button" class="lnk" aria-label={`${words}. Open it in What you've allowed`} title="Open it in What you've allowed"
        onClick={() => openView(c, { app: "core", view: "settings", params: ledgerParams(mark) })}>
        <Icon name="shield" size={12} />{words}
      </button>
    </div>
  );
}

/**
 * A step as a row names it where card and routing numbers are masked (`NumbersMasked`): its title and its input masked
 * (`shownMasked`, `valueMasked`), so a sub-agent's task is cut on a word after masking. Round two hundred and fifty-one: a
 * sub-agent's title the engine cut part way through a number has the digits left of it hidden (`stepTitleMasked`). The step
 * given is never changed.
 */
export const namedMasked = (step: Step): Step => ({ ...step, title: stepTitleMasked(step), input: valueMasked(step.input) });

export function StepRow({ step, compact, c, trace, mark, runId, run, startOpen }: { step: Step; compact?: boolean; c?: Controller; trace?: boolean; mark?: TrustMark; runId?: string; /** The run the step is of, where the view has it at hand. */ run?: Run; /** Drawn with its input and output already showing. */ startOpen?: boolean }) {
  const [open, setOpen] = useState(!!startOpen);
  // Read once, as the row is first drawn: a step that began this moment fades in; one read back, or let go on after a wait, does not.
  const [began] = useState(() => step.status === "running" && justSent(step.startedAt));
  const detailId = useId();
  // The run the row belongs to (the block's, or a sub-agent's on its card), so a jump to this step finds it (`stepJump.ts`).
  const listedIn = useContext(ReplayRunContext);
  const stepRun = runId ?? listedIn;
  const family = stepFamily(step);
  const fanout = isFanout(step);
  // The block's head counts this fan-out's sub-tasks: the row names it without counting them again.
  const headCounts = useContext(HeadCounts) && fanout && !compact;
  const detail = !compact && (step.input !== undefined || step.output !== undefined || !!step.error || !!step.diff || !!step.outputRef);
  // Replay (labs): a step of a run in the open chat opens to "See the world here" and "Rewind to here".
  const replayAt = useReplayStep(compact ? undefined : c, step);
  const hasDetail = detail || !!replayAt;
  const asking = step.virtual === "ask";
  const sub = step.subRunId ? c?.state.runs[step.subRunId] : undefined;
  // A sub-agent drawn under its row as a card (its head names it): the row is the task alone, and its report goes in the card.
  const nested = !compact && !fanout && family === "subagent";
  // Round two hundred and thirty: in the Inspector and the run inspector, the row's title, line and error, and its input
  // and output below, show a card or routing number masked; the step itself is unchanged. The title is masked before a
  // sub-agent's task is cut on a word. Round two hundred and thirty-six: in the thread too (`StepsBlock`).
  const masked = useContext(NumbersMasked);
  const named = masked ? namedMasked(step) : step;
  const title = step.status === "waiting" ? (asking ? `Asking you: ${named.title}` : `Wants to: ${named.title}`) : nested ? subTaskOnly(named) : headCounts ? fanRowTitle(named.title) : subTaskTitle(named);
  // A step that hands work to a sub-agent held on the person waits for them, not works: no spinner, and it says so.
  const held = !compact && stepHeldOnPerson(step, c?.state?.runs, Date.now());
  const shownStatus = held ? "waiting" : step.status;
  // The request card right under the block says it ("Worker needs your approval"): the row then keeps only its dot.
  const cardBelow = useContext(CardBelow).has(step.id);
  useEffect(() => {
    // The sub-agent's steps are grouped under this one; load them when the run is not in memory.
    if (step.subRunId && c && !sub && typeof c.loadRun === "function") void c.loadRun(step.subRunId);
  }, [step.subRunId, !!sub]);
  // A sub-agent's step carries the engine's own line ("1 step · **Found**…"): it is one line here, so it is said in
  // plain words.
  // Engine ids ("id n_mxkw…") are not words a person reads: they are left out of the line.
  const summary = masked && step.summary ? shownMasked(step.summary) : step.summary;
  // The row says an address without its `http://`; the tooltip has it whole.
  const at = rec(step.input).url;
  const address = typeof at === "string" && /^https?:/i.test(at) && !title.includes(at) ? (masked ? shownMasked(at) : at) : "";
  const said = nested ? "" : withoutEngineIds(step.subRunId && summary ? childLine(summary) : summary);
  // A tool whose server is not running says so in words (and offers the Tools list); other failures keep the host's message.
  // Keyed on the action, not the family: a tool that takes a `command` argument is a "command" step but still an MCP call.
  const toolWords = step.kind === "tool" && step.status === "error" && shortAction(step.action).startsWith("mcp.") ? mcpFailureWords(step.error) : undefined;
  const errorWords = toolWords ?? (step.error === undefined ? undefined : plainFailure(step.error));
  const error = masked && errorWords ? shownMasked(errorWords) : errorWords;
  const openTools = !compact && toolWords && c
    ? <Button size="sm" kind="ghost" icon="gear" onClick={() => openView(c, { app: "core", view: "settings", params: { section: "mcp-servers" } })}>Open tools</Button>
    : null;
  if (family === "escalate") {
    return (
      <div class="step-escalate" role="note" aria-label="Model escalation">
        <Icon name="zap" size={12} />
        <span><b>{named.title}</b>{summary && <span class="muted"> · {summary}</span>}</span>
      </div>
    );
  }
  return (
    <>
      <button type="button" class={`step ${shownStatus}`} data-began={began ? "" : undefined} data-family={family} data-held={held ? "" : undefined} data-step-run={stepRun} data-step-id={stepRun ? step.id : undefined} aria-expanded={hasDetail ? open : undefined} aria-controls={hasDetail && open ? detailId : undefined} onClick={() => hasDetail && setOpen(!open)}>
        <StepIcon s={shownStatus} step={step} c={c} small={compact} />
        <span class="t" title={`${title}${!compact && said && step.status === "ok" ? ` · ${said}` : ""}${address ? `\n${address}` : ""}`}>{title}{!compact && said && step.status === "ok" && <span class="muted"> · {said}</span>}</span>
        {!compact && step.simulated && <Pill kind="warn">Simulated</Pill>}
        {/* Held on the person, it says so. The row keeps no clock of its own: the run's foot and a sub-agent's head hold the time. */}
        {held && !cardBelow && <span class="step-held">{AGENT_STATE_WORD.waiting}</span>}
        {/* Failure and denial are said in a word, not only in colour. */}
        {!compact && (step.status === "error" || step.status === "denied") && <span class="step-state">{step.status === "error" ? "Failed" : ranOut(step) ? NO_ANSWER : "Not allowed"}</span>}
        {/* A tool's id is not a label: the title says what it did, and the opened step holds the id to copy. */}
        {(compact || fanout || step.virtual) && <span class="a">{compact ? shortAction(step.action).split(".").pop() : fanout ? "parallel" : step.virtual ? VIRTUAL_LABEL[step.virtual] : ""}</span>}
        {hasDetail && <span class="step-chev" aria-hidden="true"><Icon name={open ? "down" : "right"} size={12} /></span>}
      </button>
      {/* Closed, a failed step still says why, in two lines at most (the stylesheet clamps it). */}
      {!open && !compact && step.status === "error" && error && <div class="step-err">{error}</div>}
      {!open && openTools}
      {!compact && mark && c && <TrustMarkRow mark={mark} c={c} />}
      {!compact && fanout && (crewOn(c?.mini.settings) ? <CrewCard step={step} c={c} /> : <FanoutCard step={step} runId={stepRun} c={c} />)}
      {!compact && !fanout && family === "subagent" && <SubagentCard step={step} sub={sub} c={c} all={trace} />}
      {!compact && step.customs && <CustomsStopRow step={step} c={c} />}
      {open && (
        <div class="step-detail" id={detailId}>
          {replayAt && c && <ReplayStepActions c={c} at={replayAt} />}
          {detail && <>
          {step.risk && <div><RiskPill risk={step.risk} /></div>}
          {error && <div class="step-error">{error}</div>}
          {/* The words the app gave, when the line above says them another way: for a report or a search. */}
          {!toolWords && step.error && errorWords !== step.error.trim() && <div class="step-id">{masked ? shownMasked(step.error) : step.error}</div>}
          {openTools}
          {family === "edit" ? <EditView step={step} run={run ?? (stepRun ? c?.state?.runs?.[stepRun] : undefined)} c={c} masked={masked} /> : family === "command" ? <TerminalView step={step} masked={masked} /> : family === "read" || family === "page" ? <ReadView step={step} masked={masked} /> : family === "mcp" ? <McpView step={step} masked={masked} /> : <GenericView step={step} masked={masked} />}
          <OutputNote step={step} shown={shownChars(step, family)} c={c} masked={masked} />
          {c && <OpenMade step={step} run={run ?? (stepRun ? c.state?.runs?.[stepRun] : undefined)} c={c} />}
          {/* Copy as call (labs): the `mini call` line of the action this step called, placeholders only */}
          <StepCallLine step={step} actions={c?.state.actions} />
          {/* The action's id, which the row never shows. */}
          {step.action && <div class="step-id">{step.action}</div>}
          </>}
        </div>
      )}
      {!open && !compact && step.status === "ok" && isImage(step.output) && <div class="step-detail"><ResultView value={step.output} /></div>}
    </>
  );
}

/** Consecutive reads as one line ("Explored 5 files, 2 searches · 2s") that opens to the reads themselves. */
export function ExploreBatch({ steps, c, compact, marks }: { steps: Step[]; c?: Controller; compact?: boolean; marks?: ReadonlyMap<string, TrustMark> }) {
  const [open, setOpen] = useState(false);
  const live = steps.some((s) => s.status === "running");
  const counts = exploreCounts(steps) || `${steps.length} reads`;
  const bodyId = useId();
  const quiet = useContext(QuietLiveSteps);
  return (
    <div class={`explore${live ? " live" : ""}`} role="group" aria-label={`${live ? "Exploring" : "Explored"} ${counts}`}>
      <button type="button" class="explore-head" aria-expanded={open} aria-controls={open ? bodyId : undefined} onClick={() => setOpen(!open)}>
        {/* The reads' own glyph when they share one (searches), else a stack; a spinner on it while they go. */}
        <StepLead glyph={batchGlyph(steps)} status={live ? "running" : "ok"} quiet={quiet} small={compact} />
        {/* The time is part of the line's text (" · 2s"), not a flex item of its own: the head's gap would stand before the dot as a double space. */}
        <span class="t">{live ? "Exploring" : "Explored"} {counts}<span class="muted num"> · {live ? <LiveDur from={Math.min(...steps.map((s) => s.startedAt))} live /> : dur(stepsSpan(steps, Date.now()))}</span></span>
        <Icon name={open ? "down" : "right"} size={12} />
      </button>
      {open && <div class="explore-body" id={bodyId}><QuietLiveSteps.Provider value={live}>{steps.map((s) => <StepRow key={s.id} step={s} compact={compact} c={c} mark={marks?.get(s.id)} />)}</QuietLiveSteps.Provider></div>}
    </div>
  );
}

/** The rows of a script's list on show before "Show all". */
const LIST_ROWS = 8;

/**
 * What one script did (`run_script`): one line that counts as it goes, and under it the whole list of changes, named before any was
 * made. A change that was made is its own step, with what it wrote and its way back; one still to come is its line alone.
 */
export function ScriptSteps({ step, steps, c, compact, marks }: { step: Step; steps: Step[]; c?: Controller; compact?: boolean; marks?: ReadonlyMap<string, TrustMark> }) {
  const [chosen, setChosen] = useState<boolean | undefined>(undefined);
  const [all, setAll] = useState(false);
  const bodyId = useId();
  const masked = useContext(NumbersMasked);
  const quiet = useContext(QuietLiveSteps);
  const live = step.status === "running";
  const reads = steps.filter((s) => s.risk === "read"), made = steps.filter((s) => s.risk !== "read");
  const listed = step.listed ?? [];
  // Open by itself where one change on it waits for the person. The question about the list as a whole has its first lines itself.
  const open = chosen ?? (live && steps.some((s) => s.status === "waiting"));
  const shown = (t: string) => (masked ? shownMasked(t) : t);
  const failed = steps.filter((s) => s.status === "error" || s.status === "denied").length;
  // The first rows, or while it works the ones around the change it is at.
  const from = all || made.length < LIST_ROWS ? 0 : Math.min(Math.max(0, made.length - LIST_ROWS + 1), Math.max(0, listed.length - LIST_ROWS));
  const start = live ? from : 0;
  const rows = all ? listed : listed.slice(start, start + LIST_ROWS);
  const error = step.status === "error" ? rec(step.output).error : undefined;
  return (
    <div class={`explore script${live ? " live" : ""}`} role="group" aria-label={shown(step.title)} data-step-id={step.id}>
      <button type="button" class="explore-head" aria-expanded={open} aria-controls={open ? bodyId : undefined} onClick={() => setChosen(!open)}>
        <StepLead glyph={stepGlyph(step)} status={step.status} quiet={quiet} small={compact} />
        <span class="t">{shown(step.title)}{step.summary && <span class="muted num"> · {step.summary}</span>}{failed > 0 && <span class="steps-failed"> · {failed} not done</span>}</span>
        <Icon name={open ? "down" : "right"} size={12} />
      </button>
      {open && (
        <div class="explore-body" id={bodyId}>
          <QuietLiveSteps.Provider value={live}>
            {typeof error === "string" && !listed.length && <div class="step-err">{shown(error)}</div>}
            {reads.length > 1 ? <ExploreBatch steps={reads} c={c} compact={compact} marks={marks} /> : reads.map((s) => <StepRow key={s.id} step={s} compact={compact} c={c} mark={marks?.get(s.id)} />)}
            {rows.map((line, i) => {
              const at = all ? i : start + i, s = made[at];
              return s
                ? <StepRow key={s.id} step={{ ...s, title: line }} compact={compact} c={c} mark={marks?.get(s.id)} />
                : <div key={at} class="script-next" tabIndex={-1} title={shown(line)}>{shown(line)}</div>;
            })}
            {/* The button goes with its press: the keyboard goes on to the first line that came. */}
            {!all && listed.length > LIST_ROWS && <button type="button" class="script-all" onClick={(e) => { onToNew(e, ".explore-body", ":scope > :is(.step, .script-next)", start > 0 ? (reads.length === 1 ? 1 : 0) : undefined); setAll(true); }}>Show all {listed.length}</button>}
          </QuietLiveSteps.Provider>
        </div>
      )}
    </div>
  );
}

/** Steps in order, reads batched; everything else is a row of its own. `marks` are the steps that ran under a Trust line. */
export function StepList({ steps, groups, run, c, compact, trace, marks }: { steps: Step[]; groups?: StepGroup[]; run?: Run; c?: Controller; compact?: boolean; trace?: boolean; marks?: ReadonlyMap<string, TrustMark> }) {
  return (
    <>
      {(groups ?? groupSteps(steps)).map((g) => g.kind === "script"
        ? <ScriptSteps key={g.step.id} step={g.step} steps={g.steps} c={c} compact={compact} marks={marks} />
        : g.kind === "explore"
        ? <ExploreBatch key={`x:${g.steps[0].id}`} steps={g.steps} c={c} compact={compact} marks={marks} />
        : <StepRow key={g.step.id} step={g.step} run={run} compact={compact} c={c} trace={trace} mark={marks?.get(g.step.id)} />)}
    </>
  );
}

const isFanout = (st: Pick<Step, "virtualKind" | "children">): boolean => st.virtualKind === "fanout" || !!st.children?.length;

/**
 * Set by a block whose only step is a fan-out: its head counts the sub-tasks, so the fan-out's row says what it is
 * ("Parallel sub-agents") without its own count (`fanRowTitle`). The count is said once.
 */
export const HeadCounts = createContext(false);

/** A fan-out's title without its count: "Side by side · 4 helpers" reads "Side by side". */
export function fanRowTitle(title: string): string {
  return title.replace(/\s*·\s*\d+ (?:helper|task)s?$/, "") || title;
}

/**
 * How a fan-out's children ended, for the head of a block that holds only it, where that adds to "4 sub-tasks": while
 * any goes, only failures so far ("1 failed"); once all are through, each outcome ("3 done · 1 failed"), and nothing
 * when every one is done (the count says it all).
 */
export function fanHeadTally(kids: readonly Pick<FanoutChild, "status">[]): string {
  if (kids.some((k) => k.status === "running" || k.status === "waiting")) {
    const n = kids.filter((k) => k.status === "error").length;
    return n ? `${n} failed` : "";
  }
  return kids.every((k) => k.status === "done") ? "" : fanoutLine(kids);
}

/**
 * The steps counted by kind for a block's head, parted by the head's one separator: "2 searches · 3 sub-tasks". Reads are
 * counted in the words their own row uses ("Explored 2 searches", `exploreCounts`: files, searches, pages), so the head
 * and the row under it never name the same two steps "2 reads" and "2 searches". Pages read as a phrase ("Looked at 2
 * pages"), and clicks and typing on them are "actions on pages", as the footer says. Steps of no named kind are "other
 * steps", and when that is all there is, just "steps" ("2 steps").
 */
export function headFamilies(steps: readonly Step[]): string {
  // A step that was not allowed did nothing: it is counted as that, never as an edit or a command.
  const refused = steps.filter((s) => s.status === "denied" && !s.virtual).length;
  if (refused) return [refused < steps.length ? headFamilies(steps.filter((s) => s.status !== "denied" || s.virtual)) : "", `${refused} not done`].filter(Boolean).join(" · ");
  const parts = familySummary(steps).split(", ").filter(Boolean);
  if (parts.length === 1 && /^\d+ other$/.test(parts[0] ?? "")) return `${steps.length} step${steps.length === 1 ? "" : "s"}`;
  const reads = exploreCounts(steps.filter((x) => stepFamily(x) === "read"));
  // Pages are looked at ("Looked at 2 pages"); the clicks and typing on them are counted apart ("6 actions on pages").
  const looked = (r: string) => (/^\d+ pages?$/.test(r) ? `Looked at ${r}` : r);
  return parts.flatMap((p) => (/^\d+ reads?$/.test(p) && reads ? reads.split(", ").map(looked) : [p.replace(/^(\d+) other$/, (_, n: string) => `${n} other step${n === "1" ? "" : "s"}`)])).join(" · ");
}

export function StepsBlock({ steps, groups, run, c, compact, root }: { steps: Step[]; groups?: StepGroup[]; run: Run; c: Controller; compact?: boolean; root?: RefObject<HTMLDivElement> }) {
  // Open while the run works: reads fold into their own batches, so what is left on show is what matters (edits, commands,
  // requests, sub-agents). Once the run ended the block folds to its head, unless a step still waits on the person or was
  // stopped at customs. A click folds or opens it, and that choice wins.
  const [chosen, setChosen] = useState<boolean | undefined>(undefined);
  // Pinch to shorten (labs): a shortened chat folds its steps; your own click wins until the next pinch.
  const zoomLevel = useZoomLevel();
  useEffect(() => setChosen(undefined), [zoomLevel]);
  // Folded by choice (the look's Tool steps): a step that waits on the person still opens the block, so a request is never hidden.
  // Or by the mode the run was sent in: Chat and Vibe start on the one live line (core/chat-mode.ts); a bot's runs keep the look.
  const quiet = !c.state?.conv?.bot && runFoldsWork(run);
  const folded = (useLook().steps === "folded" || quiet) && !steps.some((s) => s.status === "waiting");
  const ended = run.status === "done" || run.status === "error" || run.status === "stopped" || run.status === "interrupted";
  const attention = steps.some((s) => s.status === "waiting" || !!s.customs);
  const open = compact || (chosen ?? (zoomLevel === "full" && !folded && (!ended || attention)));
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  useActedSettle(list, open);
  // A jump to one of these steps (a Stain copy's row, `stepJump.ts`) while the block is folded: open it, then show the step.
  const [reveal, setReveal] = useState<StepAt | undefined>(undefined);
  useEffect(() => {
    const on = (e: Event) => {
      const at = (e as CustomEvent<StepAt>).detail;
      const holds = at && (at.runId === run.id ? steps.some((s) => s.id === at.stepId) : steps.some((s) => s.subRunId === at.runId));
      if (open || !holds) return;
      e.preventDefault();
      setChosen(true);
      setReveal(at);
    };
    document.addEventListener(REVEAL_STEP, on);
    return () => document.removeEventListener(REVEAL_STEP, on);
  }, [open, run.id, steps]);
  useEffect(() => {
    if (!reveal || !open) return;
    setReveal(undefined);
    showStep(reveal);
  }, [reveal, open]);
  // The changes of a list made together have a line each on its card: the head counts what else was done.
  const listed = new Set(run.steps.flatMap((s) => s.together?.changes.flatMap((x) => x.stepId ?? []) ?? []));
  const counted = listed.size ? steps.filter((s) => !listed.has(s.id)) : steps;
  const families = headFamilies(counted);
  const live = steps.some((s) => s.status === "running" || s.status === "waiting");
  const marks = useTrustMarks(c.mini?.activity, run.id, steps);
  // A block whose only step is a fan-out: the head counts its sub-tasks ("4 sub-tasks") and, once they are all through,
  // how they ended where that is news ("3 done · 1 failed"); the row under it then does not count them again.
  const only = steps.length === 1 ? steps[0] : undefined;
  const fan = only && isFanout(only) ? only : undefined;
  const tally = fan ? fanHeadTally(fan.children ?? []) : "";
  const failed = fan ? 0 : counted.filter((s) => s.status === "error").length;
  // Folded while the run works, the head is the live line: the step at work, with the one spinner in the chevron's place.
  // Not in a run that stopped part-way: a step it left at work spun on under "Interrupted".
  const at = live && !open && !ended ? [...steps].reverse().find((s) => s.status === "running") : undefined;
  // A script's line stands for the change it is at.
  const running = at?.batch ? steps.find((s) => s.id === at.batch) ?? at : at;
  // Round two hundred and thirty-six: the thread's steps show a card or routing number masked, as the Inspector and the run
  // inspector do (`NumbersMasked`): the head's live line, every row's title, line and error, its input, output and diff,
  // and the full output viewer it opens. The steps, what they send and what is stored are unchanged.
  return (
    <NumbersMasked.Provider value={true}>
    <div ref={root} class="steps steps-chat" role="group" aria-label={`${steps.length} step${steps.length === 1 ? "" : "s"}`}>
      {!compact && (
        <div class="steps-head">
          <button type="button" class="steps-toggle" aria-expanded={open} aria-controls={open ? listId : undefined} onClick={() => setChosen(!open)}>
            {running
              ? <span class="sicon"><Spinner size={11} color="var(--muted)" /></span>
              : <span class="sicon" aria-hidden="true"><Icon name={open ? "down" : "right"} size={12} /></span>}
            {/* One line of text, every piece parted by " · " and nothing else (no flex gap between them), the same at
                every width (the line ends in an ellipsis when it is cut). The steps are counted by kind alone ("1 read ·
                3 sub-tasks"): a separate "4 steps" would only say the sum again. */}
            <span class="steps-sum">
              <span class="steps-label">{families || `${counted.length || steps.length} step${(counted.length || steps.length) === 1 ? "" : "s"}`}</span>
              {failed > 0 && <>{" "}<span class="steps-failed">· {failed} failed</span></>}
              {tally && <>{" "}<span class="steps-tally">· {tally}</span></>}
              {running && <>{" "}<span class="steps-now">· {running === fan ? fanRowTitle(namedMasked(running).title) : subTaskTitle(namedMasked(running))}{isScript(running) && running.summary ? ` · ${running.summary}` : ""}</span></>}
            </span>
          </button>
          {live && <LinkButton tone="muted" class="steps-trace" label="See steps of this run" onClick={() => openRun(c, run.id)}>See steps</LinkButton>}
        </div>
      )}
      {open
        ? <div ref={list} class="steps-list" id={listId}><ReplayRunContext.Provider value={run.id}><HeadCounts.Provider value={!compact && !!fan}><StepList steps={steps} groups={groups} run={run} c={c} compact={compact} marks={marks} /></HeadCounts.Provider></ReplayRunContext.Provider></div>
        // Closed, a picture the agent made still shows: it is the result, not a detail.
        : steps.filter((s) => s.status === "ok" && isImage(s.output)).map((s) => <div key={s.id} class="step-detail"><ResultView value={s.output} /></div>)}
    </div>
    </NumbersMasked.Provider>
  );
}

/** What Mini says in the thread: the person's steering messages and notices (a page tried to instruct the agent). */
export function ThreadNote({ kind, text, live, rules, onChecks }: { kind: "steer" | "guard" | "info"; text: string; /** The run is going: a warning is then news, not history. */ live?: boolean; /** It is about one of the person's rules. */ rules?: boolean; /** Opens Your rules, for a notice about one and for a project's commands that wait there. */ onChecks?: () => void }) {
  if (kind === "steer") {
    return (
      <div class="steer-note" role="note">
        <Icon name="up" size={12} />
        <span class="muted">You steered the run:</span>
        <span class="t">{text}</span>
      </div>
    );
  }
  return (
    <Banner tone={kind === "guard" ? "warn" : "info"} role={kind === "guard" && live ? "alert" : "note"} icon={kind === "guard" ? "shield" : "info"}
      action={onChecks && (rules || text === PROJECT_WAITS) ? <Button size="sm" onClick={onChecks}>{rules ? "Your rules" : "Look at them"}</Button> : undefined}>{text}</Banner>
  );
}

export { Sources } from "./AnswerSources";

/**
 * The model's reasoning, collapsed: a line to open, plain text inside (it is a summary, not an answer). `ms` is how long
 * the model turn it belongs to took, when that is known.
 */
export function Reasoning({ text, live, ms }: { text: string; live?: boolean; ms?: number }) {
  const took = !live && ms !== undefined && ms > 0 ? dur(ms) : "";
  // How long the summary is waits in the tooltip, not on the line.
  const length = text.length > 400 ? `${Math.round(text.length / 100) / 10}k characters` : "Short summary";
  return (
    <details class="think">
      <summary title={live ? undefined : length}>
        {live ? <Spinner size={10} /> : <Icon name="zap" size={12} />}
        <span class={live ? "mini-shimmer" : undefined}>{live ? "Thinking…" : took ? `Thought for ${took}` : "Reasoning"}</span>
      </summary>
      <div class="think-body" {...scrollBox("Reasoning")}>{text}</div>
    </details>
  );
}

/**
 * What can be done with a finished run here: it is the chat's last one (Continue and the msg-actions Retry apply to it),
 * nothing runs in its chat, and the controller can retry (views built on a stand-in controller show none of this).
 */
function runActions(run: Run, c: Controller) {
  const st = c.state as Controller["state"] | undefined;
  const chat = st?.conv && st.conv.id === run.conversationId ? st.conv : undefined;
  const busy = !!st?.sessions?.[run.conversationId]?.running || chat?.lastStatus === "running" || chat?.lastStatus === "waiting";
  const can = run.status !== "interrupted" && typeof c.retryRun === "function" && !!chat && !busy && !run.parentRunId && !!run.prompt;
  return { can, latest: can && chat?.lastRunId === run.id };
}

/** Whether this run is the chat's last item and the message just before it carried an image, page, file or terminal (not only a skill). */
function carriedAttachments(run: Run, c: Controller): boolean {
  const items = (c.state as Controller["state"] | undefined)?.conv?.items;
  const last = items?.[items.length - 1];
  const user = items?.[items.length - 2];
  return last?.kind === "run" && last.runId === run.id && user?.kind === "user" && !!user.attachments?.some((a) => a.kind !== "skill");
}

/** What the thread can do with a run's plan and review, and with the run itself. Each is optional: without it, nothing is offered. */
export interface RunHooks {
  shareAnswer?: boolean;
  /** What can be done with the plan of the chat's last run. */
  plan?: PlanActions;
  onApplyFix?: (run: Run, prompt: string) => ReviewFixOutcome | Promise<ReviewFixOutcome>;
  /** The ⋯ menu under a finished run (Save to Notes, Fork from here; the copy icon is beside it), given the run and its reply as text. */
  menu?: (run: Run, reply: string) => ComponentChildren;
  /** The row under the chat's latest answer when it is a list of things to do or one moment (AnswerNext.tsx). */
  next?: (run: Run, reply: string) => ComponentChildren;
  /** Undo for what the run changed, beside what it made (RunReceipt.tsx). `listed`: that is named there, so it needs no count. */
  undo?: (listed: boolean) => ComponentChildren;
}

/**
 * The one line under a finished run (AGT-02, `runSummaryLine`): the reply's own buttons, how long it took, which apps it read or
 * changed ("3s · Read Notes · Changed Habits"), the price only when the run has a spending cap ("about $0.11 of $2.00"), and the way
 * to its steps. The count of steps and attempts, the price, the tokens and the model are the line's tooltip, and are read aloud with it.
 */
function RunFooter({ run, c, menu, actions }: { run: Run; c: Controller; menu?: ComponentChildren; /** The reply's own buttons, first on the line. */ actions?: ComponentChildren }) {
  const foot = useRef<HTMLDivElement>(null);
  useAnswerEnds(foot, run.endedAt);
  const t = run.tokens;
  const tries = run.attempts?.length ?? 0;
  const price = costNote(run.cost, run.costBudgetUsd);
  const { apps } = useAppsUsed(c, run);
  const named = apps.some((u) => u.changed.size > 0) ? "changed" : apps.some((u) => u.read.size > 0) ? "read" : undefined;
  const summary = [runSummaryLine(run, (c.state as Controller["state"] | undefined)?.runs, dur, named), price].filter(Boolean).join(" · ");
  const steps = stepCount(run);
  const meta = [
    steps ? `${steps} step${steps === 1 ? "" : "s"}` : "",
    costTip(run.cost, run.costBudgetUsd),
    tries > 1 ? `${tries} attempts` : "",
    run.escalatedAt ? `Moved to a stronger model${run.escalationReason ? `: ${run.escalationReason}` : ""}` : "",
    t && (t.inputTokens || t.outputTokens) ? `${kTokens(t.inputTokens)} in / ${kTokens(t.outputTokens)} out${t.cachedInputTokens ? ` (${kTokens(t.cachedInputTokens)} cached)` : ""}` : "",
    run.model ?? "",
  ].filter(Boolean);
  // The price already on the line is not read a second time.
  const aloud = price ? meta.filter((m) => !m.startsWith("Cost ")) : meta;
  return (
    <div ref={foot} class="run-foot">
      {(actions || menu) && <div class="msg-actions">{actions}{menu}</div>}
      {/* The steps, price, tokens and model are the facts' tooltip and are read aloud; the steps themselves wait behind See steps. */}
      <span class="run-facts" title={meta.join(" · ") || undefined}><span class="num run-summary">{summary}</span>{aloud.length > 0 && <span class="visually-hidden">{` · ${aloud.join(" · ")}`}</span>}</span>
      {run.dryRun && <Pill kind="warn">Dry run</Pill>}
      <AppsUsed c={c} run={run} dot={!!summary} />
      {(summary || apps.length > 0) && <Dot />}
      <LinkButton tone="muted" class="run-trace" onClick={() => openRun(c, run.id)}>See steps</LinkButton>
    </div>
  );
}

/**
 * The card under a stopped run (AGT-09). The chat's last run, while nothing runs, offers one next step: Continue when it can
 * carry on in the same chat from what the run already finished, otherwise Retry, which starts the turn again. The other of
 * the two and "Look at where it stopped" wait behind "More"; an older run's sit behind "Details", with no Continue.
 */
function StoppedCard({ run, c, acts, canContinue, retry }: { run: Run; c: Controller; acts: ReturnType<typeof runActions>; canContinue: boolean; retry: () => void }) {
  const canRetry = run.reason !== "max_steps" && acts.can;
  const continues = canContinue && acts.latest;
  const retryButton = (primary: boolean) => <Button size="sm" kind={primary ? "primary" : "ghost"} icon="refresh" onClick={retry}>Retry</Button>;
  return (
    <HaltedCard run={run} masked view={acts.latest ? "latest" : "older"}
      primary={continues
        ? <Button size="sm" kind="primary" icon="play" onClick={() => void c.continueRun(run.id)}>Continue</Button>
        : acts.latest && canRetry && retryButton(true)}
      actions={<>
        {canRetry && (continues || !acts.latest) && retryButton(false)}
        <Button size="sm" kind="ghost" onClick={() => openRun(c, run.id)}>Look at where it stopped</Button>
      </>} />
  );
}

/** What a paused run's card offers (AGT-09): carry on (Resume, or Hand back after a take over) as its one next step, and Stop
 *  behind "More". Each is the controller's existing control; a stand-in controller without them shows none. */
function pausedControls(run: Run, c: Controller): { primary?: ComponentChildren; actions?: ComponentChildren } {
  if (typeof c.requestStop !== "function") return {};
  return {
    primary: run.takenOver
      ? <Button size="sm" kind="primary" icon="play" onClick={() => void c.handBack(run.id)}>Hand back</Button>
      : <Button size="sm" kind="primary" icon="play" onClick={() => void c.requestResume(run.id)}>Resume</Button>,
    actions: <Button size="sm" icon="stop" onClick={() => void c.requestStop(run.id)}>Stop</Button>,
  };
}

export function InterruptedRunActions({ c, runId, current, size }: { c: Controller; runId: string; current: () => boolean; size?: "sm" }) {
  const mounted = useRef(true);
  const inFlight = useRef(false);
  type Choice = "resume" | "discard";
  const [pending, setPending] = useState<Choice>();
  const [unconfirmed, setUnconfirmed] = useState<Choice>();
  useLayoutEffect(() => () => { mounted.current = false; }, []);
  const recover = async (choice: Choice) => {
    if (!mounted.current || inFlight.current || !current()) return;
    inFlight.current = true;
    setPending(choice);
    setUnconfirmed(undefined);
    const reportUnconfirmed = () => { if (mounted.current && current()) setUnconfirmed(choice); };
    try {
      const outcome = await (choice === "resume" ? c.resumeInterrupted(runId) : c.discardInterrupted(runId));
      if (outcome === "unconfirmed") reportUnconfirmed();
    } catch {
      reportUnconfirmed();
    } finally {
      inFlight.current = false;
      if (mounted.current && current()) setPending(undefined);
    }
  };
  return <>
    <Button size={size} icon="play" kind="primary" disabled={!!pending} onClick={() => void recover("resume")}>{pending === "resume" ? "Resuming…" : "Resume"}</Button>
    <Button size={size} kind={size ? "ghost" : undefined} disabled={!!pending} onClick={() => void recover("discard")}>{pending === "discard" ? "Discarding…" : "Discard"}</Button>
    {unconfirmed && <div class="muted" role="alert">{unconfirmed === "resume"
      ? "Could not confirm that this run resumed." : "Could not confirm that this run was discarded."}</div>}
  </>;
}

function TranscriptRunRecovery({ c, run }: { c: Controller; run: Run }) {
  const scope = () => {
    const context = c.mini?.context;
    return JSON.stringify([c.state?.conv?.id, context?.account, context?.org, context?.workspace, context?.project]);
  };
  const opened = scope();
  const current = () => {
    if (opened !== scope()) return false;
    const latest = c.state?.runs?.[run.id];
    return !latest || (latest.status === "interrupted" && latest.conversationId === run.conversationId &&
      latest.resume?.ownerId === run.resume?.ownerId && latest.resume?.generation === run.resume?.generation);
  };
  const key = JSON.stringify([opened, run.id, run.conversationId, run.resume?.ownerId, run.resume?.generation]);
  return <InterruptedRunActions key={key} c={c} runId={run.id} current={current} size="sm" />;
}

/** Who a run is shown as coming from when it is a bot's: its name, its avatar as it is now, and its state in words. */
export interface RunActor { name: string; face: ComponentChildren; line: string }

/**
 * One run as it appears in the thread: steps blocks, request card, streamed text, sources, and Retry / Continue when it
 * ended. With `by` (a bot's run) the working row is the bot's avatar and what it is doing, and a failure names it.
 */
/** A run in the chat that draws its own streamed tokens: it listens to just this run (`subscribeRun`), so a token redraws
 * this message and not the thread, the chat list or the composer around it. */
export function LiveRunBody(props: { runId: string; c: Controller; compact?: boolean; by?: RunActor } & RunHooks) {
  const { runId, c, ...rest } = props;
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => c.subscribeRun(runId, () => redraw(undefined)), [c, runId]);
  const run = c.state.runs[runId];
  // Drawn again with the props it had: by a token of its own, not by the thread, which draws it for every other change.
  const drawn = useRef<{ props: unknown; run?: Run }>({ props: undefined });
  const wordsOnly = drawn.current.props === props && !!run && drawn.current.run?.steps === run.steps && drawn.current.run.status === run.status;
  drawn.current = { props, run };
  return run ? <RunBody run={run} c={c} {...rest} wordsOnly={wordsOnly} /> : null;
}

/** Why a run failed, as the kit's `ErrorNote` draws it but silent: `RunAnnouncer` says it once when it happens, and an old failure
 *  must not raise an alert each time its chat is opened. */
const RunError = ({ text, exact }: { text: string; /** The service's own message, one press away, when `text` says it in other words. */ exact?: string }) => (
  <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "flex-start", padding: "9px var(--sp-3)" /* style-ok: as the kit's ErrorNote */, borderRadius: "var(--r-lg)", background: "var(--danger-wash)", color: "var(--danger-ink)", fontSize: "var(--fs-sm)", overflowWrap: "anywhere" }}><Icon name="warn" size={14} style={{ marginTop: "var(--icon-top-14)" }} />
    {exact ? <div class="run-error-words">{text}<details class="run-error-exact"><summary>What the service said</summary><div>{exact}</div></details></div> : text}
  </div>
);

/** The reply a run is writing right now: its text flows in frame by frame (`useFlowedText`) with the caret at the end. */
function FlowingReply({ text, writing }: { text: string; writing: boolean }) {
  return <Markdown text={useFlowedText(text, writing)} caret={writing} />;
}

/**
 * A request a sub-agent holds on the person, shown where the run that started it shows its own: a line naming who asks,
 * then the same card. It is the child's request, answered by its id through the shell exactly as the child's own view
 * would (askBridge), so allowing it here resolves the child's wait and nothing is decided in this pane.
 */
export function ChildAskCard({ req, c }: { req: ChildRequest; c: Controller }) {
  const lead = childAskLine(req);
  const ask = req.step.virtual === "ask" || !!req.step.ask;
  return (
    <section class="child-ask" aria-label={lead} data-child-run={req.run.id} data-step={req.step.id}>
      <div class="child-ask-lead" style={{ display: "flex", alignItems: "center", gap: "var(--sp-15)", fontSize: "var(--fs-meta)", fontWeight: "var(--fw-semibold)" }}>
        {c.state && <AgentFace s={c.state} role={req.node.role} botId={req.node.botId} id={req.node.id} kind={req.node.kind} state="waiting" size="xs" />}
        <span>{lead}</span>
      </div>
      {ask ? <AskCard step={req.step} c={c} /> : <RequestCard step={req.step} c={c} runId={req.run.id} source={req.name} />}
    </section>
  );
}

/** The lead line over a request or question: who asks, in the words a sub-agent's card uses (`childAskLine`). */
export function ownAskLine(step: Step, name = "The agent"): string {
  return childAskLine({ name, step });
}

/** The run's own request or question, under the same one-line lead a sub-agent's has ("The agent needs your approval"). */
function OwnAskCard({ step, run, c, by }: { step: Step; run: Run; c: Controller; by?: RunActor }) {
  const lead = ownAskLine(step, by?.name);
  const ask = step.virtual === "ask";
  return (
    <section class="own-ask" aria-label={lead} data-step={step.id} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-15)", margin: "var(--sp-1) 0" }}>
      <div class="child-ask-lead" style={{ display: "flex", alignItems: "center", gap: "var(--sp-15)", fontSize: "var(--fs-meta)", fontWeight: "var(--fw-semibold)" }}>
        <span class="sicon" data-s="waiting" aria-hidden="true"><span class="sdot" /></span>
        <span>{lead}</span>
      </div>
      {ask ? <AskCard step={step} c={c} /> : <RequestCard step={step} c={c} runId={run.id} />}
    </section>
  );
}

/**
 * A run's steps block beside the cards drawn right under it. The run's own request card ("The agent needs your approval",
 * then "Create a note") stands for its step, so the step's row ("Wants to: Create a note") steps aside while the card
 * shows (`withoutHeldStep`, as a sub-agent's card does), from the steps and their groups alike; a block left with no step
 * is not drawn (no head over nothing). A sub-agent's card under the block quiets that step's "Waiting for you" (`CardBelow`).
 */
function HeldStepsBlock({ steps, groups, run, c, compact, asking, below, now }: { steps: Step[]; groups?: StepGroup[]; run: Run; c: Controller; compact?: boolean; asking: boolean; below: readonly ChildRequest[]; now: number }) {
  const shown = asking ? withoutHeldStep(steps, run, now) : steps;
  // The card answered, its step takes its place: it settles in there, as the answer under it does.
  const block = useRef<HTMLDivElement>(null);
  useActedSettle(block, shown.length > 0);
  const kept = new Set(shown.map((x) => x.id));
  const shownGroups = groups && shown.length !== steps.length
    ? groups.flatMap((g): StepGroup[] => {
      if (g.kind === "step") return kept.has(g.step.id) ? [g] : [];
      const rest = g.steps.filter((x) => kept.has(x.id));
      if (g.kind === "script") return [{ ...g, steps: rest }];
      return rest.length > 1 ? [{ kind: "explore", steps: rest }] : rest.map((x) => ({ kind: "step", step: x }));
    })
    : groups;
  if (!shown.length) return null;
  const ids = below.length ? new Set(below.flatMap((r) => (r.viaStepId ? [r.viaStepId] : []))) : NO_STEPS;
  return <CardBelow.Provider value={ids}><StepsBlock root={block} steps={shown} groups={shownGroups} run={run} c={c} compact={compact} /></CardBelow.Provider>;
}

/**
 * What was answered in a block of steps, as the one quiet line it leaves: a single answer is its own muted line; several in a
 * row fold into one disclosure ("Approved 3 actions") that keeps every line, so the trail of who allowed what stays one click away.
 */
function AnsweredLines({ lines }: { lines: readonly string[] }) {
  // The answer just given settles in where its card was; lines read back with the chat are simply there.
  const said = useRef<HTMLElement | null>(null);
  const hold = (el: HTMLElement | null) => { said.current = el; };
  useActedSettle(said, lines.length);
  if (!lines.length) return null;
  const line = (t: string, i: number, own = false) => <div key={i} {...(own ? { ref: hold } : {})} class={own ? "ask-answered" : "ask-answered ask-fold-line"} title={t}>{t}</div>;
  if (lines.length === 1) return line(lines[0] ?? "", 0, true);
  // "Approved" only when every line is one; a refusal or an answer in the row makes it requests answered.
  const head = lines.every(isApprovedLine) ? `Approved ${lines.length} actions` : lines.some((l) => l.startsWith(NO_ANSWER)) ? `${lines.length} requests, not all answered` : `${lines.length} requests answered`;
  return (
    <details ref={hold} class="ag-fold ask-fold">
      <summary class="ask-answered ask-fold-head">{head}</summary>
      {lines.map((t, i) => line(t, i))}
    </details>
  );
}

/**
 * A run's plan. One that was only shown follows the chat's own copy while the person changes it; once it was started, sent
 * back or replaced, the later card has the news and this one is a line that opens.
 */
function RunPlan({ run, c, live, actions }: { run: Run; c: Controller; live: boolean; actions?: PlanActions }) {
  const kept = run.plan!;
  const st = c.state as Controller["state"] | undefined;
  const chat = st?.conv?.id === run.conversationId ? st.conv : undefined;
  const now = chat?.activePlan?.id === kept.id ? chat.activePlan : undefined;
  const asNow = now && (kept.status === "draft" || now.status === "dropped") ? now : kept;
  const waits = now?.status === "draft" && chat?.lastRunId === run.id, help = useContext(PlanHelp);
  const card = <PlanCard plan={asNow} busy={live} noAsk={st?.mode === "full"} {...(actions ? { actions } : {})} {...(waits ? { c } : {})} {...(help && now && (waits || kept.status !== "draft") ? { help } : {})} />;
  if (kept.status !== "draft" || !chat || waits) return card;
  const what = now?.status === "dropped" ? "Plan not used" : now && now.status !== "draft" && now.status !== "revised" ? "Plan started" : "Earlier plan";
  return <details class="ag-fold plan-past"><summary>{what}: {kept.title}</summary>{card}</details>;
}

export function RunBody({ run, c, compact, by, plan: planActions, onApplyFix, menu, next, undo, shareAnswer, wordsOnly }: { run: Run; c: Controller; compact?: boolean; by?: RunActor; /** Only the words it is writing changed since it was drawn last. */ wordsOnly?: boolean } & RunHooks) {
  const groups = groupSegments(run);
  // A token leaves the steps as they are: each block is the one drawn before, or a run of some hundred steps would draw them all on every frame.
  const blocks = useRef(new Map<number, { steps: Step[]; block: ComponentChildren }>());
  if (!wordsOnly) blocks.current.clear();
  const stepsBlock = (at: number, steps: Step[], draw: () => ComponentChildren) => {
    const was = blocks.current.get(at);
    if (was && was.steps.length === steps.length && was.steps.every((x, i) => x === steps[i])) return was.block;
    const block = draw();
    blocks.current.set(at, { steps, block });
    return block;
  };
  const live = isLiveRun(run);
  const lastIsText = groups.length > 0 && groups[groups.length - 1].kind === "text";
  const waiting = run.steps.find((s) => s.status === "waiting");
  // What its sub-agents hold on the person: shown here too, and the run then waits for you, not works.
  const view = c.state as Controller["state"] | undefined;
  const now = Date.now();
  const held = live && view?.runs ? childRequests(view, run, now) : [];
  const status = live && view?.runs ? shownRunStatus(view, run, now) ?? run.status : run.status;
  const heldIn = (steps: readonly Step[]) => held.filter((r) => r.viaStepId && steps.some((x) => x.id === r.viaStepId));
  const grouped = new Set(groups.flatMap((g) => ("steps" in g ? g.steps.map((x) => x.id) : [])));
  const heldElse = held.filter((r) => !r.viaStepId || !grouped.has(r.viaStepId));
  const reply = live ? "" : replyText(run);
  const acts = live ? { can: false, latest: false } : runActions(run, c);
  const retry = () => void c.retryRun(run.id);
  const retryPlain = () => void c.retryRun(run.id, { withoutAttachments: true });
  const retryNeedsReview = !live && attachmentRetryNeedsReview(run);
  const offerPlain = !retryNeedsReview && run.status === "error" && acts.latest && isAttachmentRejection(run.error) && carriedAttachments(run, c);
  // A run that stopped at its spending or token limit has its work in the chat: carrying on costs less than asking all of it again.
  const canContinue = run.reason === "max_steps" || run.reason === "written_call" || run.reason === "stopped" || run.reason === "cost_budget" || run.reason === "budget" || run.reason === "output_limit";
  const failure = run.status === "error" ? runFailure(run) : undefined;
  // What it did before its model failed is in the chat: going on costs less than asking all of it again, and does nothing twice.
  const goesOn = run.status === "error" && acts.latest && !!run.attempts?.at(-1)?.trouble && run.steps.some((s) => s.kind === "tool" && s.status === "ok");
  const wordless = live ? undefined : noAnswer(run);
  // A step at work has the one spinner on screen; the foot then keeps only the run's clock.
  const stepLive = run.steps.some((s) => s.kind === "tool" && s.status === "running");
  // A request or question card is on screen (the run's own, or a sub-agent's): the card is the run's status, so the foot
  // does not say "Waiting for you" under it again.
  const cardShown = held.length > 0 || (!!waiting && grouped.has(waiting.id));
  const rests = !compact && !live;
  const made = useMade(c, run, rests), inList = useMadeInList(c, run);
  const things = made.filter((t) => !inList.has(t.key));
  // An answer that simply ended has one line under it: its buttons, then what the run did. One that failed or was stopped keeps
  // the buttons with the words, for how it ended comes between.
  const one = rests && run.status === "done";
  const buttons = (reply || (acts.latest && run.status === "done")) && (
    <>
      {shareAnswer && rests && <ChatAnswerShare run={run} c={c} />}
      {reply && <IconSwapButton icon="copy" activeIcon="check" label="Copy reply" activeLabel="Copied" size={14} onClick={() => copyText(reply)} />}
      {acts.latest && run.status === "done" && (typeof c.canRegenerate === "function" && c.canRegenerate(run.id)
        ? <IconButton icon="refresh" size={14} label="Ask again for a new answer. This one is kept" onClick={() => void c.regenerateAnswer(run.id).catch((e: unknown) => toastError(c, e instanceof Error ? e.message : String(e)))} />
        : <IconButton icon="refresh" size={14} label="Retry: send this message again" onClick={retry} />)}
    </>
  );
  return (
    <>
      {groups.map((g, i) =>
        g.kind === "note" ? (
          <ThreadNote key={i} kind={g.note} text={g.text} live={live} rules={g.rules} onChecks={c.hooks ? () => c.hooks.open() : undefined} />
        ) : g.kind === "thinking" ? (
          <Reasoning key={i} text={g.text} ms={g.ms} live={live && run.status === "running" && i === groups.length - 1} />
        ) : g.kind === "text" ? (
          <div class="msg-agent" key={i}>{live
            ? <FlowingReply text={run.comparing ? withoutBlock(g.text, true) : g.text} writing={run.status === "running" && i === groups.length - 1} />
            // A finished reply shortens with the chat's pinch (labs, `labsZoom`); a running one never does.
            : <ReplyWithTable run={run} text={run.comparing ? withoutBlock(g.text, false) : g.text} c={c} words={(t) => <ZoomedReply text={t} />} />}</div>
        ) : stepsBlock(i, g.steps, () => (
          <>
            <HeldStepsBlock key={i} steps={g.steps} groups={g.groups} run={run} c={c} compact={compact} asking={!!waiting && g.steps.includes(waiting)} below={heldIn(g.steps)} now={now} />
            {g.steps.map((st) => (st.surface ? <SurfaceCard key={st.id} step={st} run={run} c={c} /> : st.together ? <TogetherCard key={st.id} step={st} run={run} c={c} /> : null))}
            {g.steps.map((st) => { const receipt = reviewOf(st); return receipt ? <ReceiptCard key={st.id} review={receipt} c={c} /> : null; })}
            {waiting && g.steps.includes(waiting) && <OwnAskCard key={waiting.id} step={waiting} run={run} c={c} by={by} />}
            {heldIn(g.steps).map((r) => <ChildAskCard key={`${r.run.id}:${r.step.id}`} req={r} c={c} />)}
            {/* The card of a list of changes says that they were made, or that the person said no. */}
            <AnsweredLines lines={g.steps.flatMap((st) => (st.together ? [] : answeredLine(st) ?? []))} />
          </>
        )),
      )}
      <ComingUpCard run={run} c={c} />
      <RecipeOffers run={run} c={c} />
      <MeetingOffers run={run} c={c} />
      <TestRuns run={run} c={c} />
      {!compact && run.plan && <RunPlan run={run} c={c} live={live} actions={planActions} />}
      {!compact && run.review && <ReviewCard review={run.review} busy={live} onApplyFix={onApplyFix && ((prompt) => onApplyFix(run, prompt))} />}
      {heldElse.map((r) => <ChildAskCard key={`${r.run.id}:${r.step.id}`} req={r} c={c} />)}
      {status === "running" && !lastIsText && (
        <div class="run-working">{by ? by.face : stepLive ? null : <Spinner color="var(--muted)" />} {run.modelWait ? <WaitWords wait={run.modelWait} c={c} /> : by ? `${by.line}…` : retryWords(run) ?? (groups.length ? "Working…" : "Thinking…")}{/* While it waits, the seconds to the next try are the one number. */}{!compact && !run.modelWait && <RunClock run={run} />}</div>
      )}
      {live && !compact && <OtherModel run={run} c={c} />}
      {!compact && status === "waiting" && !cardShown && <div class="run-waiting muted" style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", fontSize: "var(--fs-meta)" }}><Icon name="clock" size={12} />Waiting for you<RunClock run={run} /></div>}
      {!compact && reply && next?.(run, reply)}
      {/* The reply's own controls stay with the reply: how the run ended, and what to do about it, comes after them. */}
      {!one && buttons && <div class="msg-actions">{buttons}</div>}
      {wordless && <div class="run-stopped"><span>{wordless}</span></div>}
      {run.status === "interrupted" && (
        <div class="run-stopped">
          <span>Interrupted before it finished. It can go on from the last saved step.</span>
          <TranscriptRunRecovery c={c} run={run} />
        </div>
      )}
      {run.status === "error" && (
        <div class="run-failed">
          <RunError text={failure ? `${by ? `${by.name} could not answer. ` : ""}${failure.text}` : `${by ? `${by.name}'s run` : "The run"} failed: ${run.error ?? "unknown error"}`} exact={failure && run.error} />
          {acts.can && retryNeedsReview && <p class="muted" role="status">{ATTACHMENT_RETRY_REVIEW}</p>}
          {/* What can be done about it is one row under the reason, the thing that helps first. */}
          {(acts.can || acts.latest) && <div class="run-failed-acts">
            {failure?.help === "settings" && acts.latest && <Button size="sm" kind="primary" icon="gear" onClick={() => openModelSettings(c)}>Open AI settings</Button>}
            {offerPlain && <Button size="sm" kind="primary" icon="refresh" onClick={retryPlain}>Retry without attachments</Button>}
            {acts.can && (retryNeedsReview ? <Button size="sm" kind="ghost" onClick={() => openRun(c, run.id)}>Review saved run</Button> : <>
              {goesOn && <Button size="sm" kind="primary" icon="play" onClick={() => void c.continueRun(run.id)}>Continue</Button>}
              <Button size="sm" kind={offerPlain || goesOn ? "ghost" : undefined} icon="refresh" onClick={retry}>Retry</Button>
            </>)}
            {acts.latest && <OtherModel run={run} c={c} />}
          </div>}
        </div>
      )}
      {run.status === "stopped" && <StoppedCard run={run} c={c} acts={acts} canContinue={canContinue} retry={retry} />}
      {live && run.paused && <HaltedCard run={run} masked view="latest" {...pausedControls(run, c)} />}
      {/* The sources sit directly under the reply, above the footer; a research report carries its own, below. */}
      {!compact && !isResearchReport(run, reply) && !tableNamesSources(run) && <Sources key={run.id} sources={run.sources} steps={run.steps} c={c} />}
      {rests && (things.length > 0 || undo) && <div class="run-result"><MadeChips things={things} c={c} />{undo?.(made.length > 0)}</div>}
      {!compact && !live && <PutBack run={run} c={c} />}
      {!compact && !live && <Noticed run={run} c={c} />}
      {!compact && !live && <AgentSaid run={run} c={c} />}
      {!compact && !live && <RunFooter run={run} c={c} menu={menu?.(run, reply)} actions={one && buttons} />}
      {!compact && isResearchReport(run, reply) && <ResearchReport run={run} reply={reply} c={c} />}
    </>
  );
}

export { NoModels } from "./NoModel";

/** A finished reply: as it is, or shortened when the chat is pinched (only inside a ZoomRegion with the lab on). */
function ZoomedReply({ text }: { text: string }) {
  const level = useZoomLevel();
  const plain = useMemo(() => replyForZoom(text, level), [text, level]);
  // A reply whose code cannot be kept word for word stays as written at every level.
  if (!plain.codeSafe) return <Markdown text={text} />;
  return <Condensed text={plain.text} kind="reply" keep={plain.keep}><Markdown text={text} /></Condensed>;
}
