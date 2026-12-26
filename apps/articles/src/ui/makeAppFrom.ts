// "Make an app from this…" in an open article's More menu (Labs: Mini's switch `labs.makeapp`): what Builder is handed of it. Its title
// and its words as they are on screen; the person's highlights and their notes stay here. Pure: ArticlePane.tsx sends it, and the SDK's
// `makeAppRequest` cuts it to its limits.
import type { AppSeedInput } from "@mini/sdk";
import { blocksText } from "../core/blocks";
import { openPost, openSaved } from "../core/open";
import type { Block } from "../core/types";
import type { Reading } from "./params";

/** The article, or null when no text of it is here: its title alone says too little. */
export function makeAppFrom(reading: Reading, title: string, blocks: readonly Block[]): AppSeedInput | null {
  const text = blocksText(blocks).trim();
  return text ? { kind: "page", title, text, ...(reading.kind === "shared" ? {} : { back: { view: "main", params: reading.kind === "post" ? openPost(reading.siteId, reading.id) : openSaved(reading.id) } }) } : null;
}
