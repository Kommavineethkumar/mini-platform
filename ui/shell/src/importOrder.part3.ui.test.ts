// @vitest-environment happy-dom
// Part 3 of the import-order check: see importOrder.ui.test.ts (why) and importOrderParts.ts (how).
import { loadsFirst } from "./importOrderParts";

loadsFirst(3);
