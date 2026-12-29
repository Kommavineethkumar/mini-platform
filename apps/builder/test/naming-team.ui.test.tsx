// @vitest-environment happy-dom
// A new name for an app other people have: its maker is told that they still see the old one, and can share it from there.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { thenShareParam } from "../src/core/handoff";
import type { Draft, SentTo } from "../src/core/types";
import { type NamingControl, type NamingHost, useNaming } from "../src/ui/useNaming";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

const draftWith = (out: SentTo[]) => ({ ...draftOf("focus"), projectId: "p1", name: "Pots", sent: [{ version: "1.0.0", at: 1, out }] }) as unknown as Draft;
async function rename(draft: Draft, over: Partial<NamingHost> = {}, thenShare = false) {
  let now = draft, control = null as NamingControl | null;
  const host: NamingHost = { current: () => now, load: async () => now, projectOf: async () => null, keep: async (d) => { now = d; }, keepSent: async () => {}, ...over };
  const Screen = () => { control = useNaming(host, false); return <>{control.view}</>; };
  await act(async () => { render(<Screen />, root); });
  await act(async () => { if (thenShare) await control?.openInstalled(now.id, true); else await control?.open(); });
  const box = document.querySelector("input") as HTMLInputElement;
  await act(async () => { box.value = "Plants"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { press("Save"); await new Promise((r) => setTimeout(r, 0)); });
  return () => now;
}
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === name);
const press = (name: string) => { const b = button(name); if (!b) throw new Error(`no ${name} in ${document.body.textContent}`); b.click(); };

it("says the team still sees the old name, and shares the app from there", async () => {
  const share = vi.fn(), now = await rename(draftWith(["shared"]), { share: () => share });
  expect(now().name).toBe("Plants");
  expect(document.body.textContent).toContain("Your team still sees the old name.");
  await act(async () => press("Share it now"));
  expect(share).toHaveBeenCalledOnce();
  expect(document.body.textContent).not.toContain("Your team still sees");
});

it("says it without the button where the app is not open", async () => {
  await rename(draftWith(["shared"]));
  expect(document.body.textContent).toContain("Share it again");
  expect(button("Share it now")).toBeUndefined();
});

it("says nothing of a team when only its maker has the app", async () => {
  await rename(draftWith(["mini"]));
  expect(document.body.textContent).not.toContain("Your team");
});

it("offers to share it when the name was changed on the way there", async () => {
  const share = vi.fn(), now = await rename(draftWith([]), { share: () => share }, true);
  expect(now().name).toBe("Plants");
  expect(document.body.textContent).toContain("It is called Plants now.");
  await act(async () => press("Share it now"));
  expect(share).toHaveBeenCalledOnce();
});

it("reads from Mini that the person was on the way to sharing", () => {
  expect(thenShareParam({ nameApp: "local.pots", thenShare: "yes" })).toBe(true);
  for (const other of [{ nameApp: "local.pots" }, { thenShare: true }, null, "yes"]) expect(thenShareParam(other)).toBe(false);
});
