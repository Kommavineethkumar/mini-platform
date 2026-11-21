// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { libraryPayload } from "./dashboardCatalog";

describe("the Library's widgets sent to the Dashboard", () => {
  it("sends only widgets of apps that are not installed, with names, sizes, placements and the static preview", () => {
    const w = (availability: string, key: string) => ({ key, appId: key.split("/")[0], appName: "App", widget: key.split("/")[1], title: "T", description: "D", sizes: ["s"], defaultSize: "s", placements: ["sidebar"], preview: { kind: "metric", value: 1 }, availability, needsInput: false, catalog: { secret: "x" } });
    const out = libraryPayload([w("installed", "a/x"), w("catalog", "b/y"), w("disabled", "c/z")] as never);
    expect(out).toEqual([{ appId: "b", appName: "App", id: "y", title: "T", description: "D", sizes: ["s"], defaultSize: "s", placements: ["sidebar"], sourceKind: "library", preview: { kind: "metric", value: 1 } }]);
  });
});
