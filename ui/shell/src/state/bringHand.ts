// Handing files the person brought to the app that takes them (CONTRACT § 5, "Files the person brings"): Mini opens the app's view
// and sends that one view `command files.brought { files: [{ file, path }] }`, once, on the person's press. Only the shell sends it.
// The app puts the files into its own import window; nothing is added by Mini. What the shell sends goes through the same check as
// what the app reads (`parseBrought`), and an app that does not know the message says so by answering that it has no such command.
import { FILES_BROUGHT, parseBrought, type BroughtAnswer, type BroughtFile } from "@mini/sdk/brought";
import { parsePagesAnswer } from "@mini/sdk/pages";
import { callFrame, frameById, type FrameCtx } from "../frame/bridge";
import { columns } from "./layout";
import { openOnStage } from "./stageMode";
import { appById, focusView, layout, openView } from "./store";

/** How long a view may take to open, and then to take the files (the SDK waits 10 s of it for the app to listen). */
export const OPEN_WAIT_MS = 20_000;
export const HAND_WAIT_MS = 15_000;
const LOOK_MS = 60;

/** The pane the last files went to. The next app takes its place, so the list stays beside whatever is being brought in. */
let lastPane: string | null = null;

function openBeside(appId: string): string | null {
  const last = columns(layout.peek()).find((i) => i.id === lastPane);
  let id: string | null = null;
  openOnStage(() => {
    if (last && last.appId !== appId) focusView(last.id);
    id = openView({ appId, placement: last ? "replace" : "beside" });
  });
  lastPane = id;
  return id;
}

async function frameReady(id: string, until: number): Promise<FrameCtx | null> {
  while (Date.now() < until) {
    const ctx = frameById(id);
    if (ctx?.ready) return ctx;
    await new Promise((go) => setTimeout(go, LOOK_MS));
  }
  return null;
}

/** Opens `appId` and gives it these files. Call only from the person's press. `reason` is what to tell them, in the app's or Mini's words. */
export async function handFiles(appId: string, files: readonly BroughtFile[]): Promise<BroughtAnswer> {
  const name = appById.peek().get(appId)?.manifest.name ?? "That app";
  const sent = parseBrought({ files });
  if (!sent) return { ok: false, reason: "That is more than can be handed over at once. Bring fewer files." };
  const id = openBeside(appId);
  if (!id) return { ok: false, reason: `${name} did not open. Try again.` };
  const ctx = await frameReady(id, Date.now() + OPEN_WAIT_MS);
  if (!ctx || ctx.appId !== appId) return { ok: false, reason: `${name} is taking long to open. Try again in a moment.` };
  const got = await callFrame(ctx, FILES_BROUGHT, { files: sent }, HAND_WAIT_MS);
  const answer = got.error ? { ok: false as const, reason: "" } : parsePagesAnswer(got.output);
  return answer.ok || answer.reason ? answer : { ok: false, reason: `${name} did not take the files. Update it, or open it and choose the files there.` };
}

export const resetHandForTest = (): void => { lastPane = null; };
