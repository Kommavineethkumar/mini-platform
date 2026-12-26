// "Find a person" in Mini's launcher: the manifest's commands, and the screen its action answers.
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, launcherProblem, type LauncherItem } from "@mini/types/launcher";
import { describe, expect, it } from "vitest";
import { LAUNCHER_PEOPLE } from "../src/launcherScreen";
import worker from "../src/worker";
import { contact, draft, fakeHost, manifest } from "./fake-ctx";

const PERSON = { actor: { kind: "user" } } as never;
const id = (n: number) => `c_${String(n).padStart(16, "0")}`;
interface Screen { items: LauncherItem[]; empty: { title: string } }

function people(h = fakeHost(worker)) {
  const screen = async (query?: string) => {
    const s = await h.run("people.launcher.find.v1", query === undefined ? {} : { query }, PERSON) as unknown as Screen;
    expect(checkLauncherScreen(s)).toBeNull();
    for (const a of s.items.flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
    return s;
  };
  return { ...h, screen };
}

describe("People in the launcher", () => {
  it("declares finding and adding a person, and showing your own card", () => {
    expect(launcherProblem(manifest)).toBeNull();
    expect(launcherCommandsOf(manifest).map((c) => [c.id, c.mode, c.action ?? c.view])).toEqual([["find", "screen", "people.launcher.find.v1"], ["add", "open", "main"], ["card", "open", "main"]]);
  });

  it("opens the person first, then copies a number or an address", async () => {
    const h = people();
    const { contact: asha } = await h.run("people.save.v1", { contact: draft("Asha Rao", {
      nickname: "Ash", company: "Kite", role: "Designer",
      phones: [{ value: "+91 98450 12345", label: "work" }, { value: "+91 80 4000 1234" }, { value: "+91 98450 99999" }], emails: [{ value: "asha@example.com" }],
    }) });
    await h.run("people.save.v1", { contact: draft("Tomas Lind") });
    const { items } = await h.screen("asha");
    expect(items.map((i) => i.title)).toEqual(["Asha Rao (Ash)"]);
    const [row] = items;
    const actions = row?.actions ?? [];
    expect(row?.subtitle).toMatch(/^Designer, Kite · \+91/);
    expect(actions.map((a) => a.title)).toEqual(["Open their page", "Copy phone (work)", "Copy phone", "Copy email"]);
    expect(actions[0]).toMatchObject({ do: "open", view: "main", params: { person: asha.id } });
    expect(actions.at(-1)).toMatchObject({ do: "copy", text: "asha@example.com" });
    expect((await h.screen()).items).toHaveLength(2);
  });

  it("says what to do when nobody matches or nobody is here", async () => {
    const h = people();
    for (const query of [undefined, "asha"]) expect((await h.screen(query)).empty.title).toBe("No contacts yet");
    await h.run("people.save.v1", { contact: draft("Asha Rao") });
    expect((await h.screen("zebra")).empty.title).toBe("Nobody matches");
  });

  it("stays a screen Mini can draw with a full book of long names in any script, or no name at all", async () => {
    const h = people();
    const long = "漢\u0007\n".repeat(60);
    for (let i = 0; i < LAUNCHER_PEOPLE + 5; i++) {
      h.store.set(`p/${id(i)}`, contact(id(i), i % 2 ? long : "", { nickname: long, company: long, role: long, phones: [{ value: "1".repeat(500), label: long }], emails: [{ value: " " }] }));
    }
    h.store.set(`p/${id(99)}`, contact(id(99), "\u200b"));
    expect((await h.screen()).items).toHaveLength(LAUNCHER_PEOPLE);
  });
});

describe("Choose from People, in another app", () => {
  it("gives Mini names and one line to tell them apart, without the person's own card", async () => {
    const h = fakeHost(worker), run = (query?: string) => h.run("people.pick.v1", query === undefined ? {} : { query }, PERSON) as Promise<{ any: boolean; people: { id: string; name: string; under?: string }[] }>;
    expect(await run()).toEqual({ any: false, people: [] });
    const me = (await h.run("people.save.v1", { contact: draft("Vera Lund") })).contact;
    await h.run("people.me.set.v1", { me: { id: me.id } });
    expect(await run()).toEqual({ any: false, people: [] });
    const a = (await h.run("people.save.v1", { contact: draft("Asha Rao", { role: "Designer", company: "Kite", about: "Private words" }) })).contact;
    const b = (await h.run("people.save.v1", { contact: draft("Ben Okoye", { emails: [{ value: "ben@example.com" }] }) })).contact;
    expect(await run()).toEqual({ any: true, people: [{ id: a.id, name: "Asha Rao", under: "Designer, Kite" }, { id: b.id, name: "Ben Okoye", under: "ben@example.com" }] });
    expect((await run("okoye")).people.map((p) => p.name)).toEqual(["Ben Okoye"]);
    expect(await run("zzz")).toEqual({ any: true, people: [] });
  });
});
