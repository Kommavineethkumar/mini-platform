// Screenshots of an app (AK5): a strip of thumbnails and a lightbox. The images come from the package (served by the host), so
// an installed app shows them offline; the catalogue lists them from the local catalogue file.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, useFocusScope, useExit } from "@mini/kit";
import { hostUrl } from "../../api/client";
import type { Screenshot } from "./logic";

const src = (s: Screenshot) => (s.url.startsWith("http") ? s.url : `${hostUrl()}${s.url}`);

export function Screenshots({ shots }: { shots: Screenshot[] }) {
  const [open, setOpen] = useState<Screenshot | null>(null);
  const openIndex = open ? shots.findIndex(s => s.url === open.url && s.alt === open.alt) : -1;
  useLayoutEffect(() => {
    if (open && openIndex < 0) setOpen(null);
  }, [open, openIndex]);
  if (!shots.length) return null;
  const occurrences = new Map<string, number>();
  return (
    <div class="shots" data-testid="screenshots">
      {/* biome-ignore lint/a11y/noRedundantRoles: Safari and VoiceOver drop list semantics from a list with list-style none; the role keeps it a list. */}
      <ul class="shots-strip" role="list" aria-label="App screenshots">
        {shots.map((s) => {
          // Keep the lightbox's original thumbnail focus target through a catalogue reorder.
          const identity = JSON.stringify([s.url, s.alt]);
          const occurrence = occurrences.get(identity) ?? 0;
          occurrences.set(identity, occurrence + 1);
          return <li class="shot-item" key={`${identity}:${occurrence}`}>
            <button type="button" class="shot" aria-label={`Enlarge: ${s.alt}`} onClick={() => setOpen(s)}>
              <img src={src(s)} alt={s.alt} loading="lazy" draggable={false} />
            </button>
          </li>;
        })}
      </ul>
      {openIndex >= 0 && <Lightbox shots={shots} index={openIndex} onIndex={i => setOpen(shots[i] ?? null)} onClose={() => setOpen(null)} />}
    </div>
  );
}

function LightboxImage({ url, alt, more }: { url: string; alt: string; more: boolean }) {
  const [unavailable, setUnavailable] = useState(false);
  return unavailable
    ? <p class="lb-unavailable" role="status">Couldn’t load this screenshot.{more && " You can view another screenshot."}</p>
    : <img src={url} alt={alt} onError={() => setUnavailable(true)} />;
}

function Lightbox({ shots, index, onIndex, onClose }: { shots: Screenshot[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  useExit(root);
  useFocusScope(root, { onEscape: onClose, trap: true, autofocus: true, restore: true });
  const s = shots[index], url = src(s);
  const go = (d: number) => onIndex((index + d + shots.length) % shots.length);
  return (
    <div class="lightbox" ref={root} role="dialog" aria-modal="true" aria-label={`Screenshot ${index + 1} of ${shots.length}`} onClick={(e) => { if (!(e.target as Element).closest?.("figure")) onClose(); }}
      onKeyDown={(e) => {
        if (shots.length < 2 || e.defaultPrevented || e.isComposing || e.keyCode === 229 ||
            e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        if (e.key === "ArrowRight") { e.preventDefault(); go(1); }
        else if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
      }}>
      <figure>
        <LightboxImage key={JSON.stringify([url, s.alt])} url={url} alt={s.alt} more={shots.length > 1} />
        <figcaption>{s.alt}{shots.length > 1 && <span class="muted num"> · {index + 1} of {shots.length}</span>}</figcaption>
      </figure>
      <button type="button" class="lb-x" aria-label="Close" title="Close (Esc)" onClick={(e) => { e.stopPropagation(); onClose(); }}><Icon name="x" size={16} /></button>
      {shots.length > 1 && <>
        <button type="button" class="lb-n lb-prev" aria-label="Previous screenshot" title="Previous (←)" onClick={(e) => { e.stopPropagation(); go(-1); }}><Icon name="left" size={18} /></button>
        <button type="button" class="lb-n lb-next" aria-label="Next screenshot" title="Next (→)" onClick={(e) => { e.stopPropagation(); go(1); }}><Icon name="right" size={18} /></button>
      </>}
    </div>
  );
}
