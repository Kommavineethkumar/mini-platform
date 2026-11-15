// Symbols of the files read so far, shared by the Code surface (which fills it) and the Spotter (which searches it).
import { outline, type Sym } from "../core/code";

const index = new Map<string, Sym[]>();

export function indexFile(path: string, source: string): Sym[] {
  const syms = outline(path, source);
  index.set(path, syms);
  return syms;
}

export const indexedSymbols = (): { path: string; sym: Sym }[] =>
  [...index].flatMap(([path, syms]) => syms.map((sym) => ({ path, sym })));
