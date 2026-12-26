// Opening a meeting's links as one tab group in the Browser, with a fake client: no real Browser, no sleeping.
import { describe, expect, it, vi } from "vitest";
import { MEETING_GROUP_FALLBACK, MEETING_LINKS_MAX } from "../src/meetingLinks";
import { openLinksAsGroup, openLinksMessage, type OpenedLinks, type OpenLinksClient } from "../src/openLinks";

type Answer = ((n: number) => unknown) | Error | Record<string, unknown> | string | null;

/** What a call carries: an address to open, or the groups to make. */
type CallInput = { url: string; groups: Array<{ name: string; tabIds: string[] }> };

/** A client whose answers are scripted per action: a value, an Error to throw, or a function of the call number (from 1). */
function fake(answers: Record<string, Answer | Answer[]>, openView: () => void = () => {}) {
  const calls: Array<{ action: string; input: CallInput }> = [];
  const seen: Record<string, number> = {};
  const invoke = vi.fn(async (action: string, input: unknown) => {
    calls.push({ action, input: input as CallInput });
    const n = (seen[action] ?? 0) + 1;
    seen[action] = n;
    const a = answers[action];
    const one = Array.isArray(a) ? a[Math.min(n, a.length) - 1] : a;
    const out = typeof one === "function" ? (one as (n: number) => unknown)(n) : one;
    if (out instanceof Error) throw out;
    return out;
  });
  const view = vi.fn(openView);
  const of = (action: string) => calls.filter((c) => c.action === action);
  return { client: { invoke: invoke as unknown as OpenLinksClient["invoke"], openView: view }, invoke, view, calls, of };
}

const OPEN = "browser.open.v1";
const GROUP = "browser.tabs.group.v1";
const tab = (id: string) => ({ opened: true, tabId: id });
const grouped = (n: number, skipped: Array<{ id: string; reason: string }> = []) => ({ applied: { grouped: n, ungrouped: 0, skipped } });
const urls = (n: number) => Array.from({ length: n }, (_, i) => `https://a.example/${i + 1}`);
const noWait = () => vi.fn(async (_ms: number) => {});

