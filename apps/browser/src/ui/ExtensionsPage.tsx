// mini://extensions (BRW-19, the v1 answer): Mini runs no browser extensions, so this page says so in one sentence, says how a store
// listing gets its answer (the extension-shaped hole, a Labs idea), and lists what in Mini does the job of the common kinds. It is
// read from the Browser's own table (core/extHole.ts `KINDS`): nothing is fetched, installed or run, and nothing is kept.
import { useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, PageHead } from "@mini/kit";
import { insteadRows } from "../core/extHole";
import { ListFilterField } from "./ListFilterField";
import { extHoleOn } from "../extHole";
import { quietToast } from "../live";
import { mini } from "../mini";
import { useRowMotion } from "./rowMotion";

const VIA = { builtin: "Built in", lab: "Labs", recipe: "Recipe" } as const;

type Row = ReturnType<typeof insteadRows>[number];
/** The chips over the list: every kind, by what in Mini does the job, or the kinds Mini has no answer for. */
export const EXT_FILTERS = [
  { id: "all", label: "All", empty: "No kinds of extension match your search." },
  { id: "builtin", label: "Built in", empty: "No built-in answer matches your search." },
  { id: "lab", label: "Labs", empty: "No Labs answer matches your search." },
  { id: "recipe", label: "Recipes", empty: "No recipe matches your search." },
  { id: "none", label: "Not in Mini", empty: "Every matching kind has an answer in Mini." },
] as const;
export type ExtFilter = (typeof EXT_FILTERS)[number]["id"];

/** Whether a row belongs under a chip. Pure. */
export function inFilter(r: Row, f: ExtFilter): boolean {
  if (f === "all") return true;
  if (f === "none") return !r.offers.length;
  return r.offers.some((o) => o.via === f);
}

/** Whether a row matches what was typed: its name, what it does, or what in Mini does the job. Case is ignored. Pure. */
export function matchesQuery(r: Row, q: string): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  return [r.label, r.does, r.none ?? "", ...r.offers.map((o) => o.name)].some((x) => x.toLowerCase().includes(t));
}

/** Settings › Labs at the extension-shaped hole's row; the lab is never turned on from here. */
function openLabs() {
  try { mini.ui.openView({ app: "core", view: "settings", params: { section: "labs", row: "lab-exthole" } }); }
  catch { quietToast("Settings couldn't be opened from here."); }
}

export function ExtensionsPage() {
  const on = extHoleOn.value;
  const all = insteadRows();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<ExtFilter>("all");
  const page = useRef<HTMLDivElement>(null);
  const found = all.filter((r) => matchesQuery(r, q));
  const rows = found.filter((r) => inFilter(r, filter));
  const empty = found.length ? EXT_FILTERS.find((f) => f.id === filter)?.empty : EXT_FILTERS[0].empty;
  const showAll = (e: MouseEvent) => {
    const from = e.currentTarget;
    if (e.detail === 0 && from instanceof HTMLButtonElement && from.ownerDocument.hasFocus() && from.ownerDocument.activeElement === from) {
      page.current?.querySelector<HTMLInputElement>('input[role="searchbox"]')?.focus();
    }
    setQ("");
    setFilter("all");
  };
  const list = useRef<HTMLUListElement>(null);
  useRowMotion(list, rows.map((r) => r.label), { view: filter });
  return (
    <div class="int"><div ref={page} class="int-in" data-testid="extensions-page">
      <PageHead icon="puzzle" title="Extensions" />
      <div class="xh-alt">
        <b class="xh-alt-t" data-testid="extensions-one">Mini doesn't run browser extensions.</b>
        <span class="xh-alt-s">
          Find built-in features, Labs, and recipes below. Comparing a store listing doesn’t install anything.
        </span>
        {on
          ? <span class="xh-alt-s xh-off" data-testid="extensions-lab">To compare a Chrome Web Store or Firefox Add-ons listing, open it and choose Extension in the toolbar.</span>
          : <>
              <span class="xh-alt-s xh-off" data-testid="extensions-lab">To compare a Chrome Web Store or Firefox Add-ons listing, turn on “The extension-shaped hole” in Settings › Labs.</span>
              <div class="xh-row"><Button size="sm" onClick={openLabs}>Open Settings › Labs</Button></div>
            </>}
      </div>
      <div class="sec-title">What Mini does instead</div>
      <ListFilterField value={q} onInput={setQ} label="Search kinds of extension" placeholder="Search kinds, like ad blocker or password"
        count={rows.length === all.length ? `${all.length} kinds` : `${rows.length} of ${all.length}`} />
      <div class="lff-chips"><ChipGroup label="Show">
        {EXT_FILTERS.map((f) => (
          <Chip key={f.id} size="sm" pressed={filter === f.id} count={found.filter((r) => inFilter(r, f.id)).length} onClick={() => setFilter(f.id)}>{f.label}</Chip>
        ))}
      </ChipGroup></div>
      {rows.length === 0 && (
        <div class="lff-empty" data-testid="extensions-empty">
          <span>{q.trim() ? empty : "Nothing here yet."}</span>
          <Button size="sm" kind="ghost" onClick={showAll}>Show all kinds</Button>
        </div>
      )}
      {rows.length > 0 && <ul ref={list} class="xh-list" aria-label="What Mini does instead of common extensions">
        {rows.map((r) => (
          <li key={r.label} class={`xh-alt${r.none ? " none" : ""}`} data-testid="extensions-row">
            <b class="xh-alt-t">{r.label}</b>
            <span class="xh-alt-s">{r.does[0]?.toUpperCase()}{r.does.slice(1)}.</span>
            {r.offers.length > 0
              ? <div class="xh-row"><span class="xh-alt-s">In Mini:</span>{r.offers.map((o) => <Chip key={o.name} size="sm">{o.name} · {VIA[o.via]}</Chip>)}</div>
              : <span class="xh-alt-s xh-off">{r.none}</span>}
          </li>
        ))}
      </ul>}
      <p class="xh-p xh-foot">Running extensions inside Mini, with clear limits on what each one can reach, is planned but not ready yet.</p>
    </div></div>
  );
}
