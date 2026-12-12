// What callers take from the turn engine (`loop.ts`) through a dynamic import. A bundle reifies a dynamically imported
// module's namespace with every export it has, so importing this narrow module keeps the rest of `loop.ts` tree-shaken.
export { compactChat, runTurn } from "./loop";
