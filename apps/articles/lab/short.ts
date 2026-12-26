// The short version in the preview: lines as a model would write them for the sample's posts, and two sites that report the same thing.
import type { Post, Site } from "../src/core/types";
import type { Sample } from "./data";

/** By post id. A post that is not here gets none, as when an answer was thrown away. */
export const LINES: Record<string, string> = {
  limpet: "Four limpets marked with nail varnish all left their rock at high water and were back on the same spot by morning.",
  chair: "A wobbly chair usually has one loose joint: find the leg that clicks, scrape off the old glue and refit it dry first.",
  zip: "Rubbing a soft pencil along both sides fixes more stiff zips than a new slider does.",
  second: "The second build took 4 seconds instead of 19 because the system had kept the files in memory and the tool its results.",
  names: "A good function name saves you from reading the function, and a bad one misleads you quickly.",
  "ledger-0": "The old lighthouse stays lit after a council vote, since its lamp costs less to run than a street light.",
  "ledger-1": "From Monday the last ferry leaves at 22:40, and the 06:15 waits for the train.",
  "ledger-2": "The bakery on Rope Street is open again after the flood, with its oven intact.",
  beam: "Eleven councillors voted to keep the lighthouse lamp on, two voted against.",
};

/** Two more sites, each with a post about something another one reports too. */
export function withStories(data: Sample, now = Date.now()): Sample {
  const site = (id: string, title: string, perWeek: number): Site => ({ id, title, home: `https://${id}.example/`, feed: `https://${id}.example/posts.xml`, addedAt: now - 9e9, checkedAt: now - 7e5, okAt: now - 7e5, perWeek });
  const post = (siteId: string, id: string, hours: number, title: string, summary: string): Post => ({ id, siteId, title, summary, url: `https://${siteId}.example/${id}`, at: now - hours * 36e5, seenAt: now - hours * 36e5, words: 320 });
  data.sites.push(site("coastwatch", "Coast Watch", 1.6), site("eveningtide", "The Evening Tide", 18));
  data.posts.push(
    post("coastwatch", "beam", 2, "Old lighthouse to stay lit after council vote", "Eleven councillors voted to keep the lamp on. It costs less to run than a street light, the meeting was told."),
    post("eveningtide", "lamp", 3, "Council votes to keep lighthouse lit", "The old lamp costs less than a street light to run, an engineer told the council meeting on Tuesday."),
    post("eveningtide", "tram", 6, "Tram line four stops early this week", "Work on the rails near the market means that the last tram leaves an hour before its usual time until Friday."),
  );
  return data;
}
