// What a page asks the person, drawn in the Browser's own UI: permissions, HTTP sign-in, JavaScript dialogs and file choosers.
// The engine pauses the page until each is answered (core/prompts.ts has the deadlines); every answer goes back through an op of
// CONTRACT § 3.1.1. Nothing typed here is kept: the sign-in password lives in this component until it is sent.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field, Icon, MenuItem, Pill } from "@mini/kit";
import { ASK_GUARD_MS, embeddedAsker, originLabel, originParts, permissionKey, permissionPhrase, permissionsPhrase, siteOfAddress, type AuthPrompt, type DialogPrompt, type FilePrompt, type PermissionPrompt, type TaskTab } from "../core/prompts";
import { askWhereOn, forgetTaskAnswer, noteTaskAnswer, taskAnswersOf } from "../askWhere";
import { authHost } from "../core/url";
import { grantFor, rememberAnswer, settlePrompt } from "../live";
import { wv } from "../webview";
import { mini } from "../mini";
import { useOcclusion } from "../tabActions";

/** "Sam's task is waiting for you" line for a prompt an agent run handed to the person. */
const waitingLine = (p: { waiting?: { label: string } }) => (p.waiting ? <span class="muted"> · {p.waiting.label} is waiting for your answer</span> : null);

const failed = (what: string) => (e: unknown) => mini.ui.toast(`${what} ${(e as Error).message ? "(" + (e as Error).message + ")" : ""}`.trim());

/**
 * A page asks for a permission (location, camera, notifications …). Shown as a bar above the page, in the Browser's own UI. With the
 * Labs switch `labsAskWhere` on it is the AskWhere card instead: three answers, under the address the request came from.
 */
export function PermissionBar(props: { prompt: PermissionPrompt; extra: number; privateTab: boolean; profile?: string; canRemember?: boolean; tab?: TaskTab }) {
  return askWhereOn.value ? <AskWhere prompt={props.prompt} extra={props.extra} tab={props.tab} /> : <PermissionBarClassic {...props} />;
}

