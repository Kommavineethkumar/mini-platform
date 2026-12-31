import { describe, expect, it } from "vitest";
import { matchParts, matchTitles } from "../src/insert/rules";
import { foldsOf, holding } from "../src/parts/folds";
import { filterTags } from "../src/tags/model";
import { filterTodos, todosIn } from "../src/todos/model";

describe("a list that is filtered finds words however their accents are typed, as the search of the notes does", () => {
  it("to-dos, by their words or the title of their note", () => {
    const all = todosIn([{ id: "n_a", text: "Café\n- [ ] Buy beans" }, { id: "n_b", text: "Trip\n- [ ] Call José about São Paulo" }], "2026-12-31");
    const words = (q: string) => filterTodos(all, q).map((t) => t.shown);
    expect(words("cafe")).toEqual(["Buy beans"]);
    expect(words("jose sao")).toEqual(["Call José about São Paulo"]);
    expect(words("José")).toEqual(["Call José about São Paulo"]);
    expect(words("“about sao”")).toEqual(["Call José about São Paulo"]);
    expect(words("")).toHaveLength(2);
  });
  it("the notes and parts offered for a link", () => {
    expect(matchTitles("ecole", ["Rentrée", "L’École", "École du soir"])).toEqual(["École du soir", "L’École"]);
    expect(matchParts("resume", [{ heading: "Résumé" }, { heading: "Plan" }])).toEqual([{ heading: "Résumé" }]);
  });
  it("tags", () => {
    const rows = [{ tag: "voyage/été" }, { tag: "été" }, { tag: "home" }] as unknown as Parameters<typeof filterTags>[0];
    expect(filterTags(rows, "ete").map((r) => r.tag)).toEqual(["été", "voyage/été"]);
  });
  it("and a closed part that holds the word opens", () => {
    const text = "Trip\n\n## Food\n\nA café by the sea\n\n## Sleep\n\nHotel", folds = foldsOf(text), closed = new Set(folds.map((f) => f.key));
    expect(holding(text, folds, closed, ["cafe"]).map((f) => f.title)).toEqual(["Food"]);
  });
});
