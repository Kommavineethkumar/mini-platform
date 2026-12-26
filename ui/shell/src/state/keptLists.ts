// The search bar's questions that do not carry the words typed: the open tabs, the bookmarks, the calendar's next two months. An
// app answers them with its whole list, whatever is typed, so for a few seconds one answer serves each pause in the typing.
// Kept in memory only, and dropped when the bar closes, Mini locks or the workspace changes (`forget`), and as soon as the host
// says that an app did something other than read (`heard`). A row is still looked up in its app just before it opens.
import type { ActionInfo, InvokeRequest, InvokeResponse, MiniEvent } from "@mini/types";

/** A list may change without a word from its app (a page opened in a tab), so an answer is not kept for longer than this. */
export const LIST_KEPT_MS = 10_000;
/** What the searches call the typed words in their questions. */
const WORDS = ["q", "query", "want"];

type Invoke = (r: InvokeRequest) => Promise<InvokeResponse>;

export interface KeptLists {
  /** `invoke`, with a whole list answered from what is kept. */
  through: (invoke: Invoke) => Invoke;
  heard: (ev: MiniEvent, actions: readonly Pick<ActionInfo, "id" | "sideEffect">[]) => void;
  forget: () => void;
}

const asksForWords = (input: unknown): boolean => !!input && typeof input === "object" && WORDS.some((w) => w in input);

export function keptLists(now: () => number = Date.now): KeptLists {
  const kept = new Map<string, { at: number; answer: InvokeResponse }>();
  /** Counts what emptied the map: an answer that was on its way by then is not kept. */
  let since = 0;
  const forget = () => { since++; kept.clear(); };
  return {
    forget,
    through: (invoke) => async (r) => {
      if (asksForWords(r.input)) return invoke(r);
      const key = JSON.stringify([r.context?.workspace ?? "", r.action, r.input]);
      const have = kept.get(key);
      if (have && now() - have.at < LIST_KEPT_MS) return have.answer;
      const at = now(), mine = since;
      const answer = await invoke(r);
      if (answer?.status === "ok" && mine === since) kept.set(key, { at, answer });
      return answer;
    },
    heard: (ev, actions) => {
      if (ev.type !== "activity.appended" || !kept.size) return;
      const did = (ev.activity as { action?: unknown } | undefined)?.action;
      // Every search is itself noted by the host. Anything that is not known to be a read may have changed a list.
      if (typeof did === "string" && actions.find((a) => a.id === did)?.sideEffect === "none") return;
      forget();
    },
  };
}
