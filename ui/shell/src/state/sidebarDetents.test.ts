import { describe, expect, it } from "vitest";
import { DETENTS, DRAG_DETENTS, SNAP_RADIUS, detentAt, releaseAction, snapWidth, stepDetent, widthText } from "./sidebarDetents";

describe("sidebar width detents", () => {
  it("pulls a drag to a detent inside the radius and leaves other widths free", () => {
    expect(SNAP_RADIUS).toBe(6);
    expect(snapWidth(215)).toEqual({ width: 212, detent: DETENTS[1] });
    expect(snapWidth(220)).toEqual({ width: 220, detent: null });
    expect(snapWidth(268).width).toBe(274);
    expect(snapWidth(280).width).toBe(274);
    expect(snapWidth(267).detent).toBeNull();
    expect(snapWidth(281).detent).toBeNull();
    expect(snapWidth(297)).toEqual({ width: 300, detent: DETENTS[3] });
    expect(snapWidth(271).detent?.id).toBe("default");
  });

  it("clamps to 200–320 and never snaps a drag to the rail", () => {
    expect(snapWidth(100)).toEqual({ width: 200, detent: null });
    expect(snapWidth(400)).toEqual({ width: 320, detent: null });
    expect(snapWidth(68)).toEqual({ width: 200, detent: null });
    expect(DRAG_DETENTS.map((d) => d.id)).toEqual(["compact", "default", "comfortable"]);
  });

  it("hides strictly below 160", () => {
    expect(releaseAction(159)).toBe("hide");
    expect(releaseAction(160)).toBe("keep");
    expect(releaseAction(274)).toBe("keep");
  });

  it("steps detents in both directions, including the rail", () => {
    expect(stepDetent(274, 1)?.id).toBe("comfortable");
    expect(stepDetent(274, -1)?.id).toBe("compact");
    expect(stepDetent(212, -1)?.id).toBe("rail");
    expect(stepDetent(200, -1)?.id).toBe("rail");
    expect(stepDetent(68, 1)?.id).toBe("compact");
    expect(stepDetent(220, 1)?.id).toBe("default");
    expect(stepDetent(220, -1)?.id).toBe("compact");
    expect(stepDetent(300, 1)).toBeNull();
    expect(stepDetent(320, 1)).toBeNull();
    expect(stepDetent(68, -1)).toBeNull();
  });

  it("names the width for assistive technology", () => {
    expect(widthText(274)).toBe("274 pixels, Default");
    expect(widthText(220)).toBe("220 pixels");
    expect(detentAt(300)?.label).toBe("Comfortable");
  });
});
