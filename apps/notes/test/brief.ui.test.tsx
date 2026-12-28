// @vitest-environment happy-dom
// The project brief screen (handoff Prompt 31) on real `mini.collab` rooms over the stand-in portal: keyboard
// editing, who-is-editing, a same-lines clash recovered from the compare panel, a read-only member, and the
// deliberate share of a personal note.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { createCollabRoom, MiniApiError, type CollabHost } from "@mini/sdk";
import { capabilitiesFor, collabScopeKey, type CollabScope } from "@mini/types";
import { BriefPanel } from "../src/BriefPanel";
import { BRIEF_ROOM, draftStore, MAX_HEADING, MAX_SECTIONS, initializeSharedBrief, orderedSections, shareAsBrief, type BriefRoom, type BriefArrangement, type Section } from "../src/brief";
import { briefPortal } from "./brief-portal";
const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as typeof ResizeObserver;
const hosts: HTMLElement[] = [];
afterEach(() => { for (const h of hosts.splice(0)) { render(null, h); h.remove(); } });

const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const heartbeat = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 130)); }); await settle(); };
const buttons = (h: HTMLElement, text: string) => [...h.querySelectorAll("button")].filter((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text);
const button = (h: HTMLElement, text: string) => { const b = buttons(h, text)[0]; if (!b) throw new Error(`no button "${text}" in: ${h.textContent}`); return b; };
const key = (el: Element, k: string, mods: KeyboardEventInit = {}) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...mods })); });
const type = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });

