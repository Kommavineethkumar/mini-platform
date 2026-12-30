// Draw on the pages: where the marks of a PDF are in the Reader's storage. Apart, so that a PDF with none loads nothing more.
import { pathKey } from "../pathKey";
import type { ReaderSession } from "../session";

export const DRAW_PREFIX = "mini.reader.draw.v1:";
export const drawKey = (workspace: string, path: string): string => pathKey(DRAW_PREFIX, workspace, path);
/** What a PDF's marks go by: its path in the workspace, or for one from the computer its bytes, after a "#". Empty for a review and any other that keeps none. */
export async function keptBy(session: Pick<ReaderSession, "state" | "inThisWorkspace" | "fileId">): Promise<string> {
  if (session.inThisWorkspace()) return session.state.path;
  const id = session.state.path ? "" : await session.fileId();
  return id && `#${id}`;
}
