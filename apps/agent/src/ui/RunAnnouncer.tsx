// The one live region of a chat (the Agent's page and the side panel): a screen reader hears what the run is doing, once
// per event, while the thread itself stays silent (it streams, and would otherwise be read word by word).
import { useEffect, useRef, useState } from "preact/hooks";
import type { Conversation, Run } from "../core/types";
import { runSaid } from "./runSaid";
import type { UiState } from "./uiState";
import { goToWaitingCard, isWaitingKey, waitingCard, waitingKeysSaid } from "./waitingCard";

/** Steps closer together than this are not all said: the one still running when it has passed is. */
export const STEP_GAP_MS = 4000;

const JUST_ENDED_MS = 3000;

/** The key that goes to the card, said only where it works: the card is on screen and the keyboard is in this view. */
const wayTo = (step: string | undefined) => (step && document.hasFocus() && waitingCard(step) ? ` Press ${waitingKeysSaid()} to go to it.` : "");

export function RunAnnouncer({ s, conv, run, name }: { s: UiState; conv: Conversation | undefined; run: Run | undefined; name?: string | undefined }) {
  const [said, setSaid] = useState("");
  const chat = useRef<string>();
  const last = useRef<{ key: string; at: number }>({ key: "", at: 0 });
  const later = useRef<ReturnType<typeof setTimeout>>();
  const notes = useRef(new Set<string>());
  // The run this view has seen going: only its end is news (or that of a run so quick that it was over before a draw).
  const going = useRef<string>();
  const now = runSaid(s, run, name);
  const noteIds = (conv?.items ?? []).flatMap((it) => (it.kind === "note" ? [it.id] : []));

  useEffect(() => () => clearTimeout(later.current), []);

  // One key goes to the card the run waits with, in every view that says it waits.
  const asked = now?.step;
  useEffect(() => {
    if (!asked) return;
    const key = (e: KeyboardEvent) => { if (!e.defaultPrevented && isWaitingKey(e) && goToWaitingCard(asked)) e.preventDefault(); };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [asked]);

  useEffect(() => {
    // A run that had already ended when its chat was opened is read in the thread, not announced. One that works or waits is.
    const opened = chat.current !== conv?.id;
    chat.current = conv?.id;
    clearTimeout(later.current);
    if (opened) { last.current = { key: "", at: 0 }; setSaid(""); }
    if (!now || !run || now.key === last.current.key) return;
    if (now.kind === "end" && going.current !== run.id && !(run.endedAt !== undefined && Date.now() - run.endedAt < JUST_ENDED_MS)) {
      // An answer from before is on screen (a step back to another version): what was said of the other one is no longer true here.
      setSaid("");
      return;
    }
    going.current = now.kind === "end" ? undefined : run.id;
    const say = () => { last.current = { key: now.key, at: Date.now() }; setSaid(now.text + wayTo(now.step)); };
    const wait = now.kind === "step" ? last.current.at + STEP_GAP_MS - Date.now() : 0;
    if (wait > 0) later.current = setTimeout(say, wait);
    // Between two steps the run is only "working" again: nothing new to say.
    else if (now.key.endsWith(":working") && last.current.key.startsWith(`${now.key.slice(0, -7)}step:`)) return;
    else say();
  }, [conv?.id, now?.key]);

  // The chat's own lines ("Earlier messages were summarized") that arrive while it is open.
  const noteKey = `${conv?.id}:${noteIds.join()}`;
  const noteChat = useRef<string>();
  useEffect(() => {
    const opened = noteChat.current !== conv?.id;
    noteChat.current = conv?.id;
    const fresh = opened ? [] : (conv?.items ?? []).flatMap((it) => (it.kind === "note" && !notes.current.has(it.id) ? [it.text] : []));
    notes.current = new Set(noteIds);
    if (fresh.length) setSaid(fresh.join(" "));
  }, [noteKey]);

  return <div class="visually-hidden" role="status" data-run-said="">{said}</div>;
}
