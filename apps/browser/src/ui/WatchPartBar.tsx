// The bar above a page while the person points at the part of it to watch (../watchPart.ts). It names the part, has a box for what to
// tell about, and starts the watch. It stands above the page, never over it, and has the look of the other picking bar.
import { useEffect, useRef } from "preact/hooks";
import { Button, Icon, IconButton, Spinner, useKeepFocus } from "@mini/kit";
import type { PickRefusal } from "../core/partsPicker";
import { quietToast } from "../live";
import { ASK_MAX } from "../watch/core/types";
import { askOfPart, letPartGo, partWatching, stopPart, watchPart, widenPart, type PartWatching } from "../watchPart";
import "./CardPartsBar.css";

const REFUSED: Record<PickRefusal, string> = {
  typed: "Mini never watches a box people type in. Pick something the page shows.",
  empty: "That part says nothing. Try a part around it.",
  full: "One part at a time.",
  frame: "That part belongs to another site shown inside this page. Open that site in a tab of its own to watch it.",
};

export function WatchPartBar({ front }: { front: string | undefined }) {
  const p = partWatching.value, gone = !!p && p.tabId !== front;
  // It goes with its tab.
  useEffect(() => { if (gone) stopPart(); }, [gone]);
  useEffect(() => stopPart, []);
  return p && !gone ? <Bar key={p.tabId} p={p} /> : null;
}

function Bar({ p }: { p: PartWatching }) {
  const box = useRef<HTMLInputElement>(null), bar = useRef<HTMLElement>(null);
  useKeepFocus(bar);
  const no = p.refused, name = p.part && (p.part.says || "Picture"), label = p.part?.ref?.name;
  useEffect(() => { if (no) quietToast(REFUSED[no.why]); }, [no?.n]);
  const some = !!p.part, ready = !!p.part?.ref && !p.busy;
  useEffect(() => { if (some) box.current?.focus(); }, [some]);
  const go = () => { if (ready) void watchPart(p.needsModel); };
  const note = p.needsModel ? "Only your AI service can tell that. What this part says goes to it at each check that finds something new. Words in quotes, like “Sold out”, need none."
    : p.lost ? "Mini can’t tell this part from the ones beside it. Pick a larger part."
    : p.grew && p.part?.ref ? "Mini took the part around it, because that one can’t be told from the ones beside it." : "";
  return (
    <section ref={bar} class="cp-bar" aria-label="Part to watch" data-mini-region="watch-part" data-mini-region-label="Part to watch"
      onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.stopPropagation(); stopPart(); } }}>
      <div class="cp-row">
        <Icon name="eye" size={14} />
        <strong class="cp-title">Watch a part</strong>
        {name ? <span class="cp-parts"><span class="cp-one" title={name}>{label && label !== name && <span class="num">{label}</span>}<span class="cp-says">{name}</span>
          {!p.busy && <IconButton icon="x" label="Pick another part" onClick={letPartGo} />}</span></span>
          : <span class="cp-hint">Click the part of the page that matters, such as a price, a status or a table.</span>}
        {some && !p.busy && <Button size="sm" kind="ghost" title="Take the part around it" onClick={widenPart}>Wider</Button>}
        <span class="cp-end"><IconButton icon="x" label="Close without watching" onClick={stopPart} /></span>
      </div>
      <form class="cp-row" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <input ref={box} class="cp-want" aria-label="What to tell you about" placeholder="Any change, or words such as “Sold out”" maxLength={ASK_MAX} value={p.ask} disabled={p.busy}
          onInput={(e) => askOfPart(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === "ArrowUp" && some && !e.isComposing) { e.preventDefault(); widenPart(); } }} />
        {p.busy ? <span class="cp-busy" role="status"><Spinner color="var(--muted)" label="" /> Looking at the page…</span>
          : <Button size="sm" kind="primary" type="submit" disabled={!ready}>{p.needsModel ? "Yes, use my AI service" : "Watch this part"}</Button>}
      </form>
      {note && <p class="cp-note" role="status">{note}</p>}
    </section>
  );
}
