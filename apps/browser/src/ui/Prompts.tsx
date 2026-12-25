// What a page asks the person, drawn in the Browser's own UI: permissions, HTTP sign-in, JavaScript dialogs and file choosers.
// The engine pauses the page until each is answered (core/prompts.ts has the deadlines); every answer goes back through an op of
// CONTRACT § 3.1.1. Nothing typed here is kept: the sign-in password lives in this component until it is sent.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Field, Icon, MenuItem, Pill, useListMotion } from "@mini/kit";
import { MiniApiError } from "@mini/sdk";
import { ASK_GUARD_MS, embeddedAsker, originLabel, originParts, permissionKey, permissionsPhrase, siteOfAddress, type AuthPrompt, type DialogPrompt, type FilePrompt, type PermissionPrompt, type TaskTab } from "../core/prompts";
import { agentNoesOf, askWhereOn, downloadFroms, dropAgentNoes, dropOnceAnswer, forgetTaskAnswer, noteOnceAnswer, noteTaskAnswer, onceAnswersOf, popupFromOf, popupFroms, taskAnswersOf } from "../askWhere";
import { agentNoNote } from "../core/agentNo";
import { type Lasting, answeredLine, askTitle, askedInside, lastsLine } from "../core/askAnswer";
import { popupFromLine, popupOpenedLine, popupsOpenedFrom, popupViaLine } from "../core/askPopup";
import { downloadFromLine, downloadsStartedFrom } from "../core/askDownload";
import { ASK_ANCHOR_FRESH_MS, ASK_HELD_LINE, anchorLine, holdsPage, ringKeyOf, askFromOf, askedFromLine, anchorTip, cardAt, engineAnswered, locateScript, measureScript, permissionsOfKey, readAnchor, readMeasured, readRenewed, type AskAnchor, type AskFrom } from "../core/askAnchor";
import { keepPageMark, keptPageMark, noteNo, noteYes } from "../askPageMarks";
import { earlyAnchorOf, pageOriginOf } from "../askEarly";
import { noteSystemYes, systemNoteFor } from "../askSystem";
import { authFromFor } from "../askAuth";
import { dialogFromFor, dialogLoopFor, stopPageAsking } from "../askDialog";
import { AUTH_OPEN_LINE, authFromLines, authFromOf, authUnprotected } from "../core/askAuth";
import { PAGE_LOOP_BUTTON, PAGE_LOOP_LINE, dialogFromLine } from "../core/askDialog";
import { ASK_WHERE_UNKNOWN, FILE_UNDO_CELL, askCostCell, askUndoCell, askWhatCell, fileCostCell, fileKinds, fileWhatCell } from "../core/askCells";
import { authHost } from "../core/url";
import { askedFromOf, grantFor, prompts, quietToast, rememberAnswer, settlePrompt } from "../live";
import { wv, type AnchorArgs } from "../webview";
import { mini } from "../mini";
import { useOcclusion } from "../tabActions";
import { signedInThrough } from "../signIns";
import { VAULT_LOOKING, VAULT_WAITING, vaultGlance, vaultRefusal } from "../core/loginOffer";
import { useFocusBack } from "./focusFell";

/** "Sam's task is waiting for you" line for a prompt an agent run handed to the person. */
const waitingLine = (p: { waiting?: { label: string } }) => (p.waiting ? <span class="muted"> · {p.waiting.label} is waiting for your answer</span> : null);

const failed = (what: string) => (e: unknown) => mini.ui.toastError(`${what} ${(e as Error).message ? `(${(e as Error).message})` : ""}`.trim());

/**
 * What to do when the engine refuses a dialog answer. "Not found" means the dialog was already finished: the page moved
 * on, the engine let go of it, or its own timer answered first. The person has nothing to fix, so nothing is shown (the
 * card is already gone) and the drop is only logged. This holds for every engine, Chromium included. Any other failure
 * still says the page did not get the answer.
 */
const dialogAnswerFailed = (e: unknown) => {
  if (e instanceof MiniApiError && e.code === "not_found") {
    console.debug("[browser] a dialog answer arrived after the page stopped waiting; dropped", e.message);
    return;
  }
  failed("The page didn't get your answer.")(e);
};

/**
 * A page asks for a permission (location, camera, notifications …). Shown as a bar above the page, in the Browser's own UI. With the
 * Labs switch `labsAskWhere` on it is the AskWhere card instead: three answers, under the address the request came from.
 */
export function PermissionBar(props: { prompt: PermissionPrompt; extra: number; privateTab: boolean; profile?: string; canRemember?: boolean; tab?: TaskTab; evalPage?: PageEval; anchorPage?: PageAnchor }) {
  return askWhereOn.value ? <AskWhere prompt={props.prompt} extra={props.extra} tab={props.tab} privateTab={props.privateTab} profile={props.profile} evalPage={props.evalPage} anchorPage={props.anchorPage} /> : <PermissionBarClassic {...props} />;
}

/** The line after an answer names the site and where to change it: a little longer on screen than other lines. */
const ANSWERED_MS = 6000;

