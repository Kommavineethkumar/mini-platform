// @vitest-environment happy-dom
// What a screen reader is told by the kit's own parts: names, roles, headings and announcements. The look of each part is
// covered elsewhere; here only the inline resets that keep a new heading looking like the text it was are checked.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { Avatar, Button, Dialog, Empty, ErrorNote, Field, IconSwapButton, Kbd, Range, Segmented, Sheet, Spinner, Stepper, SubNav, Table, TextArea, spokenKeys } from "./index";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });
const mount = (ui: preact.ComponentChild) => act(() => { render(ui, root); });
const q = <T extends Element = HTMLElement>(sel: string) => { const el = root.querySelector<T>(sel); if (!el) throw new Error(`missing ${sel}`); return el; };
const all = (sel: string) => [...root.querySelectorAll<HTMLElement>(sel)];
const frames = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });

describe("headings", () => {
  it("a SubNav group is a level 3 heading, and the rows stay direct children of the list", () => {
    mount(<SubNav title="Settings" value="a" onChange={() => {}} items={[{ group: "Apps" }, { value: "a", label: "Agent", icon: "agent" }]} />);
    const h = q(".mini-subnav-items > h3.sec");
    expect(h.textContent).toBe("Apps");
    expect(h.style.margin).toMatch(/^0/);
    expect(h.style.fontFamily).toBe("inherit");
    expect(all(".mini-subnav-items > button.row")).toHaveLength(1);
  });

  it.each([["dialog", Dialog], ["sheet", Sheet]] as const)("the title of a %s is a level 2 heading", (_, Part) => {
    mount(<Part title="Delete Notes?" onClose={() => {}}>Body</Part>);
    expect(q("h2.tt").textContent).toBe("Delete Notes?");
    expect(q("h2.tt").style.margin).toMatch(/^0/);
    expect(q('[role="dialog"]').getAttribute("aria-label")).toBe("Delete Notes?");
  });

  it.each([["dialog", Dialog], ["sheet", Sheet]] as const)("a %s with a richer title is named by it, and by the caller's label first", (_, Part) => {
    const title = <span><Avatar name="Ana Ruiz" />Ana Ruiz</span>;
    mount(<Part title={title}>Body</Part>);
    const panel = q('[role="dialog"]');
    expect(panel.getAttribute("aria-label")).toBeNull();
    expect(document.getElementById(panel.getAttribute("aria-labelledby") ?? "")).toBe(q("h2.tt"));
    mount(<Part title={title} label="Person">Body</Part>);
    expect(q('[role="dialog"]').getAttribute("aria-label")).toBe("Person");
    expect(q('[role="dialog"]').getAttribute("aria-labelledby")).toBeNull();
  });

  it("a title that holds a field, a button or a part the kit cannot see into is no heading, and still names the dialog", () => {
    const Own = () => <input aria-label="Name" />;
    for (const title of [<span><textarea aria-label="Task title">Ship it</textarea></span>, <><b>Plan</b><Button>Rename</Button></>, <Own />]) {
      mount(<Sheet title={title}>Body</Sheet>);
      expect(root.querySelector("h2")).toBeNull();
      expect(q('[role="dialog"]').getAttribute("aria-labelledby")).toBe(q("div.tt").id);
    }
  });

  it("an empty state is a heading only when it is given a level", () => {
    mount(<Empty icon="doc" title="Nothing here" />);
    expect(q(".et").tagName).toBe("DIV");
    expect(q(".et").getAttribute("style")).toBeNull();
    mount(<Empty icon="doc" title="Nothing here" level={1} />);
    expect(q("h1.et").textContent).toBe("Nothing here");
    expect(q("h1.et").style.fontFamily).toBe("inherit");
  });
});