type User = Pick<ReturnType<ReturnType<typeof briefPortal>["user"]>, "open" | "kv">;
async function mount(user: User, props: Partial<Parameters<typeof BriefPanel>[0]> = {}) {
  const host = document.createElement("div");
  document.body.append(host); hosts.push(host);
  let room: BriefRoom | undefined;
  const open = async () => (room = await user.open());
  await act(async () => { render(<BriefPanel open={open} kv={user.kv} publishShare={shareAsBrief} {...props} />, host); });
  await settle();
  return { host, room: () => need(room, "room") };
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
  it("does not claim the shared Brief is empty from a viewer's offline cache", async () => {
    const portal = briefPortal();
    const reader = portal.user("usr_reader", "Reader", "viewer");
    const teammate = portal.user("usr_writer", "Writer", "member");
    const a = await mount(reader);
    const room = await teammate.open();
    try {
      expect(a.host.textContent).toContain("No brief yet");
      const before = portal.log.length;
      await act(() => reader.offline());
      expect(a.host.textContent).toContain("No sections are available offline.");
      expect(a.host.textContent).not.toContain("No brief yet");
      expect(a.host.textContent).not.toContain("Nobody has written one yet.");
      expect(portal.log).toHaveLength(before);
      await shareAsBrief(room, "# First shared section\nWork from a teammate.");
      const afterTeammate = portal.log.length;
      expect(afterTeammate).toBeGreaterThan(before);
      expect(a.host.textContent).not.toContain("Work from a teammate.");
      expect(a.host.textContent).not.toContain("No brief yet");
      await act(async () => { await reader.online(); });
      await vi.waitFor(() => expect(a.host.textContent).toContain("First shared section"));
      expect(a.host.textContent).not.toContain("No sections are available offline.");
      expect(portal.log).toHaveLength(afterTeammate);
    } finally { room.close(); }
  });

  it.each([false, true])("does not override newer focus after a held shared Brief save (outside: %s)", async outside => {
    const { ada, ben, portal } = await team();
    const a = await mount(ada), b = await mount(ben);
    const other = document.body.appendChild(document.createElement("button"));
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    try {
      await act(() => button(a.host, "Edit Goal").click());
      const editor = must(a.host.querySelector<HTMLTextAreaElement>(".brief-editor textarea"));
      await type(editor, "One exact saved edit.");
      editor.focus();
      ada.holdNextSend(held);
      const before = portal.log.length;
      await act(() => button(a.host, "Save").click());
      expect(portal.log).toHaveLength(before);
      if (outside) other.focus();
      await act(async () => { release(); await held; });
      const row = () => a.host.querySelector('.brief-read[aria-label="Goal"]');
      await vi.waitFor(() => expect(row()).toBeTruthy());
      await settle();
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      expect(document.activeElement).toBe(outside ? other : row());
      expect(orderedSections(b.room())[0]?.body).toBe("One exact saved edit.");
      expect(portal.log).toHaveLength(before + 1);
    } finally { release(); other.remove(); }
  });

  it("edits the currently focused brief section after rapid arrow navigation", async () => {
    const { ada } = await team("# Goal\nShip.\n\n# Risks\nNone.\n\n# Decision\nProceed.");
    const { host } = await mount(ada);
    const first = must(host.querySelector<HTMLElement>("[data-section]"));
    const dispatch = (target: Element, key: string, extra: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
      target.dispatchEvent(event);
      return event;
    };
    first.focus();
    await act(() => {
      dispatch(first, "ArrowDown");
      dispatch(must(document.activeElement), "ArrowDown");
      dispatch(must(document.activeElement), "Enter");
    });
    expect(host.querySelector(".brief-editor")?.getAttribute("aria-label")).toBe("Editing Decision");
  });

  it.each([false, true])("returns focus after a teammate removes the reading row (outside: %s)", async outside => {
    const { ada, ben, portal } = await team("# Goal\nShip.\n\n# Risks\nNone.\n\n# Decision\nProceed.");
    const a = await mount(ada), b = await mount(ben);
    const readRow = (name: string) => must(a.host.querySelector<HTMLElement>(`.brief-read[aria-label="${name}"]`), name);
    const removed = readRow("Risks");
    const fallback = readRow("Decision");
    const other = document.body.appendChild(document.createElement("button"));
    try {
      removed.focus();
      await act(() => { button(b.host, "Delete Risks").click(); });
      // Focus in this fixture is document-global; restore the synthetic reviewer’s focus before the peer update.
      (outside ? other : removed).focus();
      const before = portal.log.length;
      await act(() => { button(b.host, "Delete section").click(); });
      await vi.waitFor(() => expect(removed.isConnected).toBe(false));
      expect(document.activeElement).toBe(outside ? other : fallback);
      if (!outside) {
        expect(fallback.tabIndex).toBe(0);
        await key(fallback, "ArrowUp");
        expect(document.activeElement).toBe(readRow("Goal"));
      }
      expect(portal.log.length).toBe(before + 1); // only the teammate removal
    } finally { other.remove(); }
  });

  it("does not add a shared section from the old button after opening a brief editor", async () => {
    const { ada, ben, portal } = await team();
    const a = await mount(ada), b = await mount(ben);
    const before = portal.log.length;
    const add = button(a.host, "Add section");
    await act(async () => { button(a.host, "Edit Goal").click(); add.click(); });
    await settle();
    expect(portal.log).toHaveLength(before);
    expect(orderedSections(b.room()).map(section => section.heading)).toEqual(["Goal", "Risks"]);
    expect(a.host.querySelector(".brief-editor")?.getAttribute("aria-label")).toBe("Editing Goal");
    await act(() => button(a.host, "Cancel").click());
    await act(async () => button(a.host, "Add section").click());
    await vi.waitFor(() => expect(orderedSections(b.room()).filter(section => section.heading === "New section")).toHaveLength(1));
    await vi.waitFor(() => expect(a.host.querySelector(".brief-editor")?.getAttribute("aria-label")).toBe("Editing New section"));
  });

  it("does not open a delete review and editor for the same Notes section in one interaction", async () => {
    const { ada, ben, portal } = await team();
    const a = await mount(ada), b = await mount(ben);
    const before = portal.log.length;
    const edit = () => button(a.host, "Edit Goal"), remove = () => button(a.host, "Delete Goal");
    await act(() => { edit().click(); remove().click(); });
    expect(a.host.querySelector(".brief-editor")).not.toBeNull();
    expect(a.host.querySelector('[role="alertdialog"]')).toBeNull();
    await act(() => button(a.host, "Cancel").click());
    const oldEdit = edit();
    await act(() => { remove().click(); oldEdit.click(); });
    expect(a.host.querySelector(".brief-editor")).toBeNull();
    const dialog = must(a.host.querySelector<HTMLElement>('[role="alertdialog"]'));
    expect(dialog.textContent).toContain("Delete this shared section?");
    await act(() => button(dialog, "Cancel").click());
    expect(portal.log).toHaveLength(before);
    expect(orderedSections(b.room())[0]?.heading).toBe("Goal");
  });

  it.each(["Edit Goal", "Delete Goal"])("does not move a shared section from an old row after %s", async action => {
    const { ada, ben, portal } = await team();
    const a = await mount(ada), b = await mount(ben);
    const before = portal.log.length;
    const row = must(a.host.querySelector<HTMLElement>('[data-section][aria-label="Goal"]'));
    await act(() => {
      button(a.host, action).click();
      row.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true }));
    });
    await settle();
    expect(portal.log).toHaveLength(before);
    expect(orderedSections(b.room()).map(s => s.heading)).toEqual(["Goal", "Risks"]);
    await act(() => button(a.host, "Cancel").click());
    await key(must(a.host.querySelector('[data-section][aria-label="Goal"]')), "ArrowDown", { altKey: true });
    await vi.waitFor(() => expect(orderedSections(b.room()).map(s => s.heading)).toEqual(["Risks", "Goal"]));
    expect(portal.log).toHaveLength(before + 1);
  });

  it("keeps a brief edit private when Back to notes precedes its old Save", async () => {
    const { ada, ben, portal } = await team();
    const onClose = vi.fn();
    const remembered = vi.fn<NonNullable<Parameters<typeof BriefPanel>[0]["onEditChange"]>>();
    const a = await mount(ada, { onClose, onEditChange: remembered }), b = await mount(ben);
    const before = portal.log.length;
    await act(() => button(a.host, "Edit Goal").click());
    await type(must(a.host.querySelector<HTMLTextAreaElement>(".brief-editor textarea")), "Unsent pilot detail.");
    const save = button(a.host, "Save");
    await act(async () => { button(a.host, "Back to notes").click(); save.click(); });
    await settle();
    expect(onClose).toHaveBeenCalledOnce();
    expect(orderedSections(b.room())[0]?.body).toBe("Ship the beta.");
    expect(portal.log).toHaveLength(before);
    const draft = must(remembered.mock.lastCall?.[1], "preserved draft");
    expect(draft.body).toBe("Unsent pilot detail.");

    await act(() => render(null, a.host));
    const reopened = await mount(ada, { initialEdit: draft });
    await act(async () => { button(reopened.host, "Save").click(); });
    await vi.waitFor(() => expect(orderedSections(b.room())[0]?.body).toBe(draft.body));
    expect(portal.log).toHaveLength(before + 1);
  });

  it.each([false, true])("announces the exact existing Brief edit outcome (offline: %s)", async offline => {
    const { portal, ada, ben } = await team();
    const a = await mount(ada), b = await mount(ben);
    const before = portal.log.length;
    if (offline) {
      // The line that says so was there before its words.
      const standing = a.host.querySelectorAll('.brief > [role="status"]')[1];
      expect(standing?.textContent).toBe("");
      ada.offline();
      await vi.waitFor(() => expect(standing?.textContent).toContain("Offline: edits wait"));
    }
    await act(() => { button(a.host, "Edit Goal").click(); });
    await type(must(a.host.querySelector<HTMLTextAreaElement>(".brief-editor textarea")), "A revised pilot plan.");
    await act(() => { button(a.host, "Save").click(); });
    await vi.waitFor(() => expect(a.host.querySelector(".brief-editor")).toBeNull());
    expect(orderedSections(a.room())[0]?.body).toBe("A revised pilot plan.");
    const said = () => [...a.host.querySelectorAll('[role="status"]')].map(el => el.textContent?.trim());
    if (offline) {
      expect(said()).toContain("Queued for sync.");
      expect(said()).not.toContain("Saved.");
      expect(portal.log).toHaveLength(before);
      expect(orderedSections(b.room())[0]?.body).toBe("Ship the beta.");
      await ada.online();
    } else expect(said()).toContain("Saved.");
    await vi.waitFor(() => expect(orderedSections(b.room())[0]?.body).toBe("A revised pilot plan."));
    expect(portal.log).toHaveLength(before + 1);
  });

  it("keeps composing brief text private even when the old Save or Cancel is clicked", async () => {
    const { ada, ben, portal } = await team();
    const a = await mount(ada), b = await mount(ben);
    const before = portal.log.length;
    await act(() => button(a.host, "Edit Goal").click());
    const heading = must(a.host.querySelector<HTMLInputElement>(".brief-editor input"));
    const body = must(a.host.querySelector<HTMLTextAreaElement>(".brief-editor textarea"));
    const fire = (field: HTMLElement, name: string) => field.dispatchEvent(new Event(name, { bubbles: true }));
    const save = button(a.host, "Save"), cancel = button(a.host, "Cancel");
    await act(async () => { fire(heading, "compositionstart"); save.click(); cancel.click(); });
    expect(a.host.querySelector(".brief-editor")).not.toBeNull();
    expect(portal.log).toHaveLength(before);
    await act(() => { heading.value = "共同計画"; fire(heading, "compositionend"); });
    await act(async () => { fire(body, "compositionstart"); save.click(); cancel.click(); });
    expect(portal.log).toHaveLength(before);
    await act(() => { body.value = "ベータ版を共有する"; fire(body, "compositionend"); });
    await act(async () => button(a.host, "Save").click());
    await vi.waitFor(() => expect(orderedSections(b.room())[0]).toMatchObject({ heading: "共同計画", body: "ベータ版を共有する" }));
    expect(portal.log).toHaveLength(before + 1);
  });

  it("shares both fields from a same-turn brief edit exactly once", async () => {
    const { ada, ben, portal } = await team();
    const a = await mount(ada), b = await mount(ben);
    const before = portal.log.length;
    await act(() => button(a.host, "Edit Goal").click());
    const heading = must(a.host.querySelector<HTMLInputElement>(".brief-editor input"));
    const body = must(a.host.querySelector<HTMLTextAreaElement>(".brief-editor textarea"));
    await act(() => {
      heading.value = "Beta plan";
      heading.dispatchEvent(new Event("input", { bubbles: true }));
      body.value = "Ship to the first pilot.";
      body.dispatchEvent(new Event("input", { bubbles: true }));
      const save = button(a.host, "Save");
      save.click();
      save.click();
    });
    await settle();
    expect(orderedSections(b.room())[0]).toMatchObject({ heading: "Beta plan", body: "Ship to the first pilot." });
    expect(orderedSections(b.room())[1]).toMatchObject({ heading: "Risks", body: "None yet." });
    expect(portal.log).toHaveLength(before + 1);
  });

  it.each(["Escape", "Enter"])("ignores held %s in a shared brief editor", async (shortcut) => {
    const { ada, ben, portal } = await team();
    const a = await mount(ada), b = await mount(ben);
    await act(() => button(a.host, "Edit Goal").click());
    const body = must(a.host.querySelector<HTMLTextAreaElement>(".brief-editor textarea"));
    const before = portal.log.length;
    await type(body, "A draft for review.");
    await key(body, shortcut, { repeat: true, metaKey: shortcut === "Enter" });
    await settle();
    expect(portal.log).toHaveLength(before);
    expect(orderedSections(b.room())[0]?.body).toBe("Ship the beta.");
    expect(a.host.querySelector(".brief-editor textarea")).toBe(body);
    expect(body.value).toBe("A draft for review.");
    await key(body, "Enter", { metaKey: true });
    await settle();
    expect(portal.log).toHaveLength(before + 1);
    expect(orderedSections(b.room())[0]?.body).toBe("A draft for review.");
  });

  it("leaves a section's nested buttons and composing keys to their own handlers", async () => {
    const { ada } = await team();
    const { host } = await mount(ada);
    const first = must(host.querySelector<HTMLElement>("[data-section]"));
    const remove = button(first, "Delete Goal");
    // Delete is quiet until the section is pointed at or focused (styles.css), but it is always there and in the Tab order.
    expect(remove.classList.contains("brief-del")).toBe(true);
    expect(remove.tabIndex).toBe(0);
    expect(button(first, "Edit Goal").classList.contains("brief-del")).toBe(false);
    const buttonEnter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    const composing = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true });
    await act(() => { remove.focus(); remove.dispatchEvent(buttonEnter); });
    expect(buttonEnter.defaultPrevented).toBe(false);
    expect(host.querySelector(".brief-editor")).toBeNull();
    await act(() => { first.focus(); first.dispatchEvent(composing); });
    expect(composing.defaultPrevented).toBe(false);
    expect(host.querySelector(".brief-editor")).toBeNull();
  });

  it("is usable from the keyboard: choose a section, edit, save, cancel", async () => {
    const { ada } = await team();
    const { host, room } = await mount(ada);
    const first = need(host.querySelector<HTMLElement>("[data-section]"), "host.querySelector<HTMLElement>('[data-section]')");
    expect(first.getAttribute("aria-label")).toBe("Goal");
    first.focus();
    await key(first, "ArrowDown");
    const risks = document.activeElement as HTMLElement;
    expect(risks.getAttribute("aria-label")).toBe("Risks");
    expect(risks.getAttribute("aria-current")).toBe("true");

    await key(risks, "Enter");
    const area = need(host.querySelector<HTMLTextAreaElement>(".brief-editor textarea"), "host.querySelector<HTMLTextAreaElement>('.brief-ed");
    expect(need(host.querySelector(".brief-editor"), "host.querySelector('.brief-editor')").getAttribute("aria-label")).toBe("Editing Risks");
    await type(area, "Budget.");
    await key(area, "Enter", { ctrlKey: true });
    await settle();
    expect(need(orderedSections(room()).find((s) => s.heading === "Risks"), "orderedSections(room()).find((s) => s.heading === ").body).toBe("Budget.");
    expect(host.querySelector(".brief-editor")).toBeNull();
    expect(need(host.querySelector('[role="status"]'), "host.querySelector('[role='status']')").textContent).toContain("Saved");

    // Escape leaves without writing.
    const again = need(host.querySelector<HTMLElement>('[data-section][aria-current="true"]'), "host.querySelector<HTMLElement>('[data-section][ar");
    await key(again, "F2");
    const area2 = need(host.querySelector<HTMLTextAreaElement>(".brief-editor textarea"), "host.querySelector<HTMLTextAreaElement>('.brief-ed");
    await type(area2, "Thrown away");
    await key(area2, "Escape");
    await settle();
    expect(need(orderedSections(room()).find((s) => s.heading === "Risks"), "orderedSections(room()).find((s) => s.heading === ").body).toBe("Budget.");
    expect(host.textContent).toContain("Edit cancelled");
  });

  it.each([
    { eventKey: "Escape", isComposing: true, keyCode: 0 },
    { eventKey: "Enter", isComposing: true, keyCode: 0 },
    { eventKey: "Enter", isComposing: false, keyCode: 229 },
  ])("leaves $eventKey to the input method (composing=$isComposing, keyCode=$keyCode)", async ({ eventKey, isComposing, keyCode }) => {
    const { ada, ben, portal } = await team();
    const a = await mount(ada);
    const b = await mount(ben);
    await act(() => { button(a.host, "Edit Goal").click(); });
    const area = must(a.host.querySelector<HTMLTextAreaElement>(".brief-editor textarea"));
    area.focus();
    await type(area, "更新した目標");
    const before = portal.log.length;
    const composing = new KeyboardEvent("keydown", { key: eventKey, ctrlKey: eventKey === "Enter", isComposing, bubbles: true, cancelable: true });
    Object.defineProperty(composing, "keyCode", { value: keyCode });
    await act(() => { area.dispatchEvent(composing); });
    await settle();

    expect(composing.defaultPrevented).toBe(false);
    expect(a.host.querySelector(".brief-editor textarea")).toBe(area);
    expect(document.activeElement).toBe(area);
    expect(area.value).toBe("更新した目標");
    expect(portal.log).toHaveLength(before);
    expect(orderedSections(b.room())[0]?.body).toBe("Ship the beta.");

    await key(area, "Enter", { ctrlKey: true });
    await settle();
    expect(portal.log).toHaveLength(before + 1);
    expect(orderedSections(b.room())[0]?.body).toBe("更新した目標");
  });

  it("moves a shared section once while its prior keyboard move is pending", async () => {
    const { portal, ada, ben } = await team("# Goal\nShip.\n\n# Risks\nNone.\n\n# Decision\nProceed.");
    const a = await mount(ada), b = await mount(ben);
    const selected = must(a.host.querySelector<HTMLElement>("[data-section]"));
    const altDown = () => selected.dispatchEvent(new KeyboardEvent("keydown", { key:"ArrowDown", altKey:true, bubbles:true, cancelable:true }));
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    ada.holdNextSend(held);
    const before = portal.log.length;
    try {
      await act(() => { altDown(); altDown(); });
      await act(async () => { release(); await held; });
      await settle();
      expect(portal.log).toHaveLength(before + 1);
      expect(orderedSections(b.room()).map(s => s.heading)).toEqual(["Risks", "Goal", "Decision"]);
      await key(selected, "ArrowDown", { altKey:true });
      await vi.waitFor(() => expect(orderedSections(b.room()).map(s => s.heading)).toEqual(["Risks", "Decision", "Goal"]));
      expect(portal.log).toHaveLength(before + 2);
    } finally { release(); }
  });

  it("does not announce a boundary shortcut as a moved shared section", async () => {
    const { portal, ada, ben } = await team();
    const a = await mount(ada);
    const b = await mount(ben);
    const selected = must(a.host.querySelector<HTMLElement>("[data-section]"));
    const status = must(a.host.querySelector('[aria-live="polite"]'));
    selected.focus();
    const before = portal.log.length;

    await key(selected, "ArrowUp", { altKey: true });
    await settle();
    expect(status.textContent).toBe("Section is already first.");
    expect(portal.log).toHaveLength(before);
    expect(orderedSections(b.room()).map((s) => s.heading)).toEqual(["Goal", "Risks"]);
    expect(document.activeElement).toBe(selected);

    await key(selected, "ArrowDown", { altKey: true });
    await settle();
    expect(status.textContent).toBe("Moved Goal down.");
    await vi.waitFor(() => expect(document.activeElement).toBe(selected));
    expect(portal.log).toHaveLength(before + 1);
    expect(orderedSections(b.room()).map((s) => s.heading)).toEqual(["Risks", "Goal"]);

    await key(selected, "ArrowDown", { altKey: true });
    await settle();
    expect(status.textContent).toBe("Section is already last.");
    expect(portal.log).toHaveLength(before + 1);
  });

  it("shows that an in-flight save cannot take more typing and opens fresh editing when it settles", async () => {
    const { ada, ben } = await team();
    const a = await mount(ada);
    const b = await mount(ben);
    await act(() => { button(a.host, "Edit Goal").click(); });
    const text = must(a.host.querySelector("textarea"), "section editor");
    const heading = must(a.host.querySelector<HTMLInputElement>(".brief-editor input"), "section heading");
    await type(text, "Exact submitted draft.");
    let release!: () => void;
    ada.holdNextSend(new Promise<void>((resolve) => { release = resolve; }));
    await key(text, "Enter", { ctrlKey: true });
    try {
      expect(text.readOnly).toBe(true);
      expect(heading.readOnly).toBe(true);
      expect(a.host.textContent).toContain("Saving this version");
      expect(orderedSections(b.room())[0]?.body).toBe("Ship the beta.");
      await key(text, "Escape");
      expect(a.host.querySelector("textarea")).toBe(text);
    } finally { release(); }
    await settle();
    expect(orderedSections(b.room())[0]?.body).toBe("Exact submitted draft.");
    expect(a.host.querySelector("textarea")).toBeNull();
    await act(() => { button(a.host, "Edit Goal").click(); });
    const reopened = must(a.host.querySelector("textarea"), "reopened section");
    expect(reopened.readOnly).toBe(false);
    expect(reopened.value).toBe("Exact submitted draft.");
  });

  it("keeps the active edit until it is saved or cancelled before another section opens", async () => {
    const { ada, ben } = await team();
    const a = await mount(ada);
    const b = await mount(ben);
    await act(async () => { button(a.host, "Edit Goal").click(); });
    await type(must(a.host.querySelector("textarea"), "textarea"), "Keep this work.");
    await act(async () => { button(a.host, "Edit Risks").click(); });
    expect(a.host.querySelector(".brief-editor")?.getAttribute("aria-label")).toBe("Editing Goal");
    await act(async () => { button(a.host, "Add section").click(); });
    await settle();
    expect(orderedSections(b.room()).map((s) => s.heading)).toEqual(["Goal", "Risks"]);
    const editor = a.host.querySelector("textarea");
    expect(editor?.value).toBe("Keep this work.");

    await act(async () => { button(a.host, "Save").click(); });
    await settle();
    expect(orderedSections(b.room()).find((s) => s.heading === "Goal")?.body).toBe("Keep this work.");
    await act(async () => { button(a.host, "Edit Risks").click(); });
    await type(must(a.host.querySelector("textarea"), "textarea"), "Do not send this.");
    await key(must(a.host.querySelector("textarea"), "textarea"), "Escape");
    await settle();
    expect(orderedSections(b.room()).find((s) => s.heading === "Risks")?.body).toBe("None yet.");

    await act(async () => { button(a.host, "Add section").click(); });
    await settle();
    expect(orderedSections(b.room()).map((s) => s.heading)).toEqual(["Goal", "Risks", "New section"]);
  });

  it("keeps a section editor open when a teammate deletes the section, then saves only a private draft", async () => {
    const { portal, ada, ben } = await team();
    const a = await mount(ada);
    const b = await mount(ben);
    const id = need(orderedSections(a.room()).find(s => s.heading === "Goal"), "orderedSections(a.room()).find(s => s.heading === ").id;
    await act(async () => { button(a.host, "Edit Goal").click(); });
    const area = must(a.host.querySelector("textarea"), "editor");
    await type(area, "Unsent text from this device.");
    area.focus();
    await act(async () => { button(b.host, "Delete Goal").click(); });
    await act(async () => { button(b.host, "Delete section").click(); });
    await settle();
    expect(a.host.querySelector("textarea")).toBe(area);
    expect(document.activeElement).toBe(area);
    expect(area.value).toBe("Unsent text from this device.");
    expect(a.host.textContent).toContain("This section was deleted");
    expect(orderedSections(b.room()).some(s => s.id === id)).toBe(false);
    const before = portal.log.length;
    await key(area, "Enter", { ctrlKey: true });
    await settle();
    expect(a.host.textContent).toContain("Draft kept on this device.");
    expect(a.host.querySelector("textarea")).toBeNull();
    expect(a.host.querySelector('[data-section][aria-current="true"]')?.textContent).toContain("Risks");
    expect(portal.log.length).toBe(before);
    expect(b.host.textContent).not.toContain("Unsent text from this device.");
    await act(async () => render(null, a.host));
    const reopened = await mount(ada);
    await act(async () => { button(reopened.host, "Compare…").click(); });
    const dialog = must(reopened.host.querySelector<HTMLElement>('[role="dialog"]'), "draft comparison");
    expect(dialog.textContent).toContain("Yours: Unsent text from this device.");
    expect(buttons(dialog, "Keep both")).toHaveLength(0);
    expect(button(dialog, "Restore as shared section")).toBeTruthy();
    expect(orderedSections(b.room()).map(s => s.heading)).toEqual(["Risks"]);
    expect(portal.log.length).toBe(before);
  });

  it("keeps a shared Notes section when deletion was cancelled", async () => {
    const { portal, ada, ben } = await team();
    const a = await mount(ada);
    const b = await mount(ben);
    const before = portal.log.length;
    const dialog = () => must(a.host.querySelector<HTMLElement>('[role="alertdialog"]'), "delete review");
    await act(() => button(a.host, "Delete Goal").click());
    const confirm = button(dialog(), "Delete section");
    await act(() => { button(dialog(), "Cancel").click(); confirm.click(); });
    await settle();
    expect(orderedSections(b.room()).map(section => section.heading)).toEqual(["Goal", "Risks"]);
    expect(portal.log).toHaveLength(before);
    await act(() => button(a.host, "Delete Goal").click());
    await act(() => { const fresh = button(dialog(), "Delete section"); fresh.click(); fresh.click(); });
    await settle();
    expect(orderedSections(b.room()).map(section => section.heading)).toEqual(["Risks"]);
    expect(portal.log.slice(before).map(op => op.op)).toEqual(["del"]);
  });

  it("requires a fresh delete confirmation after a teammate edits the section", async () => {
    const { portal, ada, ben } = await team();
    const a = await mount(ada);
    const b = await mount(ben);
    const goal = () => orderedSections(b.room()).find(s => s.heading === "Goal");
    await act(() => { button(a.host, "Delete Goal").click(); });
    expect(a.host.querySelector('[role="alertdialog"]')?.textContent).toContain("Ship the beta.");
    await act(() => { button(b.host, "Edit Goal").click(); });
    await type(must(b.host.querySelector("textarea"), "section editor"), "New plan from Ben.");
    await act(() => { button(b.host, "Save").click(); });
    await settle();
    const afterEdit = portal.log.length;
    expect(a.host.querySelector('[role="alertdialog"]')?.textContent).not.toContain("New plan from Ben.");
    await act(() => { button(a.host, "Delete section").click(); });
    await settle();
    expect(goal()?.body).toBe("New plan from Ben.");
    expect(portal.log.length).toBe(afterEdit);
    expect(a.host.textContent).toContain("Review the section again");

    await act(() => { button(a.host, "Delete Goal").click(); });
    expect(a.host.querySelector('[role="alertdialog"]')?.textContent).toContain("New plan from Ben.");
    await act(() => { button(a.host, "Delete section").click(); });
    await settle();
    expect(goal()).toBeUndefined();
    expect(portal.log.slice(afterEdit).map(op => op.op)).toEqual(["del"]);
    expect(orderedSections(b.room()).map(s => s.heading)).toEqual(["Risks"]);
  });

  it("refuses a reviewed delete when an unseen teammate edit arrives at Portal first", async () => {
    const { portal, ada, ben } = await team();
    const a = await mount(ada);
    const b = await mount(ben);
    const goal = () => orderedSections(b.room()).find(s => s.heading === "Goal");
    await act(() => { button(a.host, "Delete Goal").click(); });
    const seen = must(goal(), "goal");
    const seq = must(a.room().get(seen.id), "reviewed version").seq;
    let release!: () => void;
    ada.holdNextSend(new Promise<void>(resolve => { release = resolve; }));
    await act(() => { button(a.host, "Delete section").click(); });
    try {
      expect(button(a.host, "Delete section").disabled).toBe(true);
      await b.room().update(seen.id, { ...seen, body: "Ben wins the race." }, { ifSeq: seq });
      expect(goal()?.body).toBe("Ben wins the race.");
    } finally { release(); }
    const afterEdit = portal.log.length;
    await settle();
    expect(goal()?.body).toBe("Ben wins the race.");
    expect(portal.log.length).toBe(afterEdit);
    expect(a.host.textContent).toContain("Delete not confirmed");
    expect(a.host.querySelector('[role="alertdialog"]')).toBeNull();
    expect(a.host.textContent).not.toContain("Kept drafts");
  });

  it("shows who is editing which section", async () => {
    const { ada, ben } = await team();
    const a = await mount(ada);
    const b = await mount(ben);
    await act(async () => { button(b.host, "Edit Goal").click(); });
    await heartbeat();
    const goal = need(a.host.querySelector<HTMLElement>("[data-section]"), "a.host.querySelector<HTMLElement>('[data-section]'");
    expect(goal.getAttribute("aria-label")).toBe("Goal, Ben editing");
    expect(need(a.host.querySelector(".brief-editing"), "a.host.querySelector('.brief-editing')").textContent).toBe("Ben is editing");
  });

  it.each([
    { current: "Current shared heading", mine: "My reviewed heading" },
    { current: "", mine: "My reviewed heading" },
    { current: "Goal", mine: "Goal" },
  ])("shows only the exact changed headings in a Brief conflict: %j", async ({ current, mine }) => {
    const { portal, ada, ben } = await team();
    const a = await mount(ada), b = await mount(ben);
    const edit = async (host: HTMLElement, heading: string, body: string) => {
      await act(() => { button(host, "Edit Goal").click(); });
      await type(must(host.querySelector<HTMLInputElement>(".brief-editor input")), heading);
      await type(must(host.querySelector<HTMLTextAreaElement>(".brief-editor textarea")), body);
    };
    await edit(a.host, current, "Shared section version.");
    await edit(b.host, mine, "My private section version.");
    await act(() => { button(a.host, "Save").click(); });
    await settle();
    await act(() => { button(b.host, "Save").click(); });
    await settle();
    const writes = portal.log.length;
    await act(() => { button(b.host, "Compare…").click(); });
    const compare = must(b.host.querySelector('[aria-label="Compare draft"]'));
    const headings = compare.querySelector('[aria-label="Heading differences"]');
    if (current === mine) {
      expect(headings).toBeNull();
      expect(buttons(compare as HTMLElement, "Keep both texts")).toHaveLength(0);
      expect(button(compare as HTMLElement, "Keep both").hasAttribute("aria-describedby")).toBe(false);
    }
    else {
      expect([...must(headings).querySelectorAll("dt, dd")].map(row => row.textContent))
        .toEqual(["Your heading", mine, "Shared heading", current || "Untitled section"]);
      const keepTexts = button(compare as HTMLElement, "Keep both texts");
      const description = must(keepTexts.getAttribute("aria-describedby"), "description ID");
      expect(compare.ownerDocument.getElementById(description)?.textContent).toContain("keeps only the shared heading");
      expect(buttons(compare as HTMLElement, "Keep both")).toHaveLength(0);
    }
    expect(compare.textContent).toContain("Yours: My private section version.");
    expect(compare.textContent).toContain("Shared: Shared section version.");
    expect(portal.log).toHaveLength(writes);
  });

  it.each(["already offline", "goes offline during the private draft read"] as const)("keeps a Brief recovery private when the author %s", async when => {
    const { portal, ada, ben } = await team();
    const seed = await ada.open();
    const goal = must(seed.entries().find(row => row.value.heading === "Goal"));
    const local = "Exact kept private recovery.";
    const store = draftStore(ada.kv, seed.scope.key);
    await store.put({ sectionId: goal.id, heading: goal.value.heading, body: local, theirs: { ...goal.value, seq: goal.seq, by: goal.by }, savedAt: 1, reason: "conflict" });
    seed.close();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const get = vi.fn(ada.kv.get);
    const a = await mount({ open: ada.open, kv: { ...ada.kv, get } }), b = await mount(ben);
    await act(() => { button(a.host, "Compare…").click(); });
    const dialog = () => must(a.host.querySelector<HTMLElement>('[aria-label="Compare draft"]'));
    const writes = portal.log.length;
    try {
      if (when === "goes offline during the private draft read") {
        get.mockImplementationOnce(async k => { await held; return ada.kv.get(k); });
        const beforeRead = get.mock.calls.length;
        await act(() => { button(dialog(), "Keep mine").click(); });
        expect(get).toHaveBeenCalledTimes(beforeRead + 1);
      }
      ada.offline();
      await vi.waitFor(() => expect(a.host.textContent).toContain("Offline: edits wait"));
      if (when === "already offline") await act(() => { button(dialog(), "Keep mine").click(); });
      await act(async () => { release(); await held; });
      await settle();
      expect(a.host.querySelector('[aria-label="Compare draft"]'), "offline recovery must not close the private comparison as if confirmed").not.toBeNull();
      expect(dialog().textContent).toContain(local);
      expect(button(dialog(), "Keep mine").disabled).toBe(true);
      expect(button(dialog(), "Keep both").disabled).toBe(true);
      expect(button(dialog(), "Keep theirs").disabled).toBe(false);
      expect((await store.get(goal.id))?.body).toBe(local);
      expect(orderedSections(a.room()).find(section => section.id === goal.id)?.body).toBe(goal.value.body);
      expect(orderedSections(b.room()).find(section => section.id === goal.id)?.body).toBe(goal.value.body);
      expect(portal.log).toHaveLength(writes);
      await ada.online();
      await vi.waitFor(() => expect(button(dialog(), "Keep mine").disabled).toBe(false));
      expect(portal.log).toHaveLength(writes);
      await act(() => { button(dialog(), "Keep mine").click(); });
      await vi.waitFor(() => expect(orderedSections(b.room()).find(section => section.id === goal.id)?.body).toBe(local));
      await vi.waitFor(async () => expect(await store.get(goal.id)).toBeUndefined());
      expect(portal.log).toHaveLength(writes + 1);
    } finally { release(); }
  });

  it("keeps a failed Brief edit without guessing that a teammate changed the text", async () => {
    const { portal, ada, ben } = await team();
    const a = await mount(ada), b = await mount(ben);
    const refusal = vi.spyOn(a.room(), "patch").mockRejectedValueOnce(new Error("Device connection refused this edit."));
    const before = portal.log.length;
    const text = "Private wording after an ordinary refusal.";
    await act(() => { button(a.host, "Edit Goal").click(); });
    await type(must(a.host.querySelector<HTMLTextAreaElement>(".brief-editor textarea")), text);
    await act(() => { button(a.host, "Save").click(); });
    await vi.waitFor(() => expect(a.host.querySelector('[aria-label="Kept drafts"]')).not.toBeNull());
    expect(a.host.querySelector('[aria-live="polite"]')?.textContent).toContain("Could not confirm the shared edit.");
    expect(a.host.querySelector('[aria-label="Kept drafts"]')?.textContent).toContain("the shared edit could not be confirmed");
    expect(a.host.textContent).not.toContain("changed the same lines");
    expect(refusal).toHaveBeenCalledTimes(1);
    expect(orderedSections(b.room())[0]?.body).toBe("Ship the beta.");
    await act(() => { button(a.host, "Compare…").click(); });
    expect(a.host.querySelector('[aria-label="Compare draft"]')?.textContent).toContain(text);
    expect(b.host.textContent).not.toContain(text);
    expect(portal.log).toHaveLength(before);
  });

  it("keeps a same-lines clash as a draft and recovers it with Keep both", async () => {
    const { ada, ben } = await team();
    const a = await mount(ada);
    const b = await mount(ben);
    await act(async () => { button(a.host, "Edit Goal").click(); });
    await act(async () => { button(b.host, "Edit Goal").click(); });
    await type(need(a.host.querySelector("textarea"), "a.host.querySelector('textarea')"), "Ship the beta in May.");
    await type(need(b.host.querySelector("textarea"), "b.host.querySelector('textarea')"), "Ship the beta to ten teams.");
    await act(async () => { button(a.host, "Save").click(); });
    await settle();
    await act(async () => { button(b.host, "Save").click(); });
    await settle();

    expect(need(orderedSections(b.room()).find((s) => s.heading === "Goal"), "orderedSections(b.room()).find((s) => s.heading ==").body).toBe("Ship the beta in May.");
    expect(b.host.textContent).toContain("Kept drafts");
    await act(async () => { button(b.host, "Compare…").click(); });
    const dialog = need(document.querySelector('[role="dialog"]'), "document.querySelector('[role='dialog']')");
    expect(dialog.textContent).toContain("Yours: Ship the beta to ten teams.");
    expect(dialog.textContent).toContain("Shared: Ship the beta in May.");
    const stale = button(dialog as HTMLElement, "Keep theirs");
    await act(() => {
      dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      stale.click();
    });
    await settle();
    expect(b.host.querySelector('[aria-label="Compare draft"]')).toBeNull();
    expect(b.host.textContent).toContain("Kept drafts");
    await act(() => button(b.host, "Compare…").click());
    const fresh = must(b.host.querySelector<HTMLElement>('[aria-label="Compare draft"]'));
    expect(fresh.textContent).toContain("Yours: Ship the beta to ten teams.");
    await act(async () => { button(fresh, "Keep both").click(); });
    await settle();
    const body = need(orderedSections(b.room()).find((s) => s.heading === "Goal"), "orderedSections(b.room()).find((s) => s.heading ==").body;
    expect(body).toContain("Ship the beta in May.");
    expect(body).toContain("Ship the beta to ten teams.");
    expect(b.host.textContent).not.toContain("Kept drafts");
  });

  it("keeps one draft decision pending when recovery buttons and Escape compete", async () => {
    const { ada, ben, portal } = await team();
    const a = await mount(ada);
    const b = await mount(ben);
    for (const { host } of [a, b]) await act(() => { button(host, "Edit Goal").click(); });
    await type(must(a.host.querySelector("textarea")), "Shared teammate edit.");
    await type(must(b.host.querySelector("textarea")), "The private review draft.");
    await act(() => { button(a.host, "Save").click(); });
    await settle();
    await act(() => { button(b.host, "Save").click(); });
    await settle();
    await act(() => { button(b.host, "Compare…").click(); });
    const dialog = must(b.host.querySelector<HTMLElement>('[aria-label="Compare draft"]'));
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    ben.holdNextSend(held);
    const before = portal.log.length;
    try {
      await act(() => {
        button(dialog, "Keep both").click();
        button(dialog, "Keep theirs").click();
        dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      await settle();
      expect(portal.log).toHaveLength(before);
      expect(b.host.querySelector('[aria-label="Compare draft"]')).toBe(dialog);
      expect(dialog.textContent).toContain("Yours: The private review draft.");
    } finally {
      await act(async () => { release(); await held; });
      await settle();
    }
    expect(portal.log.slice(before).filter(op => op.op === "set")).toHaveLength(1);
    expect(orderedSections(a.room()).find(section => section.heading === "Goal")?.body)
      .toBe("Shared teammate edit.\n\n---\n\nThe private review draft.");
    expect(b.host.querySelector('[aria-label="Compare draft"]')).toBeNull();
  });

  it("keeps a conflict draft when a teammate changes the shared text during comparison", async () => {
    const { ada, ben } = await team();
    const a = await mount(ada);
    const b = await mount(ben);
    const edit = async (host: HTMLElement, text: string) => {
      await act(async () => { button(host, "Edit Goal").click(); });
      await type(must(host.querySelector("textarea"), "textarea"), text);
    };
    const save = async (host: HTMLElement) => {
      await act(async () => { button(host, "Save").click(); });
      await settle();
    };
    const goal = () => orderedSections(a.room()).find((s) => s.heading === "Goal")?.body;
    const compare = () => b.host.querySelector<HTMLElement>('[role="dialog"]');

    await edit(a.host, "Shared first version.");
    await edit(b.host, "My local draft.");
    await save(a.host);
    await save(b.host);
    await act(async () => { button(b.host, "Compare…").click(); });
    expect(compare()?.textContent).toContain("Shared: Shared first version.");
    await edit(a.host, "Teammate changed this again.");
    await save(a.host);
    expect(goal()).toBe("Teammate changed this again.");
    expect(compare()?.textContent).not.toContain("Teammate changed this again.");

    const dialog = compare();
    if (!dialog) throw new Error("Missing compare dialog");
    await act(async () => { button(dialog, "Keep mine").click(); });
    await settle();
    expect(goal()).toBe("Teammate changed this again.");
    expect(compare()?.textContent).toContain("Shared: Teammate changed this again.");
    expect(compare()?.textContent).toContain("Yours: My local draft.");
    expect(b.host.textContent).toContain("Your draft is still kept; compare again");

    const refreshed = compare();
    if (!refreshed) throw new Error("Missing refreshed compare dialog");
    await act(async () => { button(refreshed, "Keep both").click(); });
    await settle();
    expect(goal()).toBe("Teammate changed this again.\n\n---\n\nMy local draft.");
    expect(compare()).toBeNull();
  });

  it("lets a read-only member read the brief and see editors but not write", async () => {
    const { portal } = await team();
    const vic = portal.user("usr_vic", "Vic", "viewer");
    const { host } = await mount(vic);
    expect(host.textContent).toContain("Ship the beta.");
    expect(host.textContent).toContain("You can read this brief but not edit it");
    expect(buttons(host, "Edit Goal")).toHaveLength(0);
    expect(buttons(host, "Add section")).toHaveLength(0);
    const goal = need(host.querySelector<HTMLElement>("[data-section]"), "host.querySelector<HTMLElement>('[data-section]')");
    await key(goal, "Enter");
    expect(host.querySelector(".brief-editor")).toBeNull();
  });

  it("says before sharing when words of other notes go along, and names those", async () => {
    const ada = briefPortal().user("usr_ada", "Ada", "member");
    await mount(ada, { share: { title: "Plan", text: "# Goal\nShip it.", also: ["Budget", "Team"] } });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("The brief also gets the words shown here from “Budget” and “Team”.");
    await mount(ada, { share: { title: "Plan", text: "# Goal\nShip it.", also: [] } });
    expect([...document.querySelectorAll('[role="dialog"]')].at(-1)?.textContent).not.toContain("also gets");
  });

  it("identifies the section with an overlong heading before a Notes share", async () => {
    const portal = briefPortal(), ada = portal.user("usr_ada", "Ada", "member");
    const text = `# Valid\nText.\n# ${"z".repeat(MAX_HEADING + 1)}\nSecond section.`;
    const { host } = await mount(ada, { share: { title: "Keep this personal note whole", text } });
    expect(button(host, "Share with Launch").disabled).toBe(true);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Section 2’s heading is too long");
    expect(portal.log).toEqual([]);
  });

  it("explains an oversized Notes brief rather than silently dropping its last section", async () => {
    const portal = briefPortal(), ada = portal.user("usr_ada", "Ada", "member");
    const body = Array.from({ length: MAX_SECTIONS + 1 }, (_, i) => `# Section ${i}\nText.`).join("\n");
    const done = vi.fn();
    const { host } = await mount(ada, { share: { title: "Too many sections", text: body }, onShareDone: done });
    expect(button(host, "Share with Launch").disabled).toBe(true);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Nothing will be shared");
    await act(() => button(host, "Keep it personal").click());
    expect(done).toHaveBeenCalledExactlyOnceWith("cancelled");
    expect(portal.log).toEqual([]);
  });

  it("keeps a replacement share review open after an earlier Notes brief share finishes", async () => {
    const portal = briefPortal(), ada = portal.user("usr_ada", "Ada", "member");
    const peer = await mount(portal.user("usr_ben", "Ben", "member"));
    const host = document.createElement("div");
    document.body.append(host); hosts.push(host);
    const open = () => ada.open();
    const completed = vi.fn();
    const show = (share: { title: string; text: string }) => act(async () => {
      render(<BriefPanel open={open} kv={ada.kv} publishShare={shareAsBrief} share={share} onShareDone={completed} />, host);
    });
    await show({ title: "Original personal note", text: "# Goal\nShare this only." });
    await settle();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    ada.holdNextSend(held);
    try {
      await act(() => button(host, "Share with Launch").click());
      await show({ title: "Replacement private note", text: "Never sent." });
      await act(async () => { release(); await held; });
      await vi.waitFor(() => expect(orderedSections(peer.room())[0]?.body).toBe("Share this only."));
      await settle();
      expect(completed).not.toHaveBeenCalled();
      expect(host.textContent).toContain("Replacement private note");
      expect(orderedSections(peer.room()).map(section => section.body)).toEqual(["Share this only."]);
    } finally { release(); }
  });

  it("does not imply a dispatched personal-note share can still be cancelled", async () => {
    const portal = briefPortal();
    const ada = portal.user("usr_ada", "Ada", "member");
    const ben = portal.user("usr_ben", "Ben", "member");
    const done = vi.fn();
    await mount(ada, { share: { title: "Plan", text: "# Goal\nShare once." }, onShareDone: done });
    const peer = await mount(ben);
    const dialog = must(document.querySelector<HTMLElement>('[role="dialog"]'), "share dialog");
    let release!: () => void;
    ada.holdNextSend(new Promise<void>(resolve => { release = resolve; }));
    try {
      await act(() => { const submit = button(dialog, "Share with Launch"); submit.click(); submit.click(); });
      await act(() => { button(dialog, "Keep it personal").click(); });
      await key(dialog, "Escape");
      expect(done).not.toHaveBeenCalled();
      expect(dialog.textContent).toContain("Sharing this note");
      expect(orderedSections(peer.room())).toEqual([]);
    } finally { release(); }
    await settle();
    expect(done).toHaveBeenCalledExactlyOnceWith("shared");
    expect(orderedSections(peer.room()).map(s => s.body)).toEqual(["Share once."]);
  });

  it("keeps first-brief refusal inside the review and never falls back to queuing", async () => {
    const portal = briefPortal(), ada = portal.user("usr_ada", "Ada", "member");
    const request = vi.fn(async () => { throw new MiniApiError("not_found", "Unavailable.", 404); });
    const done = vi.fn();
    const { host } = await mount(ada, {
      share: { title: "Private plan", text: "# Goal\nNot yet." },
      publishShare: (room, text) => initializeSharedBrief(room, text, () => room.scope, request),
      onShareDone: done,
    });
    const dialog = must(host.querySelector<HTMLElement>('[role="dialog"]'), "share dialog");
    await act(() => button(dialog, "Share with Launch").click());
    await vi.waitFor(() => expect(host.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain("Nothing was shared"));
    expect(request).toHaveBeenCalledTimes(1);
    expect(portal.log).toEqual([]);
    expect(done).not.toHaveBeenCalled();
  });

  it("keeps the first brief private offline, then requires a fresh click after reconnecting", async () => {
    const portal = briefPortal(), ada = portal.user("usr_ada", "Ada", "member");
    const publish = vi.fn(async (_room: BriefRoom, _text: string) => ({ count: 1, confirmed: true }));
    const done = vi.fn();
    const author = await mount(ada, { share: { title: "Plan", text: "# Goal\nPrivate draft." }, publishShare: publish, onShareDone: done });
    const review = () => must(author.host.querySelector<HTMLElement>('[role="dialog"]'), "share dialog");
    ada.offline();
    await settle();
    expect(button(review(), "Share with Launch").disabled).toBe(true);
    expect(review().textContent).toContain("Go online to share the first brief.");
    await act(() => { button(review(), "Share with Launch").click(); });
    expect(publish).not.toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();
    await ada.online();
    await vi.waitFor(() => expect(button(review(), "Share with Launch").disabled).toBe(false));
    expect(publish).not.toHaveBeenCalled();
    await act(() => button(review(), "Share with Launch").click());
    expect(publish).toHaveBeenCalledExactlyOnceWith(author.room(), "# Goal\nPrivate draft.");
    expect(done).toHaveBeenCalledExactlyOnceWith("shared");
  });

  it("does not report cancellation if the brief was stored but the response failed", async () => {
    const portal = briefPortal();
    const ada = portal.user("usr_ada", "Ada", "member");
    const ben = portal.user("usr_ben", "Ben", "member");
    const done = vi.fn();
    const author = await mount({ kv: ada.kv, open: async () => {
      const room = await ada.open();
      const batch = room.batch.bind(room);
      room.batch = async (ops) => {
        await batch(ops);
        throw new Error("Connection closed before confirmation.");
      };
      return room;
    } }, { share: { title: "Plan", text: "# Goal\nStored before the reply." }, onShareDone: done });
    const peer = await mount(ben);
    const dialog = must(author.host.querySelector<HTMLElement>('[role="dialog"]'), "share dialog");
    await act(() => { button(dialog, "Share with Launch").click(); });
    await settle();
    expect(orderedSections(peer.room()).map(s => s.body)).toEqual(["Stored before the reply."]);
    expect(portal.log.filter(op => op.op === "set")).toHaveLength(1);
    expect(done).toHaveBeenCalledExactlyOnceWith("unconfirmed");
    expect(author.host.textContent).toContain("Could not confirm sharing");
  });

  it("shares a personal note only after the person confirms", async () => {
    const portal = briefPortal();
    const ada = portal.user("usr_ada", "Ada", "member");
    const done = vi.fn();
    const share = { title: "Plan", text: "# Goal\nShip it." };
    const first = await mount(ada, { share, onShareDone: done });
    const dialog = need(document.querySelector<HTMLElement>('[role="dialog"]'), "document.querySelector<HTMLElement>('[role='dialog");
    expect(dialog.textContent).toContain("“Plan” is a personal note: only you can see it.");
    const staleShare = button(dialog, "Share with Launch");
    const peer = await mount(portal.user("usr_ben", "Ben", "member"));
    await act(async () => { button(dialog, "Keep it personal").click(); staleShare.click(); });
    await settle();
    expect(done).toHaveBeenCalledExactlyOnceWith("cancelled");
    expect(orderedSections(peer.room())).toEqual([]);
    expect(portal.log).toHaveLength(0);

    await act(() => render(null, first.host));
    const fresh = await mount(ada, { share, onShareDone: done });
    const review = must(fresh.host.querySelector<HTMLElement>('[role="dialog"]'), "fresh share review");
    await act(async () => { button(review, "Share with Launch").click(); });
    await settle();
    expect(done).toHaveBeenLastCalledWith("shared");
    expect(orderedSections(peer.room()).map((s) => s.heading)).toEqual(["Goal"]);
    expect(portal.log.filter(op => op.op === "set")).toHaveLength(1);
  });
});


type PortalBriefFixture = { base: string; org: string; workspace: string; project: string;
  author: string; authorId: string; teammate: string; sectionId: string };

function realBrief(f: PortalBriefFixture, beforeAuthorWrite?: () => Promise<void>) {
  const origin = new URL(f.base);
  expect(origin.origin).toBe(`http://127.0.0.1:${origin.port}`);
  const route = `/portal/v1/orgs/${f.org}/collab/project/${f.project}/dev.mini.notes/${BRIEF_ROOM}`;
  async function ask<R>(token: string, method = "GET", path = "", body?: unknown): Promise<R> {
    const response = await fetch(origin.origin + route + path, { method, headers:{
      Authorization:`Bearer ${token}`, "Content-Type":"application/json",
    }, signal:AbortSignal.timeout(4000), ...(body === undefined ? {} : { body:JSON.stringify(body) }) });
    const result = await response.json();
    if (!response.ok) throw new MiniApiError(result.error.code, result.error.message, response.status);
    return result;
  }
  const kv = briefPortal().user(f.authorId, "Author", "member").kv;
  const ids = { account:"fixture", orgId:f.org, workspaceId:f.workspace, projectId:f.project };
  const scope: CollabScope = { kind:"project", ...ids, key:collabScopeKey("project", ids), role:"member",
    label:{ project:"Fixture", workspace:"Fixture" }, capabilities:capabilitiesFor("member", "project"),
    self:{ id:f.authorId, name:"Author" } };
  let catchUp: (() => void) | undefined;
  const driverHost: CollabHost = {
    kv:kv as unknown as CollabHost["kv"], scope:() => scope, onScope:() => () => {},
    async request<R>(method: string, path: string, body?: unknown) {
      const url = new URL(path, origin);
      const prefix = `/api/v1/collab/project/${f.project}/${BRIEF_ROOM}`;
      if (!url.pathname.startsWith(prefix)) throw new Error("Unexpected fixture room.");
      const action = url.pathname.slice(prefix.length);
      if (method === "POST" && action === "/ops") await beforeAuthorWrite?.();
      return ask<R>(f.author, method, action + (url.searchParams.has("since") ? `?since=${url.searchParams.get("since")}` : ""), body);
    },
    hostEvent(type, notify) {
      if (type === "events.lagged") {
        catchUp = () => notify({ type:"events.lagged" } as Parameters<typeof notify>[0]);
        return () => { catchUp = undefined; };
      }
      return () => {};
    },
  };
  const user = { kv, open:() => createCollabRoom<Section, BriefArrangement>(driverHost, BRIEF_ROOM) };
  const read = () => ask<{head:number; entries:Record<string, {tomb?:boolean; value?:Section}>; arrangement:Record<string, unknown>}>(f.teammate);
  return { user, ask, read, catchUp: () => must(catchUp, "SDK catch-up callback")() };
}

const deletionFixture = process.env.MINI_P31_DELETION_FIXTURE;
it.skipIf(!deletionFixture)("P31 real Portal leaves a deleted section gone until the author explicitly restores it", async () => {
  const f = JSON.parse(need(deletionFixture, "deletionFixture")) as PortalBriefFixture;
  const { user, ask, read, catchUp } = realBrief(f);
  const a = await mount(user);
  await vi.waitFor(() => expect(button(a.host, "Edit Goal").disabled).toBe(false), {timeout: 5000});
  const text = "Visible only after I choose to restore.";
  await act(async () => { button(a.host, "Edit Goal").click(); });
  const area = must(a.host.querySelector("textarea"), "editor");
  await type(area, text);
  const current = must(a.room().get(f.sectionId), "shared section");
  const result = await ask<{ head: number; applied: unknown[] }>(f.teammate, "POST", "/ops", {
    session:"s_fixture_teammate", ops:[{ op:"del", id:f.sectionId, ifSeq:current.seq }],
  });
  expect(result.applied).toHaveLength(1);
  await act(async () => { catchUp(); });
  await vi.waitFor(() => expect(a.host.textContent).toContain("This section was deleted"));
  expect(area.value).toBe(text);
  await act(async () => { button(a.host, "Keep local draft").click(); });
  await settle();
  const keptPrivate = await read();
  expect(keptPrivate.head).toBe(result.head);
  expect(keptPrivate.entries[f.sectionId]?.tomb).toBe(true);
  expect(JSON.stringify(keptPrivate)).not.toContain(text);
  await act(async () => render(null, a.host));
  const reopened = await mount(user);
  await vi.waitFor(() => expect(button(reopened.host, "Compare…").disabled).toBe(false), {timeout: 5000});
  await act(async () => { button(reopened.host, "Compare…").click(); });
  const dialog = must(reopened.host.querySelector<HTMLElement>('[role="dialog"]'), "draft dialog");
  expect(dialog.textContent).toContain(text);
  expect((await read()).head).toBe(result.head);
  await act(async () => { button(dialog, "Restore as shared section").click(); });
  await vi.waitFor(async () => expect((await read()).entries[f.sectionId]?.value?.body).toBe(text));
  await vi.waitFor(() => expect(reopened.host.textContent).not.toContain("Kept drafts"));
}, 12_000);

const saveFixture = process.env.MINI_P163_SAVE_FIXTURE;
const addOnceFixture = process.env.MINI_P241_VERIFY_ADD === "1" ? saveFixture : undefined;
it.skipIf(!saveFixture || !!addOnceFixture)("P163 real Portal preserves the submitted text when a teammate wins the same-line edit", async () => {
  const f = JSON.parse(need(saveFixture, "saveFixture")) as PortalBriefFixture;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let pendingWrites = 0;
  const { user, ask, read } = realBrief(f, async () => { pendingWrites++; await gate; });
  const a = await mount(user);
  await vi.waitFor(() => expect(button(a.host, "Edit Goal").disabled).toBe(false), {timeout: 5000});
  await act(() => { button(a.host, "Edit Goal").click(); });
  const area = must(a.host.querySelector("textarea"), "editor");
  const mine = "Author's submitted text.";
  const theirs = "Teammate changed the same line.";
  const previousSeq = must(a.room().get(f.sectionId), "shared section").seq;
  await type(area, mine);
  const save = button(a.host, "Save");
  await act(() => {
    area.dispatchEvent(new KeyboardEvent("keydown", { key:"Enter", ctrlKey:true, bubbles:true, cancelable:true }));
    save.click();
    area.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true, cancelable:true }));
  });
  let peerHead = -1;
  try {
    expect(area.readOnly).toBe(true);
    expect(a.host.textContent).toContain("Saving this version");
    expect(a.host.querySelector(".brief-editor textarea")).toBe(area);
    expect(area.value).toBe(mine);
    expect(a.host.textContent).not.toContain("Edit cancelled");
    await vi.waitFor(() => expect(pendingWrites).toBe(1));
    await key(area, "Enter", { ctrlKey: true });
    expect(pendingWrites).toBe(1);
    const peer = await ask<{ head: number; applied: unknown[] }>(f.teammate, "POST", "/ops", {
      session:"s_fixture_teammate", ops:[{ op:"set", id:f.sectionId, ifSeq:previousSeq,
        value:{id:f.sectionId, heading:"Goal", body:theirs} }],
    });
    expect(peer.applied).toHaveLength(1);
    peerHead = peer.head;
  } finally { release(); }
  await vi.waitFor(() => expect(a.host.textContent).toContain("Kept drafts"));
  await act(() => { button(a.host, "Compare…").click(); });
  const dialog = must(a.host.querySelector('[role="dialog"]'), "draft comparison");
  expect(dialog.textContent).toContain(mine);
  expect(dialog.textContent).toContain(theirs);
  await act(() => render(null, a.host));
  const reopened = await mount(user);
  await vi.waitFor(() => expect(button(reopened.host, "Compare…").disabled).toBe(false), {timeout: 5000});
  await act(() => { button(reopened.host, "Compare…").click(); });
  expect(must(reopened.host.querySelector('[role="dialog"]'), "reopened draft comparison").textContent).toContain(mine);
  const final = await read();
  expect(final.head).toBe(peerHead);
  expect(final.entries[f.sectionId]?.value?.body).toBe(theirs);
  expect(JSON.stringify(final)).not.toContain(mine);
  expect(pendingWrites).toBe(1);
}, 12_000);

