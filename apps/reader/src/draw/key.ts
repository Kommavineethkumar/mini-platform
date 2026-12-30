// Draw on the pages: where the marks of a PDF are in the Reader's storage. Apart, so that a PDF with none loads nothing more.
import { pathKey } from "../pathKey";

export const DRAW_PREFIX = "mini.reader.draw.v1:";
export const drawKey = (workspace: string, path: string): string => pathKey(DRAW_PREFIX, workspace, path);