describe("Segmented as a choice", () => {
  type V = "a" | "b" | "c";
  const items = [{ value: "a" as V, label: "Light" }, { value: "b" as V, label: "Dark" }, { value: "c" as V, label: "System" }];
  function Host({ start = "a" as string }) {
    const [v, setV] = useState(start as V);
    return <Segmented kind="choice" label="Theme" items={items} value={v} onChange={setV} />;
  }
  const radios = () => all('[role="radiogroup"][aria-label="Theme"] > [role="radio"]');
  const press = (key: string) => act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  const checked = () => radios().filter((r) => r.getAttribute("aria-checked") === "true").map((r) => r.textContent);

  it("is a radio group with one checked radio and one Tab stop, and no tabs", () => {
    mount(<Host />);
    expect(root.querySelector('[role="tab"], [role="tablist"], [aria-selected]')).toBeNull();
    expect(checked()).toEqual(["Light"]);
    expect(radios().map((r) => r.tabIndex)).toEqual([0, -1, -1]);
    expect(radios()[0]?.style.color).toBe("var(--ink)");
    expect(root.querySelector(".mini-seg > .thumb")).not.toBeNull();
  });

  it("moves with all four arrow keys, Home and End, and focus follows", async () => {
    mount(<Host />);
    radios()[0]?.focus();
    for (const [key, want] of [["ArrowRight", "Dark"], ["ArrowDown", "System"], ["ArrowDown", "Light"], ["ArrowUp", "System"], ["ArrowLeft", "Dark"], ["Home", "Light"], ["End", "System"]] as const) {
      press(key);
      await frames();
      expect(checked(), key).toEqual([want]);
      expect(document.activeElement?.textContent, key).toBe(want);
    }
  });

  it("with nothing chosen the first radio is the Tab stop", () => {
    mount(<Host start="mixed" />);
    expect(checked()).toEqual([]);
    expect(radios().map((r) => r.tabIndex)).toEqual([0, -1, -1]);
  });

  it("stays a tab list without the kind, where ArrowDown does nothing", () => {
    let seen = 0;
    mount(<Segmented label="View" items={items} value="a" onChange={() => { seen++; }} />);
    expect(q('[role="tab"][aria-selected="true"]').textContent).toBe("Light");
    q('[role="tab"]').focus();
    press("ArrowDown");
    expect(seen).toBe(0);
  });
});

