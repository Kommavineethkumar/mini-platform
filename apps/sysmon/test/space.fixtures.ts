import type { MetricsDisk, MetricsDiskPart } from "../src/core/types";
import { snapshot } from "./fixtures";

const MB = 1024 * 1024;
export const part = (id: string, label: string, mb: number, free = 0, before?: number): MetricsDiskPart => ({ id, label, bytes: mb * MB, files: 1, clearableBytes: free * MB, ...(before === undefined ? {} : { beforeBytes: before * MB }) });
/** The fixture's disk from a host that tells kinds apart. */
export function kindsDisk(over: Partial<MetricsDisk> = {}, caches = [part("pages", "Copies of pages", 300, 280), part("scripts", "Prepared page code", 100, 100)]): MetricsDisk {
  const d = snapshot().disk, sum = (f: (p: MetricsDiskPart) => number) => caches.reduce((s, p) => s + f(p), 0);
  return { ...d, categories: d.categories.map((c) => c.id === "caches" ? { ...c, bytes: sum((p) => p.bytes), clearableBytes: sum((p) => p.clearableBytes), parts: caches } : c), ...over };
}
