// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { BUNDLE_FORMAT, BUNDLE_VERSION } from "./projectmove";
import { ImportProjectDialog } from "./sections/ProjectMove";

const mock = vi.hoisted(() => ({ members: vi.fn(async () => []), importProject: vi.fn() }));
vi.mock("./portal", async original => ({ ...(await original<object>()), ...mock }));
const root = document.body.appendChild(document.createElement("div"));
const workspaces = [{ id: "target-ws", name: "Destination" }];
const bundle = (name: string) => JSON.stringify({
  manifest: { format: BUNDLE_FORMAT, version: BUNDLE_VERSION, exportId: `pex-${name}`, createdAt: 1, createdBy: "fixture",
    source: { orgId: "org", workspaceId: "source", projectId: name, projectName: name },
    payloadSha256: "ab", counts: { tasks: 0 }, identities: [], excluded: [], unavailableLinks: 0 },
  payload: {},
});
const button = (name: string) => [...document.querySelectorAll("button")].find(el => el.textContent?.trim() === name);
const mount = () => act(() => { render(<ImportProjectDialog org="target-org" workspaces={workspaces} onClose={() => {}} />, root); });
const pick = async (read: () => Promise<string>) => {
  const input = document.querySelector<HTMLInputElement>("#pm-bundle")!;
  const file = new File([""], "fixture.miniproject.json");
  Object.defineProperty(file, "text", { value: read });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
};

afterEach(() => { render(null, root); mock.importProject.mockReset(); });

it.each(["late success", "late failure"])("keeps the newest chosen project file after %s", async scenario => {
  await mount();
  let resolve!: (text: string) => void;
  let reject!: (error: Error) => void;
  const first = new Promise<string>((ok, no) => { resolve = ok; reject = no; });
  await pick(() => first);
  await pick(async () => bundle("Current project"));
  await vi.waitFor(() => expect(document.body.textContent).toContain("From: Current project"));
  await act(async () => {
    if (scenario === "late success") resolve(bundle("Old project"));
    else reject(new Error("Unrelated old file error"));
  });
  expect(document.body.textContent).toContain("From: Current project");
  expect(document.body.textContent).not.toContain("From: Old project");
  expect(document.body.textContent).not.toContain("Unrelated old file error");
  expect(button("Import")?.disabled).toBe(false);
  expect(mock.importProject).not.toHaveBeenCalled();
});

it("reports when the chosen file could not be read, without offering Import", async () => {
  await mount();
  let fail!: (error: Error) => void;
  const unreadable = new Promise<string>((_, no) => { fail = no; });
  await pick(() => unreadable);
  expect(document.body.textContent).toContain("Reading the selected project file");
  expect(button("Import")?.disabled).toBe(true);
  await act(() => { fail(new Error("fixture I/O failure")); });
  await vi.waitFor(() => expect(document.body.textContent).toContain("Could not read the selected project file."));
  expect(button("Import")?.disabled).toBe(true);
  expect(mock.importProject).not.toHaveBeenCalled();
  await pick(async () => bundle("Retried project"));
  await vi.waitFor(() => expect(document.body.textContent).toContain("From: Retried project"));
  expect(document.body.textContent).not.toContain("Could not read");
  expect(button("Import")?.disabled).toBe(false);
  expect(mock.importProject).not.toHaveBeenCalled();
});
