// The sources under an answer: a chip for each page, PDF and note that was read, and "+N more" for the whole list, where what
// was only opened, found in a search or linked from a page is kept apart under "Also came up" (core/sources.ts says which is
// which). A page's chip is a plain link, opened by the chat's one link listener (openLink.ts); anything else opens in its own
// app at the place, on the person's press.
import { Icon, useMakesRoom } from "@mini/kit";
import { sourceOpenLabel, sourceView } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useId, useState, useRef } from "preact/hooks";
import { REF_ICON, shownSources, siteOf, sourceId, sourceName } from "../core/sources";
import { TABLES_APP } from "../core/tableAsks";
import type { Run, Source } from "../core/types";
import { SourceIcon } from "./AnswerLink";
import { toastError } from "./common";
import type { Controller } from "./controller";

/** Chips under an answer before "+N more". */
const CHIPS = 8;
/** Most rows the "Also came up" list draws: a run that read many pages passed hundreds of links. */
const ALSO_ROWS = 40;

const iconOf = (ref: NonNullable<Source["ref"]>) => (ref.kind === "file" && /\.(png|jpe?g|gif|webp|svg|avif|heic|bmp|tiff?)$/i.test(ref.path) ? "image" : REF_ICON[ref.kind as keyof typeof REF_ICON]);

/** Tables at the answer, with the rows behind it marked. It checks the question against the file as it is now. */
const tableView = ({ path, sheet, ask }: NonNullable<Source["table"]>) => ({ app: TABLES_APP, view: "main", slot: "pane", params: { path, ...(sheet ? { sheet } : {}), ...(ask ? { ask } : {}) } });

/** Open a PDF at its page, a note, a task… in the workspace and project it is in, or a table at its answer. A page is a link and never comes here. */
export function openSource(c: Pick<Controller, "mini"> | undefined, s: Source): void {
  if (!(s.ref || s.table) || !c) return;
  try { c.mini.ui.openView((s.table ? tableView(s.table) : s.ref && sourceView(s.ref, c.mini.context)) as never); } catch { toastError(c, "Could not open that source."); }
}

/** A source as something to press: a link for a page, a button for anything else. */
export function SourceLink({ s, c, class: cls, children }: { s: Source; c?: Pick<Controller, "mini">; class?: string; children: ComponentChildren }) {
  return s.ref || s.table
    ? <button type="button" class={cls} title={`${sourceName(s)}\n${s.ref ? sourceOpenLabel(s.ref) : "Open in Tables"}`} onClick={() => openSource(c, s)}>{children}</button>
    : <a class={cls} href={s.url} target="_blank" rel="noopener noreferrer" title={s.title ?? s.url}>{children}</a>;
}

const lead = (s: Source) => (s.table ? <Icon name="grid" size={12} /> : s.ref ? <Icon name={iconOf(s.ref)} size={12} /> : <SourceIcon url={s.url ?? ""} />);

/** A name cut to fit a chip; a PDF keeps its page, which is what the chip goes to. */
function chipName(s: Source): string {
  const name = sourceName(s);
  const tail = s.ref?.kind === "document" && s.ref.page ? `, p. ${s.ref.page}` : "";
  const head = tail ? name.slice(0, -tail.length) : name;
  return `${head.length > 28 ? `${head.slice(0, 27)}…` : head}${tail}`;
}

/** How a source was met, for the rows that need saying. */
const met = (s: Source): string => (s.attached ? "you attached it" : s.how === "opened" ? "opened, not read" : s.how === "found" ? "found in a search" : s.how === "linked" ? "linked from a page" : "");

function Row({ s, c }: { s: Source; c?: Pick<Controller, "mini"> }) {
  const name = sourceName(s), site = siteOf(s.url);
  const notes = [s.url && name !== site ? site : "", met(s)].filter(Boolean);
  return (
    <li>
      <SourceLink s={s} c={c} class="sources-row">{name}</SourceLink>
      {notes.length > 0 && <span class="muted"> · {notes.join(" · ")}</span>}
    </li>
  );
}

function Group({ title, items, max, c }: { title: string; items: readonly Source[]; max?: number; c?: Pick<Controller, "mini"> }) {
  const id = useId();
  if (!items.length) return null;
  const shown = max ? items.slice(0, max) : items;
  return (
    <>
      <p class="sources-head muted" id={id}>{title}</p>
      <ul class="sources-list" aria-labelledby={id}>
        {shown.map((s) => <Row key={s.table ? sourceId(s) : s.url ?? sourceName(s)} s={s} c={c} />)}
        {items.length > shown.length && <li class="muted">{items.length - shown.length} more</li>}
      </ul>
    </>
  );
}

export function Sources({ sources, steps, c }: { sources: readonly Source[]; steps?: Run["steps"]; c?: Pick<Controller, "mini"> }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const box = useRef<HTMLDivElement>(null);
  useMakesRoom(box, open ? "all" : "", ":scope > .sources-all");
  const { read, other } = shownSources({ sources, steps });
  // Nothing was read: what a search found or the run opened still says where the answer looked. Links alone say nothing.
  const looked = read.length ? read : other.filter((s) => s.how !== "linked");
  if (!looked.length) return null;
  const chips = looked.slice(0, CHIPS);
  const more = read.length + other.length - chips.length;
  return (
    <div ref={box} class="ag-sources">
      {/* biome-ignore lint/a11y/useSemanticElements: a named group, not a form's fieldset */}
      <div class="chips sources" role="group" aria-label="Sources">
        <span class="sources-label muted">{read.length ? "Sources" : "Looked at"} ({looked.length})</span>
        {!open && chips.map((s) => <SourceLink key={s.table ? sourceId(s) : s.url ?? sourceName(s)} s={s} c={c} class="chip">{lead(s)}{chipName(s)}</SourceLink>)}
        {more > 0 && (
          <button type="button" class="chip sources-more" aria-expanded={open} aria-controls={open ? listId : undefined} onClick={() => setOpen(!open)}>
            {open ? "Show fewer" : `+${more} more`}
          </button>
        )}
      </div>
      {open && more > 0 && (
        <div class="sources sources-all" id={listId}>
          <Group title="Read" items={read} c={c} />
          <Group title={read.length ? "Also came up" : "Came up"} items={other} max={ALSO_ROWS} c={c} />
        </div>
      )}
    </div>
  );
}
