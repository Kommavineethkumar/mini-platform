// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { OpenPartnerShare, PartnerShares, ShareWithPartner } from "./sections/PartnerReview";
import { describe, expect, it, vi } from "vitest";
import { deliveryLabel, findReference, normList, normOpened, normPreview, normRecord, openErrorText } from "./partnerShare";

describe("findReference", () => {
  it("finds the reference inside the message the origin sends", () => {
    const body = "Alice shared “Launch plan” with you for review (read-only).\n\nOpen it from Partner reviews on your portal: mini-share:a.test/psh_abc-1\n";
    expect(findReference(body)).toBe("mini-share:a.test/psh_abc-1");
    expect(findReference("mini-share:localhost:8443/psh_X_9")).toBe("mini-share:localhost:8443/psh_X_9");
  });
  it("returns null for anything that is not a reference", () => {
    for (const t of ["", "hello", "mini-share:a.test/", "mini-share:a.test/abc", "https://a.test/psh_1", "mini-share:/psh_1"]) expect(findReference(t)).toBeNull();
  });
});

describe("normalisers treat the answer as untrusted", () => {
  it("preview: keeps known fields, drops junk blockers", () => {
    const p = normPreview({
      recipient: { address: "user:u2@b.test", portal: "b.test" }, allowed: true,
      blockers: [{ code: "share_exists", message: "x" }, null, { code: 3 }],
      leavesNow: { to: "user:u2@b.test", body: "ref" },
      leavesOnEachOpen: { title: "T", kind: "report", content: "c", bytes: 1, sharedBy: "Alice", extra: "no" },
      staysHome: ["The project", 5], cannotRecall: "once copied…",
    });
    expect(p.blockers).toEqual([{ code: "share_exists", message: "x" }]);
    expect(p.staysHome).toEqual(["The project"]);
    expect(p.leavesOnEachOpen).toEqual({ title: "T", kind: "report", content: "c", bytes: 1, sharedBy: "Alice" });
    expect(normPreview(null).allowed).toBe(false);
  });
  it("record: unknown states fall back safely", () => {
    const r = normRecord({ id: "psh_1", state: "weird", delivery: { state: "teleported", attempts: "3" }, openCount: 2 });
    expect(r.state).toBe("live");
    expect(r.delivery).toEqual({ state: "unknown" });
    expect(r.openCount).toBe(2);
    expect(normRecord({ state: "revoked", revokedAt: 5, delivery: { state: "retrying", attempts: 2 } })).toMatchObject({ state: "revoked", revokedAt: 5, delivery: { state: "retrying", attempts: 2 } });
  });
  it("list and opened", () => {
    const l = normList({ pilot: { enabled: true, canEdit: "yes" }, shares: [{ id: "a" }] });
    expect(l.pilot.enabled).toBe(true);
    expect(l.pilot.canEdit).toBe(false);
    expect(l.shares.map((s) => s.id)).toEqual(["a"]);
    const o = normOpened({ share: { id: "psh_1", origin: "a.test", title: "T", content: "c", readOnly: false } });
    expect(o.readOnly).toBe(true);
    expect(o.kind).toBe("note");
  });
});

describe("words", () => {
  it("delivery and open errors read plainly", () => {
    expect(deliveryLabel({ state: "retrying", attempts: 3 }).label).toBe("Retrying (3 tries)");
    expect(deliveryLabel({ state: "failed" }).kind).toBe("danger");
    expect(openErrorText("share_revoked", "f")).toMatch(/stopped access/);
    expect(openErrorText("share_unavailable", "f")).toMatch(/not available/);
    expect(openErrorText("other", "fallback")).toBe("fallback");
  });
});