describe("what is announced", () => {
  it("IconSwapButton says it is done from a status outside the button, mounted and empty before", async () => {
    mount(<IconSwapButton icon="copy" activeIcon="check" label="Copy link" activeLabel="Copied" />);
    const status = q('[role="status"]');
    expect(status.textContent).toBe("");
    expect(status.closest("button")).toBeNull();
    await act(async () => { q("button").click(); });
    expect(q('[role="status"]')).toBe(status);
    expect(status.textContent).toBe("Copied");
  });

  it("a Range says its value once: the shown one is hidden from a screen reader", () => {
    mount(<Range label="Volume" value={25} format={(v) => `${v}%`} />);
    expect(q("output").textContent).toBe("25%");
    expect(q("output").getAttribute("aria-hidden")).toBe("true");
    expect(q("input").getAttribute("aria-valuetext")).toBe("25%");
  });

  it("a quiet ErrorNote is no alert", () => {
    mount(<ErrorNote error="It failed" />);
    expect(q('[role="alert"]').textContent).toBe("It failed");
    mount(<ErrorNote error="It failed" quiet />);
    expect(root.textContent).toBe("It failed");
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it("a Spinner with an empty label is hidden, and says Working or its own words otherwise", () => {
    mount(<><Spinner /><Spinner label="Saving" /><Spinner label="" /></>);
    const [plain, named, silent] = all(".mini-spin");
    expect(plain?.getAttribute("aria-label")).toBe("Working");
    expect(named?.getAttribute("aria-label")).toBe("Saving");
    expect(silent?.getAttribute("aria-hidden")).toBe("true");
    expect(silent?.hasAttribute("role")).toBe(false);
  });
});

describe("fields", () => {
  it("say they are required", () => {
    mount(<><Field label="Name" value="" required /><TextArea label="Notes" value="" required /><Field label="Nick" value="" /></>);
    expect(all("input, textarea").map((e) => e.getAttribute("aria-required"))).toEqual(["true", "true", null]);
  });

  it("a TextArea is tied to its error, and to the caller's own message while it is invalid", () => {
    mount(<TextArea label="Notes" value="" hint="Up to 80 words" error="Too long" />);
    const area = q("textarea");
    expect(area.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(area.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Too long");
    expect(q('[role="alert"]').textContent).toBe("Too long");
    expect(root.textContent).not.toContain("Up to 80 words");
    mount(<TextArea label="Notes" value="" invalid describedBy="why" />);
    expect(q("textarea").getAttribute("aria-describedby")).toBe("why");
    mount(<TextArea label="Notes" value="" describedBy="why" />);
    expect(q("textarea").getAttribute("aria-describedby")).toBeNull();
  });
});

describe("tables and lists", () => {
  it("every table header is a column header", () => {
    mount(<Table label="People" columns={[{ key: "n", title: "Name", render: (r: string) => r }, { key: "x", title: "", render: () => null }]} rows={["Ana"]} />);
    expect(all("th").map((h) => h.getAttribute("scope"))).toEqual(["col", "col"]);
  });

  it("no unstyled list of the kit relies on list semantics WebKit takes away", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const { dirname, join } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const here = dirname(fileURLToPath(import.meta.url));
    const files = readdirSync(here, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx") && !f.includes(".test."));
    const bare = files.flatMap((f) => [...readFileSync(join(here, f), "utf8").matchAll(/<(?:ul|ol)\b[^>]*>/g)].map((m) => `${f}: ${m[0]}`)).filter((t) => !t.includes('role="list"'));
    expect(bare).toEqual([]);
    mount(<Stepper steps={["Name", "Invite"]} current={0} />);
    expect(q("ol").getAttribute("role")).toBe("list");
  });
});

describe("keycaps", () => {
  it("say their glyphs in words and draw them as they were", () => {
    mount(<><Kbd>⌘K</Kbd><Kbd>↑↓</Kbd><Kbd>esc</Kbd><Kbd silent>↵</Kbd></>);
    const [cmd, arrows, esc, silent] = all(".kbd");
    expect(cmd?.textContent).toBe("⌘K");
    expect(cmd?.getAttribute("aria-label")).toBe("Command K");
    expect(cmd?.getAttribute("role")).toBe("img");
    expect(arrows?.getAttribute("aria-label")).toBe("Up arrow Down arrow");
    expect(esc?.hasAttribute("aria-label")).toBe(false);
    expect(esc?.hasAttribute("role")).toBe(false);
    expect(silent?.getAttribute("aria-hidden")).toBe("true");
  });

  it("spokenKeys follows the platform and names marks", () => {
    expect(spokenKeys("⇧⌘K", "mac")).toBe("Shift Command K");
    expect(spokenKeys("⌘,", "mac")).toBe("Command Comma");
    expect(spokenKeys("⌘+", "mac")).toBe("Command Plus");
    expect(spokenKeys("⌘1–9", "mac")).toBe("Command 1–9");
    expect(spokenKeys("Ctrl+↑", "linux")).toBe("Ctrl Up arrow");
    expect([spokenKeys("↵", "mac"), spokenKeys("↵", "windows")]).toEqual(["Return", "Enter"]);
    expect([spokenKeys("⌫", "mac"), spokenKeys("⌫", "linux")]).toEqual(["Delete", "Backspace"]);
    expect([spokenKeys("Ctrl+K"), spokenKeys("/"), spokenKeys(""), spokenKeys(undefined)]).toEqual([undefined, undefined, undefined, undefined]);
  });

  it("takes whole letters for a picture's initials, never half of an emoji", () => {
    const of = (name: string) => { const el = document.createElement("div"); render(<Avatar name={name} />, el); return el.textContent; };
    expect([of("Ana Ruiz"), of("Zoë 🎨"), of("🎨"), of("Élodie 2nd"), of("sam@example.com")]).toEqual(["AR", "Z", "?", "É2", "SE"]);
  });
});
