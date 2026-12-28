import { useRef } from "preact/hooks";
import type { JSX } from "preact";
import { useExit } from "@mini/kit";

/** What the shell says over a frame that stopped or did not start. Reload takes it away at once, and it fades off the app that starts again (kit exit.ts). */
export function FrameSays(props: Omit<JSX.HTMLAttributes<HTMLDivElement>, "ref">) {
  const ref = useRef<HTMLDivElement>(null);
  useExit(ref);
  return <div {...props} ref={ref} />;
}
