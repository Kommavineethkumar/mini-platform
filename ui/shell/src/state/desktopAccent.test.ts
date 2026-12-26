// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import { accentFor, accentPref } from "./appearance";
import { desktopAccent, nearestAccent, receiveDesktopAccent } from "./desktopAccent";

const root = () => document.documentElement.getAttribute("data-accent");
afterEach(() => { desktopAccent.value = null; accentPref.value = "system"; });

it("names the nearest accent for every colour GNOME and KDE offer", () => {
  const gnome = { "#3584e4": null, "#2190a4": null, "#3a944a": "green", "#c88800": "orange", "#ed5b00": "orange", "#e62d42": "red", "#d56199": "pink", "#9141ac": "violet", "#6f8396": "graphite" };
  for (const [hex, want] of Object.entries(gnome)) expect(nearestAccent(hex), hex).toBe(want);
  expect(nearestAccent("#3daee9")).toBeNull(); // Breeze blue stays the kit's own
  expect(nearestAccent("#808080")).toBe("graphite");
  expect(nearestAccent("orange")).toBeNull();
});

it("System is drawn and handed to apps in the desktop's accent, and goes back when it has none", () => {
  expect(root()).toBeNull();
  expect(receiveDesktopAccent("#ed5b00")).toBe(true);
  expect(root()).toBe("orange");
  expect(accentFor("system", "light")).toEqual(accentFor("orange", "light"));
  expect(accentFor("pink", "light").accent).not.toBe(accentFor("orange", "light").accent); // a colour the person picked stays
  receiveDesktopAccent(null);
  expect(root()).toBeNull();
  expect(accentFor("system", "light")).toEqual({ accent: null });
  expect(receiveDesktopAccent(7)).toBe(false);
});
