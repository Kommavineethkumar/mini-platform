// "Start a session about this" for words and pages from any app (the intents `share.text` and `share.url`;
// docs/design/cross-app-flow.md, "Words and pages from any app"). It opens the sheet Canvas's and Builder's hand-offs open
// (StartOffer.tsx), with a starting card for each list item or paragraph, or the page's title and address; nothing starts
// until the person presses Start session. What came is untrusted words, read by the kit's sentIn.ts.
import { sentAppName, sentOutline, type SentBack, type SentIn } from "@mini/kit";
import { cut, TAKE_LIMITS } from "./handoff";
import { pictureSource, type SentPicture } from "@mini/sdk/picture";
import { cleanWords, stem, type PictureMedia } from "./media";
import type { Kind } from "./model";
import { type SourceRef, sourceOpenLabel } from "@mini/sdk";

/** Who sent it and the way back to it: the page's address, or the view the sender named in its own app. */
export interface SentSource { name: string | null; app?: string; back?: SentBack; url?: string }
export interface SentArrival { id: string; title: string; kind: Kind; cards: string[]; /** Items and paragraphs past the starting cards. */ left: number; sent: SentSource }

/** A picture another app sent: the small copy its card shows, and where the picture itself is. */
export interface SentPictureCard { media: PictureMedia; source?: SourceRef }

/** The offer a sent picture makes: one card, with the picture's name to start with. */
export function readSentPicture(p: SentPicture, media: PictureMedia, id: string, apps?: unknown): SentArrival & { picture: SentPictureCard } {
  const source = pictureSource(p), title = cut((/\.[a-z0-9]{2,5}$/i.test(p.title) && !p.url ? stem(p.title) : cleanWords(p.title)) || "A picture", TAKE_LIMITS.card);
  return {
    id, title, kind: "brainstorm", cards: [title], left: 0, picture: { media, ...(source ? { source } : {}) },
    sent: { name: sentAppName(p.from, apps), ...(p.from ? { app: p.from } : {}), ...(p.back ? { back: p.back } : {}), ...(p.url ? { url: p.url } : {}) },
  };
}

/** The offer `h` makes, or null when it says nothing a session could be about. */
export function readSentOffer(h: SentIn, id: string, apps?: unknown): SentArrival {
  const name = sentAppName(h.from, apps);
  const sent: SentSource = { name, ...(h.from ? { app: h.from } : {}), ...(h.back ? { back: h.back } : {}), ...(h.url ? { url: h.url } : {}) };
  if (h.kind === "page" && h.url) {
    const page = h.url.length + h.title.length + 1 <= TAKE_LIMITS.card ? `${h.title}\n${h.url}` : cut(h.title, TAKE_LIMITS.card);
    return { id, title: h.title, kind: "brainstorm", cards: [page, ...(h.text ? [cut(h.text, TAKE_LIMITS.card)] : [])], left: 0, sent };
  }
  const o = sentOutline(h, `Text from ${name ?? "another app"}`);
  const all = o.sections.flatMap((s) => s.parts);
  const cards = all.slice(0, TAKE_LIMITS.cards).map((p) => cut(p.done ? `Done: ${p.text}` : p.text, TAKE_LIMITS.card));
  return { id, title: o.title, kind: "brainstorm", cards, left: all.length - cards.length, sent };
}

export const sentFrom = (s: SentSource): string => s.name ?? "another app";
/** What the button back to the source says, or null when there is no way back. */
export function sourceLabel(s: SentSource): string | null {
  if (s.url) return sourceOpenLabel({ kind: "page", url: s.url });
  return s.back && s.app ? (s.name ? `Open in ${s.name}` : "Open it") : null;
}

/** The little this needs of `mini`, so a test can stand in for the shell. */
export interface SourceHost {
  openView(o: { app: string; view: string; params: unknown }): void;
  send(r: { intent: string; data: Record<string, unknown> }): Promise<unknown>;
}
/** Open the source: a page the way every link opens, anything else in the app the host named. A problem comes back in words. */
export async function openSource(s: SentSource, host: SourceHost): Promise<string | null> {
  try {
    if (s.url) await host.send({ intent: "open.url", data: { url: s.url } });
    else if (s.app && s.back) host.openView({ app: s.app, view: s.back.view, params: s.back.params });
    return null;
  } catch (e) { return `It could not be opened: ${e instanceof Error ? e.message : String(e)}`; }
}

/** What a send cannot be used for, in words. */
export const sentProblem = (reason: "empty" | "link" | "picture", name: string | null): string =>
  reason === "picture" ? `The picture ${name ?? "the other app"} sent could not be opened, so it was not offered.` :
  reason === "link" ? `Creative takes web pages only, so what ${name ?? "the other app"} sent was not offered.` : `There were no words in what ${name ?? "the other app"} sent.`;
