// @vitest-environment happy-dom
// Settings › About › Third-party software: the licence chips above the list, and Clear search when nothing matches.
import { afterEach, beforeEach, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Licences, licenceWords, topLicences, type LicenseComponent, type Licenses } from "./About";

const pkg = (name: string, declaredLicense: string): LicenseComponent => ({ kind: "npm", name, version: "1.0.0", declaredLicense });
const data: Licenses = {
  components: [pkg("alpha", "MIT"), pkg("beta", "MIT"), pkg("gamma", "MIT"), pkg("delta", "Apache-2.0"), pkg("eps", "Apache-2.0"), pkg("zeta", "ISC")],
  texts: {}, notBundled: [],
};
let root: HTMLElement;
const chip = (t: string) => [...root.querySelectorAll<HTMLButtonElement>(".lic-chips button")].find((b) => b.textContent?.startsWith(t));
const status = () => root.querySelector('[role="status"]')?.textContent;

beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); act(() => render(h(Licences, { data }), root)); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("ranks the licences more than one package uses", () => {
  expect(topLicences(data.components)).toEqual([["MIT", 3], ["Apache-2.0", 2]]);
  expect(topLicences(data.components, 1)).toEqual([["MIT", 3]]);
});

it("narrows the list to one licence and back", () => {
  expect(chip("All")?.getAttribute("aria-pressed")).toBe("true");
  expect(chip("ISC")).toBeUndefined();
  act(() => chip("Apache-2.0")!.click());
  expect(status()).toBe("2 of 6 packages");
  act(() => chip("Apache-2.0")!.click());
  expect(status()).toBe("6 packages");
});

it("offers Clear search when nothing matches", () => {
  act(() => chip("MIT")!.click());
  const input = root.querySelector<HTMLInputElement>('input[name="licence-search"]')!;
  act(() => { input.value = "delta"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(root.textContent).toContain('No package matches "delta" under MIT.');
  const clear = [...root.querySelectorAll("button")].find((b) => b.textContent === "Clear search")!;
  act(() => clear.click());
  expect(status()).toBe("6 packages");
});

it("jumps to the search on / and clears it on Esc", () => {
  const input = root.querySelector<HTMLInputElement>('input[name="licence-search"]')!;
  act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true })); });
  expect(document.activeElement).toBe(input);
  act(() => { input.value = "beta"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(status()).toBe("1 of 6 packages");
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(status()).toBe("6 packages");
});

it("says the same choice of licences one way, however a package spells it", () => {
  expect(licenceWords("MIT OR Apache-2.0")).toBe("Apache-2.0 or MIT");
  expect(licenceWords("Apache-2.0 OR MIT")).toBe("Apache-2.0 or MIT");
  expect(licenceWords("MIT/Apache-2.0")).toBe("Apache-2.0 or MIT");
  expect(licenceWords("MIT")).toBe("MIT");
  expect(licenceWords("(MIT OR Apache-2.0) AND Unicode-3.0")).toBe("(MIT OR Apache-2.0) AND Unicode-3.0");
  expect(licenceWords(undefined)).toBe("");
});
