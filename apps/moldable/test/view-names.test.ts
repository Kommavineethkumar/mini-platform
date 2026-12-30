// Which view a script's `defineView` writes, by its name.
import { describe, expect, it } from "vitest";
import { Session } from "../src/core/session";

const view = (title: string, says: string) => `defineView({ title: ${JSON.stringify(title)}, when: (v) => Array.isArray(v), build: () => text(${JSON.stringify(says)}) })`;
const seen = async (session: Session, title: string) => { const v = session.views.viewsFor([1]).find((x) => x.title === title); return v ? (await v.build([1]) as { text: string }).text : undefined; };

describe("views by their names", () => {
  it("two names without Latin letters are two views, and running the script again changes the right one", async () => {
    const session = new Session();
    await session.run(view("Заказы", "1"));
    await session.run(view("Клиенты", "2"));
    await session.run(view("ऑर्डर", "3"));
    expect(session.listTools().map((t) => t.title)).toEqual(["Заказы", "Клиенты", "ऑर्डर"]);
    await session.run(view("Клиенты", "again"));
    expect(session.listTools()).toHaveLength(3);
    expect([await seen(session, "Заказы"), await seen(session, "Клиенты")]).toEqual(["1", "again"]);
  });

  it("C and C++ are two, and a name written with other spaces or capitals is the same view", async () => {
    const session = new Session();
    await session.run(view("C", "1"));
    await session.run(view("C++", "2"));
    await session.run(view(" c ", "3"));
    expect(session.listTools().map((t) => t.title)).toEqual([" c ", "C++"]);
  });
});