function PermissionBarClassic({ prompt, extra, privateTab, profile, canRemember = !privateTab, tab }: { prompt: PermissionPrompt; extra: number; privateTab: boolean; profile?: string; canRemember?: boolean; tab?: TaskTab }) {
  const [remember, setRemember] = useState(true);
  // A part of the page from another site asks in its own name: the page the person is on is named beside it.
  const inside = askedInside(prompt, tab?.url);
  // A permission an agent run handed over is the person's yes for that task only: it is never remembered for the site.
  const forRun = !!prompt.waiting;
  if (forRun) canRemember = false;
  const ref = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const lasting = { run: forRun, remember: remember && canRemember };
  const answer = async (allow: boolean, lasting: Lasting) => {
    if (done.current) return;
    done.current = true;
    settlePrompt(prompt.requestId, allow ? "allowed" : "blocked");
    // The Browser keeps the answers itself (site info lists them and can take them back), so the engine is not asked to remember.
    // A request for several permissions at once (camera and microphone) is answered for all of them, so each is remembered.
    if (lasting.remember) for (const p of permissionsOfKey(permissionKey(prompt))) rememberAnswer(prompt.origin, p, allow ? "allow" : "deny", profile);
    // If the engine has already given up on the question (its time limit), the yes still holds for the task when the page asks again.
    if (forRun && allow) grantFor(prompt.tabId, prompt.origin, prompt.permission);
    // What was answered is said only once the page has it.
    await wv.answerPermission(prompt.wvId, prompt.requestId, allow).then(() => { quietToast(answeredLine(prompt, allow, lasting, tab?.url), undefined, ANSWERED_MS); }, failed("The page didn't get your answer."));
  };
  // Escape says no to this request and keeps nothing, whatever the box says: the same as leaving it until the page stops waiting.
  useAskKeys(ref, done, () => void answer(false, { run: forRun, remember: false }));
  return (
    <div ref={ref} class="prompt-bar" role="alertdialog" aria-label={askTitle(prompt, tab?.url)} tabIndex={-1}>
      <span class="prompt-ic"><Icon name="shield" size={15} /></span>
      <span class="prompt-t"><b>{originLabel(prompt.origin)}</b>{inside && <>, a part of this page on <b>{inside}</b>,</>} wants to {permissionsPhrase(prompt)}{waitingLine(prompt)}{extra > 0 && <span class="muted"> · {extra} more waiting</span>}<span class="prompt-lasts muted">{lastsLine(prompt, lasting, tab?.url)}</span></span>
      {canRemember && <div class="prompt-rem"><Checkbox checked={remember} onChange={setRemember} label="Remember for this site" /></div>}
      <Button size="sm" onClick={() => void answer(false, lasting)}>Block</Button>
      <Button size="sm" kind="primary" onClick={() => void answer(true, lasting)}>Allow</Button>
    </div>
  );
}

/**
 * Whether a permission card that just appeared (or is still waiting) may take focus: only from nothing (the body), and only while
 * the Browser's own document has focus. "The prompt belongs to the pane that asked, so a background pane shows a pulse on its tab
 * instead of stealing focus" (browse.html#ask-where): in a split, the Browser pane the person is not in has nothing focused, and
 * focusing its card would pull focus out of the pane they are typing in.
 */
export function cardMayTakeFocus(doc: Pick<Document, "activeElement" | "body"> & { hasFocus?: () => boolean }): boolean {
  const focused = doc.activeElement;
  if (focused && focused !== doc.body) return false;
  return typeof doc.hasFocus !== "function" || doc.hasFocus();
}

/**
 * The keyboard on a request over the page, card or bar. It takes focus itself, not a button, so a stray Enter allows nothing and Tab
 * goes to its controls. Only from nothing (the page or the body), never from a field the person is typing in; and only while the
 * Browser's own window has focus (cardMayTakeFocus), so a request in a pane the person is not in never pulls focus out of the pane
 * they are in: it takes focus when they come back to this one. Escape is the safe answer, unless focus is in something else.
 */
function useAskKeys(ref: { current: HTMLElement | null }, done: { current: boolean }, onNo: () => void) {
  const no = useRef(onNo);
  no.current = onNo;
  useEffect(() => {
    const el = ref.current;
    const take = () => { if (el && !done.current && cardMayTakeFocus(document)) el.focus({ preventScroll: true }); };
    take();
    window.addEventListener("focus", take);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const at = document.activeElement;
      if (at && at !== document.body && !el?.contains(at)) return;
      e.preventDefault();
      no.current();
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); window.removeEventListener("focus", take); };
  }, []);
}

export type AskAnswer = "once" | "task" | "deny";
const ASK_OUTCOME: Record<AskAnswer, string> = { once: "allowed once", task: "allowed for this task", deny: "not allowed" };

/** Where the card's pointer sits: under the start of the address field, measured against the Browser's own frame. */
function useAddressAnchor(ref: { current: HTMLElement | null }) {
  const [x, setX] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const frame = el?.parentElement;
    const field = el?.closest(".br")?.querySelector(".omni");
    if (!el || !frame || !field) return;
    const measure = () => {
      const left = field.getBoundingClientRect().left - frame.getBoundingClientRect().left;
      setX(Number.isFinite(left) && left > 0 ? Math.round(left) : null);
    };
    measure();
    window.addEventListener("resize", measure);
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    ro?.observe(frame);
    return () => { window.removeEventListener("resize", measure); ro?.disconnect(); };
  }, []);
  return x;
}

/** Runs a script in the asking tab's page (pages.ts `evalIn` for that tab). */
export type PageEval = (script: string) => Promise<unknown>;
/** Asks the engine's own page layer what raised the request (pages.ts `anchorIn`, CONTRACT § 3.1.1 `anchor`). */
export type PageAnchor = (a: AnchorArgs) => Promise<unknown>;

/**
 * Where the request came from on the page (core/askAnchor.ts): looked for once, when the card first appears, through the tab's page
 * script. A control is named only for a fresh request; an embedded frame whenever exactly one on the page loads from the asking
 * origin. The thing found is outlined in the page until the request is answered or dropped (askPageMarks.ts), also while its tab is
 * in the background; when the card comes back it measures that outline again rather than looking anew. `place` puts the card's
 * pointer above it. With no answer (an engine that can't run page scripts, a script asking on load, a page that hides it), the card
 * stays under the address as before.
 * Round thirty-four: a card drawn after the control could be named (a request handed over from a run's tab, or one waiting behind
 * another) finds again the control that was pressed as the request arrived (askEarly.ts), at that box and by its name, through the
 * page script, and outlines it. When it can't (the page changed), the card still names it, without claiming an outline.
 */
/** What usePageAnchor needs of a request: a permission request, or (round thirty-nine) a file chooser with the page's own origin. */
type AnchoredAsk = Pick<PermissionPrompt, "requestId" | "origin" | "at" | "agent">;

