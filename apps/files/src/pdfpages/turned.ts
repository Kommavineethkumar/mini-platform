// Arrange PDF pages (Labs): a little page as it lies once it is turned.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Page } from "./deck";
import type { Drawn } from "./read";
import { lookKey } from "./useTable";

async function turnedLook(look: Drawn, turn: number): Promise<Drawn> {
  const img = new Image();
  img.src = look.url;
  await img.decode();
  const across = turn % 180 !== 0, canvas = document.createElement("canvas"), ctx = canvas.getContext("2d"), w = across ? look.h : look.w, h = across ? look.w : look.h;
  canvas.width = w; canvas.height = h;
  ctx?.translate(w / 2, h / 2);
  ctx?.rotate((turn * Math.PI) / 180);
  ctx?.drawImage(img, -look.w / 2, -look.h / 2);
  return { url: canvas.toDataURL("image/jpeg", 0.9), w, h };
}

/** Answers how each page looks as it lies now. Until a turn is drawn, which takes a moment, the page shows as it was. */
export function useTurned(pages: readonly Page[], looks: ReadonlyMap<string, Drawn>): (page: Page) => Drawn | undefined {
  const [made, setMade] = useState<ReadonlyMap<string, Drawn>>(new Map()), asked = useRef(new Set<string>()), live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    for (const page of pages) {
      const look = page.turn ? looks.get(lookKey(page)) : undefined, key = `${lookKey(page)} ${page.turn}`;
      if (!look || asked.current.has(key)) continue;
      asked.current.add(key);
      void turnedLook(look, page.turn).then((got) => { if (live.current) setMade((all) => new Map(all).set(key, got)); }, () => {});
    }
  }, [pages, looks]);
  return (page) => (page.turn ? made.get(`${lookKey(page)} ${page.turn}`) : undefined) ?? looks.get(lookKey(page));
}
