// An answer that comes again is a watch too: Watched pages lists it, and what sets up or changes a watch leaves it to Answers.
import { afterEach, expect, it, vi } from "vitest";
const opened = vi.hoisted(() => vi.fn(async (_url: string) => "t"));
vi.mock("../tabActions", async (orig) => ({ ...(await orig<typeof import("../tabActions")>()), openToolTab: opened }));
import { wants } from "../watch/core/list";
import { askWatch, watchAsk, watched, watchesOf } from "../watchPages";

const watch = { id: "w1", url: "https://baths.example/prices", title: "Baths", ask: "price of a day pass", rule: { kind: "answer", speak: "each" }, status: "on", owner: { kind: "person" } } as unknown as (typeof watched.value)[number];
afterEach(() => { watched.value = []; watchAsk.value = null; opened.mockClear(); });

it("is named by what was asked, and its page can still be watched for something else", () => {
  watched.value = [watch];
  expect(wants(watch)).toBe("Price of a day pass");
  expect(watchesOf(watch.url)).toEqual([]);
});
it("is changed on Answers, not in the form for things to wait for", () => {
  askWatch({ url: watch.url, watch });
  expect(watchAsk.value).toBeNull();
  expect(opened).toHaveBeenCalledWith("mini://answers");
});
