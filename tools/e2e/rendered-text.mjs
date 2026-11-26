// The text a person sees for an element, as Playwright's `innerText` reports it: it follows layout
// (line breaks between blocks, `text-transform`, hidden nodes left out), which `textContent` does not.
// The e2e scripts assert on what is on screen, so they all read it through here, in one place.
export const renderedText = (locator, options) =>
  // biome-ignore lint/performance/useDomNodeTextContent: the assertions are about rendered text, and textContent also returns hidden nodes, <script>/<style> bodies and no layout whitespace
  locator.innerText(options);
