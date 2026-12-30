// Who wants to hear that an app frame is being typed or read in (`shell.busy`: the kind only, at most once a second; see
// installChromeWatch in @mini/sdk). Frames say it only while someone here wants it: the top bar that hides while you work
// (ChromeSeam.tsx) and Hide details when others can see, which must not take a long spell of writing for an empty chair.
import { broadcast, tapFrameMessages } from "./bridge";

const wanting = new Set<symbol>();
/** A frame that loads now is told to say it (AppFrame.tsx). */
export const frameBusyWanted = (): boolean => wanting.size > 0;

/** Ask the frames to say it, and hear it as `heard`. Returns the way to stop: the last one to stop also quiets the frames. */
export function watchFrameBusy(heard?: () => void): () => void {
  const me = Symbol("frame busy");
  wanting.add(me);
  if (wanting.size === 1) broadcast({ type: "shell.chrome", watch: true });
  const untap = heard && tapFrameMessages((_ctx, msg) => { if (msg.type === "shell.busy") heard(); });
  return () => {
    untap?.();
    if (wanting.delete(me) && !wanting.size) broadcast({ type: "shell.chrome", watch: false });
  };
}
