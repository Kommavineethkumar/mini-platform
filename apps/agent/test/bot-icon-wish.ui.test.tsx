// @vitest-environment happy-dom
// What a bot's new icon should be, written with an input method: the Enter that takes a suggested word draws nothing.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { IconFields, type IconFieldsProps } from "../src/ui/bots/IconFields";

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, root); });

it("asks the model for a picture only on an Enter of its own", async () => {
  const draw = vi.fn(async () => ({ ok: false as const, message: "No model could draw it." }));
  const d = { seed: "s", hue: 200, icon: "", picture: "", glyph: "", name: "Kettle", tagline: "" } as unknown as IconFieldsProps["d"];
  const fields: IconFieldsProps = { id: "b", d, role: "", onIcon: () => {}, onDrawn: () => {}, draw: draw as unknown as NonNullable<IconFieldsProps["draw"]> };
  await act(async () => { render(<IconFields {...fields} />, root); });
  const wish = root.querySelector<HTMLInputElement>('[aria-label="What the icon should be"]');
  const enter = (isComposing: boolean) => act(async () => { wish?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing, bubbles: true, cancelable: true })); });
  await act(async () => { if (wish) { wish.value = "やかん"; wish.dispatchEvent(new Event("input", { bubbles: true })); } });
  await enter(true);
  expect(draw).not.toHaveBeenCalled();
  await enter(false);
  expect(draw).toHaveBeenCalledOnce();
});
