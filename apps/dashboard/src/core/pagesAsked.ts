// The dashboard an action names (`dashboard`, optional everywhere): by its name or its id. Pure: worker.ts and widgetsForAgent.ts read.
import { namesOf, pageNamed, type Page } from "./pages";

/** Never a guess: a name that fits none is refused, with the names there are. */
export function askedPage(pages: readonly Page[], asked: unknown): Page {
  const page = typeof asked === "string" && asked.trim() ? pageNamed(pages, asked) : undefined;
  if (page) return page;
  const there = pages.length > 1 ? `There are ${namesOf(pages)}.` : "There is only one here, so leave it out.";
  throw Object.assign(new Error(typeof asked === "string" ? `Wrong "dashboard": there is none called “${asked.slice(0, 40)}”. ${there}` : `"dashboard" is the name of one of the dashboards. ${there}`), { code: "invalid_input" });
}
