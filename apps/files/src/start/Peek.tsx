// The start page (Labs): what a file looks like, small. A picture as it is, the first lines of a text on a small page, the first cells
// of a table, and for the rest a picture of its kind. Each is read when it comes near the view, and never more than its beginning.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Icon, KindTile } from "@mini/kit";
import { endingOf, kindOf } from "../finder/model";
import { pathSafety, WORKSPACE } from "../policy";
import { MAX_PICTURE_BYTES, pictureMime } from "../previews/pictures";
import { usePicture } from "../previews/usePicture";
import { separatorOf } from "../core";
import { firstCells, firstLines, kindInfo, KIND_TONE, leafOf, type Fact } from "./model";

const TEXT = new Set("txt text md markdown mdx org rst tex".split(" ")), HEAD_BYTES = 2400;
type Look = "picture" | "text" | "code" | "table" | "kind";
export function lookOf(file: Fact): Look {
  const name = leafOf(file.path), ending = endingOf(name), kind = kindOf(name);
  if (pathSafety(file.path).blocked || !file.size) return "kind";
  if (pictureMime(name)) return file.size <= MAX_PICTURE_BYTES ? "picture" : "kind";
  return ending === "csv" || ending === "tsv" ? "table" : TEXT.has(ending) ? "text" : kind === "code" ? "code" : "kind";
}

/** The beginning of a file, as text. Nothing for one that is not text after all. */
async function headOf(path: string): Promise<string | undefined> {
  const part = await mini.fs.read(`${WORKSPACE}/${path}`, { offset: 0, length: HEAD_BYTES, encoding: "base64" }) as unknown as { data?: string } | string;
  const data = typeof part === "string" ? part : part.data ?? "", bin = atob(data), bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  if (bytes.includes(0)) return undefined;
  // Cut in the middle of a letter, the last one is left out rather than drawn as a box.
  return new TextDecoder("utf-8").decode(bytes, { stream: true });
}

function useNear(box: { current: HTMLElement | null }): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver !== "function");
  useEffect(() => {
    if (near || !box.current) return;
    const io = new IntersectionObserver((seen) => { if (seen.some((s) => s.isIntersecting)) setNear(true); }, { rootMargin: "200px" });
    io.observe(box.current);
    return () => io.disconnect();
  }, [near]);
  return near;
}

export function Peek({ file, plain }: { file: Fact; /** Only the picture or its kind: a tile among many. */ plain?: boolean }) {
  const box = useRef<HTMLSpanElement>(null), near = useNear(box), look = lookOf(file), name = leafOf(file.path), kind = kindOf(name);
  const [state, undrawable] = usePicture(near && look === "picture" ? file.path : null, file.size, { small: true, turn: file.mtime });
  const [text, setText] = useState<string>();
  useEffect(() => {
    if (!near || plain || look === "picture" || look === "kind") return;
    let live = true;
    headOf(file.path).then((head) => { if (live) setText(head); }, () => {});
    return () => { live = false; };
  }, [near, file.path, file.mtime, look]);
  const lines = text !== undefined && (look === "text" || look === "code") ? firstLines(text, look === "text" && endingOf(name) !== "txt", look === "code" ? 11 : 9) : [];
  const cells = text !== undefined && look === "table" ? firstCells(text, separatorOf(name, text)) : [];
  const drawn = state.kind === "ready" ? "picture" : lines.length ? look : cells.length ? "table" : "";
  return <span ref={box} class={`start-peek mini-tone${drawn ? ` is-${drawn}` : ""}`} data-tone={KIND_TONE[kind]} aria-hidden="true">
    {drawn === "picture" && state.kind === "ready" ? <img src={state.url} alt="" draggable={false} decoding="async" onError={undrawable} />
      : lines.length ? <span class="start-paper">{lines.map((l, i) => <span key={i} class={l.as}>{l.text || "\u00a0"}</span>)}</span>
      : cells.length ? <span class="start-paper"><span class="start-cells">{cells.map((row, r) => row.map((cell, c) => <span key={`${r}:${c}`} class={r ? undefined : "h"} style={{ gridColumn: c + 1 }}>{cell || "\u00a0"}</span>))}</span></span>
      : <><KindTile icon={kindInfo(kind).icon} tone={KIND_TONE[kind]} size="lg" />{endingOf(name) && <em>{endingOf(name).slice(0, 5)}</em>}</>}
    {drawn && drawn !== "picture" && <i><Icon name={kindInfo(kind).icon} size={12} /></i>}
  </span>;
}