const shareFixture = vi.hoisted(() => ({
  confirm: vi.fn(),
  account: "account",
  list: vi.fn(),
  transport: vi.fn(),
  revoke: vi.fn(async () => ({})),
  setPilot: vi.fn(async () => ({})),
  toast: vi.fn(),
  open: vi.fn(),
  create: vi.fn(async () => ({})),
  preview: vi.fn(async (_org: string, input: { recipient: string }) => ({
    recipient: { address: input.recipient, portal: "partner.test" }, allowed: true, blockers: [],
    leavesNow: { to: input.recipient, body: "preview only" },
    leavesOnEachOpen: { title: "Fixture", kind: "note", bytes: 1 },
    staysHome: [], cannotRecall: "Already copied text cannot be recalled.",
  })),
}));
vi.mock("./host", async original => {
  const host = await original<typeof import("./host")>();
  return { ...host, mini: { portal: { request: shareFixture.transport } } };
});
vi.mock("./session", () => ({ useSession: () => ({ account: shareFixture.account, me: { user: { id: "owner" } }, org: { id: "org" } }) }));
vi.mock("./portal", async original => ({ ...(await original<object>()), getAccount: () => shareFixture.account, previewPartnerShare: shareFixture.preview, createPartnerShare: shareFixture.create, openPartnerShare: shareFixture.open, partnerShares: shareFixture.list, revokePartnerShare: shareFixture.revoke, setPartnerPilot: shareFixture.setPilot }));
vi.mock("./kitx", async original => ({ ...(await original<object>()), confirmDialog: shareFixture.confirm, toast: shareFixture.toast }));

it.each(["edit", "cancel", "confirm", "wrong receipt", "missing receipt"] as const)("checks the exact partner share review after %s", async (action) => {
  shareFixture.preview.mockClear(); shareFixture.create.mockReset(); shareFixture.confirm.mockReset();
  shareFixture.toast.mockClear();
  shareFixture.create.mockResolvedValue(action === "missing receipt" ? {} : normRecord({
    id: "psh_fixture", state: "live", snapshotId: "snapshot",
    recipient: action === "wrong receipt" ? "user:usr_other@partner.test" : "user:usr_fixture@partner.test",
    delivery: { state: "pending" },
  }));
  let answer!: (choice: boolean) => void;
  const held = new Promise<boolean>(resolve => { answer = resolve; });
  shareFixture.confirm.mockReturnValue(held);
  const root = document.body.appendChild(document.createElement("div"));
  const close = vi.fn();
  const button = (label: string) => {
    const item = [...document.body.querySelectorAll("button")].find(item => item.textContent?.trim() === label);
    if (!item) throw new Error(`Missing button ${label}`);
    return item;
  };
  try {
    await act(() => render(h(ShareWithPartner, {
      snap: { id: "snapshot", kind: "note", title: "Fixture", authorId: "owner", createdAt: 1 }, onClose: close,
    }), root));
    const fields = [...document.body.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")];
    const [recipient, note] = fields;
    if (!recipient || !note) throw new Error("Missing share fields");
    const type = (field: typeof recipient, value: string) => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); };
    await act(() => { type(recipient, "user:usr_fixture@partner.test"); type(note, "Reviewed note"); });
    await act(async () => { button("Preview").click(); });
    await vi.waitFor(() => expect(button("Share").disabled).toBe(false));
    await act(() => { const share = button("Share"); share.click(); if (action === "confirm") share.click(); });
    await act(async () => {
      if (action === "edit") type(note, "New private wording");
      if (action === "cancel") button("Cancel").click();
      answer(true);
      await held;
    });
    if (action === "edit" || action === "cancel") {
      expect(shareFixture.create).not.toHaveBeenCalled();
    } else {
      expect(shareFixture.confirm).toHaveBeenCalledTimes(1);
      expect(shareFixture.create).toHaveBeenCalledExactlyOnceWith("org", { snapshotId: "snapshot", recipient: "user:usr_fixture@partner.test", note: "Reviewed note" });
      await vi.waitFor(() => expect(shareFixture.toast).toHaveBeenCalled());
      if (action === "confirm") {
        expect(close).toHaveBeenCalledTimes(1);
        expect(shareFixture.toast).toHaveBeenCalledWith("Share recorded. Check delivery in the sharing record.", "ok");
      } else {
        expect(close).not.toHaveBeenCalled();
        expect(note.value).toBe("Reviewed note");
        expect(shareFixture.toast).toHaveBeenCalledWith("Portal did not confirm this share. Check the sharing record before trying again.", "error");
        expect(button("Share").disabled).toBe(true);
        if (action === "missing receipt") {
          const editor = document.body.querySelector('[role="dialog"][aria-label="Share with a partner"]');
          const scrim = editor?.previousElementSibling;
          if (!(scrim instanceof HTMLElement) || !scrim.classList.contains("mini-scrim")) throw new Error("Missing share backdrop");
          await act(() => scrim.click());
          expect(close).not.toHaveBeenCalled();
          expect(note.value).toBe("Reviewed note");
          const match = { id: "psh_earlier", snapshotId: "snapshot", recipient: "user:usr_fixture@partner.test", createdBy: { id: "owner" }, createdAt: 1, state: "live", delivery: { state: "delivered" } };
          const actual = await vi.importActual<typeof import("./portal")>("./portal");
          actual.clearPortalGetCache("account");
          shareFixture.transport.mockReset()
            .mockResolvedValueOnce({ shares: [{ ...match, id: "psh_other", createdBy: { id: "different" } }] })
            .mockResolvedValueOnce({ shares: [match] });
          shareFixture.list.mockReset().mockImplementation(actual.partnerShares);
          await act(() => button("Check sharing record").click());
          await vi.waitFor(() => expect(document.body.textContent).toContain("No matching live share is visible"));
          await act(() => { const check = button("Check sharing record"); check.click(); check.click(); });
          await vi.waitFor(() => expect(document.body.textContent).toContain("Matching share found"));
          expect(document.body.textContent).toContain("That record’s delivery: Delivered.");
          expect(document.body.textContent).toContain("This does not confirm your latest share attempt.");
          expect(shareFixture.list.mock.calls).toEqual([["org", "account"], ["org", "account"]]);
          expect(shareFixture.transport.mock.calls).toEqual([
            ["account", "GET", "/orgs/org/partner-shares", undefined],
            ["account", "GET", "/orgs/org/partner-shares", undefined],
          ]);
          actual.clearPortalGetCache("account");
          shareFixture.transport.mockReset();
          expect(shareFixture.create).toHaveBeenCalledTimes(1);
          expect(note.value).toBe("Reviewed note");
          expect(close).not.toHaveBeenCalled();
        }
      }
    }
  } finally {
    answer(false);
    await act(() => render(null, root));
    root.remove();
  }
});