const deleteReviewFixture = process.env.MINI_P183_DELETE_FIXTURE;
it.skipIf(!deleteReviewFixture)("P183 real Portal keeps a teammate's latest brief section until fresh confirmation", async () => {
  const f = JSON.parse(need(deleteReviewFixture, "deleteReviewFixture")) as PortalBriefFixture;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let writes = 0;
  const { user, ask, read, catchUp } = realBrief(f, async () => { if (++writes === 1) await gate; });
  const neighbor = "sec_fixture_risks";
  const post = (op: unknown) => ask<{ head: number; applied: {seq:number}[] }>(f.teammate, "POST", "/ops", {
    session: "s_fixture_teammate", ops: [op],
  });
  const update = async (ifSeq: number, body: string) => {
    const result = await post({ op:"set", id:f.sectionId, ifSeq, value:{id:f.sectionId, heading:"Goal", body} });
    expect(result.applied).toHaveLength(1);
    return result;
  };
  expect((await post({ op:"arr", key:"order", value:[f.sectionId, neighbor] })).applied).toHaveLength(1);
  const before = await read();
  const a = await mount(user);
  await vi.waitFor(() => expect(button(a.host, "Edit Goal").disabled).toBe(false), {timeout: 5000});
  const dialog = () => must(a.host.querySelector<HTMLElement>('[role="alertdialog"]'), "delete review");
  const review = () => act(() => { button(a.host, "Delete Goal").click(); });
  const confirm = () => act(() => { button(dialog(), "Delete section").click(); });
  const initial = must(a.room().get(f.sectionId), "original section");
  const updated = "Teammate changed the project plan.";
  const finalText = "Teammate saved another revision before the delete arrived.";

  await review();
  expect(dialog().textContent).toContain(initial.value.body);
  const peer = await update(initial.seq, updated);
  await act(() => { catchUp(); });
  await vi.waitFor(() => expect(a.room().get(f.sectionId)?.value.body).toBe(updated));
  expect(dialog().textContent).not.toContain(updated);
  await confirm();
  await vi.waitFor(() => expect(a.host.textContent).toContain("Review the section again"));
  expect(writes).toBe(0);
  expect((await read()).head).toBe(peer.head);

  await review();
  expect(dialog().textContent).toContain(updated);
  await confirm();
  let peerHead = -1;
  try {
    await vi.waitFor(() => expect(writes).toBe(1));
    expect(button(dialog(), "Delete section").disabled).toBe(true);
    peerHead = (await update(must(peer.applied[0], "peer receipt").seq, finalText)).head;
  } finally { release(); }
  await vi.waitFor(() => expect(a.host.textContent).toContain("Delete not confirmed"));
  const retained = await read();
  expect(retained.head).toBe(peerHead);
  expect(retained.entries[f.sectionId]?.value?.body).toBe(finalText);
  expect(retained.entries[neighbor]).toEqual(before.entries[neighbor]);
  expect(retained.arrangement).toEqual(before.arrangement);
  expect(writes).toBe(1);

  await act(() => { catchUp(); });
  await vi.waitFor(() => expect(a.room().get(f.sectionId)?.value.body).toBe(finalText));
  await review();
  expect(dialog().textContent).toContain(finalText);
  await confirm();
  await vi.waitFor(async () => expect((await read()).entries[f.sectionId]?.tomb).toBe(true));
  const done = await read();
  expect(done.head).toBe(peerHead + 1);
  expect(done.entries[neighbor]).toEqual(before.entries[neighbor]);
  expect(done.arrangement).toEqual(before.arrangement);
  expect(writes).toBe(2);
}, 15_000);

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

