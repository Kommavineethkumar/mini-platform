// The frame directories under src/frame/frames (one per frame), for the tests that must cover every frame.
import { readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";

export function frameDirs(): string[] {
  const root = resolve(process.cwd(), "src/frame/frames");
  return readdirSync(root).filter((d) => statSync(resolve(root, d)).isDirectory()).sort();
}
