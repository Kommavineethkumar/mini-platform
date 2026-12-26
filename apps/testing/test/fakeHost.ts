// A host for the view and the worker: storage that remembers every write, a small server, a vault with one key.
import { vi } from "vitest";
import { practiceShop } from "../src/core/practice";
import type { PageAnswer, PageCheck } from "../src/core/pages";
import type { Cap } from "../src/core/store";
import type { Wire, WireAnswer } from "../src/core/types";
import type { LabsOn, Services } from "../src/host";

export function fakeKv() {
  const kv = new Map<string, unknown>(), writes: string[] = [], times = new Map<string, { id: string; enabled: boolean; nextAt: number; spec: { minutes: number } }>();
  const cap: Cap = async <T,>(c: string, op: string, args: unknown): Promise<T> => {
    const a = (args ?? {}) as { key: string; value?: unknown; keys?: string[]; expected?: { present: boolean; value?: unknown }; replacement?: { present: boolean; value?: unknown } };
    if (c === "schedule") {
      const e = args as { id: string; every: number };
      if (op === "set") times.set(e.id, { id: e.id, enabled: true, nextAt: Date.now() + e.every * 60_000, spec: { minutes: e.every } });
      else if (op === "remove") times.delete(e.id);
      return { schedules: [...times.values()] } as T;
    }
    if (c !== "storage.kv") throw new Error(`Unexpected ${c}/${op}`);
    const put = (v: unknown) => { const t = JSON.stringify(v); writes.push(`${a.key} ${t}`); kv.set(a.key, JSON.parse(t)); };
    switch (op) {
      case "get": return { value: structuredClone(kv.get(a.key) ?? null) } as T;
      case "getMany": return { values: Object.fromEntries((a.keys ?? []).filter((k) => kv.has(k)).map((k) => [k, structuredClone(kv.get(k))])) } as T;
      case "set": put(a.value); return {} as T;
      case "list": return { keys: [...kv.keys()].filter((k) => k.startsWith((args as { prefix?: string }).prefix ?? "")).sort() } as T;
      case "delete": kv.delete(a.key); return {} as T;
      case "compareExchange": {
        const same = a.expected?.present ? JSON.stringify(kv.get(a.key)) === JSON.stringify(a.expected.value) : !kv.has(a.key);
        if (same) put(a.replacement?.value);
        return { swapped: same } as T;
      }
      default: throw new Error(`Unexpected storage.kv/${op}`);
    }
  };
  return { kv, writes, times, cap };
}

export const json = (body: unknown, status = 200, more: Partial<WireAnswer> = {}): WireAnswer => ({ status, url: "https://api.example.com/x", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body), elapsedMs: 42, size: 100, redirects: [], ...more });

export function fakeHost(answer: (w: Wire) => WireAnswer | Promise<WireAnswer> = practiceShop(), labs: Partial<LabsOn> = {}) {
  const store = fakeKv(), sent: Wire[] = [], copied: string[] = [], files: { name: string; text: string }[] = [];
  const host: Services = {
    cap: store.cap,
    send: async (w) => { sent.push(structuredClone(w)); return answer(w); },
    pages: vi.fn(async () => null as PageCheck[] | null),
    runPage: vi.fn(async (): Promise<PageAnswer> => { throw Object.assign(new Error("No action"), { code: "not_found" }); }),
    show: vi.fn(),
    copy: async (t) => { copied.push(t); },
    download: (name, text) => { files.push({ name, text }); return true; },
    vaultKeys: vi.fn(async () => ({ locked: false, keys: [{ id: "v1", label: "Live key", sub: "api.example.com", kind: "api_key" as const }, { id: "v2", label: "Ada", sub: "ada", kind: "login" as const }] })),
    keepInVault: vi.fn(async (_s, _site, label) => ({ id: "v9", label })),
    title: vi.fn(),
    labs: () => ({ rows: false, compare: false, watch: false, pretend: false, ...labs }),
    listen: () => { throw new Error("No action"); },
  };
  return { host, sent, copied, files, ...store };
}
