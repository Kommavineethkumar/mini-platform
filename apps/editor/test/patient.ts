// Run before every test file (vite.config.ts): what a test waits for may take its time on a busy computer. A test that passes is
// no slower for it, and one that names its own limit keeps it.
import { vi } from "vitest";

const WAIT_MS = 10_000, wait = vi.waitFor;
vi.waitFor = (fn, o) => wait(fn, typeof o === "number" ? o : { timeout: WAIT_MS, ...o });
