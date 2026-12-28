// @vitest-environment happy-dom
// Prompt 46: the Workshop screen as each role meets it.
import { render, h } from "preact";
import { createHash } from "node:crypto";
import { zipFiles } from "../src/core/zip";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Workshop } from "../src/ui/Workshop";
import { bootFixtureConfig, fixturePreviewConfig } from "../src/core/workshop";
import { LocalWorkshopStore, PortalWorkshopStore, type KvLike, type WorkshopMe, type WorkshopStore } from "../src/core/workshopStore";
import { TRIAGE_FIXTURE, WORKSHOP_TEMPLATES, draftFromWorkshopTemplate, templateById } from "../src/core/workshopTemplates";
import { runFixtureInFrame } from "../src/ui/usePreview";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

const ASHA: WorkshopMe = { id: "u-asha", name: "Asha", role: "member" };
const BEN: WorkshopMe = { id: "u-ben", name: "Ben", role: "maintainer" };
const DEE: WorkshopMe = { id: "u-dee", name: "Dee", role: "viewer" };
const ROSTER = { [ASHA.id]: ASHA.role, [BEN.id]: BEN.role, [DEE.id]: DEE.role };
const NAMES = { [ASHA.id]: "Asha", [BEN.id]: "Ben", [DEE.id]: "Dee" };

let root: HTMLElement;
let stallFixture: boolean;
const fixtureFrame = () => document.querySelector('iframe[title="Workshop fixture"]');

// Happy DOM lacks srcdoc execution. Simulate only the fixture frame side of the protocol.
function respondFromFixture(frame: HTMLIFrameElement) {
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  const doc = new DOMParser().parseFromString(frame.srcdoc, "text/html");
  const cfg = doc.getElementById("cfg")?.textContent;
  const channel = /"(\d+(?:-\d+){3})"\);<\/script>/.exec(frame.srcdoc)?.[1];
  if (!cfg || !channel) throw new Error("Fixture configuration missing");
  const api = bootFixtureConfig(JSON.parse(cfg));
  const reply = (data: object) => window.dispatchEvent(new MessageEvent("message", {
    source: frame.contentWindow, origin: "null", data: { miniPreview: 1, channel, payload: JSON.stringify(data) },
  }));
  Object.defineProperty(frame, "contentWindow", { value: {
    async postMessage(cmd: { action: string; input: unknown; id: number; channel: string }) {
      expect(cmd.channel).toBe(channel);
      try { reply({ type: "reply", id: cmd.id, ok: true, output: await api.run(cmd.action, cmd.input) }); }
      catch (e) { reply({ type: "reply", id: cmd.id, ok: false, error: { code: "worker_error", message: String(e) } }); }
    },
  } });
  queueMicrotask(() => reply({ type: "ready" }));
}

beforeEach(() => {
  stallFixture = false;
  root = document.createElement("div");
  document.body.append(root);
  const append = document.body.append.bind(document.body);
  vi.spyOn(document.body, "append").mockImplementation((...nodes) => {
    append(...nodes);
    for (const node of nodes) {
      if (node instanceof HTMLIFrameElement && node.title === "Workshop fixture" && !stallFixture) respondFromFixture(node);
    }
  });
});
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); vi.useRealTimers(); });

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
  // The store hashes and unzips before the screen draws, which takes longer on a busy machine.
  const b = await vi.waitFor(() => {
    const found = button(name);
    if (!found) throw new Error(`no button ${String(name)}`);
    return found;
  }, { timeout: 10_000 });
  await act(async () => { b.click(); });
  await settle();
};
const check = async (label: string) => {
  const box = (byLabel(label) ?? [...root.querySelectorAll("label")].find((l) => l.textContent?.replace(/\s+/g, " ").trim() === label)?.querySelector("input")) as HTMLInputElement;
  await act(async () => { box.checked = true; box.dispatchEvent(new Event("change", { bubbles: true })); });
};
const type = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
};
const versionInput = () => root.querySelector(`#${present([...root.querySelectorAll("label")].find((l) => l.textContent === "Version")).htmlFor}`) as HTMLInputElement;
const text = () => root.textContent ?? "";

async function submitAs(store: WorkshopStore, version = "1.0.0", widen = false) {
  await show(store);
  await type(versionInput(), version);
  if (widen) await check("Also read tickets from another site");
  await click("Try it on sample data");
  await click("Submit for review");
}
async function approveFirst(kv: KvLike) {
  const ben = await open(kv, BEN);
  await show(ben);
  await click(/^Review Support triage 1\.0\.0/);
  await check("Acknowledge Its own storage storage.kv");
  await check("Acknowledge Files (read) host.fs");
  await click("Approve");
  return ben;
}

