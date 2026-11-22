// @vitest-environment happy-dom
// The project brief screen (handoff Prompt 31) on real `mini.collab` rooms over the stand-in portal: keyboard
// editing, who-is-editing, a same-lines clash recovered from the compare panel, a read-only member, and the
// deliberate share of a personal note.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { BriefPanel } from "../src/BriefPanel";
import { orderedSections, shareAsBrief, type BriefRoom } from "../src/brief";
import { briefPortal } from "./brief-portal";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as typeof ResizeObserver;
const hosts: HTMLElement[] = [];
afterEach(() => { for (const h of hosts.splice(0)) { render(null, h); h.remove(); } });

const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const heartbeat = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 130)); }); await settle(); };
const buttons = (h: HTMLElement, text: string) => [...h.querySelectorAll("button")].filter((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text);
const button = (h: HTMLElement, text: string) => { const b = buttons(h, text)[0]; if (!b) throw new Error(`no button "${text}" in: ${h.textContent}`); return b; };
const key = (el: Element, k: string, mods: KeyboardEventInit = {}) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...mods })); });
const type = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });

type User = ReturnType<ReturnType<typeof briefPortal>["user"]>;
async function mount(user: User, props: Partial<Parameters<typeof BriefPanel>[0]> = {}) {
  const host = document.createElement("div");
  document.body.append(host); hosts.push(host);
  let room: BriefRoom | undefined;
  const open = async () => (room = await user.open());
  await act(async () => { render(<BriefPanel open={open} kv={user.kv} {...props} />, host); });
  await settle();
  return { host, room: () => room! };
}

async function team(text = "# Goal\nShip the beta.\n\n# Risks\nNone yet.") {
  const portal = briefPortal();
  const ada = portal.user("usr_ada", "Ada", "member");
  const ben = portal.user("usr_ben", "Ben", "member");
  const seed = await ada.open();
  await shareAsBrief(seed, text);
  seed.close();
  return { portal, ada, ben };
}

describe("brief screen", () => {
  it("is usable from the keyboard: choose a section, edit, save, cancel", async () => {
    const { ada } = await team();
    const { host, room } = await mount(ada);
    const first = host.querySelector<HTMLElement>("[data-section]")!;
    expect(first.getAttribute("aria-label")).toBe("Goal");
    first.focus();
    await key(first, "ArrowDown");
    const risks = document.activeElement as HTMLElement;
    expect(risks.getAttribute("aria-label")).toBe("Risks");
    expect(risks.getAttribute("aria-current")).toBe("true");

    await key(risks, "Enter");
    const area = host.querySelector<HTMLTextAreaElement>(".brief-editor textarea")!;
    expect(host.querySelector(".brief-editor")!.getAttribute("aria-label")).toBe("Editing Risks");
    await type(area, "Budget.");
    await key(area, "Enter", { ctrlKey: true });
    await settle();
    expect(orderedSections(room()).find((s) => s.heading === "Risks")!.body).toBe("Budget.");
    expect(host.querySelector(".brief-editor")).toBeNull();
    expect(host.querySelector('[role="status"]')!.textContent).toContain("Saved");

    // Escape leaves without writing.
    const again = host.querySelector<HTMLElement>('[data-section][aria-current="true"]')!;
    await key(again, "F2");
    const area2 = host.querySelector<HTMLTextAreaElement>(".brief-editor textarea")!;
    await type(area2, "Thrown away");
    await key(area2, "Escape");
    await settle();
    expect(orderedSections(room()).find((s) => s.heading === "Risks")!.body).toBe("Budget.");
    expect(host.textContent).toContain("Edit cancelled");
  });

  it("shows who is editing which section", async () => {
    const { ada, ben } = await team();
    const a = await mount(ada);
    const b = await mount(ben);
    await act(async () => { button(b.host, "Edit Goal").click(); });
    await heartbeat();
    const goal = a.host.querySelector<HTMLElement>("[data-section]")!;
    expect(goal.getAttribute("aria-label")).toBe("Goal, Ben editing");
    expect(a.host.querySelector(".brief-editing")!.textContent).toBe("Ben is editing");
  });

  it("keeps a same-lines clash as a draft and recovers it with Keep both", async () => {
    const { ada, ben } = await team();
    const a = await mount(ada);
    const b = await mount(ben);
    await act(async () => { button(a.host, "Edit Goal").click(); });
    await act(async () => { button(b.host, "Edit Goal").click(); });
    await type(a.host.querySelector("textarea")!, "Ship the beta in May.");
    await type(b.host.querySelector("textarea")!, "Ship the beta to ten teams.");
    await act(async () => { button(a.host, "Save").click(); });
    await settle();
    await act(async () => { button(b.host, "Save").click(); });
    await settle();

    expect(orderedSections(b.room()).find((s) => s.heading === "Goal")!.body).toBe("Ship the beta in May.");
    expect(b.host.textContent).toContain("Kept drafts");
    await act(async () => { button(b.host, "Compare…").click(); });
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Yours: Ship the beta to ten teams.");
    expect(dialog.textContent).toContain("Shared: Ship the beta in May.");
    await act(async () => { button(dialog as HTMLElement, "Keep both").click(); });
    await settle();
    const body = orderedSections(b.room()).find((s) => s.heading === "Goal")!.body;
    expect(body).toContain("Ship the beta in May.");
    expect(body).toContain("Ship the beta to ten teams.");
    expect(b.host.textContent).not.toContain("Kept drafts");
  });

  it("lets a read-only member read the brief and see editors but not write", async () => {
    const { portal } = await team();
    const vic = portal.user("usr_vic", "Vic", "viewer");
    const { host } = await mount(vic);
    expect(host.textContent).toContain("Ship the beta.");
    expect(host.textContent).toContain("You can read this brief but not edit it");
    expect(buttons(host, "Edit Goal")).toHaveLength(0);
    expect(buttons(host, "Add section")).toHaveLength(0);
    const goal = host.querySelector<HTMLElement>("[data-section]")!;
    await key(goal, "Enter");
    expect(host.querySelector(".brief-editor")).toBeNull();
  });

  it("shares a personal note only after the person confirms", async () => {
    const portal = briefPortal();
    const ada = portal.user("usr_ada", "Ada", "member");
    const done = vi.fn();
    const share = { title: "Plan", text: "# Goal\nShip it." };
    const first = await mount(ada, { share, onShareDone: done });
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain("“Plan” is a personal note: only you can see it.");
    await act(async () => { button(dialog, "Keep it personal").click(); });
    expect(done).toHaveBeenCalledWith(false);
    expect(orderedSections(first.room())).toEqual([]);
    expect(portal.log.length).toBe(0);

    await act(async () => { button(dialog, "Share with Launch").click(); });
    await settle();
    expect(done).toHaveBeenLastCalledWith(true);
    expect(orderedSections(first.room()).map((s) => s.heading)).toEqual(["Goal"]);
  });
});
