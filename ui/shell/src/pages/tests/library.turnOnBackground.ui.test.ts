// @vitest-environment happy-dom
// The one press that turns on an app's background work, on the ready screen and the app's own page.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { RunningList } from "@mini/types";
import { api } from "../../api/client";
import { TurnOnBackground } from "../library/TurnOnBackground";

const list = (o: object = {}) => ({ items: [{ appId: "dev.acme.svc", name: "Svc", state: "off", enabled: false, blocked: false, appOff: false, triggers: [{ describe: "When Mini starts" }], ...o }], pausedUntil: null, policy: { allowThirdParty: true } }) as unknown as RunningList;
let root: HTMLDivElement;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const show = async () => { await act(async () => { render(h(TurnOnBackground, { appId: "dev.acme.svc" }), root); }); await flush(); };
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

it("says it is off, turns it on with one press, and says where to change it", async () => {
  vi.spyOn(api, "running").mockResolvedValue(list());
  const turn = vi.spyOn(api, "runningAct").mockResolvedValue({ name: "Svc" } as never);
  await show();
  expect(root.textContent).toContain("off until you turn it on");
  expect(root.textContent).toContain("When Mini starts");
  await act(async () => { root.querySelector("button")!.click(); }); await flush();
  expect(turn).toHaveBeenCalledWith("dev.acme.svc", "enable");
  expect(root.querySelector('[role="status"]')?.textContent).toContain("Svc is on.");
});

it("keeps the offer and says why when the host refuses", async () => {
  vi.spyOn(api, "running").mockResolvedValue(list());
  vi.spyOn(api, "runningAct").mockRejectedValue(new Error("Your organization does not allow it."));
  await show();
  await act(async () => { root.querySelector("button")!.click(); }); await flush();
  expect(root.textContent).toContain("does not allow it");
  expect(root.querySelector("button")?.textContent).toBe("Turn on");
});

it.each([{ enabled: true, state: "enabled" }, { blocked: true }, { appId: "dev.other" }])("shows nothing for %o", async (o) => {
  vi.spyOn(api, "running").mockResolvedValue(list(o));
  await show();
  expect(root.textContent).toBe("");
});
