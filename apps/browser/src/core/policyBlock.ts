// Pre-mended in the Browser (Labs, core setting `labs.premended`; design hub settings.html#premended and the flow STA-08
// "Blocked by org policy": the message names the organization and the policy area, and no workaround is offered; LABS-BUILT.md
// "Pre-mended"). Today a tab whose address the organization's policy stops shows a bare card (orgPolicy.ts `blockFor`: a title
// and one sentence). With the lab on, the page area shows the three-part card instead, and these are its words:
//   ① what happened: whose policy stopped it and its area, as the Portal names areas (Browser, blocked sites; Browser, https
//     only; Agent, sites the agent may work on), with the site's name;
//   ② what is safe, only where it holds: "nothing was sent" only when Mini stopped the tab before it asked for the address
//     (`Blocked.before`). A redirect or a link followed inside a page is stopped after the engine reached it, so the card
//     only says the page was closed;
//   ③ the one thing to do, and a button only where pressing it does something the policy allows: "Open the https address"
//     for an http address under https only (the same button the card already had, only on a press). A blocked site and a
//     site the agent may not work on get no button at all: there is no way around an organization's policy.
// The policy key and the address sit behind Details. Pure: no preact, no SDK.
import type { Blocked } from "../orgPolicy";

export interface PolicyBlockCard {
  why: Blocked["why"];
  title: string;
  /** ① What happened. */
  happened: string;
  /** ② What is safe; only where it is true. */
  safe?: string;
  /** ③ The one thing to do. */
  todo: string;
  /** The one button, when pressing something the policy allows can help (only https only has one). */
  action?: { fix: "https"; label: string; url: string };
  /** The policy key and the address, behind Details. */
  details: string;
}

/** The organization's policy key for each kind of stop (CONTRACT § 4 "Org policy"). */
export const POLICY_KEY: Record<Blocked["why"], string> = {
  blocked_domain: "browser.blockedDomains",
  https_only: "browser.httpsOnly",
  agent_domain: "agent.domains",
};

/** The area of the organization's policy, as the Portal and the shell's cards name it. */
export const POLICY_AREA: Record<Blocked["why"], string> = {
  blocked_domain: "Browser, blocked sites",
  https_only: "Browser, https only",
  agent_domain: "Agent, sites the agent may work on",
};

const site = (host: string) => host.replace(/^www\./, "") || "this site";

/** The three-part card for a tab the organization's policy stopped. `agent`: the tab is one an agent drives. */
export function policyBlockCard(b: Blocked, ctx: { agent?: boolean } = {}): PolicyBlockCard {
  const host = site(b.host);
  const area = POLICY_AREA[b.why];
  const told = ctx.agent ? "The agent was told. " : "";
  const details = `Policy: ${POLICY_KEY[b.why]}\nAddress: ${b.url}`;
  if (b.why === "https_only") {
    const upgrade = b.upgrade && /^https:\/\//i.test(b.upgrade) ? b.upgrade : undefined;
    return {
      why: b.why, title: b.title, details,
      happened: `Your organisation only allows sites that open over https, and this address starts with http. This is your organisation’s policy for ${area}.`,
      safe: b.before ? "Mini did not open the http address, so nothing was sent over a connection that isn’t secure." : "Mini closed the page, so nothing more goes over a connection that isn’t secure from this tab.",
      todo: upgrade ? `${told}Open the https address if ${host} has one.` : `${told}If you need this site, ask your organisation.`,
      ...(upgrade ? { action: { fix: "https" as const, label: "Open the https address", url: upgrade } } : {}),
    };
  }
  if (b.why === "agent_domain") {
    const unread = b.unread?.length ? `\nEntries Mini can't read, so they allow nothing: ${b.unread.slice(0, 5).map((x) => x.slice(0, 200)).join(", ")}${b.unread.length > 5 ? `, and ${b.unread.length - 5} more` : ""}` : "";
    return {
      why: b.why, title: b.title, details: details + unread,
      happened: `Your organisation limits the sites the agent may work on, and ${b.only ? `its list has ${host} only as ${b.only}` : `${host} is not on its list`}. This is your organisation’s policy for ${area}.`,
      safe: b.before ? `The agent’s tab never opened ${host}, so the agent did nothing there.` : `Mini closed the page, so the agent can do nothing more on ${host} in this tab.`,
      todo: `${told}If the agent needs ${host}, ask your organisation.`,
    };
  }
  return {
    why: b.why, title: b.title, details,
    happened: `Your organisation blocks ${host} in the Browser. This is your organisation’s policy for ${area}.`,
    safe: b.before ? `Mini stopped before opening it, so nothing was sent to ${host}.` : `Mini closed the page, so nothing more goes to ${host} from this tab.`,
    todo: `${told}If you need ${host}, ask your organisation.`,
  };
}
