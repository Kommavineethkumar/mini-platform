// Where a file or folder that is dragged inside Files may be let go. Pure.
import { parentPath } from "../policy";

/** Into `folder` ("" is the workspace folder): not where it is already, and a folder not into itself or something in it. */
export const canMoveInto = (item: string, folder: string): boolean =>
  !!item && parentPath(item) !== folder && folder !== item && !folder.startsWith(`${item}/`);
