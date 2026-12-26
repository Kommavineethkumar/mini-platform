// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { QUICKLINK_URL_MAX } from "../../state/quicklinks";
import { QuicklinksEditor, completeUrl, quicklinkError } from "./Quicklinks";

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

describe("completeUrl", () => {
  it("adds https:// to an address typed the way people say it, and leaves the rest alone", () => {
    expect(completeUrl(" github.com ")).toBe("https://github.com");
    expect(completeUrl("docs.example.com:8080/search?q={query}")).toBe("https://docs.example.com:8080/search?q={query}");
    for (const u of ["", "git", "github.", "https://a.test", "mailto:mia@a.test", "javascript:alert(1)", "mia@a.test", "1.5", "two words.com"]) expect(completeUrl(u), u).toBe(u);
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

  it("takes github.com, keeps quiet about it while it is typed, and saves it with https://", () => {
    add.focus();
    const [name, address] = addRow(0);
    type(name, "GitHub");
    address.focus();
    expect(root.querySelector('[role="alert"]')).toBeNull();
    type(address, "git");
    expect(root.querySelector('[role="alert"]')).toBeNull();
    type(address, "github.com");
    act(() => add.focus());
    expect(field("Quicklink 2 address").value).toBe("https://github.com");
    expect(save).toHaveBeenCalledExactlyOnceWith("palette.quicklinks", [...value, { title: "GitHub", url: "https://github.com" }]);
  });

  it("says that the name is missing with the name's field", () => {
    add.focus();
    const [, address] = addRow(0);
    type(address, "github.com");
    act(() => add.focus());
    const name = field("Quicklink 2 name");
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(name.getAttribute("aria-describedby") ?? "")?.textContent).toContain("Give it a name");
  });

  it("saves the finished rows while another is not finished, and says one is waiting", async () => {
    add.focus();
    const [name] = addRow(0);
    type(name, "Half");
    act(() => add.focus());
    expect(root.querySelector('[role="alert"]')?.textContent).toMatch(/web address/);
    expect(root.querySelector('[role="status"]')?.textContent).toBe("1 is not finished, so not saved yet.");
    const first = field("Quicklink 1 name");
    act(() => first.focus());
    type(first, "Handbook");
    await act(async () => { add.focus(); });
    expect(save).toHaveBeenCalledExactlyOnceWith("palette.quicklinks", [{ title: "Handbook", url: "https://sample.invalid" }]);
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Saved 1 quicklink. 1 is not finished, so not saved yet.");
  });

  it("removing one saves even when another is not finished, and an address broken by mistake keeps the one it had", async () => {
    add.focus();
    addRow(0);
    type(field("Quicklink 2 name"), "Mail");
    type(field("Quicklink 2 address"), "mail.example");
    await act(async () => { add.focus(); });
    save.mockClear();
    act(() => field("Quicklink 2 address").focus());
    type(field("Quicklink 2 address"), "oops");
    await act(async () => { add.focus(); });
    expect(save).not.toHaveBeenCalled();
    await act(async () => { root.querySelector<HTMLButtonElement>('[aria-label="Remove Docs"]')?.click(); });
    expect(save).toHaveBeenCalledExactlyOnceWith("palette.quicklinks", [{ title: "Mail", url: "https://mail.example" }]);
  });
});
