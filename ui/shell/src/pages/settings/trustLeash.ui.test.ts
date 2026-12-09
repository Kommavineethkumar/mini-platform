// @vitest-environment happy-dom
// Earned leash in the Trust ledger and on the Requests page (TRUST-SPEC.md 6.12, step 9c "Tests assert"): the "1 proposal" strip
// with the card's two buttons and no Always; accept and Not now go to the host with via; a refusal is said in plain words; an
// earned row shows its beads, its end on the row and the chip, and its because sentence; a rewind changes the row at once and is
// announced; a strike on an earned line never sends a decline; nothing proposes on the island, menu bar or phone.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine, LeashMeta, LeashMetaProposal } from "@mini/types";
import { api, HostError } from "../../api/client";
import { rulesTick } from "../../state";
import { labLeash } from "../../state/labs";
import { leashProposal, type LeashHistoryEntry, type LeashSurface } from "../../state/leash";
import { CLICK_GUARD_MS, lineFromHost } from "../../state/trustModel";
import { RequestsPage } from "../requests";
import { LeashStrip } from "./LeashStrip";
import { TrustLedger } from "./TrustLedger";

const DAY = 86_400_000;
let root: HTMLElement;
let lines: HostTrustLine[] = [];
let accept: ReturnType<typeof vi.fn>;
let decline: ReturnType<typeof vi.fn>;
let revoke: ReturnType<typeof vi.fn>;
let trust: ReturnType<typeof vi.fn>;

const meta = (o: Partial<LeashMeta> = {}): LeashMeta => ({ level: 1, since: Date.now() - 30 * DAY, endsAt: null, uses: 3, rewinds: 0, forgiven: 0, cleanStreak: 3, max: 3, ...o });
function proposal(): LeashMetaProposal {
  const now = Date.now();
  const history: LeashHistoryEntry[] = Array.from({ length: 3 }, (_, i) => ({ at: now - (3 - i) * DAY, event: "used" }));
  const p = leashProposal({ kind: "edit", risk: "low", source: "you", status: "active", level: 1, who: "the agent", whereLabel: "~/Projects/mini-docs" }, history, undefined, now)!;
  return { ...p, from: 1 };
}
const host = (o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id: "rule:r1", ref: { store: "rule", id: "r1" }, source: "you", decision: "ask", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "editor.write.v1", where: "~/Projects/mini-docs", whereLabel: "~/Projects/mini-docs", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "low", givenAt: Date.now() - 30 * DAY, expiresAt: null, revocable: "now", status: "active", ...o,
});
const proposed = () => host({ leash: meta({ proposal: proposal(), because: "Because the last 3 runs went clean." }) });
const earned = (o: Partial<HostTrustLine> = {}) => {
  const end = Date.now() + 20 * DAY;
  return host({ id: "rule:r2", ref: { store: "rule", id: "r2" }, decision: "allow", expiresAt: end,
    leash: meta({ level: 3, since: Date.now() - 10 * DAY, endsAt: end, because: "You widened this to runs without asking on 29 November. It ends 29 December." }), ...o });
};

beforeEach(() => {
  lines = [];
  trust = vi.fn(async () => ({ lines }));
  vi.spyOn(api, "trust").mockImplementation(trust as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  accept = vi.fn(async () => ({ line: host({ expiresAt: Date.now() + 30 * DAY, leash: meta({ level: 2, endsAt: Date.now() + 30 * DAY }) }) }));
  decline = vi.fn(async () => ({ line: host({ leash: meta({ because: "Because you said not now, Mini won't propose again until 3 more clean uses." }) }) }));
  revoke = vi.fn(async () => ({ line: {} }) as never);
  vi.spyOn(api, "acceptLeash").mockImplementation(accept as never);
  vi.spyOn(api, "declineLeash").mockImplementation(decline as never);
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); labLeash.value = false; vi.restoreAllMocks(); });

