// Live walkthrough (Prompt 41): start or join from the "Live walkthrough…" dialog, then a bar under the toolbar.
// The presenter shares the current page and selected text only when they press "Share this page", invites the people
// waiting in the room and can take anyone off again. A teammate's Browser opens each shared step in its own tab with its
// own sign-in (`identityFor`), can pause to explore and rejoin, and shows a page it cannot open as a problem — it never
// retries with anyone else's credentials. Cookies, page contents, form values, private tabs and keystrokes never leave.
import { signal } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { Button, Dialog, Field, Icon } from "@mini/kit";
import { followPhase, followTarget, landingProblem, type FollowState } from "../core/walkthrough";
import { hostOf } from "../core/url";
import { mini } from "../mini";
import { evalIn, findIn, navigate, pages, waitLoaded, webviewIdOf } from "../pages";
import { activeTab, tabs } from "../state";
import { activate, copyText, openTab } from "../tabActions";
import { wv } from "../webview";
import {
  follow, identityFor, inviteCode, newWalkthroughRoomName, openWalkthroughRoom, parseInviteCode, present,
  type Follower, type FollowerView, type Presenter, type WalkthroughRoom,
} from "../walkthroughRoom";

/** How long a teammate's tab gets to open a step before it counts as one they cannot open. */
const STEP_LOAD_MS = 20_000;

/** Selected page text, but never the contents of a form field or editable area the selection sits in. */
const SELECTION_SCRIPT = `(() => { const a = document.activeElement; if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable)) return ""; return String(window.getSelection?.() ?? "").trim().slice(0, 4000); })()`;

interface PresenterSession { role: "presenter"; room: WalkthroughRoom; presenter: Presenter; code: string; title: string }
interface TeammateSession { role: "teammate"; room: WalkthroughRoom; follower: Follower; state: FollowState; stop: () => void }

const session = signal<PresenterSession | TeammateSession | null>(null);

export const walkthroughOn = (): boolean => session.value !== null;

// ---------------------------------------------------------------- teammate: open published steps in their own Browser

/** The teammate's walkthrough tab (opened by the first step), and the step it is opening now. */
let followTab: string | null = null;
let opening: number | null = null;

const following = (follower: Follower) => session.value?.role === "teammate" && session.value.follower === follower;

const withoutHash = (url: string) => url.split("#")[0];

/** Where the tab's network log ends now, so a later read sees only the next navigation (none for a tab without a native view). */
async function logEnd(tabId: string): Promise<number | undefined> {
  const id = webviewIdOf(tabId);
  return id ? wv.network(id, { limit: 1 }).then((r) => r.next).catch(() => undefined) : undefined;
}

/**
 * The HTTP status the host logged for the tab's main document at `url` (logged after `since`), or undefined when it has
 * none: no native view, an engine that doesn't report statuses, or no matching entry. Only the status is read.
 */
async function documentStatus(tabId: string, url: string, since: number | undefined): Promise<number | undefined> {
  const id = webviewIdOf(tabId);
  if (!id) return undefined;
  const log = await wv.network(id, { since, limit: 500 }).catch(() => null);
  return log?.entries.filter((e) => e.type === "document" && withoutHash(e.url) === withoutHash(url)).pop()?.status;
}

async function openStep(room: WalkthroughRoom, follower: Follower) {
  const step = followTarget(follower.state());
  if (!step || opening !== null) return;
  opening = step.seq;
  let outcome: { ok: true; tabId: string } | { ok: false; reason: string };
  try {
    let tabId = followTab && tabs.value.tabs.some((t) => t.id === followTab) ? followTab : null;
    let since: number | undefined;
    if (tabId) { await activate(tabId); since = await logEnd(tabId); await navigate(tabId, step.url); }
    else tabId = followTab = await openTab(step.url, { private: identityFor(room.scope).private });
    const loaded = await waitLoaded(tabId, STEP_LOAD_MS);
    const failed = pages.value[tabId]?.failed;
    // A page that loads can still be a refusal or a detour to sign in: judge it by the status and the address it landed on.
    const landed = tabs.value.tabs.find((t) => t.id === tabId)?.url ?? step.url;
    const problem = failed || (!loaded ? "The page did not finish loading." : landingProblem(step.url, landed, await documentStatus(tabId, landed, since)));
    outcome = problem ? { ok: false, reason: problem } : { ok: true, tabId };
  } catch (e) {
    outcome = { ok: false, reason: (e as Error).message || "The page could not be opened." };
  }
  opening = null;
  if (!following(follower)) return;
  if (!outcome.ok) follower.failed(step.seq, outcome.reason);
  else {
    follower.opened(step.seq);
    if (step.highlight) await findIn(outcome.tabId, step.highlight).catch(() => undefined);
  }
  if (following(follower)) void openStep(room, follower);
}

