// mini://extensions (BRW-19, the v1 answer): Mini runs no browser extensions, so this page says so in one sentence, says how a store
// listing gets its answer (the extension-shaped hole, a Labs idea), and lists what in Mini does the job of the common kinds. It is
// read from the Browser's own table (core/extHole.ts `KINDS`): nothing is fetched, installed or run, and nothing is kept.
import { Button, Chip, PageHead } from "@mini/kit";
import { insteadRows } from "../core/extHole";
import { extHoleOn } from "../extHole";
import { quietToast } from "../live";
import { mini } from "../mini";

const VIA = { builtin: "Built in", lab: "Labs", recipe: "Recipe" } as const;

/** Settings › Labs at the extension-shaped hole's row; the lab is never turned on from here. */
function openLabs() {
  try { mini.ui.openView({ app: "core", view: "settings", params: { section: "labs", row: "lab-exthole" } }); }
  catch { quietToast("Settings couldn't be opened from here."); }
}

export function ExtensionsPage() {
  const on = extHoleOn.value;
  const rows = insteadRows();
  return (
    <div class="int"><div class="int-in" data-testid="extensions-page">
      <PageHead icon="puzzle" title="Extensions" sub="mini://extensions" />
      <div class="xh-alt">
        <b class="xh-alt-t" data-testid="extensions-one">Mini doesn't run browser extensions.</b>
        <span class="xh-alt-s">
          Open a Chrome Web Store or Firefox Add-ons listing and Mini can say, in one sentence, what that extension does and what in Mini
          already does the job. Nothing on a listing installs here.
        </span>
        {on
          ? <span class="xh-alt-s xh-off" data-testid="extensions-lab">The extension-shaped hole is on: on a listing, press the dashed Extension piece in the bar.</span>
          : <>
              <span class="xh-alt-s xh-off" data-testid="extensions-lab">That answer is a Labs idea, The extension-shaped hole, and it is off.</span>
              <div class="xh-row"><Button size="sm" onClick={openLabs}>Open Settings › Labs</Button></div>
            </>}
      </div>
      <div class="sec-title">What Mini does instead</div>
      <ul class="xh-list" aria-label="What Mini does instead of common extensions">
        {rows.map((r) => (
          <li key={r.label} class={`xh-alt${r.none ? " none" : ""}`} data-testid="extensions-row">
            <b class="xh-alt-t">{r.label}</b>
            <span class="xh-alt-s">An extension of this kind {r.does}.</span>
            {r.offers.length > 0
              ? <div class="xh-row">{r.offers.map((o) => <Chip key={o.name} size="sm">{o.name} · {VIA[o.via]}</Chip>)}</div>
              : <span class="xh-alt-s xh-off">{r.none}</span>}
          </li>
        ))}
      </ul>
      <p class="xh-p xh-foot">Running extensions as guests, with what each may touch and an end date on every grant, is designed but not built.</p>
    </div></div>
  );
}
