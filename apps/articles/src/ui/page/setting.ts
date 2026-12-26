// How an article is set for reading: the typeface, the size, the room between lines, the width of the text and the colour of the page.
// It holds for every article on this device.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { keepTextSize, readTextSize } from "../../api";

export const FACES = ["book", "plain", "clear"] as const, LINES = ["close", "usual", "open"] as const, WIDTHS = ["narrow", "usual", "wide"] as const, PAPERS = ["mini", "light", "sepia", "dark"] as const;
export interface Setting {
  /** Steps from the usual size (styles.css, `data-text`). */
  size: number;
  face: (typeof FACES)[number];
  lines: (typeof LINES)[number];
  width: (typeof WIDTHS)[number];
  /** "mini": as light or dark as Mini is. */
  paper: (typeof PAPERS)[number];
}
export const USUAL: Setting = { size: 0, face: "book", lines: "usual", width: "usual", paper: "mini" };
export const SMALLEST = -1, LARGEST = 3;
const KEY = "view:page";

const one = <T extends string>(all: readonly T[], v: unknown, or: T): T => all.find((x) => x === v) ?? or;
export const sizeOf = (n: unknown): number => (typeof n === "number" && Number.isFinite(n) ? Math.max(SMALLEST, Math.min(LARGEST, Math.round(n))) : 0);
/** What was kept, each part on its own: one that makes no sense is as usual. */
export function readSetting(raw: unknown, size: unknown): Setting {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof Setting, unknown>>;
  return { size: sizeOf(size), face: one(FACES, r.face, USUAL.face), lines: one(LINES, r.lines, USUAL.lines), width: one(WIDTHS, r.width, USUAL.width), paper: one(PAPERS, r.paper, USUAL.paper) };
}
export const isUsual = (s: Setting): boolean => (Object.keys(USUAL) as (keyof Setting)[]).every((k) => s[k] === USUAL[k]);
/** The page's own colours are the kit's light or dark set, whatever Mini wears; sepia is the light set on warm paper (page.css). */
export const paperClass = (p: Setting["paper"]): string => (p === "mini" ? "" : p === "dark" ? " mini dark" : " mini light");

export function useSetting(): { now: Setting; change: (to: Partial<Setting>) => void } {
  const [now, setNow] = useState<Setting>(USUAL), at = useRef(now), touched = useRef(false);
  useEffect(() => {
    let live = true;
    void Promise.all([Promise.resolve().then(() => mini.kv.get<unknown>(KEY)).catch(() => null), readTextSize()]).then(([raw, size]) => {
      if (live && !touched.current) { at.current = readSetting(raw, size); setNow(at.current); }
    });
    return () => { live = false; };
  }, []);
  const change = useCallback((to: Partial<Setting>) => {
    const was = at.current, next = { ...was, ...to, size: sizeOf(to.size ?? was.size) };
    if ((Object.keys(next) as (keyof Setting)[]).every((k) => next[k] === was[k])) return;
    touched.current = true;
    at.current = next;
    setNow(next);
    const { size, ...rest } = next;
    if (size !== was.size) keepTextSize(size);
    if (JSON.stringify(rest) !== JSON.stringify({ face: was.face, lines: was.lines, width: was.width, paper: was.paper })) void Promise.resolve().then(() => mini.kv.set(KEY, rest)).catch(() => { /* it holds for this visit */ });
  }, []);
  return { now, change };
}

/** Call before the text is set another way; what it gives puts the line at the top of the screen back there afterwards. */
export function holdText(box: HTMLElement | null): (() => void) | null {
  if (!box || box.scrollTop < 4) return null;
  const top = box.getBoundingClientRect().top;
  const at = [...box.querySelectorAll<HTMLElement>(".art h1, .art-body > *")].find((el) => el.getBoundingClientRect().bottom > top);
  if (!at) return null;
  const r = at.getBoundingClientRect(), through = r.height ? (top - r.top) / r.height : 0;
  return () => {
    if (!at.isConnected) return;
    const now = at.getBoundingClientRect();
    // Above it there is room that does not grow with the text; inside it, the same share of its lines has gone by.
    box.scrollTop += now.top - box.getBoundingClientRect().top + (through > 0 ? through * now.height : top - r.top);
  };
}
