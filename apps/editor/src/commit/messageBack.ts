// Review and commit (Labs, `labsCommit`): the Agent's message on its way back into the box (`commit.message`, CONTRACT § 3.8).
// The person pressed for it in the chat. It goes in at once when nothing of theirs stands there; else they are asked. What was
// there before stays one press away, and nothing is committed. AgentMessage.tsx shows it.
import { mini } from "@mini/sdk";
import type { CommitHost } from "./job";
import { messageGiven } from "./messageAsk";
import type { CommitView } from "./useCommit";

/** `ask`: `other` is the Agent's, and waits for an answer. `in`: the Agent's is in the box, `other` what was there. `back`: the other way round. */
export interface Offer { is: "ask" | "in" | "back"; other: string; /** What was put in the box last. */ put: string; workspace: string; head: string | null; /** Counts the arrivals, for the keyboard to follow. */ n: number }

const offers = new WeakMap<CommitHost, Offer>(), fns = new WeakMap<CommitHost, Set<() => void>>();
const tell = (host: CommitHost, offer: Offer | null) => { if (offer) offers.set(host, offer); else offers.delete(host); for (const fn of fns.get(host) ?? []) fn(); };
export function onOffer(host: CommitHost, fn: () => void): () => void {
  const set = fns.get(host) ?? new Set();
  fns.set(host, set.add(fn));
  return () => { set.delete(fn); };
}

/** What stands beside the box now. A commit made since, by anyone, or another workspace: that message was for something else. */
export function offerOf(host: CommitHost): Offer | null {
  const o = offers.get(host);
  return o && o.workspace === mini.context?.workspace && o.head === host.state().head ? o : null;
}

const put = (host: CommitHost, offer: Offer) => { host.setMessage(offer.put); tell(host, offer); };
/** Replace what the person wrote, or change the two again: what is in the box now is kept, edits and all. */
export const swap = (host: CommitHost, o: Offer): void => put(host, { ...o, is: o.is === "in" ? "back" : "in", other: host.message(), put: o.other });
/** Keep mine. */
export const keepMine = (host: CommitHost): void => tell(host, null);

const settled = (host: CommitHost): Promise<void> => new Promise((done) => {
  const busy = () => { const b = host.state().busy; return b === "saving" || b === "committing"; };
  if (!busy()) { done(); return; }
  const off = host.subscribe(() => { if (!busy()) { off(); done(); } });
});

/** The message arrives: the Changes view comes to the front with it. `clearWay`: put away what covers the Editor. */
export async function takeMessage(view: CommitView, data: unknown, clearWay: () => void): Promise<void> {
  const given = messageGiven(data), { host } = view, workspace = mini.context?.workspace ?? "";
  if (!given) { mini.ui.toast("There was no commit message in that."); return; }
  if (given.ref && given.ref !== workspace) { mini.ui.toast("That message is for changes in another workspace. Go there first, then use it."); return; }
  if (!view.on) { mini.ui.toast("Turn on Review and commit in Settings › Advanced › Labs to use a commit message here."); return; }
  clearWay();
  if (!view.open) view.write();
  await host.ready(); // what was typed here last time may still be on its way from this device
  await settled(host);
  if (workspace !== mini.context?.workspace) return;
  const s = host.state(), { text } = given;
  if (s.seen === "repo" && !s.changes.length && s.doing !== "merge") { mini.ui.toast("There is nothing left to commit, so the message was not used."); return; }
  const was = offerOf(host), now = host.message(), base = { workspace, head: s.head, n: (was?.n ?? 0) + 1 };
  if (now === text) { tell(host, { ...base, is: "in", other: was?.is === "in" ? was.other : "", put: text }); return; }
  // Nothing there, or what stands there came from the Agent and was not touched.
  if (!now.trim() || (was?.is === "in" && now === was.put)) put(host, { ...base, is: "in", other: now, put: text });
  else tell(host, { ...base, is: "ask", other: text, put: now });
}
