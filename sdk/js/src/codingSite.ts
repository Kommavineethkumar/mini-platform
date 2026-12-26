// `coding.site` v1 (docs/INTEGRATION.md): the address a command in Terminal serves at now, as that command printed it, so the Editor
// can offer to show the page beside the code. A frame link relayed by the shell: Terminal provides, the Editor consumes, and nothing
// is told while nobody is there.
//
//   link.publish(fitCodingSite(site));                        // the provider (Terminal)
//   link.on("state", (v) => offer(parseCodingSite(v)));       // the consumer (the Editor)
export const CODING_SITE_LINK = "coding.site";
export const CODING_SITE_VERSION = "1.0.0";
export const CODING_SITE_RANGE = "^1.0.0";
const URL_MAX = 300;

/** `url`: what opens. `label`: "localhost:5173", all that is shown. */
export interface CodingSite { url: string; label: string }
export interface CodingSiteState { v: 1; site: CodingSite | null }

/** This computer by one of its own names. */
const LOCAL = /^(?:localhost|(?:[a-z0-9-]+\.)+localhost|127(?:\.\d{1,3}){3}|\[::1\])$/;

/** The origin of a web page that this computer serves itself, or null for any other address. */
export function localOrigin(url: unknown): string | null {
  if (typeof url !== "string") return null;
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) && LOCAL.test(u.hostname) ? u.origin : null;
  } catch { return null; }
}

/** A plain page on this computer: no sign-in, no query and nothing after a #, since those can carry a key. */
function read(v: unknown): CodingSite | null {
  const url = (v as { url?: unknown } | null)?.url;
  if (typeof url !== "string" || url.length > URL_MAX || !localOrigin(url)) return null;
  const u = new URL(url);
  return u.username || u.password || u.search || u.hash ? null : { url: u.href, label: u.host };
}

/** The state to publish: these fields and no other, or no site when it is not one on this computer. */
export const fitCodingSite = (site: { url: string } | null): CodingSiteState => ({ v: 1, site: read(site) });
/** A provider's state, as the consumer reads it. Never throws. */
export const parseCodingSite = (v: unknown): CodingSite | null => {
  const s = v as { v?: unknown; site?: unknown } | null;
  return typeof s === "object" && s?.v === 1 ? read(s.site) : null;
};