it("adds one shared brief section when Add section is clicked twice quickly", async () => {
  const { ada, ben } = await team();
  const a = await mount(ada);
  const b = await mount(ben);
  const before = orderedSections(b.room()).map(s => s.id);
  const add = button(a.host, "Add section");
  await act(() => { add.click(); add.click(); });
  await vi.waitFor(() => expect(orderedSections(b.room()).length).toBeGreaterThan(before.length));
  await settle();
  const sent = orderedSections(b.room()).filter(s => !before.includes(s.id));
  expect(sent).toHaveLength(1);
  expect(sent[0]?.heading).toBe("New section");
  const editor = a.host.querySelector('.brief-editor[aria-label="Editing New section"]');
  expect(editor).not.toBeNull();
  const mine = orderedSections(a.room()).filter(s => !before.includes(s.id));
  expect(mine.map(s => s.id)).toEqual(sent.map(s => s.id));
});

it.skipIf(!addOnceFixture)("P163 real Portal fixture: P241 double click adds just one section in the shared brief", async () => {
  const f = JSON.parse(must(addOnceFixture, "joined Add section fixture")) as PortalBriefFixture;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let writes = 0;
  const { user, read } = realBrief(f, async () => { writes++; await held; });
  const before = await read();
  const a = await mount(user);
  try {
    const add = button(a.host, "Add section");
    await act(() => { add.click(); add.click(); });
    await vi.waitFor(() => expect(writes).toBe(1));
    expect(await read()).toEqual(before);
    await act(async () => { release(); await held; });
    await vi.waitFor(() => expect(a.host.querySelector('.brief-editor[aria-label="Editing New section"]')).not.toBeNull());
    const saved = await read();
    expect(writes).toBe(1);
    const added = Object.keys(saved.entries).filter(id => !(id in before.entries));
    expect(added).toHaveLength(1);
    const id = must(added[0], "single shared section");
    expect(saved.entries[id]?.value).toEqual({ id, heading: "New section", body: "" });
    for (const [original, row] of Object.entries(before.entries)) expect(saved.entries[original]).toEqual(row);
    expect(orderedSections(a.room()).filter(row => row.heading === "New section").map(row => row.id)).toEqual(added);
  } finally { release(); }
}, 12_000);

