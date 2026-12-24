// What other apps sent here, as tiles: a note whose lists stay lists and whose boxes can be ticked, and a page that opens in the
// Browser. Both end in a quiet "From Notes" that opens the thing itself when its app said how. While someone else may be looking
// (Presenting, the lock screen) neither shows what it holds, as with any private widget.
import { useEffect, useMemo } from "preact/hooks";
import { Checkbox, EmptyPanel, HiddenBody, Icon, LinkButton } from "@mini/kit";
import { noteBody, noteLines, pinOf, pinTitle, progressOf, siteOf, type NotePin, type PagePin, type Pin } from "../core/pins";
import type { Instance } from "../core/types";
import type { Store } from "../store";
import { openLink, useScrollCue } from "./builtins";
import { useStore } from "./ctx";
import { audience, redact } from "./Redacted";
import { InlineText, Markdown } from "./render";

/** Whether what a pin holds may be read by whoever is looking now. Subscribes to the audience. */
export function pinShown(): boolean { void audience.value; return redact({ kind: "markdown", markdown: "x" }, "private").level === "full"; }

/** A pinned tile's own title, or nothing while it must not show (the card then says Note or Page). */
export function pinHeading(inst: Instance): string | undefined {
  const p = pinOf(inst);
  return p && pinShown() ? pinTitle(p) : undefined;
}
/** "2 of 5 done" beside a list's title. */
export function pinCount(inst: Instance): string | undefined {
  const p = pinOf(inst), n = p?.kind === "note" ? progressOf(p.text) : undefined;
  return n && pinShown() ? `${n.done} of ${n.all} done` : undefined;
}

export function PinTile({ inst }: { inst: Instance }) {
  const store = useStore();
  const pin = useMemo(() => pinOf(inst), [inst.ref, inst.input]);
  useEffect(() => { store.pins.learnNames(inst); }, [inst.id]);
  if (!pin) return <EmptyPanel size="compact" fill icon={null} title="What was pinned here can't be read any more." />;
  if (!pinShown()) return <HiddenBody text="Hidden while someone else may be looking" />;
  return pin.kind === "note" ? <NoteTile inst={inst} pin={pin} store={store} /> : <PageTile inst={inst} pin={pin} store={store} />;
}

function From({ store, pin, ticks }: { store: Store; pin: Pin; ticks?: boolean }) {
  const app = store.pins.appName(pin.from);
  if (!pin.from || (!app && !pin.back)) return ticks ? <div class="wv-foot"><span>Ticks stay on this tile</span></div> : null;
  const words = app ? `From ${app}` : "Open where it came from";
  return (
    <div class="wv-foot pin-foot">
      {pin.back ? <LinkButton tone="muted" trailingIcon="right" label={app ? `${words}: open “${pinTitle(pin)}”` : undefined} onClick={() => store.pins.openSource(pin)}>{words}</LinkButton> : <span>{words}</span>}
      {ticks && <span class="pin-ticks">Ticks stay on this tile</span>}
    </div>
  );
}

function NoteTile({ inst, pin, store }: { inst: Instance; pin: NotePin; store: Store }) {
  const lines = useMemo(() => noteLines(noteBody(pin)), [pin]);
  const scroller = useScrollCue<HTMLDivElement>([pin.text, inst.size]);
  let check = -1;
  const boxes = lines.some((l) => l.t === "check");
  return (
    <div class="wv pin-note">
      <div class="wv-main dash-scroll" ref={scroller}>
        {lines.map((l) => {
          if (l.t === "md") return <Markdown key={l.at} src={l.text} breaks />;
          if (l.t === "item") return <div key={l.at} class="pin-li" style={{ "--depth": l.depth }}><span class="pin-mark num" aria-hidden="true">{l.mark}</span><span><InlineText src={l.text} /></span></div>;
          const nth = ++check;
          return <div key={l.at} class="pin-li pin-check" data-done={l.done ? "" : undefined} style={{ "--depth": l.depth }}><Checkbox checked={l.done} label={<InlineText src={l.text || "(empty)"} />} onChange={(on) => store.pins.tick(inst.id, nth, on)} /></div>;
        })}
        {pin.cut && <p class="muted pin-cut">The rest is where this came from.</p>}
      </div>
      <From store={store} pin={pin} ticks={boxes} />
    </div>
  );
}

function PageTile({ inst, pin, store }: { inst: Instance; pin: PagePin; store: Store }) {
  const title = pinTitle(pin), site = siteOf(pin.url);
  return (
    <div class="wv pin-page">
      <button type="button" class="pin-open" title={pin.url} aria-label={`Open ${title}, ${site}`} onClick={() => void openLink(store, { id: inst.id, title, url: pin.url })}>
        {/* The card's own header already carries the title: here it is the address and what the page says. */}
        <span class="pin-site"><Icon name="globe" size={13} /><span>{site}</span></span>
        <span class="pin-name" aria-hidden="true">{title}</span>
        {pin.excerpt ? <span class="pin-ex">{pin.excerpt}</span> : <span class="pin-ex muted">Open the page</span>}
      </button>
      <From store={store} pin={pin} />
    </div>
  );
}
