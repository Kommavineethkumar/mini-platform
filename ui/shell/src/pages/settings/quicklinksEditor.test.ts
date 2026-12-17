// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { QUICKLINK_URL_MAX } from "../../state/quicklinks";
import { QuicklinksEditor, quicklinkError } from "./Quicklinks";

describe("quicklinkError", () => {
  it("lets an empty row or a good row through", () => {
    expect(quicklinkError({ title: "", url: "" }, [])).toBeUndefined();
    const d = { title: "Docs", url: "https://docs.example.com/?q={query}" };
    expect(quicklinkError(d, [d])).toBeUndefined();
  });
  it("asks for a name, a web address, a shorter address and a name of its own", () => {
    expect(quicklinkError({ title: "", url: "https://x.test" }, [])).toMatch(/name/);
    expect(quicklinkError({ title: "x", url: "javascript:alert(1)" }, [])).toMatch(/https:\/\//);
    expect(quicklinkError({ title: "x", url: `https://x.test/${"a".repeat(QUICKLINK_URL_MAX)}` }, [])).toBe("This address is too long. Use a shorter one.");
    const a = { title: "Docs", url: "https://a.test" }, b = { title: "docs", url: "https://b.test" };
    expect(quicklinkError(a, [a, b])).toBe("Two quicklinks share this name.");
  });
});


describe("QuicklinksEditor add focus", () => {
  const value = [{ title: "Docs", url: "https://sample.invalid" }];
  const save = vi.fn(async (_key: string, _value: unknown) => {});
  let root: HTMLDivElement;
  let add: HTMLButtonElement;

  beforeEach(() => {
    save.mockClear();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    root = document.createElement("div");
    document.body.append(root);
    act(() => render(h(QuicklinksEditor, { value, save }), root));
    const button = [...root.querySelectorAll("button")].find((item) => item.textContent?.trim() === "Add quicklink");
    if (!button) throw new Error("Missing Add quicklink button");
    add = button;
  });

  afterEach(() => {
    act(() => render(null, root));
    root.remove();
    vi.restoreAllMocks();
  });

  const field = (label: string) => {
    const input = root.querySelector<HTMLInputElement>(`[aria-label="${label}"]`);
    if (!input) throw new Error(`Missing ${label} input`);
    return input;
  };
  const addRow = (detail: number) => {
    act(() => { add.dispatchEvent(new MouseEvent("click", { bubbles: true, detail })); });
    return [field("Quicklink 2 name"), field("Quicklink 2 address")] as const;
  };
  const type = (el: HTMLInputElement, value: string) => {
    el.value = value;
    act(() => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  };

  it("places a keyboard user in the new name without saving if they leave the fields untouched", () => {
    add.focus();
    const [name, address] = addRow(0);
    expect(document.activeElement).toBe(name);
    address.focus();
    add.focus();
    expect(save).not.toHaveBeenCalled();
    expect(field("Quicklink 1 name").value).toBe("Docs");
    expect(field("Quicklink 1 address").value).toBe("https://sample.invalid");
  });

  it("keeps intentional edits and saves only the completed new row with the original list", () => {
    add.focus();
    const [name, address] = addRow(0);
    type(name, "Agenda");
    expect(name.value).toBe("Agenda");
    name.focus();
    address.focus();
    expect(save).not.toHaveBeenCalled();
    type(address, "https://agenda.invalid/?q={query}");
    add.focus();
    expect(save).toHaveBeenCalledExactlyOnceWith("palette.quicklinks", [...value, { title: "Agenda", url: "https://agenda.invalid/?q={query}" }]);
  });

  it("does not redirect pointer activation or take focus from another control", () => {
    add.focus();
    const [name] = addRow(1);
    expect(document.activeElement).toBe(add);
    const previous = field("Quicklink 1 name");
    previous.focus();
    act(() => { add.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })); });
    expect(document.activeElement).toBe(previous);
    expect(root.querySelector('[aria-label="Quicklink 3 name"]')).not.toBeNull();
    expect(name.value).toBe("");
    expect(save).not.toHaveBeenCalled();
  });
});
