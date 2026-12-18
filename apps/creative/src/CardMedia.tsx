// The preview on a card that holds a picture, a link or a file (Labs; media.ts). It shows for everyone in the session,
// whether or not their own switch is on: the switch is for making these cards, and what is on the board is the board.
import { Dialog, frameHidden, Icon, motionLevel } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { JSX } from "preact";
import { useState } from "preact/hooks";
import { kindText, linkAddress, linkTrail, siteOf, siteStamp, sizeText, type CardMedia as CardMediaValue, type FileMedia, type LinkMedia, type PictureMedia } from "./media";
import "./media.css";

/** How long after a picture was added it still develops when it first shows: long enough for everyone watching live. */
export const DEVELOP_FOR_MS = 20_000;

/** Whether a picture added at `at` develops as it shows now: only while new, with full motion, in a frame that is seen. */
export function develops(at: number, now = Date.now()): boolean {
  return now - at >= 0 && now - at < DEVELOP_FOR_MS && motionLevel() === "full" && !frameHidden();
}

export function CardMedia({ media, at, words }: { media: CardMediaValue | undefined; at: number; words: string }) {
  if (!media) return null;
  if (media.k === "picture") return <Picture media={media} at={at} words={words} />;
  if (media.k === "link") return <Link media={media} />;
  return <FileCard media={media} />;
}

function Picture({ media, at, words }: { media: PictureMedia; at: number; words: string }) {
  const [big, setBig] = useState(false);
  // Decided once, when the card first shows: a picture that is already on the board does not develop again.
  const [developing] = useState(() => develops(at));
  const style = { "--pic-tone": media.tone ?? "var(--surface-2, #ddd)", aspectRatio: `${media.w} / ${media.h}` } as JSX.CSSProperties;
  return (
    <>
      <button type="button" class={`card-media media-pic${developing ? " developing" : ""}`} style={style} onClick={() => setBig(true)} aria-label={`See the picture larger: ${words}`}>
        <img src={media.src} alt="" width={media.w} height={media.h} decoding="async" draggable={false} />
      </button>
      {big && (
        <Dialog label={words} width={Math.min(760, media.w + 48)} onClose={() => setBig(false)} class="media-big">
          <img class="media-big-pic" src={media.src} alt={words} width={media.w} height={media.h} style={{ "--pic-tone": media.tone ?? "transparent" } as JSX.CSSProperties} />
          <p class="media-big-words">{words}</p>
        </Dialog>
      )}
    </>
  );
}

/** Open a link in Mini's Browser, or as a plain link when nothing in Mini takes it. */
export async function openLink(url: string, deps: { send?: (url: string) => Promise<{ ok: boolean; status?: string; error?: { code?: string; message?: string } }>; plain?: (url: string) => void; say?: (m: string) => void } = {}): Promise<void> {
  if (!linkAddress(url)) return;
  const send = deps.send ?? ((u: string) => mini.intents.send({ intent: "open.url", data: { url: u } }));
  const plain = deps.plain ?? ((u: string) => { window.open(u, "_blank", "noopener,noreferrer"); });
  const say = deps.say ?? ((m: string) => { mini.ui.toastError?.(m); });
  try {
    const r = await send(url);
    if (r.ok || r.status === "cancelled") return;
    if (r.status === "none" || r.error?.code === "not_found") { plain(url); return; }
    if (r.error?.message) say(r.error.message);
  } catch {
    plain(url);
  }
}

function Link({ media }: { media: LinkMedia }) {
  const u = linkAddress(media.url);
  if (!u) return null;
  const site = siteOf(media.host);
  const stamp = siteStamp(media.host);
  const trail = linkTrail(u).join(" › ");
  return (
    <a
      class="card-media media-link" href={media.url} target="_blank" rel="noopener noreferrer" draggable={false}
      title={media.url} aria-label={`Open the link to ${site}`}
      onClick={(e) => { e.preventDefault(); void openLink(media.url); }}
    >
      <span class="media-stamp" aria-hidden="true" style={{ "--stamp-h": stamp.hue } as JSX.CSSProperties}>{stamp.letter}</span>
      <span class="media-link-words">
        <span class="media-site">{site}</span>
        {trail && <span class="media-trail">{trail}</span>}
      </span>
      <span class="media-go" aria-hidden="true"><Icon name="popout" size={14} /></span>
    </a>
  );
}

function FileCard({ media }: { media: FileMedia }) {
  const kind = kindText(media.type, media.name);
  return (
    <div class="card-media media-file">
      <div class="media-file-head">
        <span class="media-file-icon" aria-hidden="true"><Icon name={kind === "Picture" ? "image" : "file"} size={16} /></span>
        <span class="media-file-name" title={media.name}>{media.name}</span>
        <span class="media-file-meta">{kind} · {sizeText(media.size)}</span>
      </div>
      {media.peek && <pre class="media-peek">{media.peek}</pre>}
    </div>
  );
}
