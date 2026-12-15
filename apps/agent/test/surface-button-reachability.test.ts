import { expect, it } from "vitest";
import { buildSurface, type SurfaceShown } from "../src/core/surface";
import type { Step } from "../src/core/types";
import { surfaceMode, surfaceNote } from "../src/ui/surfaceModel";

const id = "fictional-topic";
const layout = { id: "root", component: "Column", children: ["panel"] };
const form = [
  layout,
  { id: "panel", component: "Card", child: "choices" },
  { id: "choices", component: "Row", children: ["choose"] },
  { id: "choose", component: "Button", label: "Choose Cedar", disabled: { "@path": "/busy" }, action: { event: { name: "cedar" } } },
];
const textOnly = { id: "root", component: "Text", text: "The topic is Cedar." };

function requireShown(result: ReturnType<typeof buildSurface>): SurfaceShown {
  if ("errors" in result) throw new Error(result.errors.join("; "));
  return result.shown;
}

function priorForm(busy = false): SurfaceShown {
  return requireShown(buildSurface({ title: "Choose a topic", wait: true, components: form, dataModel: { busy } }, id));
}

function step(shown: SurfaceShown, status: Step["status"]): Step {
  return { id: "fixture-step", action: "fixture.surface", title: shown.title, kind: "tool", status, startedAt: 1, surface: shown };
}

it.each([false, true])("keeps a nested Button reachable with data-bound disabled = %s", (busy) => {
  const prior = priorForm(busy);
  const waiting = step(prior, "running");
  expect(surfaceMode(waiting, { status: "waiting" }, { runs: [{ steps: [waiting] }], last: true, waiting: true })).toBe("waiting");

  const askLater = requireShown(buildSurface({ wait: false }, id, prior));
  const answerable = step(askLater, "ok");
  expect(surfaceMode(answerable, { status: "done" }, { runs: [{ steps: [answerable] }], last: true, waiting: false })).toBe("open");
});

it("refuses a waiting same-surface update with only a retained, unreachable Button", () => {
  const prior = priorForm();
  const updated = buildSurface({ wait: true, components: [textOnly] }, id, prior);
  expect(updated).toEqual({ errors: [expect.stringContaining("needs a Button")] });
  expect(prior.components.find((candidate) => candidate.id === "root")).toEqual(layout);
});

it("keeps a non-waiting text update read-only without removing omitted components", () => {
  const prior = priorForm();
  const updated = requireShown(buildSurface({ wait: false, components: [textOnly] }, id, prior));
  expect(updated.surfaceId).toBe(id);
  expect(updated.components.find((candidate) => candidate.id === "root")).toEqual(textOnly);
  expect(updated.components.find((candidate) => candidate.id === "choose")).toEqual(form[3]);

  // A later update can reattach the same retained parts without supplying the Button again.
  const reattached = requireShown(buildSurface({ wait: true, components: [layout] }, id, updated));
  expect(reattached.components.find((candidate) => candidate.id === "choose")).toEqual(form[3]);

  const finished = step(updated, "ok");
  const mode = surfaceMode(finished, { status: "done" }, { runs: [{ steps: [finished] }], last: true, waiting: false });
  expect(mode).toBe("closed");
  expect(surfaceNote(finished, mode)).toBe("");
});

it("keeps a pre-existing waited card in the mode that offers Skip", () => {
  const prior = priorForm();
  const recorded = step({ ...requireShown(buildSurface({ wait: false, components: [textOnly] }, id, prior)), wait: true }, "running");
  const mode = surfaceMode(recorded, { status: "waiting" }, { runs: [{ steps: [recorded] }], last: true, waiting: true });
  expect(mode).toBe("waiting");
  expect(surfaceNote(recorded, mode)).toBe("Waiting for you.");
});
