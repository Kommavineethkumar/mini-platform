// @vitest-environment happy-dom
// Prompt 46: the Workshop screen as each role meets it.
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Workshop } from "../src/ui/Workshop";
import { LocalWorkshopStore, type KvLike, type WorkshopMe, type WorkshopStore } from "../src/core/workshopStore";

const ASHA: WorkshopMe = { id: "u-asha", name: "Asha", role: "member" };
const BEN: WorkshopMe = { id: "u-ben", name: "Ben", role: "maintainer" };
const DEE: WorkshopMe = { id: "u-dee", name: "Dee", role: "viewer" };
const ROSTER = { [ASHA.id]: ASHA.role, [BEN.id]: BEN.role, [DEE.id]: DEE.role };
const NAMES = { [ASHA.id]: "Asha", [BEN.id]: "Ben", [DEE.id]: "Dee" };

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const memoryKv = (): KvLike => { const m = new Map<string, unknown>(); return { get: async (k) => m.get(k), set: async (k, v) => { m.set(k, v); } }; };
const open = (kv: KvLike, me: WorkshopMe) => LocalWorkshopStore.open({ kv, me, roster: ROSTER, names: NAMES });

async function show(store: WorkshopStore, onInstall?: (m: unknown) => void) {
  await act(async () => { render(h(Workshop, { store, onInstall }), root); });
  await settle();
}
const byLabel = (label: string) => root.querySelector(`[aria-label="${label}"]`) as HTMLElement | null;
const button = (name: string | RegExp) =>
  [...root.querySelectorAll("button")].find((b) => (typeof name === "string" ? (b.getAttribute("aria-label") ?? b.textContent) === name : name.test(b.getAttribute("aria-label") ?? b.textContent ?? ""))) as HTMLButtonElement | undefined;
const click = async (name: string | RegExp) => {
  const b = button(name);
  if (!b) throw new Error(`no button ${String(name)}`);
  await act(async () => { b.click(); });
  await settle();
};
const check = async (label: string) => {
  const box = byLabel(label) as HTMLInputElement;
  await act(async () => { box.checked = true; box.dispatchEvent(new Event("change", { bubbles: true })); });
};
const type = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
};
const text = () => root.textContent ?? "";

async function submitAs(store: WorkshopStore, version = "1.0.0", widen = false) {
  await show(store);
  await type(root.querySelector("#ws-version") as HTMLInputElement, version);
  if (widen) await check("Also read tickets from another site");
  await click("Run on fixture data");
  await click("Submit for review");
}
async function approveFirst(kv: KvLike) {
  const ben = await open(kv, BEN);
  await show(ben);
  await click(/^Review Support triage 1\.0\.0/);
  await check("Acknowledge storage.kv");
  await check("Acknowledge host.fs");
  await click("Approve");
  return ben;
}

describe("member: template → fixture → submit", () => {
  it("runs the template on fixture data, shows the frozen draft, submits it, and can withdraw it", async () => {
    const kv = memoryKv();
    await show(await open(kv, ASHA));
    expect(button("Submit for review")!.disabled).toBe(true);
    expect(byLabel("Fixture run")).toBeNull();
    await click("Run on fixture data");
    const steps = byLabel("Fixture run")!;
    expect(steps.textContent).toContain("triage.score.v1");
    expect(steps.textContent).toContain("passed");
    expect(text()).toMatch(/Frozen: version 1\.0\.0 · sha256 [0-9a-f]{12} · permissions storage\.kv, host\.fs/);
    expect(button("Submit for review")!.disabled).toBe(false);
    await click("Submit for review");
    expect(text()).toContain("Support triage 1.0.0 is waiting for review.");
    const mine = byLabel("My submissions")!;
    expect(mine.textContent).toContain("pending");
    expect(byLabel("Review queue")).toBeNull();
    await click("Withdraw Support triage 1.0.0");
    expect(byLabel("My submissions")!.textContent).toContain("withdrawn");
  });

  it("changing the version drops the old run, so only what ran can be submitted", async () => {
    await show(await open(memoryKv(), ASHA));
    await click("Run on fixture data");
    await type(root.querySelector("#ws-version") as HTMLInputElement, "1.0.1");
    expect(button("Submit for review")!.disabled).toBe(true);
    expect(byLabel("Fixture run")).toBeNull();
  });

  it("lets a member try a teammate's pending draft in the sandbox", async () => {
    const kv = memoryKv();
    const ben = await open(kv, BEN);
    await submitAs(ben); // a maintainer's submission is a teammate's draft to Asha
    render(null, root);
    await show(await open(kv, ASHA));
    expect(byLabel("Teammates' drafts")!.textContent).toContain("Support triage");
    await click("Try out Support triage 1.0.0");
    expect(byLabel("Try-out of Support triage")!.textContent).toContain("passed");
    expect(byLabel("Team catalog")!.textContent).toContain("No approved apps yet.");
  });
});

