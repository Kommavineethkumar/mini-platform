// Make a PDF smaller (Labs): a page before and after, opened at the page that loses the most and at its smallest print.
import { useState } from "preact/hooks";
import { Button, IconButton, Sheet } from "@mini/kit";
import { CompareStage } from "../sendready/CompareStage";
import { roughly } from "../sendready/plan";
import type { Book } from "./book";
import type { Looker } from "./look";
import { wantKey, type Plan, type Want } from "./plan";

export function ComparePages({ book, name, want, plan, looker, onBack, onClose }: {
  book: Book; name: string; want: Want; plan: Extract<Plan, { kind: "made" }>; looker: Looker; onBack: () => void; onClose: () => void;
}) {
  const [page, setPage] = useState(plan.worst ?? 0), key = wantKey(want), { pages } = book;
  const says = page === plan.worst && pages > 1 ? "No page changes more than this one." : "";
  return <Sheet title={name} sub={`${roughly(book.size)} becomes ${roughly(plan.size)}`} width={960} scrim onClose={onClose} footer={<>
    <Button icon="left" onClick={onBack}>Back</Button><span class="toolbar-grow" />
    {pages > 1 && <span class="ready-place"><IconButton icon="left" label="Page before" disabled={page === 0} onClick={() => setPage(page - 1)} /><span class="num">Page {page + 1} of {pages}</span><IconButton icon="right" label="Next page" disabled={page === pages - 1} onClick={() => setPage(page + 1)} /></span>}
  </>}>
    <CompareStage name={`page ${page + 1}`} pair={page} words={{ whole: "Whole page", close: "Close up", both: `Page ${page + 1} before and after` }} open={() => looker.both(book, want, key, page)} />
    <p class="ready-note smaller-says" role="status">{says}</p>
  </Sheet>;
}
