// The sites an organisation lets an agent act on: how its published list (`agent.domains`, CONTRACT § 4 "Org policy") is read. The mirror
// of crates/mini-host/src/policy/agent_sites.rs; both are checked against sdk/js/contract/agentSites.cases.json, so the host, the Browser
// and the Portal cannot disagree. Pure functions, no imports.
//
// The list gives access, so an entry never allows more than it plainly says, and one that is not understood allows nothing and is named:
//
//   shop.example            that host, over http or https and at any port. A path after it is left out, as it always was
//   *.shop.example          the hosts under it, not the host itself
//   https://shop.example/   that host over https at its usual port, and nothing else. The same for http, and for `*.` after either
//   shop.example:443        the same as https://shop.example (443 is the port of https), and :80 the same as http://shop.example
//   shop.example.           shop.example: the dot at the end only says that the name is whole
//   münchen.example         xn--mnchen-3ya.example, the way an address spells it
//
// Left alone, so it allows nothing: another port, a whole address with a page after the site (Mini cannot hold an agent to one page), a user
// name, a star anywhere else, and a name that an address would spell as a different one (one with a full-width letter, `0x7f.1`).

export interface AgentSites {
  /** What was understood, each in its one spelling: `[http://|https://][*.]host`. */
  sites: string[];
  /** The entries that allow nothing because they are not understood, as they were published. */
  unread: string[];
}

/** The spaces both readers take off. `\s` alone would also take U+FEFF, which Rust keeps, and leave U+0085. */
const ENDS = /^(?:[^\S\uFEFF]|\x85)+|(?:[^\S\uFEFF]|\x85)+$/g;
/** English letters only: `toLowerCase` would also turn the Kelvin sign into a k. */
const lower = (s: string) => s.replace(/[A-Z]+/g, (x) => x.toLowerCase());
const plain = (s: string) => !/[\u0080-\uffff]/.test(s);

/** A host name the way an address spells it, or undefined when it is no name, or an address would make another name of it. */
function hostName(name: string): string | undefined {
  const labels = name.split(".");
  if (name.includes("*") || labels.includes("")) return undefined;
  let host: string;
  try { host = new URL(`https://${name}/`).hostname; } catch { return undefined; }
  const spelled = host.split(".");
  const same = spelled.length === labels.length && labels.every((l, i) => (plain(l) ? spelled[i] === l : !!spelled[i]?.startsWith("xn--")));
  return same ? host : undefined;
}

/** One entry in its one spelling, or undefined when it is not understood. */
export function agentSite(entry: string): string | undefined {
  const m = /^(?:(https?):\/\/)?(\*\.)?([^/]*)(\/[\s\S]*)?$/.exec(lower(entry.replace(ENDS, "")));
  if (!m) return undefined;
  const [, said, under = "", place = "", path = "/"] = m;
  const [, name = "", dot = "", port] = /^([\s\S]*?)(\.?)(?::(\d+))?$/.exec(place) ?? [];
  const usual = port === undefined ? said : port === "443" ? "https" : port === "80" ? "http" : "";
  if (usual === "" || (said && usual !== said)) return undefined; // another port says something else than a site does
  if (path !== "/" && (usual || dot || !plain(name))) return undefined;
  const host = hostName(name);
  return host && `${usual ? `${usual}://` : ""}${under}${host}`;
}

/** The published value of `agent.domains`. With neither `sites` nor `unread` there is no list, and an agent may act anywhere. */
export function readAgentSites(published: unknown): AgentSites {
  const sites = new Set<string>(), unread = new Set<string>();
  for (const x of Array.isArray(published) ? published : []) {
    const entry = typeof x === "string" ? x.replace(ENDS, "") : JSON.stringify(x);
    if (!entry) continue;
    const site = typeof x === "string" ? agentSite(entry) : undefined;
    if (site) sites.add(site); else unread.add(entry);
  }
  return { sites: [...sites], unread: [...unread] };
}

/** Whether there is a list at all. One where nothing is understood still is one: it allows no site. */
export const limitsAgent = (list: AgentSites): boolean => list.sites.length > 0 || list.unread.length > 0;

/** Do `sites` (from `readAgentSites`) have the site of `url`? `only`: they do, but over another scheme or port, and this is the entry. */
export function agentMayUse(sites: readonly string[], url: string): { yes: boolean; only?: string } {
  let u: URL;
  try { u = new URL(url); } catch { return { yes: false }; }
  const host = u.hostname.replace(/\.$/, "");
  let only: string | undefined;
  for (const site of sites) {
    const [, scheme, under, name = ""] = /^(?:(https?):\/\/)?(\*\.)?(.*)$/.exec(site) ?? [];
    if (under ? !host.endsWith(`.${name}`) : host !== name) continue;
    if (!scheme || (u.protocol === `${scheme}:` && !u.port)) return { yes: true };
    only ??= `${scheme}://${host}`;
  }
  return { yes: false, ...(only ? { only } : {}) };
}