it("keeps a delayed partner snapshot out of the newly selected share", async () => {
  const old = "mini-share:partner.test/psh_old";
  const next = "mini-share:partner.test/psh_next";
  const opened = (title: string) => normOpened({ share: { title, id: title, origin: "partner.test", kind: "note", content: "fixture", readOnly: true } });
  let finish!: (value: ReturnType<typeof opened>) => void;
  const pending = new Promise<ReturnType<typeof opened>>(resolve => { finish = resolve; });
  shareFixture.open.mockReset().mockImplementation((reference: string) => reference === old ? pending : Promise.resolve(opened("New snapshot")));
  const root = document.body.appendChild(document.createElement("div"));
  const show = (initial: string) => act(() => render(h(OpenPartnerShare, { initial, Body: () => null }), root));
  try {
    await show(old);
    await vi.waitFor(() => expect(shareFixture.open).toHaveBeenCalledWith(old));
    await show(next);
    await vi.waitFor(() => expect(root.textContent).toContain("New snapshot"));
    await act(async () => { finish(opened("Old snapshot")); await pending; });
    expect(root.textContent).toContain("New snapshot");
    expect(root.textContent).not.toContain("Old snapshot");
    expect(shareFixture.open.mock.calls).toEqual([[old], [next]]);
  } finally {
    finish(opened("Old snapshot"));
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["switch account", "unmount", "confirm"] as const)("keeps the partner revoke review scoped when the user will %s", async mode => {
  shareFixture.account = "account";
  shareFixture.confirm.mockReset();
  shareFixture.revoke.mockClear();
  shareFixture.list.mockResolvedValue(normList({
    pilot: { enabled: true }, shares: [{ id: "psh_fixture", recipient: "user:usr_fixture@partner.test", title: "Fixture", state: "live" }],
  }));
  let answer!: (choice: boolean) => void;
  const held = new Promise<boolean>(resolve => { answer = resolve; });
  shareFixture.confirm.mockReturnValue(held);
  const root = document.body.appendChild(document.createElement("div"));
  const revoke = () => [...root.querySelectorAll("button")].find(button => button.textContent === "Revoke");
  try {
    await act(() => render(h(PartnerShares, {}), root));
    await vi.waitFor(() => expect(revoke()).toBeTruthy());
    await act(() => { const target = revoke(); target?.click(); if (mode === "confirm") target?.click(); });
    if (mode === "switch account") shareFixture.account = "other";
    if (mode === "unmount") await act(() => render(null, root));
    await act(async () => { answer(true); await held; });
    if (mode === "confirm") {
      expect(shareFixture.confirm).toHaveBeenCalledTimes(1);
      expect(shareFixture.revoke).toHaveBeenCalledExactlyOnceWith("org", "psh_fixture");
    } else {
      expect(shareFixture.revoke).not.toHaveBeenCalled();
    }
  } finally {
    shareFixture.account = "account";
    answer(false);
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["cancel", "confirm", "switch"] as const)("reviews disabling organisation-wide partner access before %s", async mode => {
  shareFixture.account = "account";
  shareFixture.confirm.mockReset();
  shareFixture.setPilot.mockClear();
  shareFixture.list.mockResolvedValue(normList({ pilot: { enabled: true, canEdit: true }, shares: [] }));
  let answer!: (choice: boolean) => void;
  const held = new Promise<boolean>(resolve => { answer = resolve; });
  shareFixture.confirm.mockReturnValue(held);
  const root = document.body.appendChild(document.createElement("div"));
  const toggle = () => root.querySelector<HTMLButtonElement>('[role="switch"]');
  try {
    await act(() => render(h(PartnerShares, {}), root));
    await vi.waitFor(() => expect(toggle()?.disabled).toBe(false));
    expect(toggle()?.getAttribute("aria-checked")).toBe("true");
    await act(() => { toggle()?.click(); toggle()?.click(); });
    expect(shareFixture.setPilot).not.toHaveBeenCalled();
    expect(shareFixture.confirm).toHaveBeenCalledTimes(1);
    expect(shareFixture.confirm.mock.calls[0]?.[0]?.body).toContain("every partner share");
    if (mode === "switch") shareFixture.account = "other";
    await act(async () => { answer(mode !== "cancel"); await held; });
    if (mode === "confirm") expect(shareFixture.setPilot).toHaveBeenCalledExactlyOnceWith("org", false);
    else expect(shareFixture.setPilot).not.toHaveBeenCalled();
  } finally {
    shareFixture.account = "account";
    answer(false);
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["matching", "opposite", "missing"] as const)("reports a %s partner-access reply truthfully and reloads without writing again", async mode => {
  shareFixture.account = "account";
  shareFixture.confirm.mockReset().mockResolvedValue(true);
  shareFixture.setPilot.mockReset().mockResolvedValue(mode === "missing" ? {} : { pilot: { enabled: mode === "opposite" } });
  shareFixture.toast.mockClear();
  const kit = await import("./kitx");
  const run = vi.spyOn(kit, "run").mockImplementationOnce(async (what, task, after) => {
    const result = await task();
    shareFixture.toast(typeof what.done === "function" ? what.done(result) : what.done, "ok");
    await after?.();
    return true;
  });
  shareFixture.list.mockReset().mockResolvedValue(normList({ pilot: { enabled: true, canEdit: true }, shares: [] }));
  const root = document.body.appendChild(document.createElement("div"));
  const toggle = () => root.querySelector<HTMLButtonElement>('[role="switch"]');
  try {
    await act(() => render(h(PartnerShares, {}), root));
    await vi.waitFor(() => expect(toggle()?.disabled).toBe(false));
    await act(() => toggle()?.click());
    await vi.waitFor(() => expect(shareFixture.list).toHaveBeenCalledTimes(2));
    expect(shareFixture.setPilot).toHaveBeenCalledExactlyOnceWith("org", false);
    if (mode === "matching") expect(shareFixture.toast).toHaveBeenCalledWith(expect.stringContaining("Partner review is off"), "ok");
    else {
      expect(shareFixture.toast).toHaveBeenCalledWith("Portal did not confirm the partner access change. Checking the current setting without trying again.", "error");
      expect(shareFixture.toast.mock.calls.some(call => call[1] === "ok")).toBe(false);
    }
  } finally {
    run.mockRestore();
    shareFixture.setPilot.mockReset().mockResolvedValue({});
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["exact", "different", "still live"] as const)("reports a revocation only when the receipt is %s", async mode => {
  shareFixture.account = "account";
  const row = { id: "psh_fixture", snapshotId: "snapshot", recipient: "user:usr_fixture@partner.test", title: "Fixture", state: "live" };
  shareFixture.confirm.mockReset().mockResolvedValue(true);
  shareFixture.list.mockReset().mockResolvedValue(normList({ pilot: { enabled: true }, shares: [row] }));
  shareFixture.revoke.mockReset().mockResolvedValue({ share: { ...row, id: mode === "different" ? "psh_other" : row.id, state: mode === "still live" ? "live" : "revoked" } });
  shareFixture.toast.mockClear();
  const kit = await import("./kitx");
  const run = vi.spyOn(kit, "run").mockImplementationOnce(async (what, task, after) => {
    const result = await task();
    shareFixture.toast(typeof what.done === "function" ? what.done(result) : what.done, "ok");
    await after?.();
    return true;
  });
  const root = document.body.appendChild(document.createElement("div"));
  const revoke = () => [...root.querySelectorAll("button")].find(button => button.textContent === "Revoke");
  try {
    await act(() => render(h(PartnerShares, {}), root));
    await vi.waitFor(() => expect(revoke()).toBeTruthy());
    await act(() => revoke()?.click());
    await vi.waitFor(() => expect(shareFixture.list).toHaveBeenCalledTimes(2));
    expect(shareFixture.revoke).toHaveBeenCalledExactlyOnceWith("org", row.id);
    if (mode === "exact") expect(shareFixture.toast).toHaveBeenCalledWith("Revoked. The next open is refused.", "ok");
    else {
      expect(shareFixture.toast).toHaveBeenCalledWith("Portal did not confirm that share was revoked. Checking the sharing record without trying again.", "error");
      expect(shareFixture.toast.mock.calls.some(call => call[1] === "ok")).toBe(false);
    }
  } finally {
    run.mockRestore();
    shareFixture.revoke.mockReset().mockResolvedValue({});
    await act(() => render(null, root));
    root.remove();
  }
});

it("explains that turning partner review back on restores eligible shares but not individually revoked ones", async () => {
  shareFixture.account = "account";
  shareFixture.confirm.mockReset().mockResolvedValue(false);
  shareFixture.setPilot.mockClear();
  shareFixture.list.mockReset().mockResolvedValue(normList({ pilot: { enabled: false, canEdit: true }, shares: [] }));
  const root = document.body.appendChild(document.createElement("div"));
  const toggle = () => root.querySelector<HTMLButtonElement>('[role="switch"]');
  try {
    await act(() => render(h(PartnerShares, {}), root));
    await vi.waitFor(() => expect(toggle()?.disabled).toBe(false));
    expect(toggle()?.getAttribute("aria-checked")).toBe("false");
    await act(async () => { toggle()?.click(); });
    expect(shareFixture.confirm).toHaveBeenCalledTimes(1);
    const body = shareFixture.confirm.mock.calls[0]?.[0]?.body;
    expect(body).toContain("Eligible partner shares can be opened again");
    expect(body).toContain("Individually revoked shares stay revoked.");
    expect(shareFixture.setPilot).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("opens only the finished manual partner reference, including activation in the composition-end turn", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const final = "mini-share:partner.test/psh_final";
  shareFixture.open.mockReset().mockResolvedValue(normOpened({ share: { title: "Verified fixture note", id: "fixture", origin: "partner.test", kind: "note", content: "fixture", readOnly: true } }));
  try {
    await act(() => render(h(OpenPartnerShare, { Body: () => null }), root));
    const input = root.querySelector<HTMLInputElement>('input[aria-label="Share reference"]');
    const open = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Open");
    if (!input || !open) throw new Error("Missing partner reference controls");
    const type = (text: string) => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); };
    await act(() => type("mini-share:partner.test/psh_original"));
    await act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      type("partial");
      open.click();
    });
    await act(() => open.click());
    expect(shareFixture.open).not.toHaveBeenCalled();
    await act(() => {
      input.value = final;
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      open.click();
    });
    await vi.waitFor(() => expect(shareFixture.open).toHaveBeenCalledExactlyOnceWith(final));
    expect(root.textContent).toContain("Verified fixture note");
  } finally {
    await act(() => render(null, root));
    root.remove();
    shareFixture.open.mockReset();
  }
});
