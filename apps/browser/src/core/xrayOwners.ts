// Labs: X-ray (browse.html#xray), grouped by company: "Heavy pages draw many threads, so it groups by company." The other
// sites a page reached (core/xray.ts) are folded under the company that runs them, with what each site is for, from
// Mini's own short list of well-known sites. A site not on the list stands alone, as before. Pure, and bundled: nothing
// is fetched or sent to learn who owns a site.
import type { SiteRow, Xray } from "./xray";

export type Purpose = "ads" | "analytics" | "tags" | "social" | "fonts" | "files" | "video" | "recording" | "errors" | "chat" | "payments" | "consent" | "comments" | "checks" | "marketing" | "experiments";

/** Registrable domain → [company, what the site is for]. Ownership as publicly known; kept short on purpose. */
const OWNERS: Record<string, [string, Purpose]> = {
  "doubleclick.net": ["Google", "ads"],
  "googlesyndication.com": ["Google", "ads"],
  "googleadservices.com": ["Google", "ads"],
  "googletagservices.com": ["Google", "ads"],
  "2mdn.net": ["Google", "ads"],
  "google-analytics.com": ["Google", "analytics"],
  "googletagmanager.com": ["Google", "tags"],
  "googleapis.com": ["Google", "files"],
  "gstatic.com": ["Google", "files"],
  "youtube.com": ["Google", "video"],
  "youtube-nocookie.com": ["Google", "video"],
  "ytimg.com": ["Google", "video"],
  "googlevideo.com": ["Google", "video"],
  "recaptcha.net": ["Google", "checks"],
  "facebook.net": ["Meta", "ads"],
  "facebook.com": ["Meta", "social"],
  "fbcdn.net": ["Meta", "files"],
  "instagram.com": ["Meta", "social"],
  "cdninstagram.com": ["Meta", "files"],
  "clarity.ms": ["Microsoft", "recording"],
  "adnxs.com": ["Microsoft", "ads"],
  "linkedin.com": ["Microsoft", "social"],
  "licdn.com": ["Microsoft", "files"],
  "amazon-adsystem.com": ["Amazon", "ads"],
  "cloudfront.net": ["Amazon", "files"],
  "amazonaws.com": ["Amazon", "files"],
  "twitter.com": ["X", "social"],
  "x.com": ["X", "social"],
  "twimg.com": ["X", "files"],
  "ads-twitter.com": ["X", "ads"],
  "tiktok.com": ["TikTok", "social"],
  "pinterest.com": ["Pinterest", "social"],
  "pinimg.com": ["Pinterest", "files"],
  "redditstatic.com": ["Reddit", "files"],
  "reddit.com": ["Reddit", "social"],
  "sc-static.net": ["Snap", "ads"],
  "snapchat.com": ["Snap", "social"],
  "demdex.net": ["Adobe", "ads"],
  "omtrdc.net": ["Adobe", "analytics"],
  "adobedtm.com": ["Adobe", "tags"],
  "typekit.net": ["Adobe", "fonts"],
  "bluekai.com": ["Oracle", "ads"],
  "addthis.com": ["Oracle", "social"],
  "criteo.com": ["Criteo", "ads"],
  "criteo.net": ["Criteo", "ads"],
  "taboola.com": ["Taboola", "ads"],
  "outbrain.com": ["Outbrain", "ads"],
  "adsrvr.org": ["The Trade Desk", "ads"],
  "pubmatic.com": ["PubMatic", "ads"],
  "rubiconproject.com": ["Magnite", "ads"],
  "openx.net": ["OpenX", "ads"],
  "casalemedia.com": ["Index Exchange", "ads"],
  "quantserve.com": ["Quantcast", "ads"],
  "scorecardresearch.com": ["Comscore", "analytics"],
  "hotjar.com": ["Hotjar", "recording"],
  "fullstory.com": ["FullStory", "recording"],
  "mixpanel.com": ["Mixpanel", "analytics"],
  "segment.com": ["Twilio", "analytics"],
  "segment.io": ["Twilio", "analytics"],
  "amplitude.com": ["Amplitude", "analytics"],
  "heapanalytics.com": ["Heap", "analytics"],
  "nr-data.net": ["New Relic", "errors"],
  "sentry.io": ["Sentry", "errors"],
  "datadoghq.com": ["Datadog", "errors"],
  "intercom.io": ["Intercom", "chat"],
  "intercomcdn.com": ["Intercom", "chat"],
  "zdassets.com": ["Zendesk", "chat"],
  "stripe.com": ["Stripe", "payments"],
  "stripe.network": ["Stripe", "payments"],
  "paypal.com": ["PayPal", "payments"],
  "paypalobjects.com": ["PayPal", "payments"],
  "cookielaw.org": ["OneTrust", "consent"],
  "onetrust.com": ["OneTrust", "consent"],
  "cookiebot.com": ["Usercentrics", "consent"],
  "vimeo.com": ["Vimeo", "video"],
  "vimeocdn.com": ["Vimeo", "video"],
  "cloudflare.com": ["Cloudflare", "files"],
  "cloudflareinsights.com": ["Cloudflare", "analytics"],
  "jsdelivr.net": ["jsDelivr", "files"],
  "disqus.com": ["Disqus", "comments"],
  "hubspot.com": ["HubSpot", "marketing"],
  "hs-scripts.com": ["HubSpot", "marketing"],
  "hs-analytics.net": ["HubSpot", "analytics"],
  "optimizely.com": ["Optimizely", "experiments"],
};

