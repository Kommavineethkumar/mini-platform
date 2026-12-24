// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import { edgeHex, groundHex } from "./ground";

afterEach(() => { document.body.innerHTML = ""; document.documentElement.removeAttribute("style"); });

it("reads the stage's ground and the colour of the shell's top edge", () => {
  document.documentElement.style.setProperty("--ground", "rgb(250, 250, 251)");
  document.documentElement.style.setProperty("--side", "rgb(242, 242, 243)");
  expect(groundHex()).toBe("#fafafb");
  expect(edgeHex()).toBe("#f2f2f3"); // no frame yet: the sidebar's
  document.body.innerHTML = '<div class="shell" style="background-color: rgb(1, 2, 3)"></div>';
  expect(edgeHex()).toBe("#010203");
  document.body.innerHTML = '<div class="shell" style="background-color: rgba(1, 2, 3, 0.5)"></div>';
  expect(edgeHex()).toBe("#f2f2f3"); // a see-through frame shows the sidebar's
});
