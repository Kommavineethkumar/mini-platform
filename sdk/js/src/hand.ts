/**
 * Phone as a remote hand (labs `remotehand`; CONTRACT § 5, "The remote hand"): the frame's side. The person's paired phone moves
 * their own second cursor inside Mini; when they tap, the shell asks this frame what is at the point (`hand.at {x, y, seq}`) and
 * the SDK answers `hand.target {seq, target}` with plain facts about the control there (`@mini/types/remoteHand`). The shell
 * decides. Only if it lets the press go does it send `hand.press {x, y, seq, expect}`; the SDK presses only when the control at the
 * point still has the signature the shell decided on and the same verdict lets it, then answers `hand.done`. An app does nothing:
 * every frame answers. The remote hand never presses an approval card's Allow, a send, a payment, a delete or a submit.
 */
import { describeAt, parseHandAt, parseHandPress, pressAt } from "@mini/types/remoteHand";

export interface HandDeps {
  onBridge(type: string, cb: (m: Record<string, unknown>) => void): void;
  post(type: string, payload: Record<string, unknown>): void;
  getDocument(): Document | undefined;
}

/** Answer the shell's `hand.at` and `hand.press`. Called once when the SDK starts. */
export function listenHand(deps: HandDeps): void {
  deps.onBridge("hand.at", (m) => {
    const at = parseHandAt(m);
    const doc = deps.getDocument();
    if (!at || !doc) return;
    deps.post("hand.target", { seq: at.seq, target: describeAt(doc, at.x, at.y) });
  });
  deps.onBridge("hand.press", (m) => {
    const p = parseHandPress(m);
    const doc = deps.getDocument();
    if (!p || !doc) return;
    deps.post("hand.done", { seq: p.seq, ...pressAt(doc, p.x, p.y, p.expect) });
  });
}
