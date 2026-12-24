// @vitest-environment happy-dom
// Lab "What it can touch": every capability an app asks for is on the map, and one Mini cannot describe (a helper
// program, or a name from a newer Mini) is lit as sensitive rather than shown as ordinary.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type InstallReview } from "../../api/client";
import { InstallFlow } from "../library/InstallFlow";
import { capabilityInfo } from "../common/capabilities";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { hereWords } from "../common/hereWords";

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  resetLabsForTest();
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); resetLabsForTest(); });

const review: InstallReview = {
  reviewId: "rev_u", app: { id: "dev.test.helper", name: "Helper Buddy", version: "1.0.0", publisher: "Lantern Tools" }, scope: { kind: "user" },
  capabilities: [
    { id: "storage.kv", autoGranted: true },
    { id: "host.service", constraints: { commands: ["my-language-server"] }, reason: "Run a language server", autoGranted: false },
    { id: "storage.person", autoGranted: false },
    { id: "teleport.beam", reason: "Beam things", autoGranted: false },
  ],
};

const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent === label);

async function openReview() {
  vi.spyOn(api, "install").mockResolvedValue({ status: "review", review });
  act(() => render(h(InstallFlow, { target: { source: { catalog: "dev.test.helper" }, name: "Helper Buddy" }, tree: undefined, onDone: () => {}, onClose: () => {}, toast: () => {} }), root));
  await act(async () => { button("Continue")?.click(); });
  await flush();
}

it("describes a helper program and an unknown capability as sensitive, not ordinary", () => {
  expect(capabilityInfo("host.service", { constraints: { commands: ["x"] } })).toMatchObject({ title: "Helper program", sensitive: true });
  expect(capabilityInfo("storage.person").sensitive).toBe(true);
  expect(capabilityInfo("shell.sidebar").sensitive).toBe(false);
  const unknown = capabilityInfo("teleport.beam", { reason: "Beam things" });
  expect(unknown.sensitive).toBe(true);
  expect(unknown.sentence).toContain("Not recognised");
  expect(unknown.sentence).toContain("Beam things");
});

it("shows every asked-for capability on the map, lit amber with a Sensitive status, with the switch on", async () => {
  labTouch.value = true;
  await openReview();
  const map = document.body.querySelector<HTMLElement>('[data-testid="capability-map"]');
  expect(map).not.toBeNull();
  for (const id of ["host.service", "storage.person", "teleport.beam"]) {
    const tile = map?.querySelector<HTMLElement>(`[data-cap="${id}"]`);
    expect(tile, id).not.toBeNull();
    expect(tile?.dataset.state, id).toBe("lit");
    expect(tile?.hasAttribute("data-amber"), id).toBe(true);
    expect(tile?.textContent, id).toContain("Sensitive.");
  }
  expect(map?.querySelector('[data-cap="teleport.beam"]')?.textContent).toContain("Not recognised");
});

it("confirms an unknown capability only while its tile stays lit", async () => {
  labTouch.value = true;
  const confirm = vi.spyOn(api, "confirmInstall").mockResolvedValue({ status: "installed", app: { id: "dev.test.helper", scope: { kind: "user" }, manifest: { name: "Helper Buddy", capabilities: [] } } } as never);
  await openReview();
  act(() => document.body.querySelector<HTMLButtonElement>('[data-cap="teleport.beam"]')?.click());
  await act(async () => { button("Install for just me")?.click(); });
  await flush();
  expect(confirm).toHaveBeenCalledWith("rev_u", ["storage.kv", "host.service", "storage.person"]);
});

it("marks the same capabilities sensitive in the ordinary list with the switch off", async () => {
  await openReview();
  expect(document.body.querySelector('[data-testid="capability-map"]')).toBeNull();
  expect(document.body.textContent).toContain(hereWords("Keep a helper program running on this computer"));
  expect(document.body.textContent).toContain("Not recognised by this version of Mini");
});