function startFollowing(room: WalkthroughRoom, follower: Follower): TeammateSession {
  followTab = null;
  const stop = follower.subscribe((state) => {
    const current = session.value;
    if (current?.role !== "teammate" || current.follower !== follower) return;
    session.value = { ...current, state };
    void openStep(room, follower);
  });
  return { role: "teammate", room, follower, state: follower.state(), stop };
}

function leave() {
  const s = session.value;
  if (!s) return;
  session.value = null;
  followTab = null;
  // Each handle closes its own room subscriptions and then the room.
  if (s.role === "teammate") { s.stop(); s.follower.close(); }
  else s.presenter.close();
}

// ---------------------------------------------------------------- start / join dialog

export function WalkthroughDialog({ onClose }: { onClose: () => void }) {
  const [title, setTitle] = useState(() => activeTab.value?.title ?? "");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setBusy(true); setError(null);
    let room: WalkthroughRoom | null = null;
    try {
      const name = newWalkthroughRoomName();
      room = await openWalkthroughRoom(mini.collab, name);
      const presenter = await present(room, title);
      session.value = { role: "presenter", room, presenter, code: inviteCode({ room: name, presenter: presenter.self.id }), title: title.trim() || "Walkthrough" };
      onClose();
    } catch (e) {
      room?.close();
      setError((e as Error).message || "The walkthrough could not start.");
      setBusy(false);
    }
  }

  async function join() {
    const invite = parseInviteCode(code);
    if (!invite) { setError("That is not a walkthrough invite code."); return; }
    setBusy(true); setError(null);
    let room: WalkthroughRoom | null = null;
    try {
      room = await openWalkthroughRoom(mini.collab, invite.room);
      const follower = follow(room, invite.presenter);
      session.value = startFollowing(room, follower);
      void openStep(room, follower);
      onClose();
    } catch (e) {
      room?.close();
      setError((e as Error).message || "The walkthrough could not be joined.");
      setBusy(false);
    }
  }

  return (
    <Dialog title="Live walkthrough" sub="Share pages with teammates in your project. They open each page in their own Browser, with their own sign-in." width={480} onClose={onClose}
      footer={<Button onClick={onClose}>Cancel</Button>}>
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <section aria-label="Start a walkthrough" style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
          <div style={{ flex: 1 }}><Field label="Start a walkthrough" value={title} onInput={setTitle} placeholder="Walkthrough title" disabled={busy} onEnter={() => void start()} /></div>
          <Button kind="primary" disabled={busy} onClick={() => void start()}>Start</Button>
        </section>
        <section aria-label="Join a walkthrough" style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
          <div style={{ flex: 1 }}><Field label="Join with an invite code" value={code} onInput={setCode} placeholder="walkthrough:…" mono disabled={busy} onEnter={() => void join()} /></div>
          <Button disabled={busy || !code.trim()} onClick={() => void join()}>Join</Button>
        </section>
        {error && <div role="alert" style={{ fontSize: 12, color: "var(--danger-ink)" }}>{error}</div>}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- bars

export function WalkthroughBar() {
  const s = session.value;
  if (!s) return null;
  return s.role === "presenter" ? <PresenterBar key={s.code} s={s} /> : <TeammateBar s={s} />;
}

function followerText(f: FollowerView): string {
  const sig = f.signal;
  if (!sig) return "joining";
  if (sig.blocked !== undefined) return `can't open step ${sig.blocked}`;
  if (sig.mode === "exploring") return "exploring on their own";
  return sig.on !== undefined ? `on step ${sig.on}` : "waiting for a page";
}

function PresenterBar({ s }: { s: PresenterSession }) {
  const { presenter } = s;
  const [, setTick] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => presenter.subscribe(() => setTick((t) => t + 1)), [presenter]);
  const tab = activeTab.value;
  const followers = presenter.followers();
  const waiting = presenter.waiting();

  async function share() {
    if (!tab) return;
    const highlight = tab.private ? undefined : await evalIn<string>(tab.id, SELECTION_SCRIPT).catch(() => "");
    const problem = await presenter.share({ url: tab.url, title: tab.title, private: !!tab.private }, highlight || undefined).catch((e: Error) => e.message);
    setNote(problem ?? `Shared ${hostOf(tab.url) || "this page"}${highlight ? " and the selected text" : ""}.`);
  }

  async function end() {
    await presenter.end().catch(() => undefined);
    leave();
  }

  return (
    <div role="region" aria-label="Live walkthrough">
      <div class="prompt-bar">
        <span class="prompt-ic" aria-hidden="true"><Icon name="users" size={15} /></span>
        <span class="prompt-t">Presenting <b>{s.title}</b><span class="muted"> · {followers.length} following</span></span>
        <Button size="sm" icon="send" disabled={!tab} onClick={() => void share()}>Share this page</Button>
        <Button size="sm" icon="copy" onClick={async () => mini.ui.toast((await copyText(s.code)) ? "Invite code copied" : "Couldn't copy the invite code")}>Copy invite code</Button>
        <Button size="sm" onClick={() => void end()}>End</Button>
      </div>
      {note && <div class="br-note" role="status"><Icon name="info" size={13} /><span style={{ flex: 1 }}>{note}</span></div>}
      {(waiting.length > 0 || followers.length > 0) && (
        <ul aria-label="People in this walkthrough" class="prompt-bar" style={{ listStyle: "none", flexWrap: "wrap" }}>
          {waiting.map((p) => (
            <li key={p.id} style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <span>{p.name} <span class="muted">wants to join</span></span>
              <Button size="sm" label={`Invite ${p.name}`} onClick={() => void presenter.invite([p]).catch((e: Error) => setNote(e.message))}>Invite</Button>
            </li>
          ))}
          {followers.map((f) => (
            <li key={f.id} style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <span>{f.name} <span class="muted">{followerText(f)}</span></span>
              <Button size="sm" label={`Remove ${f.name}`} onClick={() => void presenter.revoke(f.id).catch((e: Error) => setNote(e.message))}>Remove</Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function teammateText(state: FollowState): string {
  const phase = followPhase(state);
  if (phase === "notInvited") return "You're in the room. The presenter has to invite you before any page is shown.";
  if (phase === "revoked") return "The presenter took you off this walkthrough.";
  if (phase === "ended") return "The walkthrough has ended.";
  if (phase === "waiting") return "Waiting for the presenter to share a page.";
  const away = phase === "presenterAway" ? " The presenter is away right now." : "";
  if (state.mode === "exploring") return `Exploring on your own.${state.step ? ` The presenter is on step ${state.step.seq}.` : ""}${away}`;
  return `Following: ${state.step ? `${state.step.title} · ${hostOf(state.step.url)}` : "the presenter"}.${away}`;
}

function TeammateBar({ s }: { s: TeammateSession }) {
  const { state, follower } = s;
  const phase = followPhase(state);
  const over = phase === "ended" || phase === "revoked";
  const canFollow = state.access === "invited" && !state.ended;
  return (
    <div role="region" aria-label="Live walkthrough">
      <div class="prompt-bar">
        <span class="prompt-ic" aria-hidden="true"><Icon name="users" size={15} /></span>
        <span class="prompt-t" role="status">{teammateText(state)}</span>
        {canFollow && state.mode === "following" && <Button size="sm" icon="pause" onClick={() => follower.explore()}>Explore on my own</Button>}
        {canFollow && state.mode === "exploring" && <Button size="sm" kind="primary" icon="play" onClick={() => follower.rejoin()}>Rejoin presenter</Button>}
        <Button size="sm" onClick={leave}>{over ? "Close" : "Leave"}</Button>
      </div>
      {state.blocked && !over && (
        <div class="br-note" role="alert">
          <Icon name="warn" size={13} />
          <span style={{ flex: 1 }}>You can't open step {state.blocked.seq} ({hostOf(state.blocked.url)}) with your own sign-in: {state.blocked.reason}. It was not opened with the presenter's.</span>
          {state.mode === "following" && <Button size="sm" onClick={() => follower.rejoin()}>Try again</Button>}
        </div>
      )}
    </div>
  );
}
