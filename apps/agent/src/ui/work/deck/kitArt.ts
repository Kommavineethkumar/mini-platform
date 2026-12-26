// What the canvas draws with the board kit, as pictures that nothing in a kit can reach out of (@mini/boardkit/still).
import type { BoardKit } from "@mini/boardkit";
import { asImage, objectPicture } from "@mini/boardkit/still";
import { useEffect, useState } from "preact/hooks";

const NONE: Pick<BoardKit, "colors" | "words" | "objects"> = {};
const made = new Map<string, string>();
/** One object as a small picture. Drawn once for each look it has. */
export function artOf(name: string, kit: BoardKit | undefined): string {
  const own = kit?.objects?.find((o) => o.name === name), key = JSON.stringify([name, own, own ? kit?.colors : kit?.colors?.shell]), had = made.get(key);
  if (had) return had;
  if (made.size > 200) made.clear();
  let src = "";
  try { src = asImage(objectPicture({ is: name }, kit ?? NONE)); } catch { /* no picture is better than no canvas */ }
  made.set(key, src);
  return src;
}

const isDark = (): boolean => document.documentElement.classList.contains("dark");
export function useDark(): boolean {
  const [dark, setDark] = useState(isDark);
  useEffect(() => { const seen = new MutationObserver(() => setDark(isDark())); seen.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] }); return () => seen.disconnect(); }, []);
  return dark;
}
