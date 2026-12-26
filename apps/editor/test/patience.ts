// Run before every test file (vite.config.ts). The text editor and its languages load with the first file a test opens, which takes
// seconds on a busy computer, and `vi.waitFor` gives up after one: a wait that says nothing else may take longer. Nothing that
// passes gets slower.
import { vi } from "vitest";

const waitFor = vi.waitFor.bind(vi);
vi.waitFor = ((fn: () => unknown, o?: number | { timeout?: number; interval?: number }) => waitFor(fn, typeof o === "number" ? o : { timeout: 12_000, ...o })) as typeof vi.waitFor;
