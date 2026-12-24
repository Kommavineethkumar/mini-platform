// Signing in to an assistant (Claude Code, Codex…) happens in the Terminal, in the assistant's own words, so nothing there tells
// Mini when it is done. This looks: once the sign-in shows on this computer or its Terminal session ends, the assistant is
// checked, which gives the agent its models (the host then says `models.changed`, and what waits in the Agent goes on).
// The person never has to come back and press "Look again".
import { effect } from "@preact/signals";
import { api } from "../api/client";
import { connectModelAsk } from "./connectModel";
import { parked } from "./frames";
import { agentApp, focusView, layout, openView, sessions, toast } from "./store";

export interface SignIn {
  /** The assistant's registration, and the Terminal session its sign-in runs in. */
  id: string;
  sessionId: string;
  name: string;
  /** It gives the agent its models. False: it is off for the agent, and stays off. */
  used: boolean;
}

/** Looking costs a file check; trying starts the assistant itself, so that is rare while its sign-in is still open. */
const LOOK_MS = 4_000, TRY_MS = 30_000, GIVE_UP_MS = 20 * 60_000;
/** One watch per assistant: signing in again takes the place of the one before. */
const watches = new Map<string, () => void>();

/** The Agent as it was left: the view that is open, else the one kept running behind the Terminal, else a new one. */
function showAgent(appId: string): void {
  const open = layout.peek().items.find((i) => i.appId === appId);
  if (open) { focusView(open.id); return; }
  const kept = parked.peek().filter((p) => p.item.appId === appId).at(-1)?.item;
  openView({ appId, ...(kept ? { viewId: kept.viewId, back: kept.id } : {}) });
}

/** Follow a sign-in to its end. Returns the call that stops looking. */
export function watchSignIn(o: SignIn): () => void {
  watches.get(o.id)?.();
  const from = Date.now();
  let over = false, busy = false, again = false, tried = from;
  /** Whether it looked signed in when the watch began: an old sign-in that no longer works looks the same as a new one. */
  let before: boolean | undefined;
  let said = false;

  const look = async (): Promise<void> => {
    if (over) return;
    if (busy) { again = true; return; }
    busy = true;
    try {
      const [view, running] = await Promise.all([api.detected().catch(() => undefined), api.sessions().catch(() => undefined)]);
      if (over) return;
      const known = view?.agents.find((a) => a.registration?.id === o.id);
      const ended = !!running && !running.some((s) => s.id === o.sessionId);
      before ??= known?.signedIn === true;
      // One Mini can look at says itself when it is signed in; the others (Pi, Hermes) can only be tried.
      const fresh = known?.signedIn === true && !before && !said;
      const worth = !known || known.signedIn === true;
      if (ended || (worth && (fresh || Date.now() - tried >= TRY_MS))) {
        tried = Date.now();
        said ||= fresh;
        const ok = worth && await api.checkAcp(o.id, { quiet: !ended }).then((s) => s.models.length > 0, () => false);
        if (over) return;
        if (ok) { stop(); done(); return; }
        if (ended) { stop(); failed(); return; }
      }
      if (Date.now() - from > GIVE_UP_MS) stop();
    } finally {
      busy = false;
      if (again && !over) { again = false; void look(); }
    }
  };
  const done = () => {
    const agent = agentApp.peek();
    toast(o.used ? `${o.name} is connected. The agent can use it now.` : `Signed in to ${o.name}.`,
      o.used && agent ? { icon: "check", action: "Open the Agent", onAction: () => showAgent(agent.id) } : { icon: "check" });
  };
  const failed = () => toast(`${o.name} is not signed in yet.`, { icon: "warn", action: "Try again", onAction: () => { connectModelAsk.value = { first: "found" }; } });

  const timer = setInterval(() => void look(), LOOK_MS);
  // A session that ended leaves the list at once (`sessions.changed`).
  const off = effect(() => { void sessions.value; queueMicrotask(() => void look()); });
  const stop = () => { over = true; clearInterval(timer); off(); if (watches.get(o.id) === stop) watches.delete(o.id); };
  watches.set(o.id, stop);
  return stop;
}