it.each(["Save", "Escape"])("keeps the brief editor open during a save followed by rapid %s", async (second) => {
  const { portal, ada, ben } = await team();
  const a = await mount(ada);
  const b = await mount(ben);
  await act(() => { button(a.host, "Edit Goal").click(); });
  const area = must(a.host.querySelector<HTMLTextAreaElement>(".brief-editor textarea"), "brief editor");
  const body = "Wait for the shared save to be confirmed.";
  await type(area, body);
  const oldWrites = portal.log.length;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  ada.holdNextSend(held);
  try {
    const save = button(a.host, "Save");
    await act(() => {
      area.dispatchEvent(new KeyboardEvent("keydown", { key:"Enter", ctrlKey:true, bubbles:true, cancelable:true }));
      if (second === "Save") save.click();
      else area.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true, cancelable:true }));
    });
    await settle();
    expect(a.host.querySelector(".brief-editor")).not.toBeNull();
    expect(area.readOnly).toBe(true);
    expect(a.host.textContent).toContain("Saving this version");
    expect(a.host.textContent).not.toContain("Edit cancelled");
    expect(orderedSections(b.room()).find(row => row.heading === "Goal")?.body).toBe("Ship the beta.");
    expect(portal.log).toHaveLength(oldWrites);
  } finally { release(); }
  await vi.waitFor(() => expect(a.host.querySelector(".brief-editor")).toBeNull());
  expect(orderedSections(b.room()).find(row => row.heading === "Goal")?.body).toBe(body);
  expect(portal.log.slice(oldWrites).filter(op => op.op === "set")).toHaveLength(1);
});