function usePageAnchor(ref: { current: HTMLElement | null }, prompt: AnchoredAsk, evalPage?: PageEval, anchorPage?: PageAnchor) {
  const [anchor, setAnchor] = useState<AskAnchor | null>(null);
  const [place, setPlace] = useState<{ left: number; tip: number } | null>(null);
  // False when the anchor is only what was found as the request arrived, not outlined on the page now (round thirty-four).
  const [outlined, setOutlined] = useState(true);
  // Round twenty-nine: on the person's own tab the outline also holds the page's pointer input while the request waits.
  const hold = holdsPage(prompt);
  useEffect(() => {
    if (!evalPage && !anchorPage) return;
    let live = true;
    const run = evalPage;
    const show = (a: AskAnchor | null, drawn = true) => {
      if (!live) return;
      setAnchor(a);
      setOutlined(drawn);
      if (!drawn) return;
      const el = ref.current;
      const frame = el?.parentElement;
      const page = el?.closest(".br")?.querySelector(".br-page");
      if (!a || !el || !frame || !page) return;
      const f = frame.getBoundingClientRect(), r = page.getBoundingClientRect();
      const tip = anchorTip(a, { left: r.left - f.left, width: r.width });
      if (tip !== null) setPlace(cardAt(tip, f.width, el.offsetWidth || 440));
    };
    const prior = keptPageMark(prompt.requestId);
    if (prior?.anchor) {
      const found = prior.anchor;
      // Measured again through the path that drew it: the engine renews its own outline and says where it is now (round
      // fourteen); the page script measures its own.
      if (prior.by === "engine" && anchorPage) anchorPage({ origin: prompt.origin, pressedWithin: 0, draw: true, key: prior.key ?? prompt.requestId }).then((raw) => show(readRenewed(raw, found))).catch(() => show(found));
      else if (run) run(measureScript(prompt.requestId)).then((raw) => show(readMeasured(raw, found))).catch(() => {});
      else show(found);
    } else {
      // A card drawn again with nothing found the first time looks only for an embedded frame: the gesture is past.
      const age = Date.now() - prompt.at;
      const gesture = !prior && age <= ASK_ANCHOR_FRESH_MS;
      // Round thirty-four: past the gesture, what was pressed as the request arrived, if anything (askEarly.ts).
      const early = gesture ? undefined : earlyAnchorOf(prompt.requestId);
      // The engine's page layer first, where it is armed: it knows the control the person pressed, read from trusted presses
      // in the page's isolated world. The page-script guess is the fallback.
      let by: "engine" | "page" | undefined;
      const key = ringKeyOf(prompt.requestId, hold);
      const find = async (): Promise<unknown> => {
        // Found again by its box and name through the page script, which can draw at a given control; the engine's page layer
        // only outlines what was pressed last, which may be something else by now.
        const e = early ? await early : null;
        if (e && run) {
          const raw = await run(locateScript(prompt.origin, prompt.requestId, { gesture: false, draw: true, hold, at: e })).catch(() => null);
          if (readAnchor(raw)) { by = "page"; return raw; }
        }
        if (anchorPage) {
          try {
            const r = await anchorPage({ origin: prompt.origin, pressedWithin: gesture ? age + ASK_ANCHOR_FRESH_MS : 0, draw: true, key });
            if (engineAnswered(r)) { by = "engine"; return r; }
          } catch { /* an engine without the op: the page script below */ }
        }
        if (!run) return null;
        by = "page";
        return run(locateScript(prompt.origin, prompt.requestId, { gesture, draw: true, hold }));
      };
      find().then(async (raw) => {
        const a = readAnchor(raw);
        keepPageMark(prompt.requestId, a, { ...(by ? { by } : {}), ...(run ? { run } : {}), ...(anchorPage ? { engine: anchorPage } : {}), origin: prompt.origin, ...(key !== prompt.requestId ? { key } : {}) });
        if (a) { show(a); return; }
        // Nothing on the page now, but a control was pressed as the request arrived: named, not outlined, no pointer.
        const e = early ? await early.catch(() => null) : null;
        show(e, !e);
      }).catch(() => {});
    }
    // The outline is not cleared here: it goes with the request (askPageMarks.ts), not with the card, so a card hidden behind
    // another tab still has its button marked when the person comes back.
    return () => { live = false; };
  }, []);
  return { anchor, place, outlined, held: hold && !!anchor && outlined };
}

/**
 * Labs, Ask from where it asked (browse.html#ask-where): the permission request as a card that hangs from the address field, naming
 * the asking site (its registrable domain in bold) and offering three answers, in this order for the keyboard:
 *   Allow once           this request only.
 *   Allow for this task  this request, and the same request again from the same origin while this tab stays on this site (and, on a
 *                        tab an agent run drives, while that run drives it). Kept by the Browser (askWhere.ts), never stored.
 *   Don't allow          this request only. Escape answers this. A lasting block is set from site information.
 * The card takes focus itself, not a button, so a stray Enter allows nothing, and the two Allow buttons stay disabled for
 * `ASK_GUARD_MS` after it appears, so a click aimed at the page as the card slides in can't approve it (Don't allow and Escape
 * work at once: saying no is always safe).
 * When the engine's asking origin is an embedded frame from another site than the page (`embeddedAsker`), the card says so,
 * names both sites and makes no answer the primary one: the page you are on is not the one asking. When one request covers
 * several permissions (camera and microphone), the card names them all, because the answer applies to all of them.
 * Second step: where the page can tell (usePageAnchor), the card points at what asked, the control just used or the embedded
 * frame, which is outlined on the page while the request waits; the answers stay exactly the same. Round fourteen: a yes leaves
 * a small mark on that button for as long as the yes lasts (askPageMarks.ts), never on a private tab.
 * Round twenty: the card is the four-cell form (core/askCells.ts): What, Where (the frame or control above, or "couldn't tell"),
 * Cost (what the asking site gets) and Undo (how long each yes lasts and how to end it). Words only: the answers are unchanged.
 * Round twenty-six: the page behind the card waits under a soft veil with only what asked left clear (core/askAnchor.ts
 * ASK_VEIL_SHADOW, drawn with the outline), and the card never takes focus from a pane the person is in (cardMayTakeFocus).
 * Round twenty-nine: on the person's own tab the veil also holds the page's pointer input while the request waits, with what asked
 * left clear and the wheel let through (core/askAnchor.ts ASK_HOLD_KEY), and the Where cell says so. Never on a tab a run drives.
 */
