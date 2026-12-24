// @vitest-environment happy-dom
// Partner review (PTL-22): the partner's comments, which arrive as messages in the share's direct message, shown on the
// sharing record to the person who shared it, and the plain fact that a share has no end date.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { normList, partnerReplies } from "./partnerShare";

const fx = vi.hoisted(() => ({ list: vi.fn(), history: vi.fn(), go: vi.fn(), target: null as unknown, closed: 0, viewer: "owner" }));
vi.mock("./session", () => ({ useSession: () => ({ account: "acct", me: { user: { id: fx.viewer } }, org: { id: "acct/org" }, go: fx.go }) }));
vi.mock("./portal", async (orig) => ({ ...(await orig<typeof import("./portal")>()), getAccount: () => "acct", partnerShares: fx.list }));
vi.mock("./host", async (orig) => {
  const messages = {
    at(t: unknown) { fx.target = t; return messages; },
    open(id: string) { return { id, history: () => fx.history(id), close: () => { fx.closed++; } }; },
  };
  return { ...(await orig<typeof import("./host")>()), mini: { messages, on: () => () => {}, activeInterval: () => () => {}, onActive: () => () => {} } };
});
import { PartnerShares } from "./sections/PartnerReview";

const MARA = "user:mara@riverbend.example";
const dateInRecord = (ms: number) => new Date(ms).toLocaleString(undefined, {
  year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});
const share = (over: Record<string, unknown> = {}) => ({
  id: "psh_1", snapshotId: "snap", title: "Atlas retro", recipient: MARA, conversationId: "dm_1", createdBy: { id: "owner", name: "Owner" },
  createdAt: 1_000, state: "live", revokedAt: null, revokedBy: null, openCount: 1, lastOpenedAt: 2_000, delivery: { state: "delivered" }, ...over,
});

describe("partnerReplies", () => {
  it("keeps only the partner's own messages since the share, oldest first", () => {
    const list = partnerReplies([
      { id: "m3", from: MARA, at: 3_000, body: "One question on page 2." },
      { id: "m1", from: "user:owner", at: 1_500, body: "Here it is" },
      { id: "m0", from: MARA, at: 500, body: "Before the share" },
      { id: "m2", from: MARA, at: 2_000, body: "Looks good." },
      { id: "n1", from: "system:federation", at: 2_500, body: "x", notice: { code: "not_delivered" } },
      { pending: true, clientId: "k", from: MARA, at: 4_000, body: "queued" },
      null,
    ], MARA, 1_000);
    expect(list.map((m) => m.id)).toEqual(["m2", "m3"]);
    expect(partnerReplies([{ id: "a", from: MARA, at: 2, body: "x" }, { id: "b", from: MARA, at: 3, body: "y" }], MARA, 0, 1).map((m) => m.id)).toEqual(["b"]);
  });
});

const root = document.createElement("div");
afterEach(() => { act(() => render(null, root)); root.remove(); fx.list.mockReset(); fx.history.mockReset(); fx.go.mockReset(); fx.viewer = "owner"; });
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (label: string) => {
  const b = [...root.querySelectorAll("button")].find((x) => x.textContent?.trim() === label);
  if (!b) throw new Error(`Missing ${label}`);
  return b;
};

