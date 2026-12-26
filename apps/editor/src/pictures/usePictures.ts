// Pictures in the Editor: how they are looked at is kept on this device (the ground, and an SVG's drawing beside its code), and
// which others are in the same folder.
import type { RefObject } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { BESIDE_MIN } from "../beside/model";
import { fsx, sortEntries } from "../files";
import { dirname, join } from "../paths";
import { type Ground, isPicture, type PicturePrefs, PREFS, readPrefs } from "./model";

const KEY = "mini.editor.pictures.v1";
const store = () => { try { return mini.kv; } catch { return undefined; } };

export interface Pictures {
  /** There is room for an SVG's code and its drawing. */
  wide: boolean;
  /** The drawing stands beside the code where there is room. */
  beside: boolean;
  chooseBeside(on: boolean): void;
  part: number;
  setPart(part: number, keep: boolean): void;
  ground: Ground;
  setGround(ground: Ground): void;
  /** The pictures of the folder that the one in front is in, in the tree's order. */
  around: { list: readonly string[] };
  /** Go from one picture to another of its folder. */
  show(from: string, to: string): void;
}

/** `path`: the picture in front, or null. */
export function usePictures(area: RefObject<HTMLElement>, path: string | null, show: (from: string, to: string) => void): Pictures {
  const [prefs, setPrefs] = useState<PicturePrefs>(PREFS), now = useRef(prefs), touched = useRef(false), [wide, setWide] = useState(false), [list, setList] = useState<readonly string[]>([]), asked = path !== null;
  useEffect(() => {
    if (!asked) return;
    let gone = false;
    // A press made while it was read is the newer choice.
    if (!touched.current) void store()?.get(KEY).then((v) => { if (!gone && !touched.current) { now.current = readPrefs(v); setPrefs(now.current); } }).catch(() => {});
    const el = area.current;
    if (!el) return () => { gone = true; };
    const measure = (w: number) => setWide(w >= BESIDE_MIN);
    measure(el.clientWidth);
    const ro = new ResizeObserver(([e]) => { if (e) measure(e.contentRect.width); });
    ro.observe(el);
    return () => { gone = true; ro.disconnect(); };
  }, [asked, area]);
  useEffect(() => {
    if (path === null) return;
    let gone = false;
    const dir = dirname(path);
    fsx.list(dir).then((entries) => { if (!gone) setList(sortEntries(entries).filter((e) => e.kind === "file" && isPicture(e.name)).map((e) => join(dir, e.name))); }, () => { if (!gone) setList([]); });
    return () => { gone = true; };
  }, [path]);
  const put = useCallback((next: Partial<PicturePrefs>, keep = true) => {
    touched.current = true;
    now.current = { ...now.current, ...next };
    setPrefs(now.current);
    if (keep) void store()?.set(KEY, now.current).catch(() => {});
  }, []);
  return {
    wide, beside: prefs.beside, chooseBeside: (beside) => { if (now.current.beside !== beside) put({ beside }); },
    part: prefs.part, setPart: (part, keep) => put({ part }, keep), ground: prefs.ground, setGround: (ground) => put({ ground }), around: { list }, show,
  };
}
