// A site that can't be shown inside Mini, in a tab of the browser Mini is shown in (`open.outside`, CONTRACT § 5). An app's own
// `window.open` would hand the pane's sandbox on to the new tab, where a site has no storage, signs nobody in and may refuse to open,
// so the shell opens it. Nothing of Mini goes along: no opener and no referrer.
import type { ShellApp } from "../api/client";

const URL_MAX = 8192;

/** The address as it was sent, when a browser tab may open it: http or https, nothing hidden in it. */
export function outsideUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > URL_MAX || !/^https?:\/\//i.test(raw) || /[\s\p{Cc}]/u.test(raw)) return null;
  try { return new URL(raw).hostname ? raw : null; } catch { return null; }
}

/** Only an app that came with Mini and shows web pages: for any other a website is asked about first (`asksForSite`, state/intents.ts). */
export const mayOpenOutside = (app: Pick<ShellApp, "firstParty" | "manifest"> | undefined): boolean =>
  !!app && app.firstParty !== false && !!app.manifest.capabilities?.some((c) => c.id === "host.webview");

/** `pressed`: the browser itself says that the person just pressed something in that pane. Anything else opens nothing. */
export function openOutside(app: Pick<ShellApp, "firstParty" | "manifest"> | undefined, url: string, pressed: boolean): boolean {
  if (!pressed || !mayOpenOutside(app)) return false;
  // `noopener` always answers null, so whether the browser held the tab back can't be told; right after a press it does not.
  window.open(url, "_blank", "noopener,noreferrer");
  return true;
}
