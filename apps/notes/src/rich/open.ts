/** What is looked for stands in a closed part of the page: open the ones around it, so it can be shown. */
export function openAround(at: Node | null): void {
  for (let el = at?.parentElement?.closest<HTMLElement>(".rich-body[hidden]"); el; el = el.parentElement?.closest<HTMLElement>(".rich-body[hidden]")) {
    el.removeAttribute("hidden");
    // The part itself hears of it and stays open (RichViews.tsx).
    el.dispatchEvent(new Event("rich-open"));
  }
}
