// Customs (labs), the crossing: the shell's own card for an Agent's `room.ask` (state/roomAsk.ts). It names the Room, by the
// shell's own name for it, and shows the question exactly as it would arrive there. Only "Go to <room> and ask" switches
// the window's Room and puts the question in the Agent's composer there, unsent; Cancel, Escape and the scrim say no.
// Mounted with the other overlays (frame/FrameOverlays.tsx); importing it also wires the bridge handler.
import { Button, Dialog } from "@mini/kit";
import { roomAskCard } from "../state/roomAsk";

export function RoomAskCardMount() {
  const card = roomAskCard.value;
  if (!card) return null;
  const no = () => card.settle(false);
  return (
    <Dialog title={`Ask in ${card.roomName}?`} width={440} onClose={no} label={`Ask in ${card.roomName}`}
      footer={<>
        <Button kind="ghost" onClick={no}>Cancel</Button>
        <Button kind="primary" onClick={() => card.settle(true)}>{`Go to ${card.roomName} and ask`}</Button>
      </>}>
      <div class="room-ask-card" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", fontSize: "var(--fs-body)" }}>
        <div>The Agent wants to take this question to {card.roomName}. Mini will switch this window to that room and put it in the Agent's message box there. Nothing is sent until you send it.</div>
        <div data-testid="room-ask-question" aria-label="The question" style={{ background: "var(--wash)", boxShadow: "inset 0 0 0 1px var(--hair)", borderRadius: "var(--r-md)", padding: "var(--sp-2) var(--sp-3)", whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: 200, overflow: "auto" }}>{card.text}</div>
        <div class="muted">Only these words go. What the Agent read here stays here.</div>
      </div>
    </Dialog>
  );
}
