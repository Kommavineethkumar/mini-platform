// Fan out from Creative (Labs, Creative setting `labsFanOut`, off by default). A build session's To build cards go to
// Builder as one line each (intent `builder.fanout`), and Builder makes an app for each, side by side. Sent, the cards move
// to Building, so the board says what is being built. Builder decides what it makes; nothing here writes anything else.
import { writerOf, type Board } from "./model";

/** Creative's own Labs switch (manifest setting `labsFanOut`, off by default). */
export const fanOutLab = (settings: unknown): boolean =>
  typeof settings === "object" && settings !== null && (settings as Record<string, unknown>).labsFanOut === true;

/** The intent Builder takes the lines with. */
export const FAN_OUT_INTENT = "builder.fanout";
/** Builder makes at most this many apps at once; the rest stay in To build. */
export const FAN_OUT_MAX = 6;
/** Where the cards go to be built, and where they go once sent. */
export const TO_BUILD = "todo";
export const BUILDING = "doing";

export interface FanOutLine { id: string; text: string; by: string }

/** The cards a build session would send, in the order its To build lane shows them. Any other kind of session sends none. */
export function toBuildOf(board: Board, kind: string): FanOutLine[] {
  if (kind !== "build") return [];
  const lane = board.lanes.find((l) => l.lane.id === TO_BUILD);
  return (lane?.cards ?? []).slice(0, FAN_OUT_MAX).map((c) => ({ id: c.id, text: c.card.text, by: writerOf(c.card) }));
}

/** What Builder is handed: one line per card, who wrote it, and the session it came from. */
export const handOffOf = (lines: readonly FanOutLine[], title: string) => ({
  lines: lines.map(({ text, by }) => ({ text, by })),
  from: title,
});

/** The menu row: how many cards it sends. */
export const fanOutLabel = (n: number): string => (n === 1 ? "Fan out 1 card in Builder" : `Fan out ${n} cards in Builder`);

/** One line once Builder has them. */
export const sentText = (n: number, moved: boolean): string =>
  `${n === 1 ? "1 card" : `${n} cards`} sent to Builder${moved ? ", now in Building" : ""}.`;
