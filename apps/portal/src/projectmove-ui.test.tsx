// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { BUNDLE_FORMAT, BUNDLE_VERSION } from "./projectmove";
import type { Member } from "./types";
import { ToastHost } from "./kitx";
import { ExportProjectDialog, ImportProjectDialog } from "./sections/ProjectMove";

const mock = vi.hoisted(() => ({ members: vi.fn(async (): Promise<Member[]> => []), importProject: vi.fn(), previewProjectExport: vi.fn(), exportProject: vi.fn() }));
const downloadText = vi.hoisted(() => vi.fn(() => true));
vi.mock("./kitx", async original => ({ ...(await original<object>()), downloadText }));
vi.mock("./portal", async original => ({ ...(await original<object>()), ...mock }));
const root = document.body.appendChild(document.createElement("div"));
const workspaces = [{ id: "target-ws", name: "Destination" }, { id: "neighbor-ws", name: "Other destination" }];
const bundle = (name: string, identities: unknown[] = []) => JSON.stringify({
  manifest: { format: BUNDLE_FORMAT, version: BUNDLE_VERSION, exportId: `pex-${name}`, createdAt: 1, createdBy: "fixture",
    source: { orgId: "org", workspaceId: "source", projectId: name, projectName: name },
    payloadSha256: "ab", counts: { tasks: 0 }, identities, excluded: [], unavailableLinks: 0 },
  payload: {},
});
/** The element a step needs, or a failure naming what is missing. */
const must = <T,>(found: T | null | undefined, what: string): T => { if (found == null) throw new Error(`${what} is missing`); return found; };
const button = (name: string) => must([...document.querySelectorAll("button")].find(el => el.textContent?.trim() === name), `the ${name} button`);
const bundleInput = () => must(document.querySelector<HTMLInputElement>('[role="dialog"] input[type="file"]'), "the bundle file input");
const mount = (onClose = () => {}) => act(() => { render(<ImportProjectDialog org="target-org" workspaces={workspaces} onClose={onClose} />, root); });
const chooseFile = (read: () => Promise<string>) => {
  const input = bundleInput();
  const file = new File([""], "fixture.miniproject.json");
  Object.defineProperty(file, "text", { value: read });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true }));
};
const pick = (read: () => Promise<string>) => act(() => chooseFile(read));

afterEach(() => { render(null, root); mock.members.mockReset().mockResolvedValue([]); mock.importProject.mockReset(); mock.exportProject.mockReset(); mock.previewProjectExport.mockReset(); downloadText.mockClear(); });

it("does not export from a canceled project review and drops an in-flight download on close", async () => {
  const close = vi.fn();
  mock.previewProjectExport.mockResolvedValue({ project: { id: "project-a", name: "Fixture project" }, counts: {},
    artifacts: [{ id: "safe", title: "Reviewed artifact", kind: "canvas", eligible: true, selected: true }],
    identities: [], excluded: [], unavailableLinks: 0 });
  const openExport = async () => {
    await act(() => { render(<ExportProjectDialog projectId="project-a" onClose={close} />, root); });
    await vi.waitFor(() => expect(button("Export").disabled).toBe(false));
  };
  await openExport();
  await act(() => { button("Cancel").click(); button("Export").click(); });
  expect(mock.exportProject).not.toHaveBeenCalled();
  expect(downloadText).not.toHaveBeenCalled();
  await act(() => render(null, root));
  await openExport();
  let finish!: (value: unknown) => void;
  mock.exportProject.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  await act(() => { const exportButton = button("Export"); exportButton.click(); exportButton.click(); });
  expect(mock.exportProject).toHaveBeenCalledExactlyOnceWith("project-a", ["safe"]);
  await act(() => { button("Cancel").click(); });
  await act(async () => { finish(JSON.parse(bundle("Fixture project"))); });
  expect(close).toHaveBeenCalledTimes(2);
  expect(downloadText).not.toHaveBeenCalled();
  await act(() => render(null, root));
  await openExport();
  mock.exportProject.mockResolvedValue(JSON.parse(bundle("Fixture project")));
  const artifact = must(document.querySelector<HTMLInputElement>('[role="dialog"] input[type="checkbox"]'), "artifact selection");
  expect(artifact.checked).toBe(true);
  await act(async () => { artifact.click(); button("Export").click(); });
  expect(mock.exportProject).toHaveBeenLastCalledWith("project-a", []);
  expect(downloadText).toHaveBeenCalledTimes(1);
});


