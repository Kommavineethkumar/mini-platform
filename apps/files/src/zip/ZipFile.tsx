// Look inside a zip (Labs): one file of it, shown without unpacking anything, by the previews Files has for files on disk.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, EmptyPanel, IconButton } from "@mini/kit";
import { explain } from "../api";
import { formatBytes, holdsNoWords, isPdf, MAX_PREVIEW_BYTES, parseDelimited, previewOf, separatorOf, type Preview } from "../core";
import { oldText } from "../oldText";
import { jsonTree } from "../previews/jsonTree";
import { PageView } from "../previews/PageView";
import { MAX_PICTURE_BYTES, pictureMime, svgSaysSize } from "../previews/pictures";
import { PictureView } from "../previews/PictureView";
import { MAX_ROWS } from "../tables/table";
import { TableView } from "../tables/TableView";
import type { OpenZip } from "./disk";
import { wholeOf, ZipProblem } from "./format";
import type { Item } from "./paths";

type Shown = { kind: "waiting" } | { kind: "closed"; title: string; body: string } | { kind: "failed"; body: string }
  | { kind: "picture"; held: { blob: Blob; measured: boolean } } | { kind: "text"; preview: Preview };

const TABLE = /\.(csv|tsv)$/i;
const NOT_HERE = "Unpack it to open it with the app it belongs to.";

async function look(open: OpenZip, item: Item): Promise<Shown> {
  const { entry, path } = item, size = entry.size, mime = pictureMime(path);
  if (item.why) return { kind: "closed", title: "This one stays closed", body: item.why };
  if (isPdf(path)) return { kind: "closed", title: "A PDF opens once it is unpacked", body: "Unpack it, then open it in Reader." };
  if (item.program) return { kind: "closed", title: "This is a program", body: "Files does not run it. Unpack it only if you trust who sent it." };
  if (/\.zip$/i.test(path)) return { kind: "closed", title: "Another zip is in this one", body: "Unpack it to look inside." };
  const most = mime ? MAX_PICTURE_BYTES : TABLE.test(path) ? MAX_PICTURE_BYTES : MAX_PREVIEW_BYTES;
  if (size > most) return { kind: "closed", title: "Too large to show here", body: `It is ${formatBytes(size)}. Unpack it to open it.` };
  const bytes = await wholeOf(open.source, open.zip, entry, most);
  if (mime) {
    if (!bytes.length) return { kind: "closed", title: "This picture is empty", body: "The file holds nothing." };
    return { kind: "picture", held: { blob: new Blob([bytes], { type: mime }), measured: mime !== "image/svg+xml" || svgSaysSize(new TextDecoder().decode(bytes.subarray(0, 4096))) } };
  }
  let text: string | null;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { text = holdsNoWords(path) ? null : oldText(bytes); }
  if (text === null) return { kind: "closed", title: "Files can’t show this kind of file", body: NOT_HERE };
  const preview = previewOf(path, text, size, most);
  if (preview.kind === "binary") return { kind: "closed", title: "Files can’t show this kind of file", body: NOT_HERE };
  if (preview.kind !== "csv") return { kind: "text", preview };
  // The table has all it needs in hand, as there is no file to read the rest from.
  const rows = parseDelimited(text, separatorOf(path, text), MAX_ROWS);
  return { kind: "text", preview: { kind: "csv", size, rows: rows.slice(0, MAX_ROWS + 1) } };
}

function Text({ preview }: { preview: Preview }) {
  const content = preview.content ?? "";
  const numbers = useMemo(() => content.split("\n").map((_, i) => i + 1).join("\n"), [content]);
  const tree = useMemo(() => preview.kind === "json" && preview.tree !== undefined ? jsonTree(preview.tree) : null, [preview]);
  if (!content.trim() && preview.kind !== "json") return <EmptyPanel fill icon="file" title="This file is empty" />;
  if (tree) return <section class="json-tree" aria-label="JSON preview">{tree}</section>;
  // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
  return <section class="text-preview" aria-label="File text" tabIndex={0}><div class="numbered-code"><pre class="line-numbers" aria-hidden="true">{numbers}</pre><pre class="code">{content}</pre></div></section>;
}

export function ZipFile({ open, item, copy, busy, state, onUnpack, onBack }: { open: OpenZip; item: Item; copy: (text: string) => Promise<boolean>; busy: boolean; state: string; onUnpack: () => void; onBack: () => void }) {
  const [shown, setShown] = useState<Shown>({ kind: "waiting" }), [turn, setTurn] = useState(0);
  const back = useRef<HTMLDivElement>(null), name = item.path.slice(item.path.lastIndexOf("/") + 1);
  useEffect(() => {
    let live = true;
    setShown({ kind: "waiting" });
    look(open, item).then((next) => { if (live) setShown(next); }, (error) => { if (live) setShown({ kind: "failed", body: error instanceof ZipProblem ? error.message : explain(error) }); });
    return () => { live = false; };
  }, [open, item, turn]);
  useEffect(() => { back.current?.querySelector("button")?.focus({ preventScroll: true }); }, [item]);
  // A picture says its own size under this line.
  const facts = [item.path.includes("/") ? item.path.slice(0, item.path.lastIndexOf("/")) : "", shown.kind === "picture" ? "" : formatBytes(item.entry.size), state].filter(Boolean).join(" · ");
  const body = () => {
    switch (shown.kind) {
      case "waiting": return <EmptyPanel fill kind="loading" title={`Reading ${name}`} />;
      case "closed": return <EmptyPanel fill icon={pictureMime(name) ? "image" : item.why ? "lock" : "file"} title={shown.title} body={shown.body} />;
      case "failed": return <EmptyPanel fill kind="error" title={`${name} can’t be shown`} body={shown.body} action={{ label: "Try again", icon: "refresh", onClick: () => setTurn(turn + 1) }} />;
      case "picture": return <PictureView path={name} size={item.entry.size} held={shown.held} />;
      case "text": return shown.preview.kind === "csv" ? <TableView path={name} preview={shown.preview} copy={copy} />
        : shown.preview.kind === "markdown" ? <PageView path={name} text={shown.preview.content ?? ""} size={item.entry.size} /> : <Text preview={shown.preview} />;
    }
  };
  return <section class="zip-file" aria-label={`${name}, in the zip`} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onBack(); } }}>
    <div class="zip-file-head" ref={back}>
      <IconButton icon="left" label="Back to the zip" onClick={onBack} />
      <span class="zip-file-name"><strong title={item.path}>{name}</strong><span class="muted">{facts}</span></span>
      {!item.why && <Button size="sm" disabled={busy} onClick={onUnpack}>Unpack this file</Button>}
    </div>
    <div class="zip-file-body">{body()}</div>
  </section>;
}
