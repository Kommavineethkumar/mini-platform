// @vitest-environment happy-dom
// Publishing is a short flow: package, target, approver, confirm, then the status.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { PublishDialog } from "../library/PublishDialog";
import { api } from "../../api/client";

const tree = { active: {}, local: [], accounts: [{ id: "acc1", portalUrl: "https://portal.example", user: { email: "me@x.test" }, orgs: [] }] } as never;
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const mount = async (t: unknown = tree, onClose = () => {}) => act(async () => { render(h(PublishDialog, { tree: t as never, onClose, goAccounts: () => {} }), root); });
const text = () => document.body.textContent ?? "";
const btn = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const click = async (label: string) => act(async () => { btn(label)!.click(); });
const type = async (v: string) => act(async () => {
  const i = document.body.querySelector("input")!; i.value = v; i.dispatchEvent(new Event("input", { bubbles: true }));
});

describe("publish flow", () => {
  it("asks to connect a portal when there is no account", async () => {
    await mount({ active: {}, local: [], accounts: [] });
    expect(text()).toContain("Connect a portal first");
  });

  it("blocks Continue on a bad package path", async () => {
    await mount();
    expect(text()).toContain("Step 1 of 4");
    await click("Continue");
    expect(text()).toContain("Step 1 of 4");
    expect(document.body.querySelector("[role=alert], .mini-field-error, [aria-invalid=true]")).not.toBeNull();
  });

  it("walks forward and back", async () => {
    await mount();
    await type("/tmp/notes-1.0.0.minipkg");
    await click("Continue"); expect(text()).toContain("Step 2 of 4");
    await click("Continue"); expect(text()).toContain("Step 3 of 4");
    await click("Looks right"); expect(text()).toContain("Step 4 of 4");
    expect(text()).toContain("/tmp/notes-1.0.0.minipkg");
    await click("Back"); expect(text()).toContain("Step 3 of 4");
    await click("Back"); await click("Back");
    expect((document.body.querySelector("input") as HTMLInputElement).value).toBe("/tmp/notes-1.0.0.minipkg");
  });

  it("submits and shows the status", async () => {
    const pub = vi.spyOn(api, "publish").mockResolvedValue({ listing: { status: "approved" } });
    await mount();
    await type("/tmp/notes-1.0.0.minipkg");
    await click("Continue"); await click("Continue"); await click("Looks right");
    await click("Publish");
    expect(pub).toHaveBeenCalledWith({ path: "/tmp/notes-1.0.0.minipkg", account: "acc1", scope: { kind: "user" } });
    expect(btn("Done")).toBeDefined();
  });

  it("shows the error on the last step and stays there", async () => {
    vi.spyOn(api, "publish").mockRejectedValue(new Error("portal refused"));
    await mount();
    await type("/tmp/notes-1.0.0.minipkg");
    await click("Continue"); await click("Continue"); await click("Looks right");
    await click("Publish");
    expect(text()).toContain("Step 4 of 4");
    expect(text()).toContain("portal refused");
  });
});
