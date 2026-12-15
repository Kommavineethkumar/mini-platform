// @vitest-environment happy-dom
import { render } from "preact";
import { expect, it, vi } from "vitest";
import { buildFloor, type FloorTarget } from "./floor";
import { FloorList, FloorPlan } from "./sections/Floor";

// This view-only fixture must not boot a session or make a Portal request.
vi.mock("./host", () => ({ mini: undefined }));
vi.mock("./portal", () => ({}));
vi.mock("./session", () => ({}));

it("distinguishes equally named teams on the plan and the list without changing their targets", () => {
  const workspaces = [
    { id: "fixture-internal-a", name: "General", slug: "lantern-workshop" },
    { id: "fixture-internal-b", name: "General", slug: "juniper-design" },
  ];
  const floor = buildFloor({ role: "member", meId: "fixture-viewer", workspaces });
  expect(floor.rooms.map(({ name }) => name)).toEqual(["General", "General"]);
  const root = document.createElement("div");
  document.body.append(root);
  const onOpen = vi.fn<(target: FloorTarget) => void>();

  try {
    for (const view of ["plan", "list"]) {
      render(view === "plan" ? <FloorPlan floor={floor} orgName="Fixture Sky Harbor" onOpen={onOpen} /> : <FloorList floor={floor} onOpen={onOpen} />, root);
      const buttons = [...root.querySelectorAll<HTMLButtonElement>('ul[aria-label="Teams"] button')];
      expect(buttons, view).toHaveLength(2);
      const seen: string[] = [];
      for (const button of buttons) {
        onOpen.mockClear();
        button.click();
        expect(onOpen, view).toHaveBeenCalledTimes(1);
        const target = onOpen.mock.calls[0]?.[0];
        const workspace = workspaces.find(({ id }) => id === target?.params?.workspace);
        if (!workspace) throw new Error("Expected the button to open an existing fixture workspace");
        expect(target).toEqual({ section: "workspaces", params: { workspace: workspace.id } });
        seen.push(workspace.id);
        const visible = button.textContent ?? "";
        const named = button.getAttribute("aria-label") ?? visible;
        const titled = button.getAttribute("title") ?? "";
        expect(visible + named + titled, view).not.toContain("fixture-internal-");
        expect.soft(visible, `${view} visible name for ${workspace.slug}`).toContain(`General (${workspace.slug})`);
        expect.soft(named, `${view} accessible name for ${workspace.slug}`).toContain(`General (${workspace.slug})`);
      }
      expect(seen, view).toEqual(workspaces.map(({ id }) => id));
    }
  } finally {
    render(null, root);
    root.remove();
  }
});

it("keeps the ordinary room labels when a duplicate has no safe short name", () => {
  const room = { id: "fixture-prefixed/FIXTURE-ELM-ID", name: "General", slug: "juniper-design" };
  const other = { id: "FIXTURE-ASH-ID", name: "General" };
  for (const slug of [undefined, "", "juniper-design", "Juniper-Design", "blue studio", "fixture-elm-id", "fixture-ash-id"]) {
    const floor = buildFloor({ role: "member", meId: "fixture-viewer", workspaces: [room, { ...other, slug }] });
    expect(floor.rooms.map((r) => r.displayName ?? r.name)).toEqual(["General", "General"]);
    expect(floor.rooms.map((r) => r.label)).toEqual([
      "Team General: nobody here you can see.",
      "Team General: nobody here you can see.",
    ]);
    expect(floor.rooms.map((r) => r.open?.params?.workspace)).toEqual(["FIXTURE-ELM-ID", "FIXTURE-ASH-ID"]);
  }

  const alone = buildFloor({ role: "member", meId: "fixture-viewer", workspaces: [room] }).rooms[0];
  expect(alone.displayName ?? alone.name).toBe("General");
  expect(alone.label).toBe("Team General: nobody here you can see.");
});
