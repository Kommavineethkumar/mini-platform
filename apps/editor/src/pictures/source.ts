// What a picture is drawn from: a file's bytes, or an SVG's text as it stands in the editor. Either way it goes into an <img> as a
// blob, where nothing inside it runs and nothing is loaded from outside.
import { useEffect, useRef, useState } from "preact/hooks";
import { explain, fsx } from "../files";
import { type Box, drawable, isSvg, MAX_BYTES, pictureType, sizeName, svgBox } from "./model";

export interface Drawn { url: string; /** Known before it is drawn, for an SVG. */ box?: Box; bytes?: number; grows: boolean }
export type Source = { kind: "waiting" } | { kind: "failed"; why: string; may?: boolean } | { kind: "ready"; now: Drawn; /** Why what is typed can't be drawn; `now` is the last that could. */ wrong?: { line?: number } };

const decode = (base64: string): Uint8Array<ArrayBuffer> => { const bin = atob(base64), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };

/** A picture file. `stamp`: when the Editor last heard that it changed. It is looked at again when the window comes back. */
export function useFilePicture(path: string, stamp: number, dark: boolean): Source & { again(): void } {
  const [got, setGot] = useState<Source & { path?: string }>({ kind: "waiting" }), [turn, setTurn] = useState(0), seen = useRef(""), held = useRef("");
  useEffect(() => {
    let gone = false;
    // What was read last is off the screen then, so the next look reads the file again also when it did not change.
    const fail = (why: string, may = false) => { seen.current = ""; setGot({ kind: "failed", why, ...(may ? { may } : {}), path }); };
    const look = async (force: boolean) => {
      try {
        const st = await fsx.stat(path);
        if (gone) return;
        if (st.exists === false || st.kind !== "file") { fail("It is no longer in this folder.", true); return; }
        if (st.size > MAX_BYTES) { fail(`It is ${sizeName(st.size)}. The Editor shows pictures up to 10 MB.`); return; }
        const is = `${path}\n${st.mtime}:${st.size}:${dark}`;
        if (!force && is === seen.current) return;
        const bytes = decode(await fsx.readBytes(path));
        if (gone) return;
        if (!bytes.length) { fail("The file is empty.", true); return; }
        seen.current = is;
        const svg = isSvg(path) ? new TextDecoder().decode(bytes) : null, url = URL.createObjectURL(new Blob([svg === null ? bytes : drawable(svg, dark)], { type: pictureType(path) ?? "" })), box = svg === null ? undefined : svgBox(svg);
        if (held.current) URL.revokeObjectURL(held.current);
        held.current = url;
        setGot({ kind: "ready", path, now: { url, bytes: bytes.length, grows: svg !== null, ...(box ? { box } : {}) } });
      } catch (e) { if (!gone) fail(explain(e), true); }
    };
    void look(true);
    const back = () => { if (document.visibilityState === "visible") void look(false); };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => { gone = true; window.removeEventListener("focus", back); document.removeEventListener("visibilitychange", back); };
  }, [path, stamp, dark, turn]);
  useEffect(() => () => { if (held.current) URL.revokeObjectURL(held.current); }, []);
  return { ...(got.path === path ? got : { kind: "waiting" as const }), again: () => setTurn((n) => n + 1) };
}

/** Where an SVG's text stops being one, or null for one that can be drawn. Read as XML, which runs and loads nothing. */
export function svgProblem(text: string): { line?: number } | null {
  const doc = new DOMParser().parseFromString(text, "image/svg+xml"), bad = doc.querySelector("parsererror");
  if (!bad) return doc.documentElement.localName === "svg" ? null : {};
  const line = Number(/line(?:\s+number)?\s+(\d+)/i.exec(bad.textContent ?? "")?.[1]);
  return line > 0 ? { line } : {};
}

export function useSvgPicture(text: string, dark: boolean): Source {
  const [got, setGot] = useState<Source>({ kind: "waiting" }), held = useRef<string[]>([]);
  useEffect(() => {
    if (!text.trim()) { setGot({ kind: "failed", why: "The drawing shows here as you write." }); return; }
    const said = drawable(text, dark), wrong = svgProblem(said);
    if (wrong) { setGot((was) => (was.kind === "ready" ? { ...was, wrong } : { kind: "failed", why: wrong.line ? `Something on line ${wrong.line} is not finished.` : "This is not a whole drawing yet." })); return; }
    const url = URL.createObjectURL(new Blob([said], { type: "image/svg+xml" }));
    // The one before stays until the new one is on screen, so the drawing does not blink.
    held.current.push(url);
    while (held.current.length > 2) URL.revokeObjectURL(held.current.shift() ?? "");
    setGot({ kind: "ready", now: { url, box: svgBox(text), bytes: new TextEncoder().encode(text).length, grows: true } });
  }, [text, dark]);
  useEffect(() => () => { for (const url of held.current) URL.revokeObjectURL(url); }, []);
  return got;
}
