import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { vaultGlance } from "../src/widgets";

const SECRETS = ["hunter2-bank.example.com", "alice@corp.example", "AWS root key", "sk-live-0123456789", "Recovery codes", "passport 123456"];
const fakeItems = SECRETS.map((s, i) => ({ id: `it_${i}`, name: s, kind: "login", site: s, username: s, hasTotp: true, notes: s }));

function ctx(answer: unknown, calls: { capability: string; op: string; args: unknown }[] = []): WorkerCtx {
  return { actor: { kind: "app", appId: "dev.mini.vault" }, context: {}, settings: {}, log: () => {}, invoke: async () => { throw new Error("unused"); },
    async cap(capability: string, op: string, args: unknown) { calls.push({ capability, op, args }); if (answer instanceof Error) throw answer; return answer as never; } } as unknown as WorkerCtx;
}

describe("vault widget", () => {
  it("the manifest is valid; the widget is secret, glance-only and needs just the vault", () => {
    expect(checkManifest(manifest)).toEqual([]);
    const w = manifest.widgets[0]!;
    expect([w.id, w.privacy, w.needs, w.placements]).toEqual(["status", "secret", ["vault"], ["sidebar", "dashboard", "topbar", "menubar"]]);
    const caps = manifest.capabilities.map((c) => c.id);
    for (const n of w.needs) expect(caps).toContain(n);
    expect(manifest.actions.find((a) => a.id === w.action)!.sideEffect).toBe("none");
    expect(checkWidgetData(w.preview)).toBeNull();
    expect(JSON.stringify(w.preview).length).toBeLessThanOrEqual(8192);
    expect(manifest.entry.worker).toBe("worker.js");
    expect(Object.keys(worker).sort()).toEqual(manifest.actions.map((a) => a.id).sort());
  });

  it("unlocked: the count and a lock glance", () => {
    const d = vaultGlance({ locked: false, items: fakeItems }, 5);
    expect(checkWidgetData(d)).toBeNull();
    expect(d).toMatchObject({ kind: "metric", value: 6, unit: "items", updatedAt: 5, glance: { text: "6 items", icon: "lock", tint: "ok" } });
    expect(vaultGlance({ locked: false, items: [fakeItems[0]] }).glance.text).toBe("1 item");
    expect(vaultGlance({ locked: false, items: [] }).value).toBe(0);
  });

  it("locked, unknown or malformed answers read as locked and carry no count", () => {
    for (const a of [{ locked: true, items: fakeItems }, undefined, null, "x", {}, { items: fakeItems }, { locked: "no", items: fakeItems }]) {
      const d = vaultGlance(a);
      expect(checkWidgetData(d)).toBeNull();
      expect(d.value).toBe("Locked");
      expect(d.glance).toEqual({ text: "Locked", icon: "lock", tint: "warn" });
      expect(d.footer).toEqual({ text: "Unlock in Settings", open: { app: "core", view: "settings", params: { section: "vault" } } });
      expect(JSON.stringify(d)).not.toMatch(/\d+ items?/);
    }
    expect(vaultGlance({ locked: false, items: "nope" })).toMatchObject({ value: 0, footer: { text: "Open Vault", open: { app: "dev.mini.vault" } } });
  });

  it("never carries an item name, site, kind or id, and has no items array", async () => {
    const calls: { capability: string; op: string; args: unknown }[] = [];
    for (const locked of [false, true]) {
      const out = await worker["vault.widget.status.v1"]({}, ctx({ locked, items: fakeItems }, calls));
      const json = JSON.stringify(out);
      for (const s of SECRETS) expect(json).not.toContain(s);
      expect(json).not.toMatch(/it_\d|login|username|hasTotp|notes/);
      expect("items" in out).toBe(false);
      expect(checkWidgetData(out)).toBeNull();
    }
    expect(calls.every((c) => c.capability === "vault" && c.op === "status")).toBe(true);
  });

  it("reads the vault's status, and falls back to list on a host without status", async () => {
    const calls: { capability: string; op: string; args: unknown }[] = [];
    const status = await worker["vault.widget.status.v1"]({}, ctx({ locked: false, count: 3 }, calls));
    expect(status).toMatchObject({ value: 3, glance: { text: "3 items" } });
    expect(calls.map((c) => c.op)).toEqual(["status"]);

    const ops: string[] = [];
    const older = { ...ctx(undefined), async cap(_c: string, op: string) {
      ops.push(op);
      if (op === "status") throw Object.assign(new Error("vault has no operation status."), { code: "not_found" });
      return { locked: false, items: fakeItems } as never;
    } } as unknown as WorkerCtx;
    const out = await worker["vault.widget.status.v1"]({}, older);
    expect(ops).toEqual(["status", "list"]);
    expect(out).toMatchObject({ value: 6 });
    const json = JSON.stringify(out);
    for (const s of SECRETS) expect(json).not.toContain(s);
  });

  it("a count reads like the list it replaces, and a strange count is not trusted", () => {
    expect(vaultGlance({ locked: false, count: 1 }).glance.text).toBe("1 item");
    expect(vaultGlance({ locked: true, count: 9 }).value).toBe("Locked");
    for (const count of [-1, 1.5, "4", Number.NaN]) expect(vaultGlance({ locked: false, count }).value).toBe(0);
  });

  it("lets a failure of the capability (a refused or locked vault) reach the runtime as an error", async () => {
    await expect(worker["vault.widget.status.v1"]({}, ctx(new Error("denied")))).rejects.toThrow("denied");
  });
});