describe("member: template → fixture → submit", () => {
  it("runs the template on fixture data, shows the frozen draft, submits it, and can withdraw it", async () => {
    const kv = memoryKv();
    await show(await open(kv, ASHA));
    expect(present(button("Submit for review")).disabled).toBe(true);
    expect(byLabel("Fixture run")).toBeNull();
    await click("Try it on sample data");
    const steps = present(byLabel("Fixture run"));
    expect(steps.textContent).toContain("triage.score.v1");
    expect(steps.textContent).toContain("passed");
    expect(text()).toMatch(/Frozen: version 1\.0\.0 · sha256 [0-9a-f]{12} · permissions Its own storage, Files \(read and change\)/);
    expect(present(button("Submit for review")).disabled).toBe(false);
    await click("Submit for review");
    expect(text()).toContain("Support triage 1.0.0 is waiting for review.");
    const mine = present(byLabel("My submissions"));
    expect(mine.textContent).toContain("pending");
    expect(byLabel("Review queue")).toBeNull();
    await click("Withdraw Support triage 1.0.0");
    expect(present(byLabel("My submissions")).textContent).toContain("withdrawn");
  });

  it("changing the version drops the old run, so only what ran can be submitted", async () => {
    await show(await open(memoryKv(), ASHA));
    await click("Try it on sample data");
    await type(versionInput(), "1.0.1");
    expect(present(button("Submit for review")).disabled).toBe(true);
    expect(byLabel("Fixture run")).toBeNull();
  });

  it("lets a member try a teammate's pending draft in the sandbox", async () => {
    const kv = memoryKv();
    const ben = await open(kv, BEN);
    await submitAs(ben); // a maintainer's submission is a teammate's draft to Asha
    render(null, root);
    const member = await open(kv, ASHA);
    const oldTryOut = vi.spyOn(member, "tryOut");
    await show(member);
    expect(present(byLabel("Teammates' drafts")).textContent).toContain("Support triage");
    await click("Try out Support triage 1.0.0");
    expect(present(byLabel("Try-out of Support triage")).querySelectorAll("li.ok")).toHaveLength(2);
    expect(oldTryOut).not.toHaveBeenCalled();
    expect(fixtureFrame()).toBeNull();
    expect(present(byLabel("Team catalog")).textContent).toContain("No approved apps yet.");
  });

  it("removes a stalled fixture immediately when leaving Workshop", async () => {
    stallFixture = true;
    await show(await open(memoryKv(), ASHA));
    await click("Try it on sample data");
    expect(fixtureFrame()).not.toBeNull();
    await act(async () => { render(null, root); });
    expect(fixtureFrame()).toBeNull();
  });

  it("does not start a frame when a package arrives after leaving Workshop", async () => {
    const kv = memoryKv();
    await submitAs(await open(kv, BEN));
    render(null, root);
    const member = await open(kv, ASHA);
    const load = member.tryOutConfig.bind(member);
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const delayed = vi.spyOn(member, "tryOutConfig").mockImplementation(async (...args) => {
      await gate;
      return load(...args);
    });
    await show(member);
    await click("Try out Support triage 1.0.0");
    expect(delayed).toHaveBeenCalledOnce();
    const append = vi.mocked(document.body.append);
    append.mockClear();
    await act(async () => { render(null, root); });
    release();
    await settle();
    expect(append.mock.calls.flat().some((node) => node instanceof HTMLIFrameElement)).toBe(false);
  });

  it("closes an unresponsive frame and clears both timers", async () => {
    stallFixture = true;
    vi.useFakeTimers();
    const [template] = WORKSHOP_TEMPLATES;
    if (!template) throw new Error("Workshop fixture template missing");
    const config = fixturePreviewConfig(draftFromWorkshopTemplate(template), TRIAGE_FIXTURE);
    const pending = runFixtureInFrame(config, TRIAGE_FIXTURE, new AbortController().signal);
    expect(fixtureFrame()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(5000);
    await expect(pending).resolves.toMatchObject({ passed: false, steps: [
      { ok: false, error: "The fixture did not finish in time." },
      { ok: false, error: "The fixture did not finish in time." },
    ] });
    expect(fixtureFrame()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("maintainer: review gate", () => {
  it("keeps Approve off until every new permission is ticked by name, then approves into the catalog", async () => {
    const kv = memoryKv();
    await submitAs(await open(kv, ASHA));
    render(null, root);
    const ben = await open(kv, BEN);
    await show(ben);
    expect(present(byLabel("Review queue")).textContent).toContain("Support triage");
    await click("Review Support triage 1.0.0");
    const review = present(byLabel("Review of Support triage 1.0.0"));
    expect(review.textContent).toContain("First version of this app in the catalog.");
    expect(present(byLabel("Package contents")).textContent).toContain("manifest.json");
    expect(present(byLabel("Permissions")).textContent).toMatch(/storage\.kv.*new/);
    expect(present(button("Approve")).disabled).toBe(true);
    await check("Acknowledge Its own storage storage.kv");
    expect(present(button("Approve")).disabled).toBe(true);
    await check("Acknowledge Files (read) host.fs");
    expect(present(button("Approve")).disabled).toBe(false);
    await click("Approve");
    await vi.waitFor(() => expect(present(byLabel("Review queue")).textContent).toContain("Nothing is waiting for review."));
    const cat = present(byLabel("Team catalog"));
    expect(cat.textContent).toContain("Support triage");
    expect(cat.textContent).toContain("approved by Ben");
  });

  it("Reject needs a reason", async () => {
    const kv = memoryKv();
    await submitAs(await open(kv, ASHA));
    render(null, root);
    await show(await open(kv, BEN));
    await click("Review Support triage 1.0.0");
    expect(present(button("Reject")).disabled).toBe(true);
    await type(root.querySelector("#ws-reason") as HTMLTextAreaElement, "Too broad for a first version");
    expect(present(button("Reject")).disabled).toBe(false);
  });

  it("never offers Approve for the maintainer's own submission", async () => {
    const kv = memoryKv();
    const ben = await open(kv, BEN);
    await submitAs(ben);
    await click("Review Support triage 1.0.0");
    expect(present(byLabel("Review of Support triage 1.0.0")).textContent).toContain("This is your own submission");
    await check("Acknowledge Its own storage storage.kv");
    await check("Acknowledge Files (read) host.fs");
    expect(present(button("Approve")).disabled).toBe(true);
    expect(present(button("Reject")).disabled).toBe(true);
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
    expect(present(sent[0]).base64.length).toBeGreaterThan(100);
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
    expect(present(byLabel("My submissions")).textContent).toContain("2.0.0");
    render(null, root);

    await show(await open(kv, BEN));
    await click("Review Support triage 2.0.0");
    expect(present(byLabel("Review of Support triage 2.0.0")).textContent).toContain("Replaces approved version 1.0.0.");
    expect(present(byLabel("Permissions")).textContent).toMatch(/net\.fetch.*new/);
    expect(present(button("Approve")).disabled).toBe(true);
    await type(root.querySelector("#ws-reason") as HTMLTextAreaElement, "Name the hosts it may reach");
    await click("Reject");
    render(null, root);

    const asAsha = async () => { await show(await open(kv, ASHA)); };
    await asAsha();
    expect(present(byLabel("My submissions")).textContent).toContain("Rejected: Name the hosts it may reach");
    expect(present(byLabel("Team catalog")).textContent).toContain("1.0.0");
    expect(present(byLabel("Team catalog")).textContent).not.toContain("2.0.0");
    const before = present(byLabel("My submissions")).textContent;
    render(null, root);
    await asAsha(); // reload: a brand new store over the same storage
    expect(present(byLabel("My submissions")).textContent).toBe(before);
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
    expect(present(byLabel("Team catalog")).textContent).toContain("Support triage");
    expect(byLabel("Build from a template")).toBeNull();
    expect(byLabel("Review queue")).toBeNull();
    expect(button(/^Install/)).toBeUndefined();
    expect(button("Submit for review")).toBeUndefined();
    expect(button("Approve")).toBeUndefined();
    expect(button(/^Withdraw/)).toBeUndefined();
  });
});

function syntheticPortal(me: WorkshopMe) {
  const appId = "com.fixture.agenda", version = "1.0.0";
  const bytes = zipFiles({
    "manifest.json": JSON.stringify({ id: appId, name: "Agenda Review", version, actions: [], capabilities: [], entry: { ui: "ui/index.html" } }),
    "ui/index.html": "<!doctype html><html><head><title>Agenda Review</title></head><body><h1>Author-visible Agenda</h1></body></html>",
  });
  const listing = { id: "listing-fixture", packageId: appId, name: "Agenda Review", version, status: "pending",
    scopeKind: "project", scopeId: "prj_fixture", requestedBy: { id: "u-author", name: "Fixture Author" }, requestedAt: 1,
    sha256: createHash("sha256").update(bytes).digest("hex") };
  const reads: string[] = [];
  const store = new PortalWorkshopStore(async (method, path) => {
    expect(method).toBe("GET");
    reads.push(path);
    if (path.includes("/catalog?")) return { items: [] };
    if (path.endsWith("/orgs/org_fixture/listings") || path.includes("/listings/pending?")) return { listings: [listing] };
    if (path.endsWith(`/packages/${appId}/versions/${version}/download`)) return bytes;
    throw new Error(`Unexpected request ${path}`);
  }, { account: "fixture", orgId: "org_fixture", projectId: "prj_fixture" }, me,
    { fixtures: (id) => templateById(id)?.fixture });
  return { store, reads };
}
describe("Portal reviewer test availability", () => {
  it("does not offer a try-out or download when a Portal draft has no runnable reviewer fixture", async () => {
    const { store, reads } = syntheticPortal(ASHA);
    await show(store);
    expect(byLabel("Teammates' drafts")?.textContent).toContain("Agenda Review");
    expect(byLabel("Teammates' drafts")?.textContent).toContain("No reviewer test is available for this draft.");
    expect(button("Try out Agenda Review 1.0.0")).toBeUndefined();
    expect(reads.filter(p => p.endsWith("/download"))).toHaveLength(0);
    expect([...vi.mocked(document.body.append).mock.calls.flat()].some((n) => n instanceof HTMLIFrameElement)).toBe(false);
  });
  it("does not mislabel an unavailable Portal maintainer fixture as failed", async () => {
    const { store, reads } = syntheticPortal(BEN);
    await show(store);
    await click("Review Agenda Review 1.0.0");
    await vi.waitFor(() => expect(byLabel("Review of Agenda Review 1.0.0")?.textContent).toContain("No reviewer test is available for this draft."));
    expect(byLabel("Review of Agenda Review 1.0.0")?.textContent).not.toContain("Fixture: not passed");
    expect(byLabel("Fixture result")).toBeNull();
    expect(button("Approve")?.disabled).toBe(false);
    expect(reads.filter(p => p.endsWith("/download"))).toHaveLength(1);
    expect([...vi.mocked(document.body.append).mock.calls.flat()].some((n) => n instanceof HTMLIFrameElement)).toBe(false);
  });
});

describe("exact local submission fingerprint", () => {
  it("shows the reviewer fingerprint on the author's exact revision without leaking another decision", async () => {
    const kv = memoryKv();
    await submitAs(await open(kv, ASHA));
    const unmount = async () => { await act(async () => render(null, root)); };
    await unmount(); await show(await open(kv, BEN));
    const first = present((await (await open(kv, ASHA)).mine())[0]);
    await click("Review Support triage 1.0.0");
    expect(present(byLabel("Review of Support triage 1.0.0")).textContent).toContain(first.sha256.slice(0, 12));
    await type(root.querySelector("#ws-reason") as HTMLTextAreaElement, "Clarify the first triage step");
    await click("Reject");

    await unmount(); await submitAs(await open(kv, ASHA), "1.0.1");
    await unmount();
    const author = await open(kv, ASHA), rows = await author.mine();
    const v1 = present(rows.find((r) => r.id === first.id)), v2 = present(rows.find((r) => r.version === "1.0.1"));
    expect(v1).toMatchObject({ status: "rejected", reason: "Clarify the first triage step", sha256: first.sha256 });
    expect(v2.status).toBe("pending");
    expect(v2.sha256).not.toBe(v1.sha256);
    await show(author);
    const mine = present(byLabel("My submissions"));
    const item = (id: string) => present([...mine.querySelectorAll("[data-submission]")].find((el) => el.getAttribute("data-submission") === id));
    for (const r of [v1, v2]) {
      const receipt = present(item(r.id).querySelector("details"));
      expect(receipt.open).toBe(false);
      expect(receipt.querySelector("summary")?.textContent).toContain(r.sha256.slice(0, 12));
      expect(receipt.querySelector("code")?.textContent).toBe(r.sha256);
    }
    expect(item(v1.id).textContent).toContain("Clarify the first triage step");
    expect(item(v2.id).textContent).not.toContain("Clarify the first triage step");

    await unmount(); await show(await open(kv, DEE));
    expect(byLabel("Review queue")).toBeNull();
    expect(text()).not.toContain("Clarify the first triage step");
    expect(text()).not.toContain("Package fingerprint");
  });

  it("offers no fingerprint for invalid or missing values, a different author, or an ordinary Portal list", async () => {
    const kv = memoryKv();
    const author = await open(kv, ASHA);
    await submitAs(author);
    const row = present((await author.mine())[0]);
    const own = vi.spyOn(author, "mine");
    for (const value of ["", "not-a-sha256", "f".repeat(63), "f".repeat(65)]) {
      own.mockResolvedValue([{ ...row, sha256: value }]);
      render(null, root);
      await show(author);
      expect(present(byLabel("My submissions")).querySelector("details")).toBeNull();
    }
    own.mockResolvedValue([{ ...row, author: BEN.id }]);
    render(null, root);
    await show(author);
    expect(present(byLabel("My submissions")).querySelector("details")).toBeNull();

    const { store } = syntheticPortal(ASHA);
    vi.spyOn(store, "mine").mockResolvedValue([row]);
    render(null, root);
    await show(store);
    expect(present(byLabel("My submissions")).textContent).toContain(row.version);
    expect(present(byLabel("My submissions")).querySelector("details")).toBeNull();
  });
});
