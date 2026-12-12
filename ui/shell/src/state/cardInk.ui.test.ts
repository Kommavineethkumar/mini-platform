// @vitest-environment happy-dom
import { signal } from "@preact/signals";
import { expect, it, vi } from "vitest";
import { cardInk, wireCardInk } from "./cardInk";

it("follows Increase Contrast without changing tabs and releases the root on teardown", async () => {
  const root = document.createElement("div");
  const source = signal(cardInk("#112233"));
  const strip = () => root.style.getPropertyValue("--card-strip");
  const stop = wireCardInk(root, source);
  expect(strip()).toBe("rgb(17, 34, 51)");
  root.setAttribute("data-contrast", "more");
  await vi.waitFor(() => expect(strip()).toBe(""));
  source.value = cardInk("#ffffff");
  expect(strip()).toBe("");
  root.removeAttribute("data-contrast");
  await vi.waitFor(() => expect(strip()).toBe("rgb(255, 255, 255)"));
  root.setAttribute("data-contrast", "more");
  stop();
  root.removeAttribute("data-contrast");
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(strip()).toBe("");
});
