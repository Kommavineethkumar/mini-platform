// The small words of the settings pages: counts, roles and the name of this computer.
import { expect, it } from "vitest";
import { deviceWords } from "../common/touchMap";
import { pairedSessionsText } from "../relay/model";
import { roleWord } from "./accountsLogic";
import { runningTabsText } from "./engineLogic";

it("says this computer on a computer that is not a Mac, and leaves the text alone when it does not know", () => {
  const info = { id: "x", title: "Run programs", sentence: "Run programs on this computer", sensitive: true };
  expect(deviceWords(info, "linux").sentence).toBe("Run programs on this computer");
  expect(deviceWords(info, "macos")).toBe(info);
  expect(deviceWords(info, undefined)).toBe(info);
});

it("counts paired sessions and running tabs in words, and says nothing about no tabs", () => {
  expect(pairedSessionsText(0)).toBe("No device is connected now.");
  expect(pairedSessionsText(1)).toBe("1 device is connected. Turning remote access off signs it out.");
  expect(pairedSessionsText(3)).toBe("3 devices are connected. Turning remote access off signs them out.");
  expect(runningTabsText({ running: [] })).toBeUndefined();
  expect(runningTabsText({ running: [{ pages: 1 }] } as never)).toBe("1 tab uses it now. A new default applies to new tabs.");
});

it("writes a role as a word", () => {
  expect(roleWord("owner")).toBe("Owner");
  expect(roleWord("security_admin")).toBe("Security admin");
});
