// Names from what is inside (Labs): which names say nothing about the file ("scan0012", "IMG_2034", "document(4)"), and which
// are somebody's own words. When in doubt a name is good, because a good name must never be made worse. Pure.
import { weakStem } from "@mini/filetext/titles";
import { splitEnding } from "../pick/names";

export { weakStem, withoutCopyMarks } from "@mini/filetext/titles";

export const isWeak = (name: string, kind = "file"): boolean => kind === "file" && !name.startsWith(".") && weakStem(splitEnding(name, kind)[0]);

/** "07" of "07.md", where the folder counts its files: that number is an order somebody set, so it stays in front. */
export const countOf = (stem: string): string => /^\d{1,3}$/.exec(stem.trim())?.[0] ?? "";
