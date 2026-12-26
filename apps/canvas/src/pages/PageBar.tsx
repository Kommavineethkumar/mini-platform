// The bar above the page the person is at (useBoardPages.tsx): what it is, its address, and at most four things to do. It is Canvas's
// own, so it always says where the page really is, and it lies beside the page and never over it.
import type { RefObject } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { Button, IconButton } from "@mini/kit";
import type { ShapeId } from "../model";
import type { LiveState } from "./live";
import { addressWords, type BoardPage } from "./page";
import "./pages.css";

export interface PageBarProps {
  barRef: RefObject<HTMLDivElement>;
  page: BoardPage; title: string; address: string; state: LiveState | null; why: string | null;
  note: { text: string; go?: ShapeId } | null;
  inside: boolean; moved: boolean;
  prev: (() => void) | null; next: (() => void) | null;
  onIn(): void; onOut(): void; onKeep(): void; onBrowser(): void; onAgain(): void; onGo(id: ShapeId): void;
  place(): void;
}
export function PageBar(p: PageBarProps) {
  // Placed by the board as it is painted, before it is seen.
  useLayoutEffect(() => { p.place(); }, [p.inside]);
  const said = p.note?.text ?? p.why, go = p.note?.go;
  return (
    <div ref={p.barRef} class="page-bar" role="toolbar" aria-label={`Web page: ${p.title}`} data-state={p.state ?? "picture"} data-inside={p.inside ? "" : undefined}>
      {p.inside && (p.prev || p.next) && <span class="page-steps">
        <IconButton icon="left" label="Page before" disabled={!p.prev} onClick={() => p.prev?.()} />
        <IconButton icon="right" label="Next page" disabled={!p.next} onClick={() => p.next?.()} />
      </span>}
      <span class="page-name" title={p.address}>
        {said ? <span class="page-said">{said}</span> : <><b>{p.title}</b><span class="page-address">{addressWords(p.address)}</span></>}
      </span>
      <span class="sr-only" role="status">{said ?? (p.state === "opening" ? "Opening the page" : p.state === "here" ? "The page is open" : "")}</span>
      {go ? <Button size="sm" kind="ghost" onClick={() => p.onGo(go)}>Go there</Button>
        : p.state === "gone" ? <Button size="sm" kind="ghost" onClick={p.onAgain}>Try again</Button>
        : p.moved && !said ? <Button size="sm" kind="ghost" title="The card opens this page from now on" onClick={p.onKeep}>Keep this page</Button> : null}
      <IconButton icon="popout" label="Open in the Browser" onClick={p.onBrowser} />
      {p.inside ? <IconButton icon="x" label="Back to the board" onClick={p.onOut} /> : <IconButton icon="fit" label="Go into this page" onClick={p.onIn} />}
      {p.state === "opening" && <i class="page-opening" aria-hidden="true" />}
    </div>
  );
}
