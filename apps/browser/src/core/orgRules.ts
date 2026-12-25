// What an organization's published policy says about an address (CONTRACT § 4 "Org policy"), with nothing live in it: the Browser's view
// (../orgPolicy.ts) and its worker (../watch/worker.ts, which opens pages nobody is looking at) ask the same question. Pure.
import { isLocalHost } from "./url";

export type DownloadRule = "ask" | "allow" | "block";

export interface BrowserPolicy {
  /** The org whose policy this is (null: none applies). */
  org: string | null;
  httpsOnly: boolean;
  downloads: DownloadRule;
  blockedDomains: string[];
  /** `agent.domains`: where an agent may act. Empty = anywhere. Only agent tabs are held to it. */
  agentDomains: string[];
  /** `data.allowExport` is off: people may not take the organization's data out of its apps, so no tab moves to another workspace. */
  keepsPages?: true;
}

export const NO_POLICY: BrowserPolicy = { org: null, httpsOnly: false, downloads: "allow", blockedDomains: [], agentDomains: [] };

const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.trim().toLowerCase()).filter(Boolean) : []);

/**
 * An entry of the block list as the name an address is compared with. A site pasted with its `https://` or a dot at its end, or with
 * letters like ü (an address spells those `xn--…`), named no address at all, and the site stayed open without a word. Only the block
 * list is read this way: an entry of the agent's list that names nothing goes on allowing nothing.
 */
function blockedSite(entry: string): string {
  const [, any = "", site = ""] = /^(?:https?:\/\/)?(\*\.)?(.*)$/.exec(entry) ?? [];
  try {
    const u = new URL(`https://${site}`), name = u.hostname.replace(/\.$/, "");
    return name && (!u.port || u.port === "80") ? any + name : entry; // another port says more than a site does
  } catch { return entry; }
}

/** `GET /api/v1/policy` -> what the Browser reads from it. A key the org has not published is not enforced. */
export function parsePolicy(info: { org?: string | null; policy?: Record<string, Record<string, unknown>> } | null | undefined): BrowserPolicy {
  const p = info?.policy ?? {};
  const b = p.browser ?? {};
  const d = b.downloads;
  return {
    org: info?.org ?? null,
    httpsOnly: b.httpsOnly === true,
    // Outside an org, and for an org that has not decided, a download is the person's own business (as before this existed).
    downloads: d === "ask" || d === "block" || d === "allow" ? d : "allow",
    blockedDomains: [...new Set(list(b.blockedDomains).map(blockedSite))],
    agentDomains: list(p.agent?.domains),
    ...(p.data?.allowExport === false ? { keepsPages: true as const } : {}),
  };
}

// ---------------------------------------------------------------- domain lists

const bare = (h: string) => h.trim().toLowerCase().replace(/\.$/, "");

/**
 * Is `host` on a domain list? `example.com` is that site; for a block list it also covers every subdomain and `*.example.com` also
 * covers the bare domain (a blocked site stays blocked one label down). For an allow list (`agent.domains`) a plain entry is that
 * host only and `*.example.com` is its subdomains, the same as the host's own reader.
 */
export function listed(entries: string[], host: string, blockList: boolean): boolean {
  const h = bare(host);
  return entries.some((raw) => {
    const e = (raw.trim().toLowerCase().split("/")[0] ?? "");
    if (e.startsWith("*.")) { const r = e.slice(2); return h.endsWith(`.${r}`) || (blockList && h === r); }
    return h === e || (blockList && h.endsWith(`.${e}`));
  });
}

// ---------------------------------------------------------------- the verdict

export type Why = "blocked_domain" | "https_only" | "agent_domain";
export interface Blocked {
  why: Why;
  host: string;
  url: string;
  /** The card's title and text (also what an agent is told). */
  title: string;
  text: string;
  /** For https-only: the same address over https, when it is a sensible thing to offer. */
  upgrade?: string;
  /** Mini stopped the tab before it asked for this address (Pre-mended's "nothing was sent", core/policyBlock.ts). Unset when
   *  unsure, as for a redirect or a link followed inside a page, which the engine has already reached. */
  before?: boolean;
}

function parts(url: string): { scheme: string; host: string } | null {
  try { const u = new URL(url); return { scheme: u.protocol.replace(":", "").toLowerCase(), host: bare(u.hostname) }; } catch { return null; }
}

/** Would the organization's policy stop this address from opening? `agent`: it is an agent tab (or an agent's navigation). */
export function blockedBy(url: string, who: { agent?: boolean }, p: BrowserPolicy): Blocked | null {
  const u = parts(url);
  if (!u || (u.scheme !== "http" && u.scheme !== "https")) return null;
  const org = "Your organisation";
  if (p.blockedDomains.length && listed(p.blockedDomains, u.host, true)) {
    return { why: "blocked_domain", host: u.host, url, title: `${u.host} is blocked`, text: `${org} doesn't allow this site in the Browser.` };
  }
  if (p.httpsOnly && u.scheme === "http" && !isLocalHost(u.host)) {
    return {
      why: "https_only", host: u.host, url, title: `${u.host} isn't secure`,
      text: `${org} only allows sites that open over https. This address starts with http.`,
      upgrade: url.replace(/^http:/i, "https:"),
    };
  }
  if (who.agent && p.agentDomains.length && !listed(p.agentDomains, u.host, false)) {
    return { why: "agent_domain", host: u.host, url, title: `The agent may not act on ${u.host}`, text: `${org} limits the sites an agent may work on, and this one is not on its list.` };
  }
  return null;
}
