// @vitest-environment happy-dom
// Every theme frame draws the frame menu (FrameMenu.tsx), so what Classic shows as buttons (workspace switcher, Library,
// Settings, pane count, arrangements, the layout editor, pop out, the agent panel, Add a widget) is a press away and not only
// in the palette. A frame may leave an entry out of the menu only when it draws that control itself.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FRAME_MENU_ENTRIES } from "./FrameMenu";
import { FRAMES } from "./registry";

const here = dirname(fileURLToPath(import.meta.url));
const FILES: Record<string, string> = {
  lamp: "lamp/LampFrame.tsx", wall: "wall/WallFrame.tsx", ruler: "ruler/RulerFrame.tsx", island: "island/IslandFrame.tsx",
  dial: "dial/DialFrame.tsx", leaf: "leaf/LeafFrame.tsx", poster: "poster/PosterFrame.tsx", sheet: "sheet/SheetFrame.tsx", tint: "tint/TintFrame.tsx",
};
/** What each frame draws itself, so its menu leaves it out. */
const OMIT: Record<string, string[]> = { lamp: ["library", "settings"], ruler: ["library", "settings"], leaf: ["library", "settings"], tint: ["settings"] };

/** How a frame's source reaches Library or Settings outside the menu. */
const DRAWS: Record<string, RegExp> = {
  library: /openCore\("library"\)|page="library"/,
  settings: /openCore\("settings"\)|page="settings"/,
};

it("covers every registered frame", () => {
  expect(Object.keys(FILES).sort()).toEqual(Object.keys(FRAMES).sort());
});

describe.each(Object.keys(FILES))("%s", (frame) => {
  const src = readFileSync(join(here, FILES[frame]), "utf8");
  const uses = [...src.matchAll(/<FrameMenuButton\b([^>]*)>/g)];

  it("draws the frame menu once", () => {
    expect(src).toMatch(/import \{ FrameMenuButton \} from "\.\.\/FrameMenu";/);
    expect(uses).toHaveLength(1);
  });

  it("omits only what it draws itself", () => {
    const m = uses[0]?.[1].match(/omit=\{\[([^\]]*)\]\}/);
    const omit = m ? [...m[1].matchAll(/"(\w+)"/g)].map((x) => x[1]) : [];
    expect(omit).toEqual(OMIT[frame] ?? []);
    for (const e of omit) {
      expect(FRAME_MENU_ENTRIES as readonly string[]).toContain(e);
      expect(src, `${frame} omits ${e} but does not draw it`).toMatch(DRAWS[e]);
    }
  });
});