it("shows an honest retry instead of another project's export preview", async () => {
  const preview = (id: string, name: string) => ({ project: { id, name }, counts: {}, artifacts: [],
    identities: [], excluded: [], unavailableLinks: 0 });
  mock.previewProjectExport.mockResolvedValueOnce(preview("project-b", "Other project"));
  mock.previewProjectExport.mockResolvedValueOnce(preview("project-a", "Requested project"));
  await act(() => { render(<ExportProjectDialog projectId="project-a" onClose={vi.fn()} />, root); });
  await vi.waitFor(() => expect(mock.previewProjectExport).toHaveBeenCalledTimes(1));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Portal did not return the export preview for the selected project."));
  expect(document.body.textContent).not.toContain("Other project");
  expect(button("Export").disabled).toBe(true);
  await act(() => { button("Try again").click(); });
  await vi.waitFor(() => expect(document.body.textContent).toContain("Requested project"));
  expect(button("Export").disabled).toBe(false);
  expect(mock.previewProjectExport.mock.calls).toEqual([["project-a"], ["project-a"]]);
  expect(mock.exportProject).not.toHaveBeenCalled();
  expect(downloadText).not.toHaveBeenCalled();
});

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

it("submits the reviewed import once and preserves its terms until Portal replies", async () => {
  const close = vi.fn();
  await mount(close);
  const identities = [{ sourceUserId: "source-member", name: "Fixture teammate", usedAs: ["assignee"] }];
  await pick(async () => bundle("Reviewed project", identities));
  await vi.waitFor(() => expect(document.body.textContent).toContain("From: Reviewed project"));
  const file = bundleInput();
  const [destination, identitySelect] = [...document.querySelectorAll<HTMLSelectElement>('[role="dialog"] select')];
  const identity = must(identitySelect, "the identity select");
  const field = must(document.querySelector<HTMLInputElement>('[role="dialog"] input:not([type="file"])'), "the project name field");
  expect(destination?.value).toBe("target-ws");
  await act(() => {
    identity.value = "-";
    identity.dispatchEvent(new Event("change", { bubbles: true }));
    field.value = "Reviewed name";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  let fail!: (error: Error) => void;
  mock.importProject.mockImplementation(() => new Promise((_, reject) => { fail = reject; }));
  const send = button("Import");
  const cancel = button("Cancel");
  await act(() => { send.click(); send.click(); cancel.click(); });
  expect(mock.importProject).toHaveBeenCalledExactlyOnceWith("target-ws", {
    bundle: JSON.parse(bundle("Reviewed project", identities)), identityMap: { "source-member": null }, name: "Reviewed name",
  });
  expect(close).not.toHaveBeenCalled();
  expect(cancel.disabled).toBe(true);
  expect(file.disabled).toBe(true);
  expect(destination?.disabled).toBe(true);
  expect(identity?.disabled).toBe(true);
  expect(field.disabled).toBe(true);
  const read = vi.fn(async () => bundle("Wrong project"));
  await pick(read);
  expect(read).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("From: Reviewed project");

  await act(() => { fail(new Error("Fixture refused import")); });
  await vi.waitFor(() => expect(button("Import")?.disabled).toBe(false));
  expect(field.value).toBe("Reviewed name");
  expect(destination?.value).toBe("target-ws");
  expect(identity?.value).toBe("-");
  expect(mock.importProject).toHaveBeenCalledTimes(1);
  expect(file.disabled).toBe(false);
  expect(cancel.disabled).toBe(false);
});

it.each([
  { code: "timeout", status: 0 },
  { code: "internal", status: 503 },
])("keeps the destination and pauses another submission after an unconfirmed import ($code)", async failure => {
  const imported = vi.fn();
  mock.importProject.mockRejectedValueOnce(Object.assign(new Error("Fixture dropped the reply."), failure));
  await act(() => render(<ImportProjectDialog org="target-org" workspaces={workspaces} onClose={() => {}} onImported={imported} />, root));
  const blob = bundle("Reviewed project", [{ sourceUserId: "source-member", name: "Fixture teammate", usedAs: ["assignee"] }]);
  await pick(async () => blob);
  await vi.waitFor(() => expect(document.body.textContent).toContain("From: Reviewed project"));
  const [destination, identitySelect] = [...document.querySelectorAll<HTMLSelectElement>('[role="dialog"] select')];
  const identity = must(identitySelect, "the identity select");
  const name = must(document.querySelector<HTMLInputElement>('[role="dialog"] input:not([type="file"])'), "the project name");
  await act(() => {
    identity.value = "-";
    identity.dispatchEvent(new Event("change", { bubbles: true }));
    name.value = "Reviewed name";
    name.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const original = button("Import");
  await act(async () => original.click());
  const alert = [...root.querySelectorAll('[role="alert"]')].find(el => el.textContent?.includes("Import not confirmed"));
  expect(must(alert, "the unconfirmed import alert").textContent).toContain("Destination");
  expect(alert?.textContent).toContain("Check Projects");
  expect(document.body.textContent).not.toContain("Import receipt");
  expect(imported).not.toHaveBeenCalled();
  expect(bundleInput().disabled).toBe(true);
  expect(name.disabled).toBe(true);
  expect(identity.disabled).toBe(true);
  expect(destination?.disabled).toBe(true);
  await vi.waitFor(() => expect(button("Review import again").disabled).toBe(false));
  await act(() => original.click());
  expect(mock.importProject).toHaveBeenCalledTimes(1);
  await act(() => button("Review import again").click());
  expect(mock.importProject).toHaveBeenCalledTimes(1);
  expect(name.value).toBe("Reviewed name");
  expect(identity.value).toBe("-");
  expect(destination?.value).toBe("target-ws");
  expect(button("Import").disabled).toBe(false);
  mock.importProject.mockRejectedValueOnce(Object.assign(new Error("Fixture explicitly refused the import."), { code: "forbidden", status: 403 }));
  await act(async () => button("Import").click());
  expect(mock.importProject.mock.calls).toEqual(Array.from({ length: 2 }, () => ["target-ws", {
    bundle: JSON.parse(blob), identityMap: { "source-member": null }, name: "Reviewed name",
  }]));
  await vi.waitFor(() => expect(button("Import").disabled).toBe(false));
  expect(root.textContent).not.toContain("Import not confirmed");
  expect(imported).not.toHaveBeenCalled();
});

it("does not import a superseded project file even before the new selection renders", async () => {
  await mount();
  await pick(async () => bundle("Previously reviewed file"));
  await vi.waitFor(() => expect(button("Import")?.disabled).toBe(false));
  let finish!: (text: string) => void;
  const next = new Promise<string>(resolve => { finish = resolve; });
  const oldImport = button("Import");
  await act(() => { chooseFile(() => next); oldImport.click(); });
  expect(mock.importProject).not.toHaveBeenCalled();
  await act(() => { finish(bundle("Newly selected file")); });
  await vi.waitFor(() => expect(document.body.textContent).toContain("From: Newly selected file"));
  expect(button("Import")?.disabled).toBe(false);
  expect(mock.importProject).not.toHaveBeenCalled();
});

it("requires a fresh destination when the selected workspace is removed during import review", async () => {
  await mount();
  await pick(async () => bundle("Reviewed project"));
  await vi.waitFor(() => expect(button("Import").disabled).toBe(false));
  const previousImport = button("Import");
  await act(() => {
    render(<ImportProjectDialog org="target-org" workspaces={workspaces.filter(w => w.id !== "target-ws")} onClose={() => {}} />, root);
    previousImport.click();
  });
  expect(mock.importProject).not.toHaveBeenCalled();
  expect(button("Import").disabled).toBe(true);
  expect(document.body.textContent).toContain("Choose an available workspace to continue.");

  mock.importProject.mockRejectedValue(new Error("Fixture stops after recording the import."));
  const destination = must(document.querySelector<HTMLSelectElement>('[role="dialog"] select'), "destination");
  await act(() => { destination.value = "neighbor-ws"; destination.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(() => button("Import").click());
  expect(mock.importProject.mock.calls.map(([workspace]) => workspace)).toEqual(["neighbor-ws"]);
});

it.each(["matching", "workspace", "export", "digest"] as const)("reports only the matching import receipt (%s)", async receiptKind => {
  const payload = bundle("Reviewed project");
  const { manifest } = JSON.parse(payload);
  const saved = vi.fn();
  mock.importProject.mockResolvedValue({
    exportId: receiptKind === "export" ? "another-export" : manifest.exportId,
    payloadSha256: receiptKind === "digest" ? "different-digest" : manifest.payloadSha256, source: manifest.source,
    project: { id: "new-project", name: `Fixture ${receiptKind}`, workspaceId: receiptKind === "workspace" ? "neighbor-ws" : "target-ws" },
    moved: {}, expected: {}, artifacts: [], identities: [], lead: null, notApplied: [], assigneesDropped: 0,
    unavailableLinks: 0, excluded: [], grantsCarried: false, alreadyImported: false,
    access: { projectMembers: [], inherited: "No inherited access" },
  });
  await act(() => render(<><ImportProjectDialog org="target-org" workspaces={workspaces} onClose={() => {}} onImported={saved} /><ToastHost /></>, root));
  await pick(async () => payload);
  await vi.waitFor(() => expect(button("Import").disabled).toBe(false));
  await act(async () => button("Import").click());
  if (receiptKind === "matching") {
    await vi.waitFor(() => expect(document.body.textContent).toContain("Import receipt"));
    expect(saved).toHaveBeenCalledTimes(1);
  } else {
    await vi.waitFor(() => expect(document.body.textContent).toContain("Portal did not confirm the exact project import."));
    expect(document.body.textContent).not.toContain("Import receipt");
    expect(document.body.textContent).not.toContain(`Imported Fixture ${receiptKind}`);
    expect(saved).not.toHaveBeenCalled();
    expect(root.textContent).toContain("Import not confirmed");
    expect(button("Review import again")).toBeDefined();
  }
  expect(mock.importProject).toHaveBeenCalledTimes(1);
});

it("waits for the latest project export preview before downloading", async () => {
  const preview = (id: string) => ({ project: { id: "project-a", name: "Fixture project" }, counts: {},
    artifacts: [{ id, title: id, kind: "canvas", eligible: true, selected: true }], identities: [], excluded: [], unavailableLinks: 0 });
  let finish!: (v: unknown) => void;
  mock.previewProjectExport.mockResolvedValueOnce(preview("old-artifact"))
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  mock.exportProject.mockResolvedValue(JSON.parse(bundle("Fixture project")));
  await act(() => { render(<ExportProjectDialog projectId="project-a" onClose={vi.fn()} />, root); });
  await vi.waitFor(() => expect(button("Export").disabled).toBe(false));
  const stale = button("Export");
  await act(() => {
    window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tree"] } }));
    stale.click();
  });
  expect(mock.previewProjectExport).toHaveBeenCalledTimes(2);
  expect(mock.exportProject).not.toHaveBeenCalled();
  expect(downloadText).not.toHaveBeenCalled();
  await act(() => { finish(preview("current-artifact")); });
  await vi.waitFor(() => expect(button("Export").disabled).toBe(false));
  await act(() => button("Export").click());
  expect(mock.exportProject).toHaveBeenCalledExactlyOnceWith("project-a", ["current-artifact"]);
  expect(downloadText).toHaveBeenCalledTimes(1);
});

it("retires an explicit export selection when a fresh preview makes that artifact ineligible", async () => {
  const entry = (id: string, eligible: boolean, selected = false) => ({ id, title: id, kind: "canvas", eligible, selected,
    ...(!eligible ? { reason: "This artifact can no longer travel" } : {}) });
  const preview = (eligible: boolean) => ({ project: { id: "project-a", name: "Fixture project" }, counts: {},
    artifacts: [entry("Keep this", true, true), entry("Retire this", eligible)], identities: [], excluded: [], unavailableLinks: 0 });
  mock.previewProjectExport.mockResolvedValueOnce(preview(true)).mockResolvedValueOnce(preview(false)).mockResolvedValueOnce(preview(true));
  mock.exportProject.mockResolvedValue(JSON.parse(bundle("Fixture project")));
  const boxes = () => [...root.querySelectorAll<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')];
  const refresh = () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tree"] } })); };
  await act(() => render(<ExportProjectDialog projectId="project-a" onClose={vi.fn()} />, root));
  await vi.waitFor(() => expect(boxes()).toHaveLength(2));
  await act(() => boxes()[1]?.click());
  expect(boxes().map(node => node.checked)).toEqual([true, true]);
  await act(refresh);
  await vi.waitFor(() => expect(boxes()).toHaveLength(1));
  expect(root.textContent, "previously selected artifacts are no longer eligible").toContain("A previously selected artifact was removed from this export.");
  expect(boxes()[0]?.checked).toBe(true);
  expect(mock.exportProject).not.toHaveBeenCalled();
  await act(refresh);
  await vi.waitFor(() => expect(boxes()).toHaveLength(2));
  expect(boxes().map(node => node.checked)).toEqual([true, false]);
  await act(() => button("Export").click());
  expect(mock.exportProject).toHaveBeenCalledExactlyOnceWith("project-a", ["Keep this"]);
  expect(downloadText).toHaveBeenCalledTimes(1);
});

it("retries destination people during project import without losing the selected bundle", async () => {
  mock.members.mockRejectedValueOnce(new Error("Temporary fixture directory outage"))
    .mockResolvedValueOnce([{ userId: "dest-person", name: "New teammate", email: "new@fixture.invalid", role: "member", status: "active" }]);
  await mount();
  await pick(async () => bundle("Mapping recovery", [{ sourceUserId: "source-person", name: "Source teammate", usedAs: ["assignee"] }]));
  await vi.waitFor(() => expect(root.textContent).toContain("Could not load the people you can map to"));
  expect(button("Import").disabled).toBe(true);
  const retry = button("Retry people list");
  await act(async () => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("New teammate"));
  expect(root.textContent).toContain("From: Mapping recovery");
  expect(root.textContent).not.toContain("Could not load the people you can map to");
  expect(mock.members.mock.calls).toEqual([["target-org"], ["target-org"]]);
  expect(mock.importProject).not.toHaveBeenCalled();
});

it("recovers review choices only for the same import file and still-available people", async () => {
  const identities = [
    { sourceUserId: "source-picked", name: "Mapped teammate", usedAs: ["assignee"] },
    { sourceUserId: "source-skipped", name: "Skipped teammate", usedAs: ["assignee"] },
  ];
  const initial = bundle("Exact reviewed project", identities);
  const replacement = initial.replace('"pex-Exact reviewed project"', '"pex-replacement-export"');
  const member = { userId: "target-reviewer", name: "Confirmed teammate", email: "user@fixture.invalid",
    role: "member", status: "active" } as Member;
  mock.members.mockResolvedValue([member]);
  await mount();
  await pick(async () => initial);
  const picker = (label: string) => {
    const field = must([...root.querySelectorAll("label")].find(l => l.textContent?.startsWith(label)), label);
    return must(document.getElementById(field.htmlFor) as HTMLSelectElement | null, label + " select");
  };
  const select = (label: string, value: string) => {
    const field = picker(label);
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
  };
  await vi.waitFor(() => expect(root.textContent).toContain("Confirmed teammate"));
  await act(() => {
    select("Mapped teammate", "target-reviewer");
    select("Skipped teammate", "-");
  });
  expect(button("Import").disabled).toBe(false);
  await pick(async () => { throw new Error("Fixture unavailable"); });
  await vi.waitFor(() => expect(root.textContent).toContain("Could not read the selected project file."));
  await pick(async () => initial);
  await vi.waitFor(() => expect(picker("Mapped teammate").value, "Same reviewed file should keep the available teammate mapping").toBe("target-reviewer"));
  expect(picker("Skipped teammate").value).toBe("-");
  expect(button("Import").disabled).toBe(false);

  mock.members.mockResolvedValue([]);
  await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); });
  await vi.waitFor(() => expect(root.textContent).not.toContain("Confirmed teammate"));
  await pick(async () => initial);
  await vi.waitFor(() => expect(picker("Mapped teammate").value).toBe(""));
  expect(picker("Skipped teammate").value).toBe("-");
  expect(button("Import").disabled).toBe(true);
  await pick(async () => replacement);
  await vi.waitFor(() => expect(picker("Mapped teammate").value).toBe(""));
  expect(picker("Skipped teammate").value).toBe("");
  expect(mock.importProject).not.toHaveBeenCalled();
});

it("keeps an import name with its own reviewed bundle, not a replacement", async () => {
  await mount();
  const name = () => must(document.querySelector<HTMLInputElement>('[role="dialog"] input[placeholder="Fixture project"]'), "destination name");
  const initial = bundle("Fixture project");
  const replacement = initial.replace('"pex-Fixture project"', '"pex-new-export"');
  await pick(async () => initial);
  await vi.waitFor(() => expect(name().value).toBe(""));
  await act(() => {
    const field = name();
    field.value = "Reviewed name for the earlier export";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    const destination = must([...root.querySelectorAll("select")].find(node => node.value === "target-ws"), "destination picker");
    destination.value = "neighbor-ws";
    destination.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await pick(async () => { throw new Error("Fixture unavailable"); });
  await vi.waitFor(() => expect(root.textContent).toContain("Could not read the selected project file."));
  await pick(async () => initial);
  await vi.waitFor(() => expect(name().value).toBe("Reviewed name for the earlier export"));
  await pick(async () => replacement);
  await vi.waitFor(() => expect(name().value, "Different export should not inherit the previous name").toBe(""));
  expect(root.querySelector("select")?.value).toBe("neighbor-ws");
  expect(button("Import").disabled).toBe(false);
  expect(mock.importProject).not.toHaveBeenCalled();
});