describe("maintainer: review gate", () => {
  it("keeps Approve off until every new permission is ticked by name, then approves into the catalog", async () => {
    const kv = memoryKv();
    await submitAs(await open(kv, ASHA));
    render(null, root);
    const ben = await open(kv, BEN);
    await show(ben);
    expect(byLabel("Review queue")!.textContent).toContain("Support triage");
    await click("Review Support triage 1.0.0");
    const review = byLabel("Review of Support triage 1.0.0")!;
    expect(review.textContent).toContain("First version of this app in the catalog.");
    expect(byLabel("Package contents")!.textContent).toContain("manifest.json");
    expect(byLabel("Permissions")!.textContent).toMatch(/storage\.kv.*new/);
    expect(button("Approve")!.disabled).toBe(true);
    await check("Acknowledge storage.kv");
    expect(button("Approve")!.disabled).toBe(true);
    await check("Acknowledge host.fs");
    expect(button("Approve")!.disabled).toBe(false);
    await click("Approve");
    expect(byLabel("Review queue")!.textContent).toContain("Nothing is waiting for review.");
    const cat = byLabel("Team catalog")!;
    expect(cat.textContent).toContain("Support triage");
    expect(cat.textContent).toContain("approved by Ben");
  });

  it("Reject needs a reason", async () => {
    const kv = memoryKv();
    await submitAs(await open(kv, ASHA));
    render(null, root);
    await show(await open(kv, BEN));
    await click("Review Support triage 1.0.0");
    expect(button("Reject")!.disabled).toBe(true);
    await type(root.querySelector("#ws-reason") as HTMLTextAreaElement, "Too broad for a first version");
    expect(button("Reject")!.disabled).toBe(false);
  });

  it("never offers Approve for the maintainer's own submission", async () => {
    const kv = memoryKv();
    const ben = await open(kv, BEN);
    await submitAs(ben);
    await click("Review Support triage 1.0.0");
    expect(byLabel("Review of Support triage 1.0.0")!.textContent).toContain("This is your own submission");
    await check("Acknowledge storage.kv");
    await check("Acknowledge host.fs");
    expect(button("Approve")!.disabled).toBe(true);
    expect(button("Reject")!.disabled).toBe(true);
  });

  it("installs from the catalog through the shell message", async () => {
    const kv = memoryKv();
    await submitAs(await open(kv, ASHA));
    render(null, root);
    await approveFirst(kv);
    const sent: { type: string; name: string; base64: string }[] = [];
    render(null, root);
    await show(await open(kv, ASHA), (m) => sent.push(m as never));
    await click("Install Support triage 1.0.0");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: "mini.builder.install", name: "Support triage" });
    expect(sent[0]!.base64.length).toBeGreaterThan(100);
  });
});

describe("rejected v2 and reload", () => {
  it("the author sees the reason, the catalog stays on v1, and a reload shows the same screen", async () => {
    const kv = memoryKv();
    await submitAs(await open(kv, ASHA));
    render(null, root);
    await approveFirst(kv);
    render(null, root);

    await submitAs(await open(kv, ASHA), "2.0.0", true);
    expect(byLabel("My submissions")!.textContent).toContain("2.0.0");
    render(null, root);

    await show(await open(kv, BEN));
    await click("Review Support triage 2.0.0");
    expect(byLabel("Review of Support triage 2.0.0")!.textContent).toContain("Replaces approved version 1.0.0.");
    expect(byLabel("Permissions")!.textContent).toMatch(/net\.fetch.*new/);
    expect(button("Approve")!.disabled).toBe(true);
    await type(root.querySelector("#ws-reason") as HTMLTextAreaElement, "Name the hosts it may reach");
    await click("Reject");
    render(null, root);

    const asAsha = async () => { await show(await open(kv, ASHA)); };
    await asAsha();
    expect(byLabel("My submissions")!.textContent).toContain("Rejected: Name the hosts it may reach");
    expect(byLabel("Team catalog")!.textContent).toContain("1.0.0");
    expect(byLabel("Team catalog")!.textContent).not.toContain("2.0.0");
    const before = byLabel("My submissions")!.textContent;
    render(null, root);
    await asAsha(); // reload: a brand new store over the same storage
    expect(byLabel("My submissions")!.textContent).toBe(before);
  });
});

describe("viewer: read only", () => {
  it("shows the catalog and statuses, with no way to submit, review or install, and says why", async () => {
    const kv = memoryKv();
    await submitAs(await open(kv, ASHA));
    render(null, root);
    await approveFirst(kv);
    render(null, root);
    await show(await open(kv, DEE));
    expect(text()).toContain("Member or Maintainer role");
    expect(byLabel("Team catalog")!.textContent).toContain("Support triage");
    expect(byLabel("Build from a template")).toBeNull();
    expect(byLabel("Review queue")).toBeNull();
    expect(button(/^Install/)).toBeUndefined();
    expect(button("Submit for review")).toBeUndefined();
    expect(button("Approve")).toBeUndefined();
    expect(button(/^Withdraw/)).toBeUndefined();
  });
});
