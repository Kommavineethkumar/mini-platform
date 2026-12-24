// Words that came with "Send to… > Share with your team" (sent.ts), from the press in another app until the person has shared, saved
// or left them. They belong to the workspace they came to, and to its team: a switch ends it, so words meant for one team are never
// one press away from another. Nothing here writes to a shared room.
import { mini, parseIntentBack } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { DONE_KEY, isShareText, readDone, readWords, type SentWords, withDone } from "./sent";

const pane = (): string => { try { return mini.view.instance ?? ""; } catch { return ""; } };
interface Held { sent: SentWords; workspace: string | undefined; /** The team it opened with, once there is one. */ scopeKey?: string }

export interface Words {
  /** On screen now. */
  sent?: SentWords;
  /** An intent that came to this view, also the one it was opened with. */
  hear: (intent: unknown) => void;
  /** The person dealt with them: a restored layout does not bring them again. */
  done: () => void;
}
/** `busy`: something half done is open, and keeps its place. `clear`: make room for them. */
export function useWords({ workspace, scopeKey, busy, clear }: { workspace: string | undefined; scopeKey: string | undefined; busy: boolean; clear: () => void }): Words {
  const [held, setHeld] = useState<Held>();
  const [next, setNext] = useState<Held>();
  const first = useRef<string>();
  if (first.current === undefined) {
    let params: unknown;
    try { params = mini.view?.params; } catch { /* not hosted */ }
    const words = isShareText(params) ? readWords(params, pane(), parseIntentBack) : null;
    first.current = words && "id" in words ? words.id : "";
  }

  const hear = useCallback((intent: unknown) => {
    const words = readWords(intent, pane(), parseIntentBack), at = mini.context?.workspace;
    if (!words) return;
    if ("empty" in words) { mini.ui.toast(`${words.app ?? "The other app"} sent no words, so there is nothing to share.`); return; }
    // Only the words the view was opened with can be old ones. Any later press is a new one, also with the same words.
    const old = first.current === words.id;
    first.current = "";
    void (async () => {
      if (old && readDone(await mini.kv.get(DONE_KEY, at).catch(() => undefined)).includes(words.id)) return;
      if (at === mini.context?.workspace) setNext({ sent: words, workspace: at });
    })();
  }, []);

  const same = held && held.workspace === workspace && (held.scopeKey === undefined || scopeKey === undefined || held.scopeKey === scopeKey) ? held : undefined;
  useEffect(() => {
    if (held && !same) { setHeld(undefined); mini.ui.toast("The workspace changed, so nothing was shared."); }
    else if (same && same.scopeKey === undefined && scopeKey !== undefined) setHeld({ ...same, scopeKey });
  }, [held, same, scopeKey]);

  const taken = busy || !!same;
  useEffect(() => {
    if (!next) return;
    if (next.workspace !== workspace || next.sent.id === same?.sent.id) { setNext(undefined); return; }
    if (taken) { mini.ui.toast(`Finish or close this first. The words${next.sent.app ? ` from ${next.sent.app}` : ""} open after that.`); return; }
    setNext(undefined);
    clear();
    setHeld({ ...next, ...(scopeKey === undefined ? {} : { scopeKey }) });
  }, [next, taken, workspace]);

  return {
    sent: same?.sent, hear,
    done() {
      if (!same) return;
      setHeld(undefined);
      const { workspace: at, sent } = same;
      void mini.kv.get(DONE_KEY, at).then((kept) => mini.kv.set(DONE_KEY, withDone(kept, sent.id), at)).catch(() => { /* a reload may offer them again */ });
    },
  };
}