it("retries opening a Notes project brief without changing its shared sections", async () => {
  const { ada, ben, portal } = await team();
  const watcher = await mount(ben);
  const before = portal.log.length;
  const open = vi.fn(ada.open).mockRejectedValueOnce(new Error("Synthetic brief is temporarily unavailable"));
  const { host } = await mount(ada, { open });
  await vi.waitFor(() => expect(host.textContent).toContain("Synthetic brief is temporarily unavailable"));
  expect(buttons(host, "Add section")).toHaveLength(0);
  const retry = button(host, "Retry opening brief");
  retry.focus();
  await act(() => { retry.click(); retry.click(); });
  // Retry went with its own press.
  expect(document.activeElement).toBe(host.querySelector(".brief-title"));
  await vi.waitFor(() => expect(buttons(host, "Edit Goal")).toHaveLength(1));
  expect(open).toHaveBeenCalledTimes(2);
  expect(host.textContent).not.toContain("Synthetic brief is temporarily unavailable");
  expect(portal.log).toHaveLength(before);
  expect(orderedSections(watcher.room()).map(section => section.heading)).toEqual(["Goal", "Risks"]);
});

it("hides shared Notes brief content when its room closes", async () => {
  const { ada, ben, portal } = await team();
  const a = await mount(ada), b = await mount(ben);
  const before = portal.log.length;
  await act(() => button(a.host, "Edit Goal").click());
  const stale = button(a.host, "Save");
  await type(must(a.host.querySelector("textarea")), "Private fixture edit");
  await act(() => { a.room().close(); stale.click(); });
  await vi.waitFor(() => expect(a.host.textContent).toContain("This brief is no longer available here."));
  expect(a.host.textContent).not.toContain("None yet.");
  expect(a.host.textContent).not.toContain("No brief yet");
  expect(a.host.querySelector(".brief-editor")).toBeNull();
  expect(portal.log).toHaveLength(before);
  expect(orderedSections(b.room())[0]?.body).toContain("Ship the beta.");
});

