// @vitest-environment happy-dom
// Programs an app says it runs (`needs` in its listing): the install flow asks the host which are on this computer and says so
// before anything is installed. It informs and never blocks.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type InstallReview } from "../../api/client";
import { InstallFlow } from "../library/InstallFlow";
import { programsOf } from "../library/logic";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 })); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const review: InstallReview = {
  reviewId: "rev_1", app: { id: "dev.test.py", name: "Py Tool", version: "1.0.0", publisher: "Lantern Tools" }, scope: { kind: "user" },
  capabilities: [{ id: "host.process", reason: "Run python3", autoGranted: false }],
};
const open = (needs?: string[]) => act(() => render(h(InstallFlow, { target: { source: { catalog: "dev.test.py" }, name: "Py Tool", needs }, tree: undefined, onDone: () => {}, onClose: () => {}, toast: () => {} }), root));
const note = () => document.body.querySelector<HTMLElement>('[data-testid="install-needs"]');

it("says which needed programs are missing before the person picks where to install", async () => {
  const check = vi.spyOn(api, "programsOnPath").mockResolvedValue({ programs: { python3: true, npx: false } });
  open(["python3", "npx"]);
  await flush();
  expect(check).toHaveBeenCalledWith(["python3", "npx"]);
  expect(note()?.textContent).toContain("Runs python3, npx on this computer.");
  expect(note()?.textContent).toContain("Not found: npx. Install it first");
  expect([...document.body.querySelectorAll("button")].find((b) => b.textContent === "Continue")?.hasAttribute("disabled")).toBe(false);
});

it("says they are found when they all are, and keeps the note into the permission review", async () => {
  vi.spyOn(api, "programsOnPath").mockResolvedValue({ programs: { python3: true } });
  vi.spyOn(api, "install").mockResolvedValue({ status: "review", review });
  open(["python3"]);
  await flush();
  expect(note()?.textContent).toContain("Found on this computer.");
  await act(async () => { [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Continue")?.click(); });
  await flush();
  expect(document.body.textContent).toContain("Review install");
  expect(note()?.textContent).toContain("Runs python3 on this computer.");
});

it("lists the programs without a verdict when the host cannot check, and shows nothing for an app that needs none", async () => {
  vi.spyOn(api, "programsOnPath").mockRejectedValue(new Error("older host"));
  open(["python3"]);
  await flush();
  expect(note()?.textContent?.trim()).toBe("Runs python3 on this computer.");
  act(() => render(null, root));
  const check = vi.spyOn(api, "programsOnPath");
  check.mockClear();
  open(undefined);
  await flush();
  expect(note()).toBeNull();
  expect(check).not.toHaveBeenCalled();
});

it("reads only plain program names from a catalogue entry", () => {
  expect(programsOf({ listing: { needs: ["python3", "../sh", 7, "npx", "python3", "Bad Name"] } })).toEqual(["python3", "npx"]);
  expect(programsOf({ listing: { needs: "python3" } })).toEqual([]);
  expect(programsOf({ listing: null })).toEqual([]);
  expect(programsOf({})).toEqual([]);
});
