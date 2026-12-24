// A live session on the person's own phone (mini.phone, CONTRACT "A pad on the phone"): while one runs, the paired phone has the card on
// screen for everyone, a vote for it, a raised hand and the reactions. The host has Back and Next too, which put the card before or
// after it on screen, and reads whose hands are up.
//
// The phone shows what the page shows and no more: it gives no vote counts, so hidden votes stay hidden, and a session that is not
// running has no pad. A press takes the same way as the button on the page, so who may do what is the session's own rule.
import { useEffect, useRef } from "preact/hooks";
import { LIVE_REACTION_MARKS, useLiveSession } from "@mini/kit";
import { type LiveReaction, type LiveSession, type LiveSnapshot, mini } from "@mini/sdk";
import { PAD_LINE_MAX, PAD_NOTES_MAX, PAD_TITLE_MAX, type PhonePad } from "@mini/types/phonePad";

/** The reactions the phone has. The others stay on the page, so the pad keeps to one short row. */
const ON_PHONE: readonly LiveReaction[] = ["agree", "applause", "love"];
const NONE_ON = "No card is on screen";
const cut = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
/** The card a vote is for goes with its button, so a press meant for the last card does nothing. */
const voteFor = (card: string) => `vote.${card.replace(/[^A-Za-z0-9]/g, "").slice(-24)}`;

export interface LiveSeen {
  title: string;
  /** The card on screen, as everyone sees it. */
  card: { id: string; text: string } | null;
  /** My own vote for it; undefined when I may not vote for it (looking only, or my votes are used). */
  voted: boolean | undefined;
  /** The cards in the order of the board, for the host to go through. */
  order: readonly string[];
}

/** The card that Back or Next puts on screen, or undefined at the end of the board. With none on screen, Next puts the first. */
export function cardBeside(order: readonly string[], card: string | undefined, by: -1 | 1): string | undefined {
  const at = card === undefined ? -1 : order.indexOf(card);
  return at < 0 ? (by > 0 ? order[0] : undefined) : order[at + by];
}

type Snap = Pick<LiveSnapshot, "phase" | "canControl" | "hands" | "people"> & { me: Pick<LiveSnapshot["me"], "hand"> };

export function livePad(snap: Snap | null, seen: LiveSeen): PhonePad | null {
  if (snap?.phase !== "live") return null;
  const { card, order } = seen, words = oneLine(card?.text ?? ""), long = words.length > PAD_LINE_MAX;
  const hands = snap.canControl ? snap.hands.filter((p) => !p.me).map((p) => p.name) : [];
  const notes = [long && card ? card.text.trim() : "", hands.length ? `Hands up: ${hands.join(", ")}` : ""].filter(Boolean).join("\n\n");
  const now = snap.people.find((p) => p.me)?.reaction ?? null, at = card ? order.indexOf(card.id) : -1;
  return {
    title: cut(oneLine(`Live: ${seen.title}`), PAD_TITLE_MAX),
    line: !card ? NONE_ON : long ? "The card on screen" : words || "A card with no words",
    ...(snap.canControl && at >= 0 ? { step: { at: at + 1, of: order.length } } : {}),
    ...(snap.canControl && order.length ? { back: cardBeside(order, card?.id, -1) !== undefined, next: cardBeside(order, card?.id, 1) !== undefined } : {}),
    ...(notes ? { notes: cut(notes, PAD_NOTES_MAX) } : {}),
    buttons: [
      ...(card && seen.voted !== undefined ? [{ id: voteFor(card.id), label: seen.voted ? "Voted" : "Vote", on: seen.voted }] : []),
      ...(snap.canControl ? [] : [{ id: "hand", label: snap.me.hand ? "Hand is up" : "Raise hand", on: snap.me.hand }]),
      ...ON_PHONE.map((r) => ({ id: `react.${r}`, label: LIVE_REACTION_MARKS[r].label, on: now === r })),
    ],
  };
}

/** Keeps the pad on the phone while the session runs. Draws nothing. */
export function LivePhone({ live, onVote, onShow, ...seen }: LiveSeen & { live: LiveSession; onVote: () => void; onShow: (card: string) => void }) {
  const snap = useLiveSession(live) as LiveSnapshot | null;
  const pad = JSON.stringify(livePad(snap, seen));
  useEffect(() => { mini.phone?.show(JSON.parse(pad)); }, [pad]);
  const pressed = useRef<(id: string) => void>(() => {});
  pressed.current = (id) => {
    if (snap?.phase !== "live") return;
    const reaction = ON_PHONE.find((r) => id === `react.${r}`);
    if (reaction) live.react(reaction);
    else if (id === "hand") live.raiseHand(!snap.me.hand);
    else if (id === "back" || id === "next") {
      const to = snap.canControl ? cardBeside(seen.order, seen.card?.id, id === "back" ? -1 : 1) : undefined;
      if (to !== undefined) onShow(to);
    } else if (seen.card && seen.voted !== undefined && id === voteFor(seen.card.id)) onVote();
  };
  useEffect(() => {
    const stop = mini.phone?.onPress((id) => pressed.current(id));
    return () => { stop?.(); mini.phone?.show(null); };
  }, []);
  return null;
}
