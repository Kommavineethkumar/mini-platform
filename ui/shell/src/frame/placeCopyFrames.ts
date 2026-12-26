// "Copy to another workspace…" in Files (Labs: the Files setting `labsOtherWorkspace`; docs/design/copy-to-workspace.md). Files names what
// it means, the shell asks which workspace in its own panel (PlaceCopyPanel.tsx), and the person's press there is what hands Files a
// destination: one workspace's address and name, never the list. Files writes the copies itself, through its own action over there.
//
// Whose files they are comes from the frame, never from the message. Only the Files frame the person is using may ask, nothing is said
// or heard while presenting, locked or with someone beside the person, and what an organisation holds is offered only its own
// workspaces (`mayCopyTo`), again at the press, since a workspace can go while the panel is open.
import { effect, signal } from "@preact/signals";
import type { Context } from "@mini/types";
import { PLACE_ASKED, PLACE_COPIED, PLACE_MAY, PLACE_PICKED, PLACE_SHOW, PLACE_UNDONE, type PlaceAsk, type PlaceKind } from "@mini/types/placeCopy";
import { api } from "../api/client";
import { sameContext } from "../state/contextSwitch";
import { liveFrames } from "../state/liveFrames";
import { openBesideIn } from "../state/otherWorkspace";
import { type CopyPlace, type CopyPlaces, copyPlaces } from "../state/placeCopy";
import { FILES_APP } from "../state/projects";
import { addFilesIn, onlyYou, takeFilesOut } from "../state/projectsStore";
import { activeContext, contexts, openView, toast } from "../state/store";
import { allFrames, onFrameContext, onFrameReady, post, tapFrameMessages, type FrameCtx } from "./bridge";
import { frameHasKeyboard } from "./runKeys";

/** What the panel shows, while it is open. */
export const placeAsk = signal<(PlaceAsk & { frame: FrameCtx; places: CopyPlaces }) | null>(null);

interface Given { frame: FrameCtx; to: Context; project?: string; first?: { path: string; kind: PlaceKind } }
/** The destinations handed out, by ask: what Files says of its copies is heard only for one of these. */
const given = new Map<string, Given>();
const MOST_GIVEN = 20;

const told = new WeakMap<FrameCtx, boolean>();
function tell(ctx: FrameCtx, at: Context | undefined = ctx.context): void {
  if (!ctx.ready || ctx.appId !== FILES_APP) return;
  const on = onlyYou.peek() && !!copyPlaces(contexts.peek(), at)?.to.length;
  if ((told.get(ctx) ?? false) === on) return;
  told.set(ctx, on);
  post(ctx, { type: "command", name: PLACE_MAY, args: { on } });
}
/** The person closed the panel, or the ask was refused: Files stops waiting. */
const answerNo = (frame: FrameCtx, id: string) => post(frame, { type: "command", name: PLACE_PICKED, args: { id } });

export function closePlaceAsk(): void {
  const ask = placeAsk.peek();
  placeAsk.value = null;
  if (ask && !given.has(ask.id)) answerNo(ask.frame, ask.id);
}

/** An organisation that turned off "Allow export" keeps its files where they are. A policy that can't be read counts as one that says so. */
async function exportOff(from: CopyPlace): Promise<string | null> {
  if (!from.team) return null;
  try {
    const p = await api.policyIn(from.context);
    return p.policy?.data?.allowExport === false ? `${from.org ?? "This organisation"} doesn't let files be copied out of a workspace.` : null;
  } catch { return `Mini could not check what ${from.org ?? "this organisation"} allows, so nothing was copied. Try again.`; }
}

async function asked(frame: FrameCtx, ask: PlaceAsk): Promise<void> {
  const places = onlyYou.peek() && frameHasKeyboard(frame) ? copyPlaces(contexts.peek(), frame.context) : null;
  if (!places?.to.length || given.has(ask.id)) { answerNo(frame, ask.id); return; }
  const no = await exportOff(places.from);
  if (no) toast(no, { icon: "warn" });
  if (no || !onlyYou.peek() || !allFrames().includes(frame)) { answerNo(frame, ask.id); return; }
  closePlaceAsk();
  placeAsk.value = { ...ask, frame, places };
}

/** The press on "Copy here". False, with a word about it, when that workspace may not have them any more. */
export function copyHere(to: CopyPlace, project?: string): boolean {
  const ask = placeAsk.peek();
  if (!ask) return false;
  const now = copyPlaces(contexts.peek(), ask.frame.context);
  const place = now?.from.context.workspace === ask.places.from.context.workspace ? now.to.find((p) => sameContext(p.context, to.context)) : undefined;
  if (!place || !onlyYou.peek() || !allFrames().includes(ask.frame)) {
    toast(`Nothing was copied, because ${to.name} can't be used now.`, { icon: "warn" });
    closePlaceAsk();
    return false;
  }
  given.set(ask.id, { frame: ask.frame, to: place.context, ...(project ? { project } : {}) });
  for (const id of given.keys()) { if (given.size <= MOST_GIVEN) break; given.delete(id); }
  post(ask.frame, { type: "command", name: PLACE_PICKED, args: { id: ask.id, to: place.context, name: place.name } });
  return true;
}

/** Files in that workspace, on what was copied: beside this one when a pane fits, else the window goes there. */
function show({ to, first }: Given): void {
  if (!first) return;
  const params = first.kind === "dir" ? { folder: first.path } : { path: first.path };
  if (sameContext(to, activeContext.peek())) { openView({ appId: FILES_APP, viewId: "main", params, placement: "beside" }); return; }
  if (!openBesideIn(to, { app: FILES_APP, view: "main", params })) openView({ appId: FILES_APP, viewId: "main", params, context: to });
}

let wired = false;
/** Idempotent. */
export function wirePlaceCopy(): void {
  if (wired) return;
  wired = true;
  effect(() => {
    void onlyYou.value; void contexts.value; void activeContext.value; void liveFrames.value;
    for (const ctx of allFrames()) tell(ctx);
    if (!onlyYou.value) closePlaceAsk();
  });
  onFrameReady((ctx) => { told.delete(ctx); tell(ctx); });
  onFrameContext((ctx, context) => tell(ctx, context as Context | undefined));
  tapFrameMessages((ctx, msg) => {
    if (ctx.appId !== FILES_APP) return;
    if (msg.type === PLACE_ASKED) { const { type: _, ...ask } = msg; void asked(ctx, ask); return; }
    if (msg.type !== PLACE_COPIED && msg.type !== PLACE_UNDONE && msg.type !== PLACE_SHOW) return;
    const g = given.get(msg.id);
    if (!g || g.frame !== ctx) return;
    if (msg.type === PLACE_SHOW) { show(g); return; }
    if (msg.type === PLACE_UNDONE) { given.delete(msg.id); if (g.project) takeFilesOut(g.to.workspace, g.project, msg.paths); return; }
    if (g.first) return; // said once
    g.first = msg.items[0];
    if (g.project && !addFilesIn(g.to.workspace, g.project, msg.items)) toast("The copies are there, but some could not go in the project.", { icon: "warn" });
  });
}

/** Tests only. */
export function resetPlaceCopyForTests(): void { given.clear(); placeAsk.value = null; }
