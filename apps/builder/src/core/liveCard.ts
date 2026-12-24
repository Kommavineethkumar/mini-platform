// Labs: Live cards for websites (core setting `labs.sitecards`, off). "Live card" among the things to make: the person says which website
// and what they want to see, and the Browser opens that page with the card's dialog and their words in it (apps/browser/src/core/
// cardWish.ts), because only the Browser can read an open page. There they pick the parts or ask the agent, see the card and save it.
// Builder reads no page and keeps nothing. Pure.
export const LIVE_CARD_COMMAND = "labs.sitecards";
export const BROWSER = { app: "dev.mini.browser", view: "main" } as const;
export const MAX_WANT = 300;

/** Whether a command from the shell says the lab is on or off; null for any other command. */
export function liveCardWord(cmd: unknown): boolean | null {
  const c = cmd as { name?: unknown; args?: { on?: unknown } } | null;
  return c && typeof c === "object" && c.name === LIVE_CARD_COMMAND ? c.args?.on === true : null;
}

const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i;
/** A web address as people type one ("github.com/mini"), or null. No sign-in in it, and no address of this computer or network. */
export function siteAddress(raw: string): string | null {
  const s = raw.trim();
  if (!s || /\s/.test(s)) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^/]+:\d+(?:\/|$)/.test(s) ? s : `https://${s}`);
    return /^https?:$/.test(u.protocol) && HOST.test(u.hostname) && !u.username && !u.password && u.href.length <= 2000 ? u.href : null;
  } catch { return null; }
}
/** The website in a sentence ("a card for github.com with the checks"), to fill the address box. */
export function siteIn(words: string): string {
  for (const w of words.split(/\s+/)) { const t = w.replace(/^[("'<]+|[)"'>.,;:!?]+$/g, ""); if (/\.[a-z]{2}/i.test(t) && siteAddress(t)) return t; }
  return "";
}

/** What the Browser is opened with. */
export const liveCardTarget = (url: string, want: string) =>
  ({ ...BROWSER, params: { url, liveCard: [...want.replace(/\s+/g, " ").trim()].slice(0, MAX_WANT).join("") } });
