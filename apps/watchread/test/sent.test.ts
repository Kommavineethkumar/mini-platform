// What other apps hand over: a page or marked words become a line that the form understands.
import { expect, it } from "vitest";
import { sentText, titleOfPage } from "../src/sent";
import { understand } from "../src/understand";

const link = (url: string, title?: string) => { const text = sentText({ intent: "share.url", data: { url, title } }, 2026); return text === null ? null : understand(text, { thisYear: 2026 }); };

it("takes the title, the year and the kind out of the words of a page, and keeps the link", () => {
  expect(link("https://www.imdb.com/title/tt15239678/", "Dune: Part Two (2024) - IMDb")).toEqual({ name: "Dune: Part Two", year: 2024, notes: "https://www.imdb.com/title/tt15239678/" });
  expect(link("https://www.imdb.com/title/tt14452776/", "The Bear (TV Series 2022– ) - IMDb")).toMatchObject({ name: "The Bear", kind: "series", year: 2022 });
  expect(link("https://mubi.com/films/perfect-days", "Perfect Days (2023) | MUBI")).toMatchObject({ name: "Perfect Days", kind: "film", year: 2023 });
  expect(link("https://bookshop.org/p/1", "Piranesi by Susanna Clarke | Bookshop.org")).toMatchObject({ name: "Piranesi", kind: "book", by: "Susanna Clarke" });
  expect(link("https://store.steampowered.com/app/1145360/Hades/", "Hades on Steam")).toMatchObject({ name: "Hades", kind: "game" });
  expect(link("https://example.org/a", "A list - of things - I liked")).toMatchObject({ name: "A list - of things - I liked" });
});
it("goes by the address where that says the title, or when a page has no words", () => {
  expect(link("https://www.goodreads.com/book/show/50202953-piranesi", "Some page")).toMatchObject({ name: "Piranesi", kind: "book" });
  expect(link("https://example.org/x")).toMatchObject({ name: "https://example.org/x" });
});
it("keeps what stands in a title", () => {
  expect(titleOfPage("Watchmen", "x.org").name).toBe("Watchmen"); expect(titleOfPage("Spider-Man: Homecoming (2017) - IMDb", "imdb.com").name).toBe("Spider-Man: Homecoming"); expect(titleOfPage("Stand by Me (1986)", "imdb.com").name).toBe("Stand by Me"); expect(titleOfPage("1917 (2019) | Netflix", "netflix.com")).toEqual({ name: "1917", year: 2019 });
});
it("takes marked words as they are, a list too, and nothing that is no hand-off", () => {
  expect(sentText({ intent: "share.text", data: { text: "  Dune book\n\nHeat film " } }, 2026)).toBe("Dune book\nHeat film"); expect(sentText({ intent: "share.text", data: { text: "x".repeat(900) } }, 2026)).toHaveLength(200);
  for (const p of [null, {}, { title: "t1" }, { intent: "share.text", data: { text: " " } }, { intent: "share.url", data: { url: "javascript:alert(1)" } }, { intent: "share.url", data: { url: "nope" } }]) expect(sentText(p, 2026)).toBeNull();
});