function PermissionBarClassic({ prompt, extra, privateTab, profile, canRemember = !privateTab }: { prompt: PermissionPrompt; extra: number; privateTab: boolean; profile?: string; canRemember?: boolean }) {
  const [remember, setRemember] = useState(true);
  // A permission an agent run handed over is the person's yes for that task only: it is never remembered for the site.
  const forRun = !!prompt.waiting;
  if (forRun) canRemember = false;
  const answer = async (allow: boolean) => {
    settlePrompt(prompt.requestId, allow ? "allowed" : "blocked");
    // The Browser keeps the answers itself (site info lists them and can take them back), so the engine is not asked to remember.
    if (remember && canRemember) rememberAnswer(prompt.origin, prompt.permission, allow ? "allow" : "deny", profile);
    // If the engine has already given up on the question (its time limit), the yes still holds for the task when the page asks again.
    if (forRun && allow) grantFor(prompt.tabId, prompt.origin, prompt.permission);
    await wv.answerPermission(prompt.wvId, prompt.requestId, allow).catch(failed("The page didn't get your answer."));
  };
  return (
    <div class="prompt-bar" role="alertdialog" aria-label="Permission request">
      <span class="prompt-ic"><Icon name="shield" size={15} /></span>
      <span class="prompt-t"><b>{originLabel(prompt.origin)}</b> wants to {permissionPhrase(prompt.permission)}{waitingLine(prompt)}{extra > 0 && <span class="muted"> · {extra} more waiting</span>}</span>
      {canRemember && <label class="prompt-rem"><input type="checkbox" checked={remember} onChange={(e) => setRemember((e.target as HTMLInputElement).checked)} />Remember for this site</label>}
      <Button size="sm" onClick={() => void answer(false)}>Block</Button>
      <Button size="sm" kind="primary" onClick={() => void answer(true)}>Allow</Button>
    </div>
  );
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
 */
export function AskWhere({ prompt, extra, tab }: { prompt: PermissionPrompt; extra: number; tab?: TaskTab }) {
  const ref = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const x = useAddressAnchor(ref);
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
  const answer = async (a: AskAnswer) => {
    if (done.current) return;
    if (a !== "deny" && !armedRef.current) return;
    done.current = true;
    const allow = a !== "deny";
    settlePrompt(prompt.requestId, ASK_OUTCOME[a]);
    if (a !== "once") noteTaskAnswer(taskTab, prompt.origin, permissionKey(prompt), a === "task" ? "allow" : "deny");
    await wv.answerPermission(prompt.wvId, prompt.requestId, allow).catch(failed("The page didn't get your answer."));
  };
  useEffect(() => {
    const el = ref.current;
    const focused = document.activeElement;
    // Take focus only from nothing (the page or the body): never from a field the person is typing in.
    if (el && (!focused || focused === document.body)) el.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const at = document.activeElement;
      if (at && at !== document.body && !el?.contains(at)) return;
      e.preventDefault();
      void answer("deny");
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  // The label names the full asking host (the bold part on screen is its registrable domain), and the page when a frame asked.
  const label = framed ? `${originLabel(prompt.origin)}, embedded in ${framed.page}, wants to ${what}` : `${originLabel(prompt.origin)} wants to ${what}`;
  return (
    <div ref={ref} class={`ask-where${x === null ? "" : " anchored"}`} style={x === null ? undefined : { "--ask-x": `${x}px` }} role="alertdialog" aria-label={label} aria-describedby={`ask-${prompt.requestId}`} tabIndex={-1} data-mini-region="permission-ask" data-mini-region-label="Permission request">
      <div class="ask-head">
        <span class="prompt-ic"><Icon name="shield" size={15} /></span>
        <span class="ask-t"><span class="ask-origin">{lead && <span class="muted">{lead}</span>}<b>{site}</b></span> wants to {what}</span>
      </div>
      <div id={`ask-${prompt.requestId}`}>
        {framed && <div class="ask-frame"><Icon name="layers" size={13} /><span>Asked by an embedded frame from <b>{framed.frame}</b>, not by {framed.page} itself.</span></div>}
        <div class="ask-sub muted">
          {prompt.waiting ? `${prompt.waiting.label} is waiting for your answer. ` : ""}“For this task” lasts while this tab stays on {taskSite}{prompt.waiting || taskTab.agent ? " and this task runs" : ""}.{extra > 0 ? ` ${extra} more waiting.` : ""}
        </div>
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
 */
export function TaskPermissions({ tab, name }: { tab: { id: string; url: string; private: boolean; agent: boolean; profile?: string }; name: (permission: string) => string }) {
  if (!askWhereOn.value) return null;
  const rows = taskAnswersOf(tab.id);
  if (rows.length === 0) return null;
  const canBlock = !tab.private && !tab.agent;
  const block = (origin: string, permission: string) => { rememberAnswer(origin, permission, "deny", tab.profile); forgetTaskAnswer(tab.id, origin, permission); };
  return (
    <div class="ask-task">
      <div class="sec-title" style={{ padding: "0 0 var(--sp-1)" }}>For this task</div>
      {rows.map((r) => {
        const who = originLabel(r.origin);
        const what = `${r.permission.split("+").map(name).join(" and ")} for ${who}`;
        return (
          <div key={`${r.origin}|${r.permission}`} class="perm-row">
            <span class="t" title={r.origin}>{what}</span>
            <Pill kind={r.decision === "allow" ? "ok" : "warn"}>{r.decision === "allow" ? "Allowed" : "Not this time"}</Pill>
            {r.decision === "allow" && <Button size="sm" kind="ghost" label={`Stop allowing ${what}`} onClick={() => forgetTaskAnswer(tab.id, r.origin, r.permission)}>Stop</Button>}
            {canBlock && <Button size="sm" kind="ghost" label={`Always block ${what}`} onClick={() => block(r.origin, r.permission)}>Always block</Button>}
          </div>
        );
      })}
      <div class="ask-sub muted">These end when this tab closes or leaves {rows[0]!.site}.</div>
    </div>
  );
}

const bareHost = (h: string) => h.replace(/:\d+$/, "");
interface Login { id: string; title: string; username?: string }

/**
 * HTTP sign-in asked by a site. A dialog over the page, so the page is occluded while it is open. Saved logins for the site are
 * offered from the vault: the vault fills the answer itself, so the password never reaches the Browser. Typing one is also fine;
 * it is sent to the engine and not kept.
 */
export function AuthDialog({ prompt }: { prompt: AuthPrompt }) {
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");
  const [logins, setLogins] = useState<Login[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const host = bareHost(prompt.host);
  useOcclusion(true, "auth");
  useEffect(() => {
    let live = true;
    mini.vault.list({ site: host }).then((arr) => { if (live) setLogins(arr.map((i) => ({ id: String(i.id), title: String(i.title ?? host), username: i.username ? String(i.username) : undefined }))); }).catch(() => {});
    return () => { live = false; };
  }, [host]);
  const send = async (cancel: boolean) => {
    settlePrompt(prompt.requestId, cancel ? "cancelled" : "signed in");
    await wv.answerAuth(prompt.wvId, prompt.requestId, cancel ? { cancel: true } : { username: user, password: pass }).catch(failed("The site didn't get your answer."));
  };
  // The vault answers the challenge for this request (CONTRACT § 3.1.1: `vault/fill` with `requestId`). If it cannot, say so and keep the dialog.
  const useLogin = async (l: Login) => {
    setBusy(true); setMsg(null);
    try { await mini.cap("vault", "fill", { webviewId: prompt.wvId, itemId: l.id, requestId: prompt.requestId, host: authHost(prompt.host) }); settlePrompt(prompt.requestId, "signed in from the vault"); }
    catch (e) { setBusy(false); if (l.username) setUser(l.username); setMsg(`Mini couldn't sign in with “${l.title}” here (${(e as Error).message}). Type the password instead.`); }
  };
  const what = prompt.isProxy ? `the network proxy at ${originLabel(host)}` : originLabel(host);
  const sub = prompt.realm ? `${prompt.isProxy ? "The proxy" : "The site"} calls this “${prompt.realm}”.` : `${prompt.isProxy ? "The proxy" : "The site"} asks for a user name and password.`;
  return (
    <Dialog width={400} title={`Sign in to ${what}`} sub={prompt.waiting ? `${sub} ${prompt.waiting.label} is waiting for your answer.` : sub} onClose={() => void send(true)} label="Sign in"
      footer={<><Button onClick={() => void send(true)}>Cancel</Button><Button kind="primary" onClick={() => void send(false)} disabled={!user || busy}>Sign in</Button></>}>
      {logins.length > 0 && (
        <div style={{ margin: "0 -8px var(--sp-2)" }}>
          <div class="sec-title">Saved logins</div>
          {logins.map((l) => <MenuItem key={l.id} icon="key" sub={l.username} disabled={busy} onClick={() => void useLogin(l)}>{l.title}</MenuItem>)}
        </div>
      )}
      <Field label="User name" value={user} onInput={setUser} autoFocus onEnter={() => user && void send(false)} />
      <Field label="Password" type="password" value={pass} onInput={setPass} onEnter={() => user && void send(false)} hint="Sent only to this site. The Browser doesn't keep it." />
      {msg && <div role="status" style={{ fontSize: "var(--fs-sm)", color: "var(--danger-ink)", marginTop: "var(--sp-15)" }}>{msg}</div>}
    </Dialog>
  );
}

const DIALOG_WORDS: Record<DialogPrompt["dialog"], { title: (h: string) => string; ok: string; cancel?: string }> = {
  alert: { title: (h) => `${h} says`, ok: "Close" },
  confirm: { title: (h) => `${h} asks`, ok: "Continue", cancel: "Cancel" },
  prompt: { title: (h) => `${h} asks`, ok: "Continue", cancel: "Cancel" },
  beforeunload: { title: () => "Leave this page?", ok: "Leave page", cancel: "Stay on page" },
};

/** A page's alert, confirm, prompt or "leave this page?" question. The page waits for the answer. */
export function PageDialog({ prompt, host }: { prompt: DialogPrompt; host: string }) {
  const words = DIALOG_WORDS[prompt.dialog];
  const [text, setText] = useState(prompt.defaultText);
  useOcclusion(true, "page-dialog");
  const send = async (accept: boolean) => {
    settlePrompt(prompt.requestId, accept ? "accepted" : "dismissed");
    await wv.answerDialog(prompt.wvId, prompt.requestId, accept, accept && prompt.dialog === "prompt" ? text : undefined).catch(failed("The page didn't get your answer."));
  };
  const message = prompt.dialog === "beforeunload" ? "Changes you made may not be saved." : prompt.message;
  return (
    <Dialog width={400} title={words.title(host || "This page")} sub={prompt.waiting ? `${prompt.waiting.label} is waiting for your answer.` : undefined} onClose={() => void send(false)} label="Page message"
      footer={<>{words.cancel && <Button onClick={() => void send(false)}>{words.cancel}</Button>}<Button kind={prompt.dialog === "beforeunload" ? "danger" : "primary"} onClick={() => void send(true)}>{words.ok}</Button></>}>
      <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: "var(--fs-body)", maxHeight: 240, overflow: "auto" }}>{message}</div>
      {prompt.dialog === "prompt" && <div style={{ marginTop: "var(--sp-25)" }}><Field label="Your answer" value={text} onInput={setText} autoFocus onEnter={() => void send(true)} /></div>}
    </Dialog>
  );
}

/** A page wants a file. Choosing opens the operating system's own dialog; the Browser never sees the paths. */
export function FileBar({ prompt, host }: { prompt: FilePrompt; host: string }) {
  const kinds = prompt.accept.length ? ` (${prompt.accept.slice(0, 4).join(", ")}${prompt.accept.length > 4 ? ", …" : ""})` : "";
  const choose = async () => {
    settlePrompt(prompt.requestId, "chose a file");
    await wv.answerFileChooser(prompt.wvId, prompt.requestId, { pick: true }).catch(failed("The page didn't get your file."));
  };
  const cancel = async () => {
    settlePrompt(prompt.requestId, "cancelled");
    await wv.answerFileChooser(prompt.wvId, prompt.requestId, { cancel: true }).catch(() => {});
  };
  return (
    <div class="prompt-bar" role="alertdialog" aria-label="File request">
      <span class="prompt-ic"><Icon name="upload" size={15} /></span>
      <span class="prompt-t"><b>{host || "This page"}</b> wants {prompt.multiple ? "files" : "a file"}{kinds}{waitingLine(prompt)}</span>
      <Button size="sm" onClick={() => void cancel()}>Cancel</Button>
      <Button size="sm" kind="primary" onClick={() => void choose()}>{prompt.multiple ? "Choose files" : "Choose file"}</Button>
    </div>
  );
}
