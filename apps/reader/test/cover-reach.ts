export { barsFor, groups, leftOn, pageList, partBars } from "../src/cover/covers";
import type { Cover } from "../src/cover/covers";
export const coversKit = (text: string, page: number): Cover => ({ id: `${page}`, page, how: "name", text, rects: [{ x: 1, y: 1, w: 9, h: 9 }] });
