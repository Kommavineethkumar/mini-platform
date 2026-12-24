// What changed in a shared file, drawn: the two sides with their size and date, the answer in one line, then the lines or the two
// pictures. Everything in it may be a teammate's: text stays text, and a picture goes through an <img>.
import { EmptyPanel, IconButton } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { TextDiff, usePlaces } from "../compare/TextDiff";
import { formatBytes } from "../core";
import { pictureLine, pictureMime } from "../previews/pictures";
import type { Changes, Side } from "./changes";

const dateOf = (at: number | undefined) => at ? new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "";
const titled = (name: string) => `${name[0]?.toUpperCase() ?? ""}${name.slice(1)}`;
/** "14 KB · Dec 20, 2026, 9:41 AM" */
export const factsOf = (side: { size: number; at?: number }): string => [formatBytes(side.size), dateOf(side.at)].filter(Boolean).join(" · ");

function Picture({ file, side }: { file: string; side: Side }) {
  const [url, setUrl] = useState("");
  const [dims, setDims] = useState<{ w: number; h: number }>();
  const [bad, setBad] = useState(false);
  useEffect(() => {
    const next = URL.createObjectURL(new Blob([side.bytes], { type: pictureMime(file) }));
    setUrl(next); setBad(false); setDims(undefined);
    return () => URL.revokeObjectURL(next);
  }, [file, side.bytes]);
  return <figure class="cmp-pic">
    <div>{bad ? <EmptyPanel size="compact" icon="image" title="This picture can't be shown" /> : url && <img src={url} alt={`${file}, ${side.name}`} onLoad={(e) => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} onError={() => setBad(true)} />}</div>
    <figcaption>{titled(side.name)} · {pictureLine(file, formatBytes(side.bytes.length), dims)}</figcaption>
  </figure>;
}

function Card({ side, sign }: { side: Side; sign?: "−" | "+" }) {
  return <div class="cmp-card">
    <p class="cmp-name">{sign && <span class={`cmp-key ${sign === "+" ? "right" : "left"}`} aria-hidden="true">{sign}</span>}<strong>{titled(side.name)}</strong></p>
    <p class="cmp-facts">{factsOf({ size: side.bytes.length, at: side.at })}</p>
  </div>;
}

export function ChangesView({ file, before, after, changes }: { /** Its name. */ file: string; before: Side; after: Side; changes: Changes }) {
  const body = useRef<HTMLElement>(null);
  const rows = changes.kind === "text" ? changes.rows : [], { answer } = changes;
  const { at, go, views } = usePlaces(body, rows, answer.places);
  const signed = answer.places > 0;
  return <div class="cmp shelf-changes">
    <div class="cmp-cards"><Card side={before} sign={signed ? "−" : undefined} /><Card side={after} sign={signed ? "+" : undefined} /></div>
    <div class="cmp-bar">
      <div class="cmp-answer" role="status"><h4 class="shelf-answer">{answer.line}</h4>{answer.more && <p>{answer.more}</p>}</div>
      {answer.places > 1 && <div class="cmp-steps"><span class="cmp-count" aria-live="polite">{at ? `${at} of ${answer.places.toLocaleString("en-US")}` : ""}</span>
        <IconButton icon="up" label="Previous difference" disabled={at <= 1} onClick={() => go(-1)} /><IconButton icon="down" label="Next difference" disabled={at >= answer.places} onClick={() => go(1)} /></div>}
    </div>
    {changes.kind === "text" && rows.length > 0 && <section ref={body} class="cmp-body" aria-label="Differences" /* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolled region has to be reachable with the keyboard */ tabIndex={0}><TextDiff rows={rows} names={{ left: before.name, right: after.name }} {...views} /></section>}
    {changes.kind === "pictures" && <div class="cmp-pics"><Picture file={file} side={before} /><Picture file={file} side={after} /></div>}
  </div>;
}