export function AskWhere({ prompt, extra, tab, privateTab = false, profile, evalPage, anchorPage }: { prompt: PermissionPrompt; extra: number; tab?: TaskTab; privateTab?: boolean; profile?: string; evalPage?: PageEval; anchorPage?: PageAnchor }) {
  const ref = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const x = useAddressAnchor(ref);
  const at = usePageAnchor(ref, prompt, evalPage, anchorPage);
  const { lead, site } = originParts(prompt.origin);
  const what = permissionsPhrase(prompt);
  const taskTab: TaskTab = tab ?? { id: prompt.tabId, url: prompt.top || prompt.origin };
  const framed = embeddedAsker(prompt, tab?.url);
  // "For this task" is scoped to the site the tab is on (askWhere.ts), which is the page's, not an embedded frame's.
  const taskSite = siteOfAddress(taskTab.url) || site;
  // Click guard: the Allow buttons ignore presses for ASK_GUARD_MS after the card appears.
  const [armed, setArmed] = useState(false);
  const armedRef = useRef(false);
  useEffect(() => {
    const t = setTimeout(() => { armedRef.current = true; setArmed(true); }, ASK_GUARD_MS);
    return () => clearTimeout(t);
  }, []);
  // What the card says about where the request came from, as of the latest draw (Escape's handler was bound at the first one).
  const fromRef = useRef<AskFrom | undefined>(undefined);
  fromRef.current = askFromOf(at.anchor, framed?.frame ?? null, !!taskTab.agent);
  const answer = async (a: AskAnswer) => {
    if (done.current) return;
    if (a !== "deny" && !armedRef.current) return;
    done.current = true;
    const allow = a !== "deny";
    // A yes leaves a small mark on the button that asked, for as long as the yes lasts (askPageMarks.ts); never on a private tab.
    // The task's answer is noted before the request settles, so the mark's task is already there when the outline turns into it.
    // Round seventy: a yes takes macOS past its own question for these kinds, so the note stops showing for them on this Mac.
    if (allow) noteSystemYes(prompt, privateTab);
    if (allow) noteYes(prompt.requestId, { scope: a === "task" ? "task" : "once", tabId: taskTab.id, url: taskTab.url, origin: prompt.origin, permission: permissionKey(prompt), private: privateTab });
    // Round fifty: a no leaves the same mark, grey and struck through, for as long as that no is the answer on this page.
    else noteNo(prompt.requestId, { tabId: taskTab.id, url: taskTab.url, origin: prompt.origin, permission: permissionKey(prompt), private: privateTab, ...(profile ? { profile } : {}) });
    // Where it asked from goes with the answer, so site information can say it later (round eighteen). Only what the card showed.
    const from = fromRef.current;
    if (a !== "once") noteTaskAnswer(taskTab, prompt.origin, permissionKey(prompt), a === "task" ? "allow" : "deny", Date.now(), from);
    else noteOnceAnswer(taskTab, prompt.origin, permissionKey(prompt), Date.now(), from);
    // Round forty-one: the person answered this request themselves, so an earlier no from the agent is no longer the reason.
    dropAgentNoes(taskTab.id, prompt.origin, permissionsOfKey(permissionKey(prompt)));
    settlePrompt(prompt.requestId, ASK_OUTCOME[a]);
    await wv.answerPermission(prompt.wvId, prompt.requestId, allow).catch(failed("The page didn't get your answer."));
  };
  useAskKeys(ref, done, () => void answer("deny"));
  // The label names the full asking host (the bold part on screen is its registrable domain), and the page when a frame asked.
  const label = framed ? `${originLabel(prompt.origin)}, embedded in ${framed.page}, wants to ${what}` : `${originLabel(prompt.origin)} wants to ${what}`;
  // The Cost cell names the site that asked, an embedded frame's own when a frame asked: that is who gets it.
  const asker = originLabel(prompt.origin);
  const fromShown = !!at.anchor && (at.anchor.kind === "element" || !framed);
  // Round seventy (core/askSystem.ts): on a Mac, macOS asks once per app after the first yes for the camera, microphone, location
  // or screen. Said before the answer, only until a yes for that kind was given here.
  const macNote = systemNoteFor(prompt);
  return (
    <div ref={ref} class={`ask-where${at.place ? " anchored at-page" : x === null ? "" : " anchored"}`} style={at.place ? { "--ask-x": `${at.place.left}px`, "--ask-tip": `${at.place.tip}px` } : x === null ? undefined : { "--ask-x": `${x}px` }} role="alertdialog" aria-label={label} aria-describedby={`ask-${prompt.requestId}`} tabIndex={-1} data-mini-region="permission-ask" data-mini-region-label="Permission request">
      <div class="ask-head">
        <span class="prompt-ic"><Icon name="shield" size={15} /></span>
        <span class="ask-t"><span class="ask-origin">{lead && <span class="muted">{lead}</span>}<b>{site}</b></span> wants to {what}</span>
      </div>
      <div id={`ask-${prompt.requestId}`}>
        {/* The four cells (core/askCells.ts): What, Where, Cost, Undo, in that order. Where holds what the page said asked. */}
        <dl class="ask-cells">
          <div class="ask-cell" data-cell="what"><dt>What</dt><dd>{askWhatCell(prompt, asker)}</dd></div>
          <div class="ask-cell" data-cell="where"><dt>Where</dt><dd>
            {framed && <div class="ask-frame"><Icon name="layers" size={13} /><span>Asked by an embedded frame from <b>{framed.frame}</b>, not by {framed.page} itself.{at.anchor?.kind === "frame" ? ` ${anchorLine(at.anchor, "you")}` : ""}</span></div>}
            {fromShown && at.anchor && <div class="ask-from"><Icon name="cursor" size={13} /><span>{anchorLine(at.anchor, taskTab.agent ? "the agent" : "you", at.outlined)}</span></div>}
            {!framed && !fromShown && <span class="muted">{ASK_WHERE_UNKNOWN}</span>}
            {at.held && <div class="ask-held muted" data-held="">{ASK_HELD_LINE}</div>}
          </dd></div>
          <div class="ask-cell" data-cell="cost"><dt>Cost</dt><dd>{askCostCell(prompt, asker)}</dd></div>
          <div class="ask-cell" data-cell="undo"><dt>Undo</dt><dd><Icon name="undo" size={12} /><span>{askUndoCell(taskSite, !!(prompt.waiting || taskTab.agent))}</span></dd></div>
        </dl>
        {macNote && <div class="ask-os muted" data-os-note=""><span class="ask-os-ic"><Icon name="laptop" size={12} /></span><span>{macNote}</span></div>}
        {(prompt.waiting || extra > 0) && <div class="ask-sub muted">
          {prompt.waiting ? `${prompt.waiting.label} is waiting for your answer.` : ""}{prompt.waiting && extra > 0 ? " " : ""}{extra > 0 ? `${extra} more waiting.` : ""}
        </div>}
      </div>
      <div class="ask-acts">
        <Button size="sm" kind={framed ? undefined : "primary"} disabled={!armed} onClick={() => void answer("once")}>Allow once</Button>
        <Button size="sm" disabled={!armed} onClick={() => void answer("task")}>Allow for this task</Button>
        <Button size="sm" onClick={() => void answer("deny")}>Don't allow</Button>
      </div>
    </div>
  );
}

