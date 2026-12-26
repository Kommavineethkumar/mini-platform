import { ago } from "@mini/kit";

/** `ago` inside a line of words: "started just now", not "started Just now". A date keeps its capital. */
export const agoInline = (at: number): string => ago(at).replace(/^(Just now|Yesterday)$/, (word) => word.toLowerCase());
