// Pre-mended in the Browser, STA-08 (settings.html#premended): a tab the organization's policy stopped says whose policy and
// its area, claims "nothing was sent" only when Mini stopped it before asking for the address, and offers no way around it.
import { afterEach, describe, expect, it } from "vitest";
import { blockFor, blockedTabs, enforceTab, NO_POLICY, type BrowserPolicy } from "../orgPolicy";
import { POLICY_KEY, policyBlockCard } from "./policyBlock";

const P: BrowserPolicy = { ...NO_POLICY, org: "org_acme", blockedDomains: ["social.example"], httpsOnly: true, agentDomains: ["docs.example"] };
afterEach(() => { blockedTabs.value = {}; });
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a block"); return v; };

describe("the words", () => {
  it("a blocked site: whose policy and its area, nothing was sent when stopped before, and no button", () => {
    const b = must(blockFor("https://www.social.example/feed", {}, P));
    const c = policyBlockCard({ ...b, before: true });
    expect(c.why).toBe("blocked_domain");
    expect(c.happened).toBe("Your organisation blocks social.example in the Browser. This is your organisation’s policy for Browser, blocked sites.");
    expect(c.safe).toBe("Mini stopped before opening it, so nothing was sent to social.example.");
    expect(c.todo).toBe("If you need social.example, ask your organisation.");
    expect(c.action).toBeUndefined();
    expect(c.details).toContain(POLICY_KEY.blocked_domain);
    expect(c.details).toContain("https://www.social.example/feed");
  });

  it("a redirect or a followed link (not known to be before) never claims nothing was sent", () => {
    const c = policyBlockCard(must(blockFor("https://social.example/", {}, P)));
    expect(c.safe).toBe("Mini closed the page, so nothing more goes to social.example from this tab.");
    expect(c.safe).not.toContain("nothing was sent");
  });

  it("https only: offers the https address, only as a button", () => {
    const c = policyBlockCard({ ...must(blockFor("http://docs.example/a?b=1", {}, P)), before: true });
    expect(c.happened).toContain("policy for Browser, https only");
    expect(c.safe).toBe("Mini did not open the http address, so nothing was sent over a connection that isn’t secure.");
    expect(c.todo).toBe("Open the https address if docs.example has one.");
    expect(c.action).toEqual({ fix: "https", label: "Open the https address", url: "https://docs.example/a?b=1" });
  });

  it("https only with no https address to offer: no button, ask the organisation", () => {
    const b = must(blockFor("http://docs.example/", {}, P));
    const c = policyBlockCard({ ...b, upgrade: undefined });
    expect(c.action).toBeUndefined();
    expect(c.todo).toBe("If you need this site, ask your organisation.");
  });

  it("a site the agent may not work on: the agent was told, no button", () => {
    const b = must(blockFor("https://shop.example/cart", { agent: true }, P));
    const c = policyBlockCard(b, { agent: true });
    expect(c.why).toBe("agent_domain");
    expect(c.happened).toBe("Your organisation limits the sites the agent may work on, and shop.example is not on its list. This is your organisation’s policy for Agent, sites the agent may work on.");
    expect(c.safe).toBe("Mini closed the page, so the agent can do nothing more on shop.example in this tab.");
    expect(policyBlockCard({ ...b, before: true }, { agent: true }).safe).toBe("The agent’s tab never opened shop.example, so the agent did nothing there.");
    expect(c.todo).toBe("The agent was told. If the agent needs shop.example, ask your organisation.");
    expect(c.action).toBeUndefined();
    expect(c.details).toContain("agent.domains");
  });

  it("says that the list has the site only over https, and names the entries Mini can't read behind Details", () => {
    const c = policyBlockCard(must(blockFor("http://shop.example/", { agent: true }, { ...P, httpsOnly: false, agentDomains: ["https://shop.example"], agentUnread: ["docs.example:8443"] })), { agent: true });
    expect(c.happened).toContain("its list has shop.example only as https://shop.example. ");
    expect(c.happened).not.toContain("8443");
    expect(c.details).toContain("Entries Mini can't read, so they allow nothing: docs.example:8443");
  });

  it("an agent tab stopped by a blocked site says the agent was told", () => {
    expect(policyBlockCard(must(blockFor("https://social.example/", { agent: true }, P)), { agent: true }).todo).toMatch(/^The agent was told\. /);
  });
});

describe("enforceTab remembers when Mini stopped the tab before it asked", () => {
  it("records before only when the caller says so", () => {
    expect(enforceTab({ id: "t1", url: "https://social.example/", agent: false }, P, { before: true })?.before).toBe(true);
    expect(blockedTabs.value.t1?.before).toBe(true);
    expect(enforceTab({ id: "t2", url: "https://social.example/", agent: false }, P)?.before).toBeUndefined();
    expect(blockedTabs.value.t2?.before).toBeUndefined();
  });

  it("an allowed address clears the record", () => {
    enforceTab({ id: "t1", url: "https://social.example/", agent: false }, P, { before: true });
    expect(enforceTab({ id: "t1", url: "https://docs.example/", agent: false }, P, { before: true })).toBeNull();
    expect(blockedTabs.value.t1).toBeUndefined();
  });
});
