// Everyday basics, lane 11: the Browser offers to save a login after a sign-in form is sent, and this action is how it reaches the
// vault. The worker only checks the input and hands it to the vault's own `saveLogin`, which the host asks the person about like any
// write (the card shows the site and the sign-in name, never the password) and which decides between a new login and a new password.
import { describe, expect, it } from "vitest";
import { checkManifest } from "@mini/sdk/vite";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import worker from "../src/worker";

const ACTION = "vault.login.save.v1";
const PASSWORD = "correct horse battery staple";
type Call = { capability: string; op: string; args: unknown };

function ctx(answer: unknown, calls: Call[] = [], logs: unknown[][] = []): WorkerCtx {
  return { actor: { kind: "app", appId: "dev.mini.browser" }, context: {}, settings: {}, log: (...a: unknown[]) => { logs.push(a); }, invoke: async () => { throw new Error("unused"); },
    async cap(capability: string, op: string, args: unknown) { calls.push({ capability, op, args }); if (answer instanceof Error) throw answer; return answer as never; } } as unknown as WorkerCtx;
}
const item = { id: "vit_1", kind: "login", name: "example.com", site: "example.com", username: "ava", hasTotp: false, createdAt: 1, updatedAt: 2 };

describe("vault.login.save.v1", () => {
  it("is declared as a local write that takes a site, a sign-in name and a password", () => {
    expect(checkManifest(manifest)).toEqual([]);
    const a = manifest.actions.find((x) => x.id === ACTION);
    if (!a) throw new Error("the action is not in the manifest");
    expect([a.sideEffect, a.handler]).toEqual(["local", "worker"]);
    expect((a.input as { required?: string[] }).required).toEqual(["site", "password"]);
    expect(Object.keys((a.input as { properties: object }).properties).sort()).toEqual(["password", "site", "username"]);
    expect(Object.keys(worker)).toContain(ACTION);
  });

  it("saves a new login through the vault's own saveLogin, once, and answers without the password", async () => {
    const calls: Call[] = [];
    const logs: unknown[][] = [];
    const out = await worker[ACTION]({ site: " Example.com ", username: " ava ", password: PASSWORD }, ctx({ status: "created", item }, calls, logs));
    // An open Vault is told that something was saved, by a time and nothing else.
    expect(calls).toEqual([{ capability: "vault", op: "saveLogin", args: { site: "example.com", username: "ava", password: PASSWORD } }, { capability: "storage.kv", op: "set", args: { key: "login-saved", value: expect.any(Number) } }]);
    expect(out).toEqual({ status: "created", id: "vit_1", name: "example.com", site: "example.com", username: "ava" });
    expect(JSON.stringify(out)).not.toContain(PASSWORD);
    expect(logs).toEqual([]);
  });

  it("says updated when the password differs and unchanged when the vault already has it", async () => {
    for (const status of ["updated", "unchanged"] as const) {
      const out = await worker[ACTION]({ site: "example.com", username: "ava", password: PASSWORD }, ctx({ status, item }));
      expect(out.status).toBe(status);
    }
  });

  it("still says it is saved when an open Vault can't be told, and tells it nothing when nothing changed", async () => {
    const calls: Call[] = [], c = ctx({ status: "created", item }, calls), cap = c.cap.bind(c);
    c.cap = async (capability: string, op: string, args?: unknown) => { if (capability === "storage.kv") throw new Error("full"); return cap(capability, op, args); };
    expect((await worker[ACTION]({ site: "example.com", password: PASSWORD }, c)).status).toBe("created");
    await worker[ACTION]({ site: "example.com", password: PASSWORD }, ctx({ status: "unchanged", item }, calls));
    expect(calls.map((x) => x.capability)).toEqual(["vault", "vault"]);
  });

  it("keeps a password as typed: spaces at its ends are part of it", async () => {
    const calls: Call[] = [];
    await worker[ACTION]({ site: "example.com", password: "  spaced  " }, ctx({ status: "created", item }, calls));
    expect(calls[0]?.args).toEqual({ site: "example.com", username: "", password: "  spaced  " });
  });

  it("refuses bad input in plain words before the vault is touched, and never repeats the password", async () => {
    const calls: Call[] = [];
    const cases: [unknown, string][] = [
      [{ username: "ava", password: PASSWORD }, "Give the site this login is for."],
      [{ site: "   ", password: PASSWORD }, "Give the site this login is for."],
      [{ site: "two words.example", password: PASSWORD }, "Give the site as a web address, such as example.com."],
      [{ site: "x".repeat(254), password: PASSWORD }, "Give the site as a web address, such as example.com."],
      [{ site: "example.com", username: "ava" }, "Give the password to save."],
      [{ site: "example.com", username: "ava", password: "" }, "Give the password to save."],
      [{ site: "example.com", username: 7, password: PASSWORD }, "The sign-in name must be text."],
      [{ site: "example.com", username: "u".repeat(501), password: PASSWORD }, "The sign-in name is too long (500 characters at most)."],
      [{ site: "example.com", username: "ava", password: "p".repeat(4097) }, "The password is too long (4096 characters at most)."],
      [null, "Give the site this login is for."],
    ];
    for (const [input, message] of cases) {
      const e = await Promise.resolve().then(() => worker[ACTION](input as never, ctx({ status: "created", item }, calls))).then(() => null, (x: Error) => x);
      expect(e?.message, JSON.stringify(input).slice(0, 60)).toBe(message);
      expect(e?.message).not.toContain(PASSWORD);
      expect((e as { code?: string } | null)?.code).toBe("invalid_input");
    }
    expect(calls).toEqual([]);
  });

  it("lets the vault's own refusal (locked, denied) reach the caller as it is", async () => {
    await expect(worker[ACTION]({ site: "example.com", password: PASSWORD }, ctx(new Error("the vault is locked")))).rejects.toThrow("the vault is locked");
  });

  it("does not trust an answer that is not the vault's: an unknown status is an error, not a success", async () => {
    await expect(worker[ACTION]({ site: "example.com", password: PASSWORD }, ctx({ status: "weird", item }))).rejects.toThrow("Vault did not say whether the login was saved.");
    await expect(worker[ACTION]({ site: "example.com", password: PASSWORD }, ctx(null))).rejects.toThrow("Vault did not say whether the login was saved.");
  });
});