const flush = async (ms = 0) => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const mount = async () => { act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: () => {} }), root); }); await flush(); };
const guard = () => act(async () => { await new Promise((r) => setTimeout(r, CLICK_GUARD_MS + 20)); });
const openMenu = () => act(() => { root.querySelector<HTMLButtonElement>('button[aria-label^="More for: "]')!.click(); });
const menuItem = (t: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === t);
const button = (t: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);
const said = () => root.querySelector('[role="status"]')?.textContent ?? "";

describe("the proposal strip in the ledger", () => {
  it("shows 1 proposal with the card's four cells, Not now and Widen for 30 days, and never an Always", async () => {
    lines = [proposed()];
    await mount();
    expect(trust).toHaveBeenCalledWith({ includeBlocks: true, includeEnded: true });
    const strip = root.querySelector<HTMLElement>(".ls-strip")!;
    expect(strip.querySelector(".ls-head")?.textContent).toBe("1 proposal");
    expect([...strip.querySelectorAll("dl dt")].map((d) => d.textContent)).toEqual(["What", "Where", "Cost", "Undo"]);
    expect([...strip.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["Not now", "Widen for 30 days"]);
    expect(strip.textContent).not.toMatch(/Always|90 days/);
  });

  it("accepts with the level it showed and via ledger, after the click-through guard, and announces it", async () => {
    lines = [proposed()];
    await mount();
    await act(async () => { button("Widen for 30 days")!.click(); });
    expect(accept).not.toHaveBeenCalled();
    await guard();
    await act(async () => { button("Widen for 30 days")!.click(); });
    await flush();
    expect(accept).toHaveBeenCalledWith("rule:r1", { to: 2, via: "ledger" });
    expect(said()).toMatch(/^Widened: Let the agent edit files in ~\/Projects\/mini-docs, asking once per task\. It ends .+, and a rewind shortens it at once\.$/);
    expect(decline).not.toHaveBeenCalled();
  });

  it("Not now sends a decline via ledger and says what the host said", async () => {
    lines = [proposed()];
    await mount();
    await act(async () => { button("Not now")!.click(); });
    await flush();
    expect(decline).toHaveBeenCalledWith("rule:r1", { via: "ledger" });
    expect(said()).toContain("Mini won't propose again until 3 more clean uses.");
  });

  it("says a refusal in plain words and reads the lines again", async () => {
    accept.mockImplementationOnce(async () => { throw new HostError(409, { code: "conflict" as never, message: "x", detail: { reason: "proposal_changed" } }); });
    lines = [proposed()];
    await mount();
    const reads = trust.mock.calls.length;
    await guard();
    await act(async () => { button("Widen for 30 days")!.click(); });
    await flush();
    expect(root.querySelector('.ls-err[role="alert"]')?.textContent).toBe("This proposal changed. Look at it again before you answer.");
    expect(trust.mock.calls.length).toBeGreaterThan(reads);
  });

  for (const [label, press, call] of [["Widen for 30 days", true, () => accept], ["Not now", false, () => decline]] as const) {
    it(`${label} on a line that was struck meanwhile takes the card away and says so`, async () => {
      // The host answers a missing line with a plain 404, no reason.
      call().mockImplementationOnce(async () => { lines = []; throw new HostError(404, { code: "not_found" as never, message: "No such line." }); });
      lines = [proposed()];
      await mount();
      const reads = trust.mock.calls.length;
      if (press) await guard();
      await act(async () => { button(label)?.click(); });
      await flush();
      expect(trust.mock.calls.length).toBeGreaterThan(reads);
      expect(root.querySelector(".ls-item")).toBeNull();
      expect(root.querySelector('.ls-err[role="alert"]')?.textContent).toBe("This line is no longer in the ledger. Nothing changed.");
    });
  }

  it("shows nothing when no line has a proposal", async () => {
    lines = [host({ leash: meta() })];
    await mount();
    expect(root.querySelector(".ls-strip")).toBeNull();
  });
});

describe("an earned row", () => {
  it("shows the beads, the level, the end on the row and in the chip, and the because sentence", async () => {
    lines = [earned()];
    await mount();
    const row = root.querySelector<HTMLElement>(".tl-row")!;
    expect(row.querySelector('.lp-beads[role="img"]')?.getAttribute("aria-label")).toBe("Leash: Runs without asking");
    const end = new Date(Date.now() + 20 * DAY).toLocaleDateString([], { day: "numeric", month: "long" });
    expect(row.querySelector(".tl-leash")?.textContent).toBe(`Runs without askingEnds ${end}`);
    expect(row.querySelector(".tl-chip.end")?.textContent).toContain(end);
    expect(row.querySelector(".tl-because")?.textContent).toBe("You widened this to runs without asking on 29 November. It ends 29 December.");
  });

  it("changes at once when a rewind shortens it, and announces it", async () => {
    lines = [earned()];
    await mount();
    expect(said()).toBe("");
    lines = [earned({ decision: "ask", expiresAt: null, leash: meta({ level: 1, since: Date.now(), because: "Because you rewound it on 9 December, it asks every time again." }) })];
    await act(async () => { rulesTick.value++; });
    await flush();
    const row = root.querySelector<HTMLElement>(".tl-row")!;
    expect(row.classList.contains("shortened")).toBe(true);
    expect(row.querySelector(".tl-leash")?.textContent).toBe("Asks every time");
    expect(row.querySelector(".tl-chip.end")?.textContent).toBe("Asks every time");
    expect(row.querySelector(".tl-because")?.textContent).toBe("Because you rewound it on 9 December, it asks every time again.");
    expect(said()).toMatch(/^Shortened: Ask before the agent can edit .+\. Because you rewound it on 9 December, it asks every time again\.$/);
  });

  it("renews a line the leash took back to asking with the proposal card, never the sheet", async () => {
    const back = proposed();
    back.leash = { ...back.leash!, since: Date.now() - DAY, because: "Ended 8 December. It asks every time again." };
    lines = [back];
    await mount();
    expect(root.querySelector(".tl-row.shortened")).not.toBeNull();
    await openMenu();
    act(() => { menuItem("Renew")!.click(); });
    expect(document.activeElement?.id).toBe("leash-card-rule-r1");
    expect(root.querySelector("fieldset.tl-add")).toBeNull();
  });

  it("strikes without sending a decline", async () => {
    lines = [earned()];
    await mount();
    await act(async () => { button("Strike")!.click(); });
    await flush();
    expect(revoke).toHaveBeenCalledWith("rule:r2");
    expect(decline).not.toHaveBeenCalled();
    expect(accept).not.toHaveBeenCalled();
  });
});

describe("Strike and forgive on an earned row (TRUST-HOST.md Part 6)", () => {
  const widened = () => {
    const end = Date.now() + 20 * DAY;
    return host({ id: "rule:r3", ref: { store: "rule", id: "r3" }, decision: "ask", expiresAt: end,
      leash: meta({ level: 2, since: Date.now() - 2 * DAY, endsAt: end, because: "You widened this to asks once per task on 7 December." }) });
  };

  it("offers Strike on a line widened to ask once per task, and says it asks every time again", async () => {
    lines = [widened()];
    await mount();
    await act(async () => { button("Strike")!.click(); });
    await flush();
    expect(revoke).toHaveBeenCalledWith("rule:r3");
    expect(decline).not.toHaveBeenCalled();
    expect(said()).toMatch(/^Struck: .+\. The widening ended, so it asks every time again\.$/);
  });

  it("offers no Strike on a plain ask line: it already asks every time", async () => {
    lines = [host({ leash: meta({ level: 1, because: "Because you rewound it on 8 December, it asks every time again.", since: Date.now() - DAY }) })];
    await mount();
    expect(root.querySelector(".tl-row")).not.toBeNull();
    expect(button("Strike")).toBeUndefined();
  });

  it("shows each rewind as a tick and forgives one via ledger, widening nothing", async () => {
    const forgive = vi.fn(async () => ({ line: earned() }));
    vi.spyOn(api, "forgiveLeash").mockImplementation(forgive as never);
    const at = Date.now() - DAY;
    lines = [earned({ leash: meta({ level: 3, endsAt: Date.now() + 20 * DAY, because: "x", ticks: [{ at: at - DAY, forgiven: true }, { at, forgiven: false, run: "run_1" }] }) })];
    await mount();
    const ticks = root.querySelector<HTMLElement>(".tl-ticks")!;
    expect(ticks.querySelectorAll(".tl-tick.forgiven")).toHaveLength(1);
    const press = ticks.querySelector<HTMLButtonElement>("button.tl-tick")!;
    expect(press.getAttribute("aria-label")).toMatch(/^Forgive the rewind on /);
    await act(async () => { press.click(); });
    await flush();
    expect(forgive).toHaveBeenCalledWith("rule:r2", { at, via: "ledger" });
    expect(accept).not.toHaveBeenCalled();
    expect(said()).toMatch(/^Forgiven: the rewind on .+ It counts as a clean use\. Nothing widens unless you accept a proposal\.$/);
  });

  it("says plainly when the rewind was already forgiven, and reads the lines again", async () => {
    vi.spyOn(api, "forgiveLeash").mockImplementation((async () => { throw Object.assign(new Error("x"), { detail: { reason: "no_rewind" } }); }) as never);
    lines = [earned({ leash: meta({ level: 3, endsAt: Date.now() + 20 * DAY, because: "x", ticks: [{ at: Date.now() - DAY, forgiven: false }] }) })];
    await mount();
    const calls = trust.mock.calls.length;
    await act(async () => { root.querySelector<HTMLButtonElement>("button.tl-tick")!.click(); });
    await flush();
    expect(root.textContent).toContain("That rewind is already forgiven, or it is no longer counted.");
    expect(trust.mock.calls.length).toBeGreaterThan(calls);
  });
});

describe("where a proposal shows", () => {
  const strip = (surface: LeashSurface) => {
    act(() => { render(h(LeashStrip, { lines: [lineFromHost(proposed(), Date.now())], surface, now: Date.now(), onAnswered: () => {}, onStale: () => {} }), root); });
    return root.querySelector(".ls-strip");
  };

  it("never on the island, the menu bar, the phone, the lock screen or inside a run", () => {
    for (const s of ["island", "menubar", "phone", "lock", "portal", "run"] as LeashSurface[]) expect(strip(s)).toBeNull();
    expect(strip("main")).not.toBeNull();
    expect(strip("requests")).not.toBeNull();
  });

  it("is mounted by nothing on the island, the menu bar or the phone", () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), "../..");
    for (const f of ["frame/Island.tsx", "pages/menubar/MenuBarPopover.tsx", "pages/relay/index.tsx", "frame/LockScreen.tsx"]) {
      expect(readFileSync(join(src, f), "utf8")).not.toMatch(/LeashStrip|LeashProposal/);
    }
  });

  it("waits on the Requests page while the Labs switch is off, and answers via requests when it is on", async () => {
    vi.spyOn(api, "requests").mockImplementation(async () => []);
    lines = [proposed()];
    act(() => { render(h(RequestsPage, { navigate() {}, openApp() {}, toast() {} }), root); });
    await flush();
    expect(trust).not.toHaveBeenCalled();
    expect(root.querySelector(".ls-strip")).toBeNull();
    await act(async () => { labLeash.value = true; });
    await flush();
    expect(trust).toHaveBeenCalledWith({ includeBlocks: true });
    expect(root.querySelector(".ls-strip .ls-head")?.textContent).toBe("1 proposal");
    await act(async () => { button("Not now")!.click(); });
    await flush();
    expect(decline).toHaveBeenCalledWith("rule:r1", { via: "requests" });
    expect(root.querySelector(".ls-said")?.textContent).toContain("Not now:");
  });
});
