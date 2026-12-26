// Coming back to a room brings back the tab each pane was on (docs/design/mini-vision/ROOMS-SPEC.md, gap G1). A room puts
// its views back at once; most of them were only parked, so they still show what they showed. But one Browser pane can serve
// several rooms, and a view that was closed since opens on its last tab, so the pane is asked for the tab the room remembers.
//
// The person's place is never lost to it: a pane is asked at most once, only for a tab that is still open and may be shown,
// a room left meanwhile is let be, and focus goes back to where the room was left. Nothing closed is opened again.
// No signals and no frames here: state/roomsStore.ts hands in what is on screen and how a pane is asked.
import { restoreStep, type ActiveTabOf, type PaneKey, type TabToRestore } from "./rooms";
import type { SbEntry } from "./sidebarModel";

/** How long a pane whose app is still starting is waited for. */
export const RESTORE_MS = 8_000;
const LOOK_MS = 100;

export interface RestoreEnv {
  /** The rows apps publish, as they are now. */
  entries: () => readonly SbEntry[];
  /** The views on screen now. */
  onScreen: () => ReadonlySet<string>;
  activeTab?: ActiveTabOf;
  /** Still in the same visit to the same room. */
  current: () => boolean;
  /** Is the view's app drawn and answering. */
  ready: (viewId: string) => boolean;
  /** Ask a view for one of its app's tabs. False when it could not. */
  ask: (viewId: string, id: string) => Promise<boolean>;
  /** A pane is settled: shown, already right, or not coming back. */
  settled: (key: PaneKey) => void;
  /** Put focus back where the room was left, when a pane took it by showing its tab. */
  refocus: (tookIt: string) => void;
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function restoreOne(t: TabToRestore, env: RestoreEnv): Promise<void> {
  for (let left = RESTORE_MS; left > 0 && env.current(); left -= LOOK_MS) {
    const screen = env.onScreen();
    if (!screen.has(t.viewId)) return;
    const step = restoreStep(t, env.entries(), screen, env.activeTab);
    if (step === "done" || step === "gone") return;
    if (step === "show" && env.ready(t.viewId)) {
      // An app that cannot do it (an older one, or a tab closed this moment) keeps what it shows: nothing to tell the person.
      if ((await env.ask(t.viewId, t.ref.id)) && env.current()) env.refocus(t.viewId);
      return;
    }
    await pause(LOOK_MS);
  }
}

/** Ask every pane for the tab it had, side by side. Resolves when all are settled. */
export async function restoreRoomTabs(list: readonly TabToRestore[], env: RestoreEnv): Promise<void> {
  await Promise.all(list.map((t) => restoreOne(t, env).catch(() => undefined).then(() => env.settled(t.key))));
}
