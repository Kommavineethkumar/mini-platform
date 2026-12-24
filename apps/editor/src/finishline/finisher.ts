// Suggestions as you write (Labs, `labsFinishLine`): when a pause is long enough, what is asked, and what is done with the answer. One
// question at a time; a key ends it. What was asked before is remembered, so going back over a line asks nothing.
import { completionStatus } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import { type Chunk, type TextModel, wholeText } from "@mini/kit/src/askModel";
import { kindLabel, type Lang } from "../paths";
import { holdsSecrets } from "../sayedit/cover";
import { finishIn, ghostNow, putGhost } from "./finishField";
import { askFor, canFinish, FAILS, fromHere, type Place, readRest, REPLY_TOKENS } from "./model";

export interface FinisherParts {
  view(): EditorView | null;
  file(): { path: string; name: string; lang: Lang } | null;
  /** The model picked for this, or null for the words that are there. */
  model(): TextModel | null;
  /** Something else is open over the text. */
  busy(): boolean;
  /** Names of the project that begin so, as far as they are known. */
  names(start: string): Promise<readonly string[]>;
  complete(req: { provider: string; model: string; tools: []; textOnly: true; maxTokens: number; system: string; messages: { role: "user"; content: string }[] }, opts: { signal: AbortSignal }): AsyncIterable<Chunk>;
  tabLeaves(view: EditorView): boolean;
  /** One more question went out. */
  asked(): void;
  /** It stopped after several questions without an answer, or goes on. */
  paused(on: boolean): void;
}
/** A pause in typing, before the words here are looked through, and before a model is asked. */
export const WORDS_MS = 140, MODEL_MS = 450;
const KEPT = 120, NEAR = 1_500;

export function makeFinisher(parts: () => FinisherParts) {
  const answers = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | undefined, mine: AbortController | null = null, turn = 0, fails = 0, closed = false;
  const stop = () => { clearTimeout(timer); mine?.abort(); mine = null; turn++; };
  const keep = (key: string, text: string) => { answers.delete(key); answers.set(key, text); if (answers.size > KEPT) answers.delete(answers.keys().next().value ?? ""); };

  /** What stands around the caret, when there is something to finish at it. */
  const placeOf = (view: EditorView): Place | null => {
    const { state } = view, { main, ranges } = state.selection;
    if (!main.empty || ranges.length > 1 || !view.hasFocus || view.composing || state.readOnly || completionStatus(state) !== null) return null;
    const { doc } = state, line = doc.lineAt(main.head), p = { before: line.text.slice(0, main.head - line.from), after: line.text.slice(main.head - line.from) };
    if (!canFinish(p)) return null;
    const some = (from: number, to: number): string[] => { const out: string[] = []; for (let n = Math.max(1, from); n <= Math.min(doc.lines, to); n++) out.push(doc.line(n).text); return out; };
    return { ...p, above: some(line.number - NEAR, line.number - 1), below: some(line.number + 1, line.number + NEAR) };
  };
  const look = async (view: EditorView, waits = 0): Promise<void> => {
    // The list of words is still finding out whether it has any: it goes first.
    if (completionStatus(view.state) === "pending" && waits < 8) { timer = setTimeout(() => void look(view, waits + 1), WORDS_MS); return; }
    const now = ++turn, file = parts().file(), place = file && !parts().busy() && !holdsSecrets(file.path.startsWith("draft:") ? file.name : file.path) ? placeOf(view) : null;
    if (!file || !place || parts().view() !== view) return;
    const { doc } = view.state, at = view.state.selection.main.head;
    const same = () => !closed && now === turn && parts().view() === view && view.state.doc === doc && view.state.selection.main.head === at && view.hasFocus && completionStatus(view.state) === null;
    const model = parts().model();
    if (!model) {
      const word = /[\p{L}\p{N}_$]+$/u.exec(place.before)?.[0] ?? "", own = fromHere(place) ?? (word.length >= 3 ? fromHere(place, await parts().names(word).catch(() => [])) : null);
      if (own && same()) putGhost(view, own);
      return;
    }
    if (fails >= FAILS) return;
    const ask = askFor(place, { name: file.name, lang: file.lang, language: kindLabel(file.name, file.lang) }), known = answers.get(`${model.provider}/${model.id}\n${ask.key}`);
    if (known !== undefined) { if (known && same()) putGhost(view, known); return; }
    const a = new AbortController();
    mine = a;
    parts().asked();
    try {
      const raw = await wholeText(parts().complete({ provider: model.provider, model: model.id, tools: [], textOnly: true, maxTokens: REPLY_TOKENS, system: ask.request.system, messages: [{ role: "user", content: ask.request.content }] }, { signal: a.signal }), { cutIsFine: true });
      if (mine !== a) return;
      const back = ask.back(raw), rest = back === null ? null : readRest(back, place);
      if (fails) { fails = 0; parts().paused(false); }
      keep(`${model.provider}/${model.id}\n${ask.key}`, rest ?? "");
      if (rest && same()) putGhost(view, rest);
    } catch {
      // A key ended it, or it gave no answer: nothing is said over the text. Several in a row, and it rests.
      if (mine === a && !a.signal.aborted && ++fails === FAILS) parts().paused(true);
    } finally { if (mine === a) mine = null; }
  };
  const calls = {
    onTurn(view: EditorView, typed: boolean) {
      stop();
      if (!typed || closed || ghostNow(view.state)) return;
      timer = setTimeout(() => void look(view), parts().model() ? MODEL_MS : WORDS_MS);
    },
    onLeave: stop,
  };
  return {
    into(view: EditorView) { stop(); finishIn(view, calls, parts().tabLeaves); },
    /** Another way was picked, or it should try again. */
    again() { stop(); fails = 0; parts().paused(false); const v = parts().view(); if (v) putGhost(v, null); },
    close() { stop(); closed = true; answers.clear(); const v = parts().view(); if (v) finishIn(v, null); },
  };
}
export type Finisher = ReturnType<typeof makeFinisher>;
