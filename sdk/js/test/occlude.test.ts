import { describe, expect, it } from "vitest";
import { Bridge, type BridgeEnv } from "../src/bridge";
import { makeUi } from "../src/ui";

describe("mini.ui.occlude", () => {
  it("posts {mini:1, type:'occlude', on} to the shell", () => {
    const sent: any[] = [];
    const env: BridgeEnv = { parent: { postMessage: (m) => { sent.push(m); } }, isTop: false, listen: () => () => {} };
    const ui = makeUi(new Bridge(env));
    ui.occlude(true);
    ui.occlude(false);
    expect(sent).toEqual([{ mini: 1, type: "occlude", on: true }, { mini: 1, type: "occlude", on: false }]);
  });
});
