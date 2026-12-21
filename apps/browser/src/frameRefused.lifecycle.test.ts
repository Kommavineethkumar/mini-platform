// @vitest-environment node
import { signal } from "@preact/signals";
import { expect, it, vi } from "vitest";

const settings = signal({ labsFrameRefused: true });
vi.mock("./state", () => ({ settings }));
vi.mock("@mini/sdk", () => { throw new Error("No SDK in refusal lifecycle fixture"); });

const { noteFrameLoad, refusedFor, refusedFrames } = await import("./frameRefused");

it("retires in-memory refusal observations when the Lab turns off and accepts a fresh observation after re-enable", () => {
  const a = "https://a.example.invalid/article";
  const b = "https://b.example.invalid/article";
  noteFrameLoad("tab-a", a, "about:blank");
  noteFrameLoad("tab-b", b, "about:neterror");
  expect(refusedFor("tab-a", a)).toBe(a);
  expect(refusedFor("tab-b", b)).toBe(b);
  expect(refusedFor("tab-a", b)).toBeUndefined();

  // A same-on settings refresh and the transient blank while reloading must preserve a current refusal.
  settings.value = { labsFrameRefused: true };
  noteFrameLoad("tab-a", "about:blank", "about:blank");
  expect(refusedFor("tab-a", a)).toBe(a);

  settings.value = { labsFrameRefused: false };
  expect(refusedFor("tab-a", a)).toBeUndefined();
  // No observation arrives for either already-open frame between Off and On.
  settings.value = { labsFrameRefused: true };
  expect(refusedFor("tab-a", a)).toBeUndefined();
  expect(refusedFor("tab-b", b)).toBeUndefined();
  expect(refusedFrames.value).toEqual({});

  settings.value = { labsFrameRefused: false };
  noteFrameLoad("tab-b", b, "about:blank");
  settings.value = { labsFrameRefused: true };
  expect(refusedFor("tab-b", b)).toBeUndefined();

  noteFrameLoad("tab-a", a, "about:blank");
  expect(refusedFor("tab-a", a)).toBe(a);
  expect(refusedFor("tab-b", b)).toBeUndefined();
  noteFrameLoad("tab-a", a, a);
  expect(refusedFor("tab-a", a)).toBeUndefined();
});
