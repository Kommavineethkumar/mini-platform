// Customs (labs), the crossing: the shell's own card for an Agent's `room.ask` (state/roomAsk.ts). It names the Room, by the
// shell's own name for it, and shows the question exactly as it would arrive there. Only "Go to <room> and ask" switches
// the window's Room and puts the question in the Agent's composer there, unsent; Cancel, Escape and the scrim say no.
// Round fifty-nine: a fresh start (`fresh`) shows no question, says that nothing crosses, and its press is "Go to <room> and
// start fresh"; the Agent there opens a new chat with an empty message box.
// Mounted with the other overlays (frame/FrameOverlays.tsx); importing it also wires the bridge handler.
import { Button, Dialog } from "@mini/kit";
import { roomAskCard } from "../state/roomAsk";

/** A question this long can be taller than its box. */
const SCROLLS_FROM = 400;

export function RoomAskCardMount() {
  const card = roomAskCard.value;
  if (!card) return null;
  const no = () => card.settle(false);
  const title = card.fresh ? `Start fresh in ${card.roomName}?` : `Ask in ${card.roomName}?`;
  return (
    <Dialog title={title} width={440} onClose={no} label={card.fresh ? `Start fresh in ${card.roomName}` : `Ask in ${card.roomName}`}
      footer={<>
        <Button kind="ghost" onClick={no}>Cancel</Button>
        <Button kind="primary" onClick={() => card.settle(true)}>{card.fresh ? `Go to ${card.roomName} and start fresh` : `Go to ${card.roomName} and ask`}</Button>
      </>}>
      {card.fresh
        ? <div class="room-ask-card" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", fontSize: "var(--fs-body)" }}>
            <div>Mini will switch this window to {card.roomName} and open a new chat with the Agent there, with an empty message box.</div>
            <div class="muted">Nothing crosses, not even your question. What the Agent read here stays here.</div>
          </div>
        : <div class="room-ask-card" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", fontSize: "var(--fs-body)" }}>
            <div>The Agent wants to take this question to {card.roomName}. Mini will switch this window to that room and put it in the Agent's message box there. Nothing is sent until you send it.</div>
            {/* A long question scrolls in its box, and all of it has to be read before it goes: then the keyboard stops there. */}
            <blockquote data-testid="room-ask-question" aria-label="The question" tabIndex={card.text.length > SCROLLS_FROM || card.text.split("\n").length > 8 ? 0 : undefined} style={{ margin: 0, background: "var(--wash)", boxShadow: "inset 0 0 0 var(--bw) var(--hair)", borderRadius: "var(--r-md)", padding: "var(--sp-2) var(--sp-3)", whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: 200, overflow: "auto" }}>{card.text}</blockquote>
            <div class="muted">Only these words go. What the Agent read here stays here.</div>
          </div>}
    </Dialog>
  );
}
