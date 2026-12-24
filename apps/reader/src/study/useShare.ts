// Sending excerpts on (share.ts builds what is sent): Notes' capture sheet, the Agent, a live session in Creative, or the
// clipboard, each on the person's press, and one quiet line when something did not go.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, sendToSession, sessionCardsHere, SESSION_CARDS_LIMITS } from "@mini/sdk";
import { agentAsk, countOf, excerptMarkdown, excerptWords, excerptsMarkdown, notesCapture, sessionSend, type ShareDoc } from "./share";
import type { Excerpt } from "./model";

export interface ShareDeps {
  /** There are excerpts to send: Study is on. */
  on: boolean;
  tell(text: string): void;
  /** A line that stays until it is put away. */
  problem(text: string): void;
}
export interface ShareApi {
  toNotes(docs: readonly ShareDoc[]): void;
  ask(docs: readonly ShareDoc[]): void;
  /** Into a live session: Creative asks which cards and which session. Absent while Creative is not here, or is off. */
  session?: (docs: readonly ShareDoc[]) => void;
  copy(docs: readonly ShareDoc[]): void;
  /** One card, with its PDF and page. */
  copyOne(title: string, e: Excerpt): void;
}

const NO_NOTES = "Notes could not be opened. Check that Notes is installed.";
const UNSURE = "Could not confirm the handoff. Check Agent before trying again.";
const NO_CLIPBOARD = "Could not copy. Allow Mini to use the clipboard, then try again.";

/** Whether Creative is here and on; asked again when the apps change. */
function useCreativeHere(want: boolean): boolean {
  const [here, setHere] = useState(false);
  useEffect(() => {
    if (!want) return;
    let live = true;
    const ask = () => void Promise.resolve().then(() => sessionCardsHere(mini)).then((a) => a === "on", () => false).then((yes) => { if (live) setHere(yes); });
    ask();
    const off = mini.on("apps.changed", ask);
    return () => { live = false; off(); };
  }, [want]);
  return want && here;
}

export function useShare(deps: ShareDeps): ShareApi {
  const now = useRef(deps);
  now.current = deps;
  const api = useMemo(() => {
    let asking = false;
    const put = async (text: string, done: string) => {
      try { await navigator.clipboard.writeText(text); now.current.tell(done); } catch { now.current.problem(NO_CLIPBOARD); }
    };
    const stayed = (left: number) => { if (left) now.current.tell(`This set is too long to send at once. ${excerptWords(left)} at the end ${left === 1 ? "was" : "were"} left out.`); };
    return {
      toNotes(docs: readonly ShareDoc[]) {
        const note = notesCapture(docs);
        if (!note) return;
        try { mini.ui.openView(note.target); } catch { now.current.problem(NO_NOTES); return; }
        stayed(note.left);
      },
      async ask(docs: readonly ShareDoc[]) {
        const q = agentAsk(docs);
        if (!q || asking) return;
        asking = true;
        try {
          const r = await mini.intents.send({ intent: q.intent, data: { ...q.data } });
          if (r.ok) { stayed(q.left); return; }
          if (r.status === "cancelled") return;
          now.current.problem(r.status === "pending" ? "Sending to Agent is waiting for approval in Requests." : r.status === "none" ? "No Agent is installed to send this to." : r.status === "denied" ? "The handoff to Agent was declined." : UNSURE);
        } catch { now.current.problem(UNSURE); }
        finally { asking = false; }
      },
      async session(docs: readonly ShareDoc[]) {
        const send = sessionSend(docs), most = SESSION_CARDS_LIMITS.cards;
        if (!send) return;
        const sent = await sendToSession(mini, send);
        if (!sent.ok) now.current.problem(sent.message);
        else if (send.cards.length > most) now.current.tell(`The first ${most} of ${send.cards.length} went to Creative.`);
      },
      copy(docs: readonly ShareDoc[]) { const n = countOf(docs); if (n) void put(excerptsMarkdown(docs), `${excerptWords(n)} copied`); },
      copyOne(title: string, e: Excerpt) { void put(excerptMarkdown(title, e), "Excerpt copied with its source"); },
    };
  }, []);
  const here = useCreativeHere(deps.on);
  return useMemo(() => { const { session, ...rest } = api; return here ? { ...rest, session: (docs) => void session(docs) } : rest; }, [api, here]);
}
