// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { Screenshots } from "./Screenshots";

it("closes a removed screenshot after the listing refreshes without reopening it", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const shots = [
    { file: "first.png", url: "https://fixture.invalid/first.png", alt: "First" },
    { file: "last.png", url: "https://fixture.invalid/last.png", alt: "Last" },
  ];
  const show = (selected: typeof shots) => act(() => render(h(Screenshots, { shots: selected }), root));
  const open = (alt: string) => {
    const seen = root.querySelector<HTMLButtonElement>(`[aria-label="Enlarge: ${alt}"]`);
    if (!seen) throw new Error("Missing fixture screenshot");
    return act(() => seen.click());
  };
  try {
    await show(shots);
    await open("Last");
    expect(root.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Screenshot 2 of 2");
    await show(shots.slice(0, 1));
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    expect(root.querySelector('[aria-label="Enlarge: First"]')).not.toBeNull();
    await show(shots);
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    await open("First");
    expect(root.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Screenshot 1 of 2");
    await show([...shots].reverse());
    expect(root.querySelector('[role="dialog"] img')?.getAttribute("alt")).toBe("First");
    expect(root.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Screenshot 2 of 2");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
