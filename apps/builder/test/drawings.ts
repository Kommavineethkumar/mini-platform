// Builder asks the person's model for drawings beside the writing of an app (core/draw/draw.ts). A fake model that plays the writer
// from a list of replies answers those with nothing, so that they take none of its lines.
import type { PromptMessage } from "../src/core/app/prompt";
export const asksForDrawing = (messages: readonly PromptMessage[]): boolean => messages[0]?.content.startsWith("You draw ") ?? false;
