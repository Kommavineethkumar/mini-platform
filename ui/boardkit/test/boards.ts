// Boards that agents wrote with only the guide to go by, each with the change they sent next. Made-up jobs.
import { readdirSync, readFileSync } from "node:fs";

export interface Fixture { name: string; board: Record<string, unknown>; change: Record<string, unknown> }

const dir = new URL("./fixtures/", import.meta.url);
export const fixtures: Fixture[] = readdirSync(dir).sort().map((file) => ({ name: file.replace(".json", ""), ...JSON.parse(readFileSync(new URL(file, dir), "utf8")) }));
export const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
/** One board to put mistakes into. A fresh copy each time. */
// biome-ignore lint/suspicious/noExplicitAny: a board with mistakes put into it on purpose
export const orders = (): any => copy(fixtures.find((f) => f.name === "orders")?.board);