export const PURPOSE_WORDS: Record<Purpose, string> = {
  ads: "ads", analytics: "analytics", tags: "a tag manager", social: "social", fonts: "fonts", files: "files and code",
  video: "video", recording: "session recording", errors: "error reports", chat: "support chat", payments: "payments",
  consent: "a cookie banner", comments: "comments", checks: "bot checks", marketing: "marketing", experiments: "experiments",
};

/** Who runs a site, and what for, when Mini's list knows it. */
export function ownerOf(site: string): { company: string; purpose: Purpose } | null {
  const o = OWNERS[site.toLowerCase()];
  return o ? { company: o[0], purpose: o[1] } : null;
}

/** One line in the list: a company with the sites of it this page reached, or a site Mini doesn't know, alone. */
export interface OwnerRow {
  /** The company's name, or the site's own when Mini doesn't know who runs it. */
  name: string;
  known: boolean;
  /** The same company runs the page's own site (a company's own CDN, say): cutting it may break the page. */
  sameOwner: boolean;
  sites: SiteRow[];
  purposes: Purpose[];
  count: number;
  failed: number;
}

/** Other sites folded by company; known companies and lone sites sorted together by requests, the page's own company last. */
export function ownersOf(x: Xray, pageSite: string): OwnerRow[] {
  const pageOwner = pageSite ? ownerOf(pageSite)?.company : undefined;
  const by = new Map<string, OwnerRow>();
  for (const s of x.sites) {
    const o = ownerOf(s.site);
    const key = o ? `c:${o.company}` : `s:${s.site}`;
    const row = by.get(key) ?? { name: o?.company ?? s.site, known: !!o, sameOwner: !!o && o.company === pageOwner, sites: [], purposes: [], count: 0, failed: 0 };
    row.sites.push(s);
    if (o && !row.purposes.includes(o.purpose)) row.purposes.push(o.purpose);
    row.count += s.count;
    row.failed += s.failed;
    by.set(key, row);
  }
  for (const r of by.values()) r.sites.sort((a, b) => b.count - a.count || a.site.localeCompare(b.site));
  return [...by.values()].sort((a, b) => Number(a.sameOwner) - Number(b.sameOwner) || b.count - a.count || a.name.localeCompare(b.name));
}

/** A company's line: "ads and analytics, 2 sites, 1 failed". */
export function ownerDetail(r: OwnerRow): string {
  const words = r.purposes.map((p) => PURPOSE_WORDS[p]);
  const what = words.length <= 2 ? words.join(" and ") : `${words.slice(0, 2).join(", ")} and more`;
  const sites = r.sites.length > 1 ? `, ${r.sites.length} sites` : "";
  const failed = r.failed ? `, ${r.failed} failed` : "";
  return `${what}${sites}${failed}`;
}

/** "Google, ads" for a cut site Mini knows, else "". */
export function ownerNote(site: string): string {
  const o = ownerOf(site);
  return o ? `${o.company}, ${PURPOSE_WORDS[o.purpose]}` : "";
}

/** The line under the summary when the list grouped anything: "From 4 companies Mini knows, and 3 other sites." */
export function ownersLine(rows: OwnerRow[]): string {
  const known = rows.filter((r) => r.known).length;
  if (!known) return "";
  const alone = rows.length - known;
  const companies = `${known} ${known === 1 ? "company" : "companies"} Mini knows`;
  return alone ? `From ${companies}, and ${alone} other ${alone === 1 ? "site" : "sites"}.` : `From ${companies}.`;
}