describe("the sharing record", () => {
  it.each([false, true])("distinguishes a saved share from message delivery and access (partner review enabled: %s)", async enabled => {
    fx.list.mockResolvedValue(normList({ pilot: { enabled, canEdit: false }, shares: [
      share({ id: "psh_failed", delivery: { state: "failed", error: "Fixture partner message could not be delivered." } }),
      share({ id: "psh_unknown", delivery: { state: "unknown" } }),
      share({ id: "psh_waiting", delivery: { state: "pending" } }),
      share({ id: "psh_delivered", delivery: { state: "delivered" } }),
      share({ id: "psh_revoked", state: "revoked", delivery: { state: "delivered" } }),
      share({ id: "psh_gone", state: "snapshot_gone", delivery: { state: "delivered" } }),
      share({ id: "", delivery: { state: "unknown" } }),
    ] }));
    document.body.append(root);
    await act(() => render(h(PartnerShares, null), root));
    await settle();
    const rows = [...root.querySelectorAll('ul[aria-label="Partner shares"] > li')];
    expect(rows).toHaveLength(7);
    for (const [index, delivery] of ["Not delivered", "Unknown", "Waiting to send", "Delivered", "Delivered", "Delivered", "Unknown"].entries()) {
      const row = rows[index];
      expect(row?.textContent).toContain(delivery);
      const recorded = ["Share recorded", "Share recorded", "Share recorded", "Share recorded", "Revoked", "Snapshot gone", "Share status unknown"];
      expect(row?.textContent).toContain(recorded[index]);
      expect(row?.textContent).not.toContain("Can open");
      expect(row?.querySelector('button[aria-expanded]')?.textContent).toBe("Replies");
    }
    expect(rows[0]?.textContent).toContain("Fixture partner message could not be delivered.");
    expect(root.querySelector('button[role="switch"]')?.getAttribute("aria-checked")).toBe(String(enabled));
    expect(fx.list).toHaveBeenCalledExactlyOnceWith("acct/org", "acct");
    expect(fx.history).not.toHaveBeenCalled();
    expect(fx.go).not.toHaveBeenCalled();
  });

  it("describes both read-only reply controls with their exact visible sharing record", async () => {
    const newest = Date.UTC(2025, 3, 1, 12);
    const older = Date.UTC(2025, 0, 1, 12);
    const data = normList({ pilot: { enabled: true, canEdit: false },
      shares: [share({ createdAt: older }), share({ id: "psh_repeat", createdAt: newest }),
        share({ id: "psh_other_owner", createdBy: { id: "other", name: "Other" }, conversationId: "other-dm" })] });
    fx.list.mockResolvedValue(data);
    fx.history.mockResolvedValue([{ id: "m1", seq: 1, from: MARA, at: newest + 1_000, body: "Shared reply fixture" }]);
    document.body.append(root);
    await act(() => render(h(PartnerShares, null), root));
    await settle();
    const rows = [...root.querySelectorAll('ul[aria-label="Partner shares"] > li')];
    const description = (control: Element | undefined) => (control?.getAttribute("aria-describedby") ?? "").split(" ")
      .map(id => document.getElementById(id)?.textContent).join(" ");
    expect(rows).toHaveLength(3);
    expect(rows[2]?.querySelector("button[aria-expanded]")).toBeNull();
    const replies = rows.slice(0, 2).map(row => row.querySelector<HTMLButtonElement>("button[aria-expanded]"));
    expect(replies.map(reply => description(reply ?? undefined))).toEqual([
      `Atlas retro ${MARA} ${dateInRecord(older)}`, `Atlas retro ${MARA} ${dateInRecord(newest)}`,
    ]);
    expect(fx.history).not.toHaveBeenCalled();
    await act(() => { replies[1]?.click(); });
    await settle();
    const open = button("Open the conversation");
    expect(description(open)).toBe(`Atlas retro ${MARA} ${dateInRecord(newest)}`);
    expect(fx.history).toHaveBeenCalledExactlyOnceWith("dm_1");
    expect(fx.go).not.toHaveBeenCalled();
    await act(() => open.click());
    expect(fx.go).toHaveBeenCalledExactlyOnceWith("messages", { conversation: "dm_1" });
  });

  it("distinguishes sharing records at the same month, day and time in different years", async () => {
    const prior = Date.UTC(2025, 11, 4, 14, 30), current = Date.UTC(2026, 11, 4, 14, 30);
    fx.list.mockResolvedValue(normList({ pilot: { enabled: true, canEdit: false }, shares: [
      share({ id: "psh_current", createdAt: current }), share({ id: "psh_prior", createdAt: prior }),
      share({ id: "psh_missing", createdAt: 0 }),
    ] }));
    fx.history.mockResolvedValue([{ id: "m1", seq: 1, from: MARA, at: prior + 60_000, body: "Earlier reply" },
      { id: "m2", seq: 2, from: MARA, at: current + 60_000, body: "Later reply" }]);
    document.body.append(root);
    await act(() => render(h(PartnerShares, null), root));
    await settle();
    const rows = [...root.querySelectorAll('ul[aria-label="Partner shares"] > li')];
    const description = (control: Element | null | undefined) => (control?.getAttribute("aria-describedby") ?? "").split(" ")
      .map(id => document.getElementById(id)?.textContent).filter(Boolean).join(" ");
    const dates = rows.map(row => row.querySelector('span[id$="-time"]')?.textContent);
    expect(dates).toEqual([dateInRecord(current), dateInRecord(prior), ""]);
    const toggles = rows.map(row => row.querySelector<HTMLButtonElement>("button[aria-expanded]"));
    expect(toggles.map(description)).toEqual([
      `Atlas retro ${MARA} ${dateInRecord(current)}`, `Atlas retro ${MARA} ${dateInRecord(prior)}`, `Atlas retro ${MARA}`,
    ]);
    expect(fx.history).not.toHaveBeenCalled();
    await act(() => { toggles[0]?.click(); });
    await settle();
    expect(rows[0]?.textContent).toContain("Later reply");
    expect(rows[0]?.textContent).not.toContain("Earlier reply");
    expect(description(button("Open the conversation"))).toBe(`Atlas retro ${MARA} ${dateInRecord(current)}`);
    expect(fx.history).toHaveBeenCalledExactlyOnceWith("dm_1");
    expect(fx.go).not.toHaveBeenCalled();
  });

  it("shows the partner's comments to the person who shared it, and opens the conversation", async () => {
    fx.list.mockResolvedValue(normList({ pilot: { enabled: true, canEdit: true }, shares: [share()], cannotRecall: "Copies cannot be recalled." }));
    fx.history.mockResolvedValue([{ id: "m1", from: "user:owner", at: 1_100, body: "Snapshot sent" }, { id: "m2", from: MARA, at: 5_000, body: "Looks good. One question on page 2." }]);
    document.body.append(root);
    await act(async () => { render(h(PartnerShares, null), root); });
    await settle();
    expect(root.textContent).toContain("it opens until it is revoked");
    expect(fx.history).not.toHaveBeenCalled();
    await act(async () => { button("Replies").click(); });
    await settle();
    expect(fx.history).toHaveBeenCalledWith("dm_1");
    expect(fx.target).toEqual({ account: "acct", org: "org" });
    expect(root.textContent).toContain("Looks good. One question on page 2.");
    expect(root.textContent).not.toContain("Snapshot sent");
    expect(fx.closed).toBeGreaterThan(0);
    await act(async () => { button("Open the conversation").click(); });
    expect(fx.go).toHaveBeenCalledWith("messages", { conversation: "dm_1" });
  });

  it("clears a previous viewer's sharing record before loading for a new viewer", async () => {
    const previous = normList({ pilot: { enabled: true, canEdit: true }, shares: [share()], cannotRecall: "Previous policy." });
    const next = normList({ pilot: { enabled: false, canEdit: false }, shares: [], cannotRecall: "Current policy." });
    let finish!: (value: typeof next) => void;
    const held = new Promise<typeof next>((resolve) => { finish = resolve; });
    fx.list.mockResolvedValueOnce(previous).mockReturnValueOnce(held);
    fx.history.mockResolvedValue([{ id: "reply", from: MARA, at: 5_000, body: "Previous viewer's reply." }]);
    document.body.append(root);
    try {
      await act(async () => { render(h(PartnerShares, null), root); });
      await settle();
      await act(async () => { button("Replies").click(); });
      await settle();
      expect(root.textContent).toContain("Atlas retro");
      expect(root.textContent).toContain("Previous viewer's reply.");

      fx.viewer = "replacement";
      await act(async () => { render(h(PartnerShares, null), root); });
      expect(root.textContent).not.toContain("Atlas retro");
      expect(root.textContent).not.toContain("Previous viewer's reply.");
      expect(fx.list).toHaveBeenCalledTimes(2);

      finish(next);
      await settle();
      expect(root.textContent).toContain("Nothing shared with partners");
      expect(root.textContent).toContain("Current policy.");
    } finally {
      finish(next);
    }
  });

  it("does not infer there are no partner replies from a bounded recent conversation page", async () => {
    fx.list.mockResolvedValue(normList({ pilot: { enabled: true, canEdit: true }, shares: [share()], cannotRecall: "x" }));
    fx.history.mockResolvedValue(Array.from({ length: 50 }, (_, i) => ({
      id: `recent-${i}`, seq: 20 + i, from: "user:owner", at: 5_000 + i, body: "Recent outgoing note",
    })));
    document.body.append(root);
    await act(() => render(h(PartnerShares, null), root));
    await settle();
    await act(() => button("Replies").click());
    await settle();
    expect(root.textContent, "only the recent conversation page was checked").toContain(`No replies from ${MARA} in the latest page.`);
    expect(root.textContent).toContain("Earlier replies may be in the conversation.");
    expect(root.textContent).not.toContain(`No replies from ${MARA} yet.`);
    expect(fx.history).toHaveBeenCalledExactlyOnceWith("dm_1");
    expect(fx.go).not.toHaveBeenCalled();
    await act(() => button("Open the conversation").click());
    expect(fx.go).toHaveBeenCalledExactlyOnceWith("messages", { conversation: "dm_1" });
  });

  it("says when the partner has not replied, and offers no replies for someone else's share", async () => {
    fx.list.mockResolvedValue(normList({ pilot: { enabled: true, canEdit: true }, shares: [share(), share({ id: "psh_2", title: "Other", conversationId: "dm_2", createdBy: { id: "someone", name: "Someone" } })], cannotRecall: "x" }));
    fx.history.mockResolvedValue([]);
    document.body.append(root);
    await act(async () => { render(h(PartnerShares, null), root); });
    await settle();
    expect([...root.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Replies")).toHaveLength(1);
    await act(async () => { button("Replies").click(); });
    await settle();
    expect(root.textContent).toContain(`No replies from ${MARA} yet.`);
  });
});