it("preserves the local comparison draft if the brief closes before Keep theirs", async () => {
  const { ada, ben, portal } = await team();
  const a = await mount(ada), b = await mount(ben);
  for (const [host, text] of [[a.host, "Shared replacement."], [b.host, "Private text to keep."]] as const) {
    await act(() => button(host, "Edit Goal").click());
    await type(must(host.querySelector("textarea")), text);
  }
  await act(() => button(a.host, "Save").click());
  await vi.waitFor(() => expect(orderedSections(b.room())[0]?.body).toBe("Shared replacement."));
  await act(() => button(b.host, "Save").click());
  await vi.waitFor(() => expect(buttons(b.host, "Compare…")).toHaveLength(1));
  await act(() => button(b.host, "Compare…").click());
  const dialog = must(document.querySelector<HTMLElement>('[aria-label="Compare draft"]'));
  const keepTheirs = button(dialog, "Keep theirs");
  const before = portal.log.length;
  await act(() => { b.room().close(); keepTheirs.click(); });
  await vi.waitFor(() => expect(b.host.textContent).toContain("This brief is no longer available here."));
  const reopened = await mount(ben);
  await vi.waitFor(() => expect(buttons(reopened.host, "Compare…")).toHaveLength(1));
  await act(() => button(reopened.host, "Compare…").click());
  expect(document.querySelector('[aria-label="Compare draft"]')?.textContent).toContain("Private text to keep.");
  expect(portal.log).toHaveLength(before);
});

