// What is inside a shared copy, drawn with the previews Files already has. The bytes come from a teammate: text stays text, a
// picture goes through an <img>, and a page's links to files lead nowhere, because they would point into this person's folder.
import { EmptyPanel } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { formatBytes, previewOf } from "../core";
import { jsonNode } from "../previews/jsonTree";
import { PageView } from "../previews/PageView";
import { pictureMime } from "../previews/pictures";
import { type SharedFile, textOf } from "./shelf";

/** 1, 2, 3 … beside the text, one for each line. */
const numberedLines = (text: string) => Array.from({ length: text.split("\n").length }, (_, i) => i + 1).join("\n");

function Picture({ name, bytes }: { name: string; bytes: Uint8Array<ArrayBuffer> }) {
  const [url, setUrl] = useState("");
  const [bad, setBad] = useState(false);
  useEffect(() => {
    const next = URL.createObjectURL(new Blob([bytes], { type: pictureMime(name) }));
    setUrl(next);
    setBad(false);
    return () => URL.revokeObjectURL(next);
  }, [name, bytes]);
  if (bad) return <EmptyPanel size="compact" icon="image" title="This picture can't be shown" body="The file may be damaged, or in a format Mini can't draw. You can still save a copy." />;
  return <div class="shelf-picture">{url && <img src={url} alt={name} onError={() => setBad(true)} />}</div>;
}

export function SharedView({ file, bytes }: { file: SharedFile; bytes: Uint8Array<ArrayBuffer> }) {
  const preview = useMemo(() => {
    if (pictureMime(file.name)) return undefined;
    const text = textOf(bytes);
    return previewOf(file.name, text ?? "\0", bytes.length);
  }, [file.name, bytes]);
  const tree = useMemo(() => preview?.kind === "json" && preview.tree !== undefined ? jsonNode(preview.tree, "root", 0, { nodes: 0, truncated: false }) : null, [preview]);
  if (!preview) return <Picture name={file.name} bytes={bytes} />;
  if (preview.kind === "markdown") return <PageView path="" text={preview.content ?? ""} size={bytes.length} />;
  // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
  if (preview.kind === "csv") return <section class="csv-wrap" aria-label="Table" tabIndex={0}><table>{preview.summary && <caption>{preview.summary}</caption>}<tbody>{(preview.rows ?? []).map((row, r) => <tr key={r}>{row.map((cell, c) => r === 0 ? <th key={c} scope="col">{cell}</th> : <td key={c}>{cell}</td>)}</tr>)}</tbody></table></section>;
  if (tree) return <div class="json-tree" role="group" aria-label="JSON preview">{tree}</div>;
  if (preview.kind === "pdf" || preview.kind === "binary" || preview.kind === "oversize" || preview.kind === "image")
    return <EmptyPanel size="compact" icon="file" title="No preview for this file" body={`${preview.kind === "pdf" ? "It is a PDF" : preview.kind === "oversize" ? "It is a long file" : "It isn't text or a picture"}, ${formatBytes(bytes.length)}. Save a copy to open it.`} />;
  const text = preview.content ?? "";
  // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
  return <section class="text-preview" aria-label="File text" tabIndex={0}><div class="numbered-code"><pre class="line-numbers" aria-hidden="true">{numberedLines(text)}</pre><pre class="code">{text}</pre></div></section>;
}
