// The build reads the themes for the first paint with a bundle of `themePack.ts` alone. Whatever that file comes to import, the bundle
// must still be made, and say what the shell's own code says: when it cannot be made, there is no window to ship.
import { join } from "node:path";
import { expect, it } from "vitest";
import { bootTable, renderBootPacksFast, type PackModule } from "../../bootPacks";
import * as themePack from "./themePack";

it("the build's own bundle of the themes is made, and holds what the shell paints", async () => {
  expect(await renderBootPacksFast(process.cwd().endsWith("shell") ? process.cwd() : join(process.cwd(), "ui/shell"))).toEqual(bootTable(themePack as unknown as PackModule));
}, 30_000);