describe("openLinksAsGroup", () => {
  it("opens the Browser first, waits, opens every link in order one at a time, then groups all the tabs once", async () => {
    const order: string[] = [];
    const f = fake({ [OPEN]: (n) => {
        order.push(`open${n}`);
        return tab(`t${n}`);
      }, [GROUP]: grouped(3) }, () => order.push("view"));
    const wait = vi.fn(async (ms: number) => void order.push(`wait${ms}`));
    const out = await openLinksAsGroup(f.client, urls(3), "Planning", () => true, wait);
    expect(f.view).toHaveBeenCalledTimes(1);
    expect(f.view).toHaveBeenCalledWith({ app: "dev.mini.browser", view: "main" });
    expect(order).toEqual(["view", "wait500", "open1", "open2", "open3"]);
    expect(f.of(OPEN).map((c) => c.input)).toEqual(urls(3).map((url) => ({ url })));
    expect(f.of(GROUP)).toEqual([{ action: GROUP, input: { groups: [{ name: "Planning", tabIds: ["t1", "t2", "t3"] }] } }]);
    expect(out).toEqual({ opened: 3, failed: 0, grouped: 3, stale: false });
    expect(openLinksMessage(out)).toBeNull();
  });

  it("counts a link the Browser refuses as failed, and groups only the tabs that did open", async () => {
    const f = fake({ [OPEN]: (n) => (n === 2 ? new Error("denied") : tab(`t${n}`)), [GROUP]: grouped(2) });
    const out = await openLinksAsGroup(f.client, urls(3), "Planning", () => true, noWait());
    expect(f.of(OPEN)).toHaveLength(3);
    expect(f.of(GROUP)[0].input).toEqual({ groups: [{ name: "Planning", tabIds: ["t1", "t3"] }] });
    expect(out).toEqual({ opened: 2, failed: 1, grouped: 2, stale: false });
    expect(openLinksMessage(out)).toBe("Opened 2 of 3 links. 1 couldn't be opened.");
  });

  it("counts an answer without a tab id, or with opened false, as failed", async () => {
    const answers = [tab("t1"), { opened: true }, { opened: false, tabId: "x" }, { opened: true, tabId: "" }, "nope", null];
    const f = fake({ [OPEN]: (n) => answers[n - 1], [GROUP]: grouped(1) });
    const out = await openLinksAsGroup(f.client, urls(6), "Planning", () => true, noWait());
    expect(f.of(OPEN)).toHaveLength(6);
    expect(f.of(GROUP)[0].input.groups[0].tabIds).toEqual(["t1"]);
    expect(out).toEqual({ opened: 1, failed: 5, grouped: 1, stale: false });
  });

  it("stops after one open that did not answer when nothing has opened yet, with no group call", async () => {
    const f = fake({ [OPEN]: Object.assign(new Error("The shell did not answer within 30 s"), { code: "timeout" }) });
    const out = await openLinksAsGroup(f.client, urls(5), "Planning", () => true, noWait());
    expect(f.of(OPEN)).toHaveLength(1);
    expect(f.of(GROUP)).toHaveLength(0);
    expect(out).toEqual({ opened: 0, failed: 5, grouped: 0, stale: false });
    expect(openLinksMessage(out)).toBe("Couldn't open any of the links. Try again, or open them yourself.");
  });

  it("still tries the other links when the first one is blocked by the organisation", async () => {
    const f = fake({
      [OPEN]: (n) => (n === 1 ? Object.assign(new Error("blocked"), { code: "denied_by_rule" }) : tab(`t${n}`)),
      [GROUP]: grouped(2),
    });
    const out = await openLinksAsGroup(f.client, urls(3), "Planning", () => true, noWait());
    expect(f.of(OPEN)).toHaveLength(3);
    expect(f.of(GROUP)[0].input).toEqual({ groups: [{ name: "Planning", tabIds: ["t2", "t3"] }] });
    expect(out).toEqual({ opened: 2, failed: 1, grouped: 2, stale: false });
    expect(openLinksMessage(out)).toBe("Opened 2 of 3 links. 1 couldn't be opened.");
  });

  it("tries every link when each one is refused, and does not blame the Browser being off", async () => {
    const f = fake({ [OPEN]: Object.assign(new Error("bad address"), { code: "invalid_input" }) });
    const out = await openLinksAsGroup(f.client, urls(4), "Planning", () => true, noWait());
    expect(f.of(OPEN)).toHaveLength(4);
    expect(f.of(GROUP)).toHaveLength(0);
    expect(out).toEqual({ opened: 0, failed: 4, grouped: 0, stale: false });
    expect(openLinksMessage(out)).not.toContain("turned on");
  });

  it("never sends anything but plain https addresses to the Browser", async () => {
    const bad = ["http://a.example/1", "javascript:alert(1)", "file:///etc/passwd", "https://user:pw@a.example/x", "https://u@a.example/x", "not a url", "", `https://a.example/${"x".repeat(2100)}`];
    const f = fake({ [OPEN]: (n) => tab(`t${n}`), [GROUP]: grouped(1) });
    const out = await openLinksAsGroup(f.client, [bad[0], "https://ok.example/1", ...bad.slice(1)].slice(0, MEETING_LINKS_MAX), "Planning", () => true, noWait());
    expect(f.of(OPEN).map((c) => c.input)).toEqual([{ url: "https://ok.example/1" }]);
    expect(out).toEqual({ opened: 1, failed: MEETING_LINKS_MAX - 1, grouped: 1, stale: false });
  });

  it("makes no call when no address is a plain https one", async () => {
    const f = fake({ [OPEN]: tab("t1"), [GROUP]: grouped(1) });
    const out = await openLinksAsGroup(f.client, ["http://a.example/1", "https://u:p@a.example/"], "Planning", () => true, noWait());
    expect(f.invoke).not.toHaveBeenCalled();
    expect(f.view).not.toHaveBeenCalled();
    expect(out).toEqual({ opened: 0, failed: 2, grouped: 0, stale: false });
  });

  it("carries on when the Browser view cannot be opened", async () => {
    const f = fake({ [OPEN]: (n) => tab(`t${n}`), [GROUP]: grouped(2) }, () => { throw new Error("no such view"); });
    const out = await openLinksAsGroup(f.client, urls(2), "Planning", () => true, noWait());
    expect(f.view).toHaveBeenCalledTimes(1);
    expect(out).toEqual({ opened: 2, failed: 0, grouped: 2, stale: false });
  });

  it("retries the ids skipped as not found once, after a short wait, with only those ids", async () => {
    const f = fake({ [OPEN]: (n) => tab(`t${n}`), [GROUP]: [grouped(1, [{ id: "t2", reason: "not_found" }, { id: "t3", reason: "not_found" }]), grouped(2)] });
    const wait = noWait();
    const out = await openLinksAsGroup(f.client, urls(3), "Planning", () => true, wait);
    expect(wait.mock.calls.map((c) => c[0])).toEqual([500, 300]);
    expect(f.of(GROUP).map((c) => c.input)).toEqual([
      { groups: [{ name: "Planning", tabIds: ["t1", "t2", "t3"] }] },
      { groups: [{ name: "Planning", tabIds: ["t2", "t3"] }] },
    ]);
    expect(out).toEqual({ opened: 3, failed: 0, grouped: 3, stale: false });
  });

  it("does not retry ids skipped because they are pinned or snoozed", async () => {
    const f = fake({ [OPEN]: (n) => tab(`t${n}`), [GROUP]: grouped(1, [{ id: "t2", reason: "pinned" }, { id: "t3", reason: "snoozed" }]) });
    const wait = noWait();
    const out = await openLinksAsGroup(f.client, urls(3), "Planning", () => true, wait);
    expect(f.of(GROUP)).toHaveLength(1);
    expect(wait.mock.calls.map((c) => c[0])).toEqual([500]);
    expect(out).toEqual({ opened: 3, failed: 0, grouped: 1, stale: false });
    expect(openLinksMessage(out)).toBe("The links are open, but some couldn't be put in the group.");
  });

  it("retries only once when an id is still not found", async () => {
    const f = fake({ [OPEN]: (n) => tab(`t${n}`), [GROUP]: grouped(0, [{ id: "t1", reason: "not_found" }]) });
    const out = await openLinksAsGroup(f.client, urls(1), "Planning", () => true, noWait());
    expect(f.of(GROUP)).toHaveLength(2);
    expect(out).toEqual({ opened: 1, failed: 0, grouped: 0, stale: false });
    expect(openLinksMessage(out)).toBe("The links are open, but they couldn't be put in a group.");
  });

  it("leaves the tabs open and never throws when the group call fails", async () => {
    const f = fake({ [OPEN]: (n) => tab(`t${n}`), [GROUP]: new Error("boom") });
    const out = await openLinksAsGroup(f.client, urls(2), "Planning", () => true, noWait());
    expect(f.of(GROUP)).toHaveLength(1);
    expect(out).toEqual({ opened: 2, failed: 0, grouped: 0, stale: false });
    expect(openLinksMessage(out)).toBe("The links are open, but they couldn't be put in a group.");
  });

  it("makes no call at all when the screen has already moved on", async () => {
    const f = fake({ [OPEN]: tab("t1"), [GROUP]: grouped(1) });
    const out = await openLinksAsGroup(f.client, urls(3), "Planning", () => false, noWait());
    expect(f.view).not.toHaveBeenCalled();
    expect(f.invoke).not.toHaveBeenCalled();
    expect(out).toEqual({ opened: 0, failed: 0, grouped: 0, stale: true });
    expect(openLinksMessage(out)).toBeNull();
  });

  it("stops opening when the screen moves on, but still groups the tabs already open, once", async () => {
    let live = true;
    const f = fake({ [OPEN]: (n) => { if (n === 2) live = false; return tab(`t${n}`); }, [GROUP]: grouped(2, [{ id: "zzz", reason: "not_found" }]) });
    const out = await openLinksAsGroup(f.client, urls(4), "Planning", () => live, noWait());
    expect(f.of(OPEN)).toHaveLength(2);
    expect(f.of(GROUP)).toHaveLength(1);
    expect(f.of(GROUP)[0].input).toEqual({ groups: [{ name: "Planning", tabIds: ["t1", "t2"] }] });
    expect(out).toEqual({ opened: 2, failed: 0, grouped: 2, stale: true });
    expect(openLinksMessage(out)).toBeNull();
  });

  it("skips the retry when the screen moves on while waiting for it", async () => {
    let live = true;
    const f = fake({ [OPEN]: (n) => tab(`t${n}`), [GROUP]: grouped(0, [{ id: "t1", reason: "not_found" }]) });
    const wait = vi.fn(async (ms: number) => { if (ms === 300) live = false; });
    const out = await openLinksAsGroup(f.client, urls(1), "Planning", () => live, wait);
    expect(f.of(GROUP)).toHaveLength(1);
    expect(out.stale).toBe(true);
    expect(openLinksMessage(out)).toBeNull();
  });

  it("never sends more than the most links allowed", async () => {
    const f = fake({ [OPEN]: (n) => tab(`t${n}`), [GROUP]: grouped(MEETING_LINKS_MAX) });
    const out = await openLinksAsGroup(f.client, urls(12), "Planning", () => true, noWait());
    expect(MEETING_LINKS_MAX).toBe(8);
    expect(f.of(OPEN)).toHaveLength(8);
    expect(out.opened).toBe(8);
  });

  it("makes no call when there are no links", async () => {
    const f = fake({});
    const out = await openLinksAsGroup(f.client, [], "Planning", () => true, noWait());
    expect(f.view).not.toHaveBeenCalled();
    expect(f.invoke).not.toHaveBeenCalled();
    expect(out).toEqual({ opened: 0, failed: 0, grouped: 0, stale: false });
    expect(openLinksMessage(out)).toBeNull();
  });

  it("cuts a long name to 40 characters and falls back for a blank one", async () => {
    const long = `  ${"x".repeat(60)}  `;
    const f = fake({ [OPEN]: (n) => tab(`t${n}`), [GROUP]: grouped(1) });
    await openLinksAsGroup(f.client, urls(1), long, () => true, noWait());
    await openLinksAsGroup(f.client, urls(1), "   ", () => true, noWait());
    expect(f.of(GROUP)[0].input.groups[0].name).toBe("x".repeat(40));
    expect(f.of(GROUP)[1].input.groups[0].name).toBe(MEETING_GROUP_FALLBACK);
  });
});

describe("openLinksMessage", () => {
  const r = (o: Partial<OpenedLinks>): OpenedLinks => ({ opened: 0, failed: 0, grouped: 0, stale: false, ...o });
  it("says nothing when all is well or the screen moved on", () => {
    expect(openLinksMessage(r({ opened: 3, grouped: 3 }))).toBeNull();
    expect(openLinksMessage(r({ opened: 1, failed: 2, stale: true }))).toBeNull();
  });
  it("says what went wrong in plain words", () => {
    expect(openLinksMessage(r({ failed: 3 }))).toBe("Couldn't open any of the links. Try again, or open them yourself.");
    expect(openLinksMessage(r({ opened: 2, failed: 1, grouped: 2 }))).toBe("Opened 2 of 3 links. 1 couldn't be opened.");
    expect(openLinksMessage(r({ opened: 2, grouped: 0 }))).toBe("The links are open, but they couldn't be put in a group.");
    expect(openLinksMessage(r({ opened: 2, failed: 1, grouped: 0 }))).toBe("Opened 2 of 3 links. 1 couldn't be opened. They couldn't be put in a group.");
  });
});
