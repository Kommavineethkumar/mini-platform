import { ICONS } from "@mini/kit";
import { describe, expect, it } from "vitest";
import { actIcon } from "./actIcon";

describe("actIcon", () => {
  it("draws the same icon as the shell's own rows for the words apps use", () => {
    const want: [string, string][] = [
      ["Pin", "pin"], ["Unpin tab", "pin"], ["Rename…", "edit"], ["Reset name", "refresh"], ["Copy link", "link"], ["Duplicate", "copy"],
      ["Move to Trip", "layers"], ["Remove from group", "layers"], ["Remove", "trash"], ["Discard", "trash"], ["Close tab", "x"], ["Read this group later", "book"],
      ["Mute tab", "mute"], ["Unmute tab", "speaker"], ["Pause agent", "pause"], ["Stop run", "stop"], ["Open in new window", "popout"], ["Reopen tab", "history"],
    ];
    for (const [label, icon] of want) {
      expect(actIcon(label), label).toBe(icon);
      expect(icon in ICONS, icon).toBe(true);
    }
  });
  it("leaves words it does not know without an icon", () => expect(actIcon("Water the plants")).toBeUndefined());
});
