// The island's view mode (rest / bar / stage), as the shell reports it through `island.mode` (CONTRACT § 5, "Island takeover").
// `ModeClient` owns the handshake; it takes the SDK's `mini.island` as a parameter so it runs under plain vitest with a fake shell.
import type { IslandMode, IslandModeEvent } from "@mini/sdk";

export interface IslandLike {
  setMode(mode: IslandMode): Promise<IslandModeEvent>;
  on(listener: (e: IslandModeEvent) => void): () => void;
}

export interface ViewState {
  /** The last settled mode. */
  mode: IslandMode;
  /** Where the island is, or is moving to. */
  target: IslandMode;
  /** The change in flight, with the shell's own timing. */
  moving: null | { from: IslandMode; to: IslandMode; durationMs: number; reduceMotion: boolean };
  /** Geometry from the shell's last message. */
  info: IslandModeEvent | null;
}

export const initialView = (): ViewState => ({ mode: "rest", target: "rest", moving: null, info: null });

export function reduceView(s: ViewState, e: IslandModeEvent): ViewState {
  switch (e.phase) {
    case "start":
      return { ...s, target: e.mode, moving: { from: e.from, to: e.mode, durationMs: e.durationMs, reduceMotion: e.reduceMotion }, info: e };
    case "end":
      return { mode: e.mode, target: e.mode, moving: null, info: e };
    case "refused":
      // Nothing moved: the shell says what is still in force.
      return { ...s, target: s.moving ? s.target : e.mode, info: e };
  }
}

export class ModeClient {
  state: ViewState = initialView();
  private subs = new Set<() => void>();
  private evs = new Set<(e: IslandModeEvent) => void>();
  private off: () => void;

  constructor(private island: IslandLike) {
    this.off = island.on((e) => {
      this.state = reduceView(this.state, e);
      for (const f of [...this.evs]) f(e);
      for (const f of [...this.subs]) f();
    });
  }

  /** Every message from the shell, after the state has been updated (the picture follows these). */
  events(f: (e: IslandModeEvent) => void) { this.evs.add(f); return () => { this.evs.delete(f); }; }

  subscribe(f: () => void) { this.subs.add(f); return () => { this.subs.delete(f); }; }
  dispose() { this.off(); this.subs.clear(); this.evs.clear(); }

  /**
   * Ask for a mode. Asking for the one it already is in (or moving to) sends nothing. Rejects when the shell does not answer or
   * refuses; the state then keeps what the shell said is in force.
   */
  async request(mode: IslandMode): Promise<IslandModeEvent | null> {
    if (mode === this.state.target) return null;
    const answer = await this.island.setMode(mode);
    if (answer.phase === "refused") throw Object.assign(new Error(answer.reason ?? "The shell did not allow that."), { code: "refused" });
    return answer;
  }
}
