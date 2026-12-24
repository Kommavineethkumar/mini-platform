// App pictures (Labs): Start's "Your apps" shows each app's own first screen, small, in place of a letter, so the app you want is
// found by how it looks. Lovable and most app galleries on Dribbble show a picture of each project; Builder can show the real
// thing instead of a screenshot, because it already holds each app's one HTML file.
// The picture is safe by construction: its scripts are taken out, it runs in a sandbox with nothing allowed (no scripts, no
// forms, no navigation, no same origin), and a content policy stops it from loading anything from the network. So a picture
// shows the markup and styles the app starts with, never what its scripts would draw later. Pure: no I/O, no DOM.

import { ICONS } from "@mini/kit/src/icons";
import { ACCENT_COLOURS, isHex, readStyle } from "./app/look";

export const PICTURES_SETTING = "labsAppPictures";

export const picturesOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[PICTURES_SETTING] === true;

/** At most this many apps get a picture, newest first; the rest keep their letter. Each picture reads one saved app. */
export const MAX_PICTURES = 12;

/** A picture of one app: the document to draw and the app's own accent colour, when it names one. */
export interface AppPicture {
  doc: string;
  accent?: string;
}

/** Nothing leaves the picture: inline styles and data: pictures only. */
const POLICY = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">`;

/** The app's `--accent` when it sets one to a plain colour (#rgb, #rrggbb or #rrggbbaa). */
export function accentOf(html: string): string | undefined {
  const m = /--accent\s*:\s*(#[0-9a-f]{3}(?:[0-9a-f]{3}(?:[0-9a-f]{2})?)?)\b/i.exec(html);
  return m ? m[1].toLowerCase() : undefined;
}

/**
 * The document a picture draws: the app with its scripts, frames, embeds and event attributes taken out, its base and refresh
 * tags dropped, and the content policy first in its head.
 */
export function pictureDoc(html: string): string {
  const quiet = html
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<script\b[^>]*>/gi, "")
    .replace(/<(iframe|object|embed|frame|frameset|portal)\b[\s\S]*?(<\/\1\s*>|\/?>)/gi, "")
    .replace(/<(base|link)\b[^>]*>/gi, "")
    .replace(/<meta\b[^>]*http-equiv[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  if (/<head\b[^>]*>/i.test(quiet)) return quiet.replace(/<head\b[^>]*>/i, (head) => `${head}${POLICY}`);
  return `${POLICY}${quiet}`;
}

/** A picture of an app from its html, or undefined when there is nothing to draw. */
export function pictureOf(html: string | undefined): AppPicture | undefined {
  if (!html?.trim()) return undefined;
  const accent = accentOf(html);
  return { doc: pictureDoc(html), ...(accent ? { accent } : {}) };
}

/** At most this many apps show their own icon and colour, newest first; the rest show their first letter. */
export const MAX_MARKS = 60;

/** What an app is recognised by on Start: the icon its header names and its own accent colour. */
export interface AppMark { icon?: string; accent?: string }

/** An app's mark, or undefined when it has neither an icon Mini knows nor a colour of its own. */
export function markOf(app: { html: string; header: { icon: string } } | undefined): AppMark | undefined {
  if (!app) return undefined;
  const icon = Object.hasOwn(ICONS, app.header.icon) ? app.header.icon : undefined;
  const style = readStyle(app.html);
  const accent = !style ? accentOf(app.html) : isHex(style.accent) ? style.accent.toLowerCase() : ACCENT_COLOURS[style.accent].light[0];
  return icon || accent ? { ...(icon ? { icon } : {}), ...(accent ? { accent } : {}) } : undefined;
}
