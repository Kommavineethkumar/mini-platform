// Theme format 2, the popover and dialog rows of spec 2.1 (rows 43 to 46): what compileLook emits and what parseLook keeps.
import { describe, expect, it } from "vitest";
import { parseLook } from "../src/protocol";
import { LOOK_PROPS, LOOK_SLOTS, type LookTokens, compileLook } from "../src/themeLook";

const T: LookTokens = { ground: "#ffffff", raised: "#ffffff", ink: "#111111", muted: "#606060", faint: "#6c6c6c", hair: "#0000000f", "x-shade": "#111111" };
const SOURCE = {
  scales: { radii: { pop: 16, dialog: 26 }, shadows: { pop: [{ spread: 1, color: "$hair" }, { y: 12, blur: 32, color: "$x-shade@16" }] } },
  components: { popover: { rest: { fill: "$raised", radius: "$pop", elevation: "$pop" } }, dialog: { rest: { radius: "$dialog" } } },
};

describe("popover and dialog rows", () => {
  it("are rows 43 to 46 of the table, in this order, each one slot of its component", () => {
    expect(LOOK_SLOTS.slice(42).map((s) => `${s.component}.${s.state}.${s.slot}:${s.kind}:${s.variable}`)).toEqual([
      "popover.rest.fill:fill:pop-c",
      "popover.rest.radius:radius:pop-r",
      "popover.rest.elevation:elevation:pop-sh",
      "dialog.rest.radius:radius:dlg-r",
    ]);
    for (const s of LOOK_SLOTS.slice(42)) expect(s.mark).toBeNull();
    expect(LOOK_PROPS.slice(-4)).toEqual(["--c-pop-c", "--c-pop-r", "--c-pop-sh", "--c-dlg-r"]);
  });

  it("compile to four variables and no mark", () => {
    expect(compileLook(SOURCE, T, { target: "app" })).toEqual({
      c: { "pop-c": "#ffffff", "pop-r": "16px", "pop-sh": "0px 0px 0px 1px #0000000f, 0px 12px 32px 0px #11111129", "dlg-r": "26px" },
      m: [],
    });
  });

  it("refuse the slots a popover and a dialog do not have", () => {
    const err = (components: object) => { try { compileLook({ ...SOURCE, components } as never, T, { target: "app" }); } catch (e) { return (e as Error).message; } return null; };
    expect(err({ popover: { hover: { fill: "$raised" } } })).not.toBeNull();
    expect(err({ popover: { rest: { ink: "$ink" } } })).not.toBeNull();
    expect(err({ dialog: { rest: { fill: "$raised" } } })).not.toBeNull();
    expect(err({ dialog: { rest: { elevation: "$pop" } } })).not.toBeNull();
  });

  it("are kept by parseLook with a value of their suffix, and dropped with a value of another", () => {
    const c = { "pop-c": "#ffffff", "pop-r": "16px", "pop-sh": "0px 0px 0px 1px #0000000f, 0px 12px 32px 0px #11111129", "dlg-r": "26px" };
    expect(parseLook({ c, m: [] })).toEqual({ c, m: [] });
    expect(parseLook({ c: { ...c, "pop-r": "41px", "dlg-r": "1em", "pop-c": "red" }, m: [] })).toEqual({ c: { "pop-sh": c["pop-sh"] }, m: [] });
  });
});
