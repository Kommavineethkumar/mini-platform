import { expect, it } from "vitest";
import { makeVault } from "../src/caps";

it("keeps list backwards compatible and exposes vault status", async () => {
  const calls: { op: string; args: unknown }[] = [];
  const vault = makeVault({ cap: async (_cap: string, op: string, args?: unknown) => {
    calls.push({ op, args });
    return { items: [{ id: "v1", kind: "login", name: "Work", hasTotp: true }], locked: false } as unknown;
  } } as never);
  expect(await vault.list({ kind: "login" })).toMatchObject([{ id: "v1", name: "Work" }]);
  expect(await vault.listStatus({ site: "example.com" })).toMatchObject({ locked: false, items: [{ hasTotp: true }] });
  expect(calls).toEqual([
    { op: "list", args: { kind: "login" } },
    { op: "list", args: { site: "example.com" } },
  ]);
});

it("sends CRUD, TOTP, and password helper operations with typed payloads", async () => {
  const calls: { op: string; args: unknown }[] = [];
  const vault = makeVault({ cap: async (_cap: string, op: string, args?: unknown) => {
    calls.push({ op, args });
    return {} as unknown;
  } } as never);
  const login = { kind: "login", name: "Work", site: "https://example.com", username: "ava", password: "private", totpSecret: "JBSWY3DP" } as const;
  await vault.create(login);
  await vault.health();
  await vault.delete("v1");
  await vault.deleteMany(["v1", "v2"]);
  await vault.organise(["v1"], { favourite: true, addTags: ["Work"] });
  await vault.renameTag("Work", null);
  await vault.totpCode("v1");
  await vault.generatePassword({ passphrase: true, words: 5 });
  await vault.checkPassword("private");
  expect(calls).toEqual([
    { op: "create", args: login },
    { op: "health", args: {} },
    { op: "delete", args: { id: "v1" } },
    { op: "delete", args: { ids: ["v1", "v2"] } },
    { op: "organise", args: { ids: ["v1"], favourite: true, addTags: ["Work"] } },
    { op: "renameTag", args: { from: "Work", to: null } },
    { op: "totpCode", args: { id: "v1" } },
    { op: "generatePassword", args: { passphrase: true, words: 5 } },
    { op: "checkPassword", args: { password: "private" } },
  ]);
});
