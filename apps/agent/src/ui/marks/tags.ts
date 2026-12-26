import { markedChats, tagCounts } from "../../core/marks";
import type { UiState } from "../controller";

/** The tags the person has used, the most used first. */
export const tagsInUse = (s: UiState): string[] => tagCounts(markedChats(s.marks?.all ?? {}, new Map(s.convs.map((x) => [x.id, x.title])))).map((t) => t.tag);
