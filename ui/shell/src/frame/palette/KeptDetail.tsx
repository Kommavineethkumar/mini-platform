// A kept search beside the list: what it finds now, without starting it. What is new since it was last opened comes first.
import type { ComponentChildren } from "preact";
import { Button, Pill, Skeleton } from "@mini/kit";
import type { KeptSearch } from "../../state/keptSearches";
import type { PaletteItem } from "../../state/rank";
import { kindWord } from "../picker/kind";
import type { KeptAnswer, KeptSearches } from "./useKeptSearches";

const SHOWN = 6;
const listOf = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** New first, then as they were found. */
export const keptOrder = (a: Pick<KeptAnswer, "items" | "fresh">): PaletteItem[] => [...a.items.filter((i) => a.fresh.has(i.id)), ...a.items.filter((i) => !a.fresh.has(i.id))];
export function keptSays(a: Pick<KeptAnswer, "items" | "fresh" | "failed">): string {
  const n = a.items.length;
  if (!n) return a.failed.length ? `${listOf(a.failed)} did not answer.` : "Nothing matches now.";
  return `${n} found${a.fresh.size ? `, ${a.fresh.size} new since you last looked` : ""}.${a.failed.length ? ` ${listOf(a.failed)} did not answer.` : ""}`;
}

export function KeptDetail({ search, kept, mark, onOpen, onAll }: { search: KeptSearch; kept: KeptSearches; mark: (it: PaletteItem) => ComponentChildren; onOpen: (it: PaletteItem) => void; onAll: () => void }) {
  const a = kept.answer(search), list = a ? keptOrder(a) : [];
  return (
    <>
      <div class="muted" role="status" style={{ fontSize: "var(--fs-sm)" }}>{a ? keptSays(a) : "Looking…"}</div>
      {!a ? <><Skeleton width="72%" /><Skeleton width="58%" /><Skeleton width="64%" /></> : list.length > 0 && (
        <ul class="pal-kept-list" aria-label={`Found for ${search.q}`}>
          {list.slice(0, SHOWN).map((it) => (
            <li key={it.id}>
              <button type="button" class="pal-kept-row" onClick={() => onOpen(it)}>
                {mark(it)}
                <span class="pal-kept-text"><span>{it.title}</span><span class="sub">{[kindWord(it), it.sub].filter(Boolean).join(" · ")}</span></span>
                {a.fresh.has(it.id) && <Pill kind="progress">New</Pill>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div class="pal-kept-acts">
        <Button kind="primary" size="sm" icon="search" onClick={onAll}>{list.length > SHOWN ? "Show all" : "Search again"}</Button>
        <Button size="sm" icon="edit" onClick={() => kept.rename(search)}>Rename…</Button>
        <Button size="sm" icon="trash" onClick={() => kept.remove(search)}>Remove</Button>
      </div>
    </>
  );
}
