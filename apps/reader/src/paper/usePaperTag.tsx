// "Put a PDF where it belongs" (Labs: the Reader's `labsPaperTag`), the part App.tsx holds: the switch, and the places where the
// tag is drawn. Off, or for a PDF too long to be an everyday paper, this is a few empty values: nothing is fetched, read or
// asked. The rules and the drawing come with PaperDesk.tsx.
import type { ComponentChildren, ComponentType, JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { LabsApi } from "../labs/useReaderLabs";
import { lazyPanel } from "../lazyPanel";
import type { DocState, ReaderSession } from "../session";
import type { DrawnPage } from "../view/PageView";
import { PAPER_PAGES } from "./limits";

/** The front of the tag, for the page view (over the drawn first page) and the reading view (null). */
export type TagFront = ComponentType<{ drawn: DrawnPage | null }>;
export interface PaperDeps {
  session: ReaderSession;
  s: DocState;
  labs: LabsApi;
  /** The Reader's own box, and the pane its pages scroll in. */
  root: { current: HTMLElement | null };
  stage: { current: HTMLElement | null };
  /** Nothing of this shows now: the PDF is being presented. */
  quiet: boolean;
  /** Goes up when what is kept for a PDF was moved in storage (home/): its stamp is read again. */
  moves: number;
  tell(text: string): void;
  say(text: string): void;
}
type Over = ((drawn: DrawnPage) => ComponentChildren) | undefined;
export interface PaperTag {
  /** `rest` with the tag on the first page. */
  over(rest: Over): Over;
  /** The tag at the start of the reading view. */
  reading: JSX.Element | null;
  /** What works it out, and the back of the tag. */
  desk: JSX.Element | null;
  /** The tag is turned over: what else floats at the edge stands back. */
  open: boolean;
}

const Desk = lazyPanel(() => import("./PaperDesk").then((m) => m.PaperDesk));
const workspaceNow = (): string => { try { return mini.context?.workspace ?? ""; } catch { return ""; } };

/** The workspace in front, followed while the lab is on. */
function useWorkspace(on: boolean): string {
  const [now, setNow] = useState(workspaceNow);
  useEffect(() => {
    if (!on) return;
    setNow(workspaceNow());
    return mini.on("context", () => setNow(workspaceNow()));
  }, [on]);
  return on ? now : "";
}

export function usePaperTag(deps: PaperDeps): PaperTag {
  const { s, quiet, labs } = deps, workspace = useWorkspace(labs.on.paper);
  const [shown, setShown] = useState<{ key: string; Front: TagFront; open: boolean } | null>(null);
  const key = workspace && s.status === "ready" && s.model && !s.model.partial && s.pages <= PAPER_PAGES ? `${workspace} ${s.generation} ${deps.moves}` : "";
  const Front = shown && shown.key === key && !quiet ? shown.Front : null;
  return {
    over: (rest) => (Front ? (d) => <>{rest?.(d)}{d.page === 1 && <Front drawn={d} />}</> : rest),
    reading: Front && <Front drawn={null} />,
    desk: key ? <Desk key={key} deps={deps} workspace={workspace} onFront={(F, open) => setShown(F && { key, Front: F, open })} /> : null,
    open: !!Front && !!shown?.open,
  };
}