it("reloads only kept brief drafts after a private device read fails", async () => {
  const { portal, ada, ben } = await team();
  const authored = "Saved private recovery text, not shared";
  const seed = await ada.open();
  const goal = must(orderedSections(seed)[0]);
  await draftStore(ada.kv, seed.scope.key).put({
    sectionId: goal.id, heading: goal.heading, body: authored, reason: "denied", savedAt: 1, theirs: null,
  });
  seed.close();
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const list = vi.fn(ada.kv.list).mockRejectedValueOnce(Error("Local storage paused"))
    .mockImplementationOnce(async (prefix) => { await pending; return ada.kv.list(prefix); });
  const open = vi.fn(ada.open);
  const a = await mount({ open, kv: { ...ada.kv, list } });
  const b = await mount(ben);
  const before = portal.log.length;
  expect(open).toHaveBeenCalledTimes(1);
  expect(orderedSections(a.room()).map(section => section.heading)).toEqual(["Goal", "Risks"]);
  expect(a.host.textContent).toContain("Couldn't read kept drafts on this device.");
  expect(a.host.textContent).not.toContain("Kept drafts");
  const retry = button(a.host, "Retry kept drafts");
  retry.focus();
  await act(() => { retry.click(); retry.click(); });
  expect(document.activeElement).toBe(a.host.querySelector(".brief-title"));
  expect(list).toHaveBeenCalledTimes(2);
  expect(buttons(a.host, "Retry kept drafts")).toHaveLength(0);
  await act(async () => { finish(); await pending; });
  await vi.waitFor(() => expect(a.host.textContent).toContain("Kept drafts"));
  await act(() => button(a.host, "Compare…").click());
  expect(must(a.host.querySelector('[aria-label="Compare draft"]')).textContent).toContain(authored);
  expect(a.host.textContent).not.toContain("Couldn't read kept drafts");
  expect(b.host.textContent).not.toContain(authored);
  expect(open).toHaveBeenCalledTimes(1);
  expect(portal.log).toHaveLength(before);
});

it("keeps a newly saved private brief draft visible after an older empty list finishes", async () => {
  const { portal, ada, ben } = await team();
  let finish = () => {};
  const initial = new Promise<string[]>(resolve => { finish = () => resolve([]); });
  const list = vi.fn(ada.kv.list).mockReturnValueOnce(initial);
  const a = await mount({ open: ada.open, kv: { ...ada.kv, list } });
  const b = await mount(ben);
  const local = "Unsent notes kept after the teammate deleted Goal.";
  try {
    expect(list).toHaveBeenCalledTimes(1);
    await act(() => button(a.host, "Edit Goal").click());
    const area = must(a.host.querySelector("textarea"));
    await type(area, local);
    await act(() => button(b.host, "Delete Goal").click());
    await act(() => button(b.host, "Delete section").click());
    await vi.waitFor(() => expect(a.host.textContent).toContain("This section was deleted"));
    const before = portal.log.length;
    await key(area, "Enter", { ctrlKey: true });
    await vi.waitFor(() => expect(a.host.textContent).toContain("Kept drafts"));
    await act(async () => { finish(); await initial; });
    await settle();
    expect(a.host.textContent).toContain("Kept drafts");
    await act(() => button(a.host, "Compare…").click());
    expect(must(a.host.querySelector('[aria-label="Compare draft"]')).textContent).toContain(local);
    expect(b.host.textContent).not.toContain(local);
    expect(portal.log).toHaveLength(before);
  } finally { finish(); }
});

it("clears only the failed local-draft Save feedback after a confirmed retry", async () => {
  const { portal, ada, ben } = await team();
  const put = vi.fn(ada.kv.set);
  const a = await mount({ open: ada.open, kv: { ...ada.kv, set: put } });
  const b = await mount(ben);
  const local = "Do not lose this private section.";
  await act(() => button(a.host, "Edit Goal").click());
  await type(must(a.host.querySelector("textarea")), local);
  await act(() => button(b.host, "Delete Goal").click());
  await act(() => button(b.host, "Delete section").click());
  await vi.waitFor(() => expect(b.host.querySelector('[role="status"]')?.textContent).toBe("Deleted Goal."));
  await vi.waitFor(() => expect(a.host.textContent).toContain("This section was deleted"));
  const before = portal.log.length;
  const first = put.mock.calls.length;
  put.mockRejectedValueOnce(Error("Fixture could not keep the private draft."));
  await act(() => { button(a.host, "Keep local draft").click(); });
  await vi.waitFor(() => expect(a.host.textContent).toContain("Fixture could not keep the private draft."));
  expect(a.host.querySelector("textarea")?.value).toBe(local);
  expect(a.host.textContent).not.toContain("Kept drafts");
  expect(put).toHaveBeenCalledTimes(first + 1);
  await act(() => { button(a.host, "Keep local draft").click(); });
  await vi.waitFor(() => expect(a.host.textContent).toContain("Kept drafts"));
  expect(a.host.textContent).toContain("Draft kept on this device.");
  expect(a.host.textContent).not.toContain("Fixture could not keep the private draft.");
  expect(put).toHaveBeenCalledTimes(first + 2);
  await act(() => button(a.host, "Compare…").click());
  expect(must(a.host.querySelector('[aria-label="Compare draft"]')).textContent).toContain(local);
  expect(b.host.textContent).not.toContain(local);
  expect(portal.log).toHaveLength(before);
});
