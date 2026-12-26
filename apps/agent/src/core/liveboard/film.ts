// Live board: the board explained, so that the person can follow the work without reading the chat (`board_explain`). The model writes
// a few plain scenes; the board kit reads them, forgives small slips and fills in the rest from the cards. The person can also say
// something to the board, and the answer is shown there.
import { compose, FILM_MAX, filmGuide, filmOfSteps, mergeScenes, readScenes, shorten, type Scene } from "@mini/boardkit";
import type { LiveBoardState } from "./types";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const MAX_SAID = 6;

/** The film as Canvas gets it. There is one as soon as there is anything on the board. */
export function filmFor(state: Pick<LiveBoardState, "doc" | "film">): Scene[] {
  const { board, steps, title } = state.doc;
  if (board) return compose(board, state.film ?? []);
  return steps.length ? filmOfSteps(title, steps) : [];
}

/** `board_explain`. A scene that cannot be used is left out and answered in words; the good ones are kept. */
export function explain(state: LiveBoardState, input: unknown, o: { now: number; newId: (prefix: string) => string }): { content: string; isError: boolean } {
  const raw = isRecord(input) ? input : { scenes: input };
  const answer = typeof raw.answer === "string" ? raw.answer.replace(/\s+/g, " ").trim() : "";
  const scenes = raw.scenes ?? raw.film ?? (raw.say !== undefined ? raw : undefined);
  if (!answer && scenes === undefined) return { content: filmGuide(), isError: false };
  const out: string[] = [];
  let wrong: string[] = [], kept = 0;
  if (scenes !== undefined && !(Array.isArray(scenes) && !scenes.length && answer)) {
    if (!state.doc.board) return { content: "Draw the picture first, with board_draw. The scenes are about its cards.", isError: true };
    const read = readScenes(scenes, state.doc.board);
    wrong = read.wrong; kept = read.scenes.length;
    if (kept) {
      const next = raw.replace === true ? { scenes: read.scenes, left: 0 } : mergeScenes(state.film ?? [], read);
      state.film = next.scenes;
      kept -= next.left;
      if (next.left) wrong = [...wrong, `The film is full: ${FILM_MAX.scenes} scenes. Send a scene with the id of one it has (${next.scenes.map((s) => s.id).join(", ")}) to put it in that one's place.`];
      if (kept) out.push(`${kept} ${kept === 1 ? "scene" : "scenes"} on the board.${read.fixed.length ? ` Put right: ${read.fixed.slice(0, 4).join("; ")}.` : ""}`);
    }
  }
  if (answer) {
    const cards = readScenes([{ say: "x", show: raw.show }], state.doc.board).scenes[0]?.show;
    state.said = [...(state.said ?? []), { id: o.newId("said"), text: shorten(answer, FILM_MAX.answer), ...(cards ? { show: cards } : {}), at: o.now }].slice(-MAX_SAID);
    out.push("Your answer is on the board.");
  }
  if (wrong.length) out.push(`${kept ? "Not used" : "Nothing was changed. Put this right"}:\n${wrong.slice(0, 8).map((w) => `- ${w}`).join("\n")}`);
  return { content: out.join(" "), isError: !kept && !answer };
}
