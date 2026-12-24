// Open and make zip files (Labs): one file of a zip, looked at without taking it out. Only this file is read. It is shown with Files'
// own previews; its links and pictures lead nowhere, because what they name is still in the zip.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, EmptyPanel, IconButton } from "@mini/kit";
import { explain } from "../api";
import { formatBytes, MAX_PREVIEW_BYTES, previewOf, type Preview } from "../core";
import { parentPath } from "../policy";
import { PageView } from "../previews/PageView";
import { MAX_PICTURE_BYTES, pictureMime } from "../previews/pictures";
import { kindWord } from "../previewWords";
import { entryWords, TROUBLE_LONG, type ZipNode } from "./contents";
import { readEntry, type ReadRange } from "./read";
import "../previews/previews.css";

type Look = { picture: string } | { page: Preview } | { note: string; title: string };
const LINES = 5000;
const SHOW_NONE = "Files can't show this kind of file here. Take it out to open it.";

async function lookAt(node: ZipNode, read: ReadRange): Promise<Look | Blob> {
  const { entry } = node;
  if (node.trouble || !entry) return { title: "This file stays closed", note: node.trouble ? TROUBLE_LONG[node.trouble] : SHOW_NONE };
  const mime = pictureMime(node.name), most = mime ? MAX_PICTURE_BYTES : MAX_PREVIEW_BYTES;
  if (!mime && ["pdf", "binary"].includes(previewOf(node.name, "").kind)) return { title: "Nothing to show here", note: SHOW_NONE };
  if (node.size > most) return { title: "Too large to show here", note: `It is ${formatBytes(node.size)}. Take it out to open it.` };
  const bytes = await readEntry(entry, read, most);
  if (mime) return new Blob([bytes as BlobPart], { type: mime });
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return { title: "Nothing to show here", note: SHOW_NONE }; }
  const page = previewOf(node.name, text, bytes.length);
  return page.kind === "binary" ? { title: "Nothing to show here", note: SHOW_NONE } : { page };
}

export function LookView({ node, zip, read, busy, onTake, onBack }: { node: ZipNode; zip: string; read: ReadRange; busy: boolean; onTake: () => void; onBack: () => void }) {
  const [look, setLook] = useState<Look>();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true, url = "";
    setLook(undefined);
    lookAt(node, read).then((got) => {
      if (!live) return;
      if (got instanceof Blob) { url = URL.createObjectURL(got); setLook({ picture: url }); } else setLook(got);
    }).catch((e) => { if (live) setLook({ title: "This file can't be shown", note: entryWords(e, explain) }); });
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [node, read]);
  useEffect(() => { box.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }); }, []);
  const inside = node.path.startsWith("\0") ? "" : parentPath(node.path);
  // biome-ignore lint/a11y/noStaticElementInteractions: Escape anywhere in this view goes back to the list, as the button does.
  return <div class="zip" ref={box} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onBack(); } }}>
    <div class="zip-head">
      <IconButton icon="left" label={`Back to ${zip}`} onClick={onBack} />
      <div class="zip-sum"><strong title={node.name}>{node.name}</strong><span>{[inside ? `In ${inside}` : "", look && "page" in look ? kindWord(look.page.kind) : "", formatBytes(node.size)].filter(Boolean).join(" · ")}</span></div>
      {!node.trouble && <div class="zip-acts"><Button size="sm" disabled={busy} onClick={onTake}>Take out</Button></div>}
    </div>
    <div class="zip-look">{!look ? <EmptyPanel fill kind="loading" title={`Reading ${node.name}`} />
      : "note" in look ? <EmptyPanel fill icon="file" title={look.title} body={look.note} announce />
      : "picture" in look ? <div class="pv"><div class="pv-stage"><div class="pv-frame"><img src={look.picture} alt={node.name} draggable={false} onError={() => setLook({ title: "This picture can't be shown", note: "The file may be damaged, or in a format Mini can't draw." })} /></div></div></div>
      : <Page name={node.name} page={look.page} />}</div>
  </div>;
}

function Page({ name, page }: { name: string; page: Preview }): ComponentChildren {
  if (page.kind === "markdown") return <PageView path={name} text={page.content ?? ""} size={page.size} />;
  if (!(page.content ?? "").trim() && page.kind !== "csv") return <p class="pv-empty">This file is empty.</p>;
  // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
  if (page.kind === "csv") return <section class="csv-wrap" aria-label="Table" tabIndex={0}><table>{page.summary && <caption>{page.summary}</caption>}<tbody>{(page.rows ?? []).map((row, ri) => <tr key={ri}>{row.map((cell, ci) => ri === 0 ? <th key={ci} scope="col">{cell}</th> : <td key={ci}>{cell}</td>)}</tr>)}</tbody></table></section>;
  const text = page.content ?? "", lines = text.split("\n");
  // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
  return <section class="text-preview" aria-label="File text" tabIndex={0}><div class="numbered-code">{lines.length > LINES ? <pre class="code">{text}</pre>
    : <pre class="code lined" style={{ "--digits": String(lines.length).length }}>{lines.map((line, i) => <span key={i} class="code-line">{i < lines.length - 1 ? `${line}\n` : line}</span>)}</pre>}</div></section>;
}