/**
 * Site information, with the Labs switch on: what was answered for this tab's task. "Stop allowing" takes a task's yes back; "Always
 * block" is the one place a lasting block is set from these answers (the person's own tabs only, as for remembered answers).
 * Round eighteen: each answer says where on the page it asked from (the control just used or the embedded frame), and an Allow
 * once on the person's own tab is listed too, until the page changes. A yes given once can't be stopped (the engines have no
 * revoke), so it offers only to make the answer lasting, by the person's own press.
 */
export function TaskPermissions({ tab, name }: { tab: { id: string; url: string; private: boolean; agent: boolean; profile?: string }; name: (permission: string) => string }) {
  const on = askWhereOn.value;
  const rows = on ? taskAnswersOf(tab.id) : [];
  const once = on ? onceAnswersOf(tab.id) : [];
  const box = useRef<HTMLDivElement>(null);
  useListMotion(box, [...rows.map((r) => `${r.origin}|${r.permission}`), ...once.map((r) => `once|${r.origin}|${r.permission}`)]);
  if (!on) return null;
  const noes = agentNoesOf(tab.id);
  // Round fifty-two (core/askPopup.ts): where this tab came from, when a page opened it as a pop-up. Shown only.
  const popup = tab.private ? undefined : popupFromOf(tab.id);
  // Round fifty-seven: the pop-ups this page opened, which is what the small mark on the control that opened one means. Shown only.
  const opened = popupsOpenedFrom(popupFroms.value, tab);
  // Round fifty-eight (core/askDownload.ts): the downloads started from this page, and what was used for each. Shown only.
  const downs = downloadsStartedFrom(downloadFroms.value, tab);
  if (rows.length === 0 && once.length === 0 && noes.length === 0 && !popup && opened.length === 0 && downs.length === 0) return null;
  const canBlock = !tab.private && !tab.agent;
  const pageOrigin = (() => { try { return new URL(tab.url).origin; } catch { return ""; } })();
  // A lasting answer is kept for every permission the task's answer covers (camera and microphone), so each is listed under
  // "Permissions you answered" and taken back there with Ask again. Where it asked from goes with it.
  const lasting = (origin: string, key: string, decision: "allow" | "deny", from: AskFrom | undefined) => {
    for (const p of permissionsOfKey(key)) rememberAnswer(origin, p, decision, tab.profile, from);
    forgetTaskAnswer(tab.id, origin, key);
    dropOnceAnswer(tab.id, origin, key);
  };
  const whatOf = (r: { origin: string; permission: string }) => `${r.permission.split("+").map(name).join(" and ")} for ${originLabel(r.origin)}`;
  const fromLine = (f: AskFrom | undefined) => (f ? <span class="ask-from-line muted">{askedFromLine(f)}</span> : null);
  return (
    <div ref={box} class="ask-task">
      {rows.length > 0 && (
        <>
          <div class="sec-title" style={{ padding: "0 0 var(--sp-1)" }}>For this task</div>
          {rows.map((r) => {
            const what = whatOf(r);
            return (
              <div key={`${r.origin}|${r.permission}`} data-flip-key={`${r.origin}|${r.permission}`} class="perm-row">
                <span class="t" title={r.origin}>{what}{fromLine(r.from)}</span>
                <Pill kind={r.decision === "allow" ? "ok" : "warn"}>{r.decision === "allow" ? "Allowed" : "Not this time"}</Pill>
                {r.decision === "allow" && <Button size="sm" kind="ghost" label={`Stop allowing ${what}`} onClick={() => forgetTaskAnswer(tab.id, r.origin, r.permission)}>Stop</Button>}
                {/* Always allow: only for the page's own origin, the one site information lists and can take back. */}
                {canBlock && r.decision === "allow" && r.origin === pageOrigin && <Button size="sm" kind="ghost" label={`Always allow ${what}`} onClick={() => lasting(r.origin, r.permission, "allow", r.from)}>Always allow</Button>}
                {canBlock && <Button size="sm" kind="ghost" label={`Always block ${what}`} onClick={() => lasting(r.origin, r.permission, "deny", r.from)}>Always block</Button>}
              </div>
            );
          })}
          <div class="ask-sub muted">These end when this tab closes or leaves {rows[0]?.site ?? ""}.</div>
        </>
      )}
      {once.length > 0 && (
        <>
          <div class="sec-title" style={{ padding: rows.length > 0 ? "var(--sp-2) 0 var(--sp-1)" : "0 0 var(--sp-1)" }}>Allowed once on this page</div>
          {once.map((r) => {
            const what = whatOf(r);
            return (
              <div key={`once|${r.origin}|${r.permission}`} data-flip-key={`once|${r.origin}|${r.permission}`} class="perm-row">
                <span class="t" title={r.origin}>{what}{fromLine(r.from)}</span>
                <Pill kind="ok">Once</Pill>
                {canBlock && r.origin === pageOrigin && <Button size="sm" kind="ghost" label={`Always allow ${what}`} onClick={() => lasting(r.origin, r.permission, "allow", r.from)}>Always allow</Button>}
                {canBlock && <Button size="sm" kind="ghost" label={`Always block ${what}`} onClick={() => lasting(r.origin, r.permission, "deny", r.from)}>Always block</Button>}
              </div>
            );
          })}
          <div class="ask-sub muted">A yes given once can't be taken back. The site asks again next time.</div>
        </>
      )}
      {/* Round forty-one (core/agentNo.ts): what the agent said no to on this page, and where it asked from. Shown only. */}
      {noes.length > 0 && (
        <div data-agent-noes="">
          <div class="sec-title" style={{ padding: rows.length + once.length > 0 ? "var(--sp-2) 0 var(--sp-1)" : "0 0 var(--sp-1)" }}>The agent said no on this page</div>
          {noes.map((r) => (
            <div key={`no|${r.origin}|${r.permission}`} class="perm-row">
              <span class="t" title={r.origin}>{whatOf(r)}{fromLine(r.from)}</span>
              <Pill kind="warn">Not allowed</Pill>
            </div>
          ))}
          <div class="ask-sub muted">{agentNoNote(noes.map((r) => r.by))}</div>
        </div>
      )}
      {popup && (
        <div data-popup-from="">
          <div class="sec-title" style={{ padding: rows.length + once.length + noes.length > 0 ? "var(--sp-2) 0 var(--sp-1)" : "0 0 var(--sp-1)" }}>Opened as a pop-up</div>
          <div class="ask-sub muted" title={popupFromLine(popup)}>{popupFromLine(popup)}</div>
          {/* Round sixty-six: a pop-up sent on to another site as it opened says from where. Shown only. */}
          {popupViaLine(popup) && <div class="ask-sub muted" data-popup-via="">{popupViaLine(popup)}</div>}
        </div>
      )}
      {opened.length > 0 && (
        <div data-popups-opened="">
          <div class="sec-title" style={{ padding: rows.length + once.length + noes.length > 0 || popup ? "var(--sp-2) 0 var(--sp-1)" : "0 0 var(--sp-1)" }}>Pop-ups opened from this page</div>
          {opened.map((p) => <div key={`opened|${p.tabId}`} class="ask-sub muted" title={popupOpenedLine(p)}>{popupOpenedLine(p)}</div>)}
          {opened.some((p) => p.from?.kind === "control") && <div class="ask-sub muted">Where Mini found the part of the page that opened one, it keeps a small mark there while the pop-up is open.</div>}
        </div>
      )}
      {downs.length > 0 && (
        <div data-downloads-from="">
          <div class="sec-title" style={{ padding: rows.length + once.length + noes.length + opened.length > 0 || popup ? "var(--sp-2) 0 var(--sp-1)" : "0 0 var(--sp-1)" }}>Downloads started from this page</div>
          {downs.map((d) => <div key={`down|${d.rowId}`} class="ask-sub muted" title={downloadFromLine(d)}>{downloadFromLine(d)}</div>)}
        </div>
      )}
    </div>
  );
}

