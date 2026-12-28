// Who a new task is for, read from its words without One line as a task (lineRead.ts).
import { expect, it } from "vitest";
import { readWho, whoCouldBe } from "../src/lineRead";

const P = (id: string, name: string) => ({ id, name, email: "", role: "member" });
const people = [P("me", "Ben Ode"), P("tom", "Tom Reed"), P("mina", "Mina"), P("ana1", "Ana Ruiz"), P("ana2", "Ana Holt"), P("jose", "José Álvarez")], c = { people, meId: "me" };
const read = (text: string) => { const r = readWho(text, c); return r && [r.title, r.id, r.words]; };

it("reads a name at the end of the line", () => {
  expect(read("Borrow ten tables @Tom")).toEqual(["Borrow ten tables", "tom", "@Tom"]);
  expect(read("Borrow ten tables, @tom reed ")).toEqual(["Borrow ten tables", "tom", "@tom reed"]);
  expect(read("Print the posters @me")).toEqual(["Print the posters", "me", "@me"]);
  expect(read("Bake @jose")).toEqual(["Bake", "jose", "@jose"]);
});
it("reads a name before the whole line, the longest first", () => {
  expect(read("@Tom borrow ten tables")).toEqual(["Borrow ten tables", "tom", "@Tom"]);
  expect(read("@Tom Reed: borrow ten tables")).toEqual(["Borrow ten tables", "tom", "@Tom Reed"]);
  expect(read("@Ana Holt posters")).toEqual(["Posters", "ana2", "@Ana Holt"]);
});
it("leaves in the title what the sentence is about, two of one name, a stranger, an address and a name alone", () => {
  for (const line of ["Talk to @Tom", "Ask @Tom about the tables", "Print the posters @Ana", "@Ana posters", "Print @Zoe", "@Tommy bakes", "Mail tom@mina", "@Tom", "Tom borrows tables"]) expect(readWho(line, c), line).toBeNull();
});
it("offers who a begun name could be, until it is one person", () => {
  const could = (text: string) => whoCouldBe(text, people)?.people.map((p) => p.id);
  expect(could("Print the posters @")).toHaveLength(5);
  expect(could("Print the posters @an")).toEqual(["ana1", "ana2"]);
  expect(could("Print the posters @ana")).toEqual(["ana1", "ana2"]);
  expect(could("Print the posters @ree")).toEqual(["tom"]);
  expect(could("Print the posters @alv")).toEqual(["jose"]);
  for (const line of ["Print the posters @Tom", "Print the posters @Ana Holt", "Print the posters @zo", "Mail tom@", "Print the posters", "@Tom borrow tables"]) expect(could(line), line).toBeUndefined();
});
