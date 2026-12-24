// Where a chat works, when that is not where the window is. A chat can be tied to another project ("Move to project…"): its tools
// then run there, so what an answer names is there too, and every press that leaves the chat for another app opens it there.
// Naming a place makes Mini go to it first, so none is named while the person is in it already. Pure, tested (test/works-in.test.ts).
import { placeElsewhere, sourcePlace, type SourcePlace } from "@mini/sdk";
import { placeToName, runPlace } from "./madeThings";
import type { Conversation, Run, RunContext } from "./types";

export type PlacedChat = Partial<Pick<Conversation, "project" | "projectId" | "projectWorkspace">>;
export type PlacedRun = Partial<Pick<Run, "context" | "skillsContext">>;
type Here = RunContext | null | undefined;

/** The project a chat is tied to, or undefined when it has none, or one Mini could not go to. */
const tiedTo = (chat: PlacedChat | null | undefined, here: Here): SourcePlace | undefined =>
  (chat?.projectId ? sourcePlace({ workspace: chat.projectWorkspace ?? here?.workspace, project: chat.projectId }) : undefined);

/** The workspace and project a chat works in, when it is not the ones the window shows. */
export const worksElsewhere = (chat: PlacedChat | null | undefined, here: Here): SourcePlace | undefined => placeToName(tiedTo(chat, here), here ?? undefined);

/**
 * The place to open a file in that a run or its chat names, or undefined when it opens where the person is. A run keeps the place it
 * worked in, also after its chat moved to another project. The files are the workspace's: one of its projects has the same ones as another.
 */
export function fileElsewhere(run: PlacedRun | null | undefined, chat: PlacedChat | null | undefined, here: Here): SourcePlace | undefined {
  const place = (run ? sourcePlace(runPlace(run)) : undefined) ?? tiedTo(chat, here);
  return place && placeElsewhere({ kind: "file", place }, here);
}

/** A project by its own id, whichever of its spellings names it ("acct_1/prj_2" and "prj_2"). */
const bare = (id: string): string => id.slice(id.lastIndexOf("/") + 1);

/** Said where something leaves a chat for the window's own project and the chat works in another; "" when they are the same. */
export function goesToLine(
  chat: PlacedChat | null | undefined, here: Here,
  known: readonly { workspace: string; workspaceName: string; projects: readonly { id: string; name: string }[] }[] | null | undefined,
): string {
  if (!worksElsewhere(chat, here)) return "";
  const project = here?.project, at = known?.find((w) => w.workspace === here?.workspace);
  const name = project ? at?.projects.find((p) => bare(p.id) === bare(project))?.name : at?.workspaceName, kind = project ? "project" : "workspace";
  return name ? `Goes to ${name}, the ${kind} you have open` : `Goes to the ${kind} you have open, not to ${chat?.project || "this chat's project"}`;
}
