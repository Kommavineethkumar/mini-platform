// A picture of the workspace in a file's preview. It is read through the host like any other file of the folder; one from the
// web stays a link, as nothing is loaded from the network here.
import { useEffect, useState } from "preact/hooks";
import { fsx } from "../files";
import { extname } from "../paths";
import { resolveLink } from "../previewLinks";
import { pageFile } from "./pageFile";

const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", svg: "image/svg+xml" };
const MOST = 10 * 1024 * 1024, KEPT = 24;
/** The pictures read last, by path, so a page drawn again after an edit does not blink. */
const kept = new Map<string, { stamp: string; url: string }>();

async function load(path: string): Promise<string> {
  const type = TYPES[extname(path)], st = await fsx.stat(path);
  if (!type) throw new Error("This kind of picture is not shown here");
  if (st.exists === false || st.kind !== "file") throw new Error(`There is no picture at ${path}`);
  if (st.size > MOST) throw new Error("This picture is too large to show here");
  const stamp = `${st.mtime}:${st.size}`, had = kept.get(path);
  if (had?.stamp === stamp) return had.url;
  const url = `data:${type};base64,${await fsx.readBytes(path)}`;
  kept.delete(path);
  kept.set(path, { stamp, url });
  for (const old of kept.keys()) { if (kept.size <= KEPT) break; kept.delete(old); }
  return url;
}

export function PagePicture({ href, words }: { href: string; words: string }) {
  const at = pageFile.path === null ? null : resolveLink(pageFile.path, href), path = at?.path ?? "";
  const [url, setUrl] = useState(() => kept.get(path)?.url ?? ""), [why, setWhy] = useState("");
  useEffect(() => {
    let gone = false;
    setWhy("");
    if (!path) { setUrl(""); setWhy(pageFile.path === null ? "Save this file to see its pictures" : "This picture is outside the workspace folder"); return; }
    load(path).then((u) => { if (!gone) setUrl(u); }, (e: unknown) => { if (!gone) { setUrl(""); setWhy(e instanceof Error ? e.message : "This picture could not be read"); } });
    return () => { gone = true; };
  }, [path]);
  if (url && !why) return <img class="md-img" src={url} alt={words} onError={() => setWhy("This picture could not be drawn")} />;
  return <span class="md-pic" title={why || undefined}>{words}{why && <span class="md-pic-why"> · {why}</span>}</span>;
}
