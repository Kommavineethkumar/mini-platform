// In the small worker that reads website data (data-worker.ts) this stands in for watch/core/shop.ts (tools/build-esbuild.mjs). There a page
// with next to nothing on it is asked whether it is a small shop, with the words of shops in every language, and those take three times
// as long to load as the rest. Website data has a better answer: whether the rows it knows are on the page (read.ts).
import type { readShopText as Read, sells as Sells } from "../watch/core/shop";

export const readShopText = ((): null => null) as unknown as typeof Read;
export const sells: typeof Sells = () => false;