/** Site information's "Permissions you answered", with the Labs switch on: where a remembered answer asked from, when it was kept. */
export function AskedFromNote({ origin, permission, profile }: { origin: string; permission: string; profile?: string }) {
  if (!askWhereOn.value) return null;
  const f = askedFromOf(origin, permission, profile);
  return f ? <span class="ask-from-line muted">{askedFromLine(f)}</span> : null;
}

const bareHost = (h: string) => h.replace(/:\d+$/, "");
interface Login { id: string; title: string; username?: string }

/**
 * HTTP sign-in asked by a site. A dialog over the page, so the page is occluded while it is open. Saved logins for the site are
 * offered from the vault: the vault fills the answer itself, so the password never reaches the Browser. Typing one is also fine;
 * it is sent to the engine and not kept.
 * It says when another site than the page's own asks, and when what is typed would travel unprotected. With the Labs switch
 * `labsAskWhere` on, it also names the control just used (askAuth.ts). Lines only: the logins, the buttons and what the engine is told are unchanged.
 */
export function AuthDialog({ prompt, pageUrl }: { prompt: AuthPrompt; pageUrl?: string }) {
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");
  const [logins, setLogins] = useState<Login[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useFocusBack(busy);
  const [vaultWait, setVaultWait] = useState(false);
  const [vaultLooking, setVaultLooking] = useState(false);
  const host = bareHost(prompt.host);
  // Another site asking under this page is said for everyone: a password is about to go there. The control used stays with the switch.
  const from = authFromFor(prompt.requestId) ?? authFromOf(prompt, pageUrl, undefined, null);
  const open = authUnprotected(prompt, pageUrl);
  const fromLines = from ? authFromLines(from) : [];
  useOcclusion(true, "auth");
  // Vault asks the person before it lists this site's logins and can wait up to 120 s (CR SEC2): say so meanwhile; typing stays
  // open. An empty or locked vault (its status is never asked) is not listed. A declined or unanswered list is said plainly.
  useEffect(() => {
    let live = true;
    void vaultGlance(mini.vault).then((glance) => {
      if (!live || glance !== "listable") return;
      setVaultLooking(true);
      return mini.vault.list({ site: host })
        .then((arr) => { if (live) setLogins(arr.map((i) => ({ id: String(i.id), title: String(i.title ?? host), username: i.username ? String(i.username) : undefined }))); })
        .catch((e) => { const said = vaultRefusal(e, "list"); if (live && said) setMsg(`${said} Type the password instead.`); })
        .finally(() => { if (live) setVaultLooking(false); });
    });
    return () => { live = false; };
  }, [host]);
  const send = async (cancel: boolean) => {
    settlePrompt(prompt.requestId, cancel ? "cancelled" : "signed in");
    let sent = true;
    await wv.answerAuth(prompt.wvId, prompt.requestId, cancel ? { cancel: true } : { username: user, password: pass }).catch((e) => { sent = false; failed("The site didn't get your answer.")(e); });
    // Signed in through the Browser's own dialog: Look again keeps that site's pages no more (signIns.ts). Never for a proxy.
    if (sent && !cancel && !prompt.isProxy) signedInThrough(prompt.tabId, host);
  };
  // The vault answers the challenge for this request (CONTRACT § 3.1.1: `vault/fill` with `requestId`). If it cannot, say so and keep the dialog.
  const useLogin = async (l: Login) => {
    setBusy(true); setMsg(null); setVaultWait(true);
    try { await mini.cap("vault", "fill", { webviewId: prompt.wvId, itemId: l.id, requestId: prompt.requestId, host: authHost(prompt.host) }); settlePrompt(prompt.requestId, "signed in from the vault"); if (!prompt.isProxy) signedInThrough(prompt.tabId, host); }
    catch (e) {
      setBusy(false); setVaultWait(false); if (l.username) setUser(l.username);
      const said = vaultRefusal(e, "fill");
      setMsg(said ? `${said} Type the password instead.` : `Mini couldn't sign in with “${l.title}” here (${(e as Error).message}). Type the password instead.`);
    }
  };
  const what = prompt.isProxy ? `the network proxy at ${originLabel(host)}` : originLabel(host);
  const sub = prompt.realm ? `${prompt.isProxy ? "The proxy" : "The site"} calls this “${prompt.realm}”.` : `${prompt.isProxy ? "The proxy" : "The site"} asks for a user name and password.`;
  return (
    <Dialog width={400} title={`Sign in to ${what}`} sub={prompt.waiting ? `${sub} ${prompt.waiting.label} is waiting for your answer.` : sub} onClose={() => void send(true)}
      footer={<><Button onClick={() => void send(true)}>Cancel</Button><Button kind="primary" onClick={() => void send(false)} disabled={!user || busy}>Sign in</Button></>}>
      {fromLines.map((l) => <div key={l.kind} class="br-dialog-from" data-known="yes" data-auth-from={l.kind}><span class="br-dialog-from-ic"><Icon name={l.kind === "control" ? "cursor" : "globe"} size={13} /></span><span>{l.text}</span></div>)}
      {open && <div class="br-dialog-from" data-auth-open=""><span class="br-dialog-from-ic"><Icon name="warn" size={13} /></span><span>{AUTH_OPEN_LINE}</span></div>}
      {logins.length > 0 && (
        <div style={{ margin: "0 -8px var(--sp-2)" }}>
          <div class="sec-title">Saved logins</div>
          {logins.map((l) => <MenuItem key={l.id} icon="key" sub={l.username} disabled={busy} onClick={() => void useLogin(l)}>{l.title}</MenuItem>)}
        </div>
      )}
      <Field label="User name" value={user} onInput={setUser} autoFocus onEnter={() => user && void send(false)} />
      <Field label="Password" type="password" value={pass} onInput={setPass} onEnter={() => user && void send(false)} hint={`Sent only to ${what}. The Browser doesn't keep it.`} />
      {/* Vault asks the person to approve this use and waits for the answer: say so while it does. */}
      <div role="status" aria-live="polite" class="br-dialog-status">{(vaultWait || vaultLooking) && <div class="muted" style={{ fontSize: "var(--fs-sm)", marginTop: "var(--sp-15)" }}>{vaultWait ? VAULT_WAITING : VAULT_LOOKING}</div>}</div>
      {msg && <div role="status" style={{ fontSize: "var(--fs-sm)", color: "var(--danger-ink)", marginTop: "var(--sp-15)" }}>{msg}</div>}
    </Dialog>
  );
}

/** Under the title of a page's message: the words below are not Mini's. */
export const PAGE_WORDS_LINE = "The page wrote this message, not Mini.";

const DIALOG_WORDS: Record<DialogPrompt["dialog"], { title: (h: string) => string; ok: string; cancel?: string }> = {
  alert: { title: (h) => `${h} says`, ok: "Close" },
  confirm: { title: (h) => `${h} asks`, ok: "Continue", cancel: "Cancel" },
  prompt: { title: (h) => `${h} asks`, ok: "Continue", cancel: "Cancel" },
  beforeunload: { title: () => "Leave this page?", ok: "Leave", cancel: "Stay" },
};

/**
 * A page's alert, confirm, prompt or "leave this page?" question. The page waits for the answer. Round seventy-two, with the Labs
 * switch `labsAskWhere` on: a dialog on a tab the agent drives says which control the agent used just before it (askDialog.ts).
 * A line only: the buttons and what the engine is told are unchanged.
 */
export function PageDialog({ prompt, host }: { prompt: DialogPrompt; host: string }) {
  const words = DIALOG_WORDS[prompt.dialog];
  const from = prompt.agent ? dialogFromFor(prompt.requestId) : undefined;
  // Fixed at first paint, so the offer does not vanish while the person reads. Never on an agent's tab or a leave-page question.
  const [looping] = useState(() => !prompt.agent && prompt.dialog !== "beforeunload" && dialogLoopFor(prompt.requestId));
  const [text, setText] = useState(prompt.defaultText);
  const answer = useRef(text);
  useOcclusion(true, "page-dialog");
  const send = async (accept: boolean) => {
    // The first answer takes the request out of the queue before paint or the engine reply.
    if (!prompts.peek().some(p => p.kind === "dialog" && p.requestId === prompt.requestId
        && p.wvId === prompt.wvId && p.tabId === prompt.tabId)) return;
    settlePrompt(prompt.requestId, accept ? "accepted" : "dismissed");
    await wv.answerDialog(prompt.wvId, prompt.requestId, accept, accept && prompt.dialog === "prompt" ? answer.current : undefined).catch(dialogAnswerFailed);
  };
  const leaving = prompt.dialog === "beforeunload";
  // The page can write anything here, "Mini needs your password" too: its words stand apart, under a line that says whose they are.
  const whose = leaving ? undefined : prompt.message.trim() ? PAGE_WORDS_LINE : "The page gave no message.";
  return (
    <Dialog width={400} title={words.title(host || "This page")} sub={[whose, prompt.waiting && `${prompt.waiting.label} is waiting for your answer.`].filter(Boolean).join(" ") || undefined} onClose={() => void send(false)}
      footer={<>{words.cancel && <Button onClick={() => void send(false)}>{words.cancel}</Button>}<Button kind={prompt.dialog === "beforeunload" ? "danger" : "primary"} onClick={() => void send(true)}>{words.ok}</Button></>}>
      {from && <div class="br-dialog-from" data-known={"unknown" in from ? "no" : "yes"}><span class="br-dialog-from-ic"><Icon name="cursor" size={13} /></span><span>{dialogFromLine(from)}</span></div>}
      {leaving
        ? <div class="page-leave">{host ? `Changes you made on ${host} may not be saved.` : "Changes you made may not be saved."}</div>
        : !!prompt.message.trim() && <blockquote class="page-words">{prompt.message}</blockquote>}
      {looping && <div role="note" style={{ marginTop: "var(--sp-25)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--sp-2)", color: "var(--muted)", fontSize: "var(--fs-sm)" }}><span>{PAGE_LOOP_LINE}</span><Button size="sm" kind="ghost" onClick={() => stopPageAsking(prompt.tabId, failed("The page didn't get your answer."))}>{PAGE_LOOP_BUTTON}</Button></div>}
      {prompt.dialog === "prompt" && <div style={{ marginTop: "var(--sp-25)" }}><Field label="Your answer" value={text} onInput={next => { answer.current = next; setText(next); }} autoFocus onEnter={() => void send(true)} /></div>}
    </Dialog>
  );
}

/**
 * A page wants a file. Choosing opens the operating system's own dialog; the Browser never sees the paths.
 * Round thirty-nine, with the Labs switch `labsAskWhere` on and `anchored` (no permission card is up in the same view, since one
 * outline is drawn at a time): the request is the Ask from where it asked card instead (AskFile).
 */
export function FileBar(props: { prompt: FilePrompt; host: string; anchored?: boolean; tab?: { id: string; url: string; agent?: boolean }; evalPage?: PageEval; anchorPage?: PageAnchor }) {
  return askWhereOn.value && props.anchored ? <AskFile {...props} /> : <FileBarClassic prompt={props.prompt} host={props.host} />;
}

const answerFile = async (prompt: FilePrompt, pick: boolean) => {
  settlePrompt(prompt.requestId, pick ? "chose a file" : "cancelled");
  if (pick) await wv.answerFileChooser(prompt.wvId, prompt.requestId, { pick: true }).catch(failed("The page didn't get your file."));
  else await wv.answerFileChooser(prompt.wvId, prompt.requestId, { cancel: true }).catch(() => {});
};

function FileBarClassic({ prompt, host }: { prompt: FilePrompt; host: string }) {
  const kinds = fileKinds(prompt.accept);
  const ref = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const answer = (pick: boolean) => {
    if (done.current) return;
    done.current = true;
    void answerFile(prompt, pick);
  };
  useAskKeys(ref, done, () => answer(false));
  return (
    <div ref={ref} class="prompt-bar" role="alertdialog" aria-label={`${host || "This page"} wants ${prompt.multiple ? "files" : "a file"}`} tabIndex={-1}>
      <span class="prompt-ic"><Icon name="upload" size={15} /></span>
      <span class="prompt-t"><b>{host || "This page"}</b> wants {prompt.multiple ? "files" : "a file"}{kinds}{waitingLine(prompt)}</span>
      <Button size="sm" onClick={() => answer(false)}>Cancel</Button>
      <Button size="sm" kind="primary" onClick={() => answer(true)}>{prompt.multiple ? "Choose files" : "Choose file"}</Button>
    </div>
  );
}

/**
 * Labs, Ask from where it asked, round thirty-nine: a page's file request ("Upload photo" opening the file chooser) as the same
 * compact card as a permission request, grown out of the control that asked. Where the page can tell (usePageAnchor, the engine's
 * page layer first, the page-script guess as fallback, and what was pressed as the request arrived for a card drawn later), the
 * card points at the control, it is outlined, and on the person's own tab the rest of the page waits behind the veil, all exactly
 * as for a permission; it all goes when the request leaves the queue (askPageMarks.ts). The four cells say what is asked, where it
 * came from, what the page gets and that Mini can't take a file back. The answers are unchanged: Cancel (Escape) and Choose file,
 * which opens the operating system's own dialog. Choose file waits ASK_GUARD_MS after the card appears, so a click aimed at the
 * page can't open it; Cancel is safe at once. A file chooser leaves no mark: nothing is allowed that lasts.
 */
function AskFile({ prompt, host, tab, evalPage, anchorPage }: { prompt: FilePrompt; host: string; tab?: { id: string; url: string; agent?: boolean }; evalPage?: PageEval; anchorPage?: PageAnchor }) {
  const ref = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const x = useAddressAnchor(ref);
  const origin = pageOriginOf(tab?.url);
  const agent = !!(tab?.agent || prompt.agent);
  // Nothing is looked for on a page with no web origin: the card says it couldn't tell.
  const at = usePageAnchor(ref, { requestId: prompt.requestId, origin, at: prompt.at, ...(agent ? { agent: true } : {}) }, origin ? evalPage : undefined, origin ? anchorPage : undefined);
  const [armed, setArmed] = useState(false);
  const armedRef = useRef(false);
  useEffect(() => {
    const t = setTimeout(() => { armedRef.current = true; setArmed(true); }, ASK_GUARD_MS);
    return () => clearTimeout(t);
  }, []);
  const answer = async (pick: boolean) => {
    if (done.current) return;
    if (pick && !armedRef.current) return;
    done.current = true;
    await answerFile(prompt, pick);
  };
  useAskKeys(ref, done, () => void answer(false));
  const site = host || "This page";
  const wants = prompt.multiple ? "files" : "a file";
  return (
    <div ref={ref} class={`ask-where ask-file${at.place ? " anchored at-page" : x === null ? "" : " anchored"}`} style={at.place ? { "--ask-x": `${at.place.left}px`, "--ask-tip": `${at.place.tip}px` } : x === null ? undefined : { "--ask-x": `${x}px` }} role="alertdialog" aria-label={`${site} wants ${wants}`} aria-describedby={`ask-${prompt.requestId}`} tabIndex={-1} data-mini-region="file-ask" data-mini-region-label="File request">
      <div class="ask-head">
        <span class="prompt-ic"><Icon name="upload" size={15} /></span>
        <span class="ask-t"><span class="ask-origin"><b>{site}</b></span> wants {wants}</span>
      </div>
      <div id={`ask-${prompt.requestId}`}>
        <dl class="ask-cells">
          <div class="ask-cell" data-cell="what"><dt>What</dt><dd>{fileWhatCell(prompt.multiple, prompt.accept, host)}</dd></div>
          <div class="ask-cell" data-cell="where"><dt>Where</dt><dd>
            {at.anchor?.kind === "element" ? <div class="ask-from"><Icon name="cursor" size={13} /><span>{anchorLine(at.anchor, agent ? "the agent" : "you", at.outlined)}</span></div> : <span class="muted">{ASK_WHERE_UNKNOWN}</span>}
            {at.held && <div class="ask-held muted" data-held="">{ASK_HELD_LINE}</div>}
          </dd></div>
          <div class="ask-cell" data-cell="cost"><dt>Cost</dt><dd>{fileCostCell(prompt.multiple, host)}</dd></div>
          <div class="ask-cell" data-cell="undo"><dt>Undo</dt><dd><Icon name="undo" size={12} /><span>{FILE_UNDO_CELL}</span></dd></div>
        </dl>
        {prompt.waiting && <div class="ask-sub muted">{prompt.waiting.label} is waiting for your answer.</div>}
      </div>
      <div class="ask-acts">
        <Button size="sm" kind="primary" disabled={!armed} onClick={() => void answer(true)}>{prompt.multiple ? "Choose files" : "Choose file"}</Button>
        <Button size="sm" onClick={() => void answer(false)}>Cancel</Button>
      </div>
    </div>
  );
}
