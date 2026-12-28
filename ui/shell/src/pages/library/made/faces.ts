// The icon of an app still in the making, drawn by the code that draws it in Builder. Its own chunk: only a list with a draft in it asks for it.
// What a teammate sent is checked twice: the mark by its reader, the drawing by the plain shapes that Mini knows.
import { faceFrom, faceUrl, reviveMark, type AppMark } from "../../../../../../apps/builder/src/core/appIcon";
import { readIcon } from "../../../../../draw/src/index";
import type { MadeDraft } from "./model";

/** The icon as an image address. */
export function draftIcon(d: Pick<MadeDraft, "key" | "name" | "mark">): string {
  const mark = reviveMark(d.mark), raw = mark ? (d.mark as { drawn?: unknown }).drawn : undefined, drawn = raw === undefined ? undefined : readIcon(raw);
  const safe: AppMark | undefined = mark && { ...mark, ...(drawn?.ok ? { drawn: drawn.art } : {}) };
  return faceUrl(faceFrom({ id: d.key, name: d.name, ...(safe ? { mark: safe } : {}) }));
}
