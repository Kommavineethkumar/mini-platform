// @vitest-environment happy-dom
// "Watch this page…": the question shows the address that will be kept, and says so when that address still carries
// something after the "?" or when a sign-in key was left out of it.
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { WATCH_QUERY_NOTE, WATCH_STRIPPED_NOTE } from "../core/watchPage";
import { WatchPageDialog } from "./WatchPageDialog";

const show = (url: string) => {
  const root = document.createElement("div");
  document.body.append(root);
  render(<WatchPageDialog tab={{ url, private: false, agent: false }} onClose={() => {}} start={async () => ({ kind: "started" })} />, root);
  return () => [...document.querySelectorAll('[data-testid="watch-note"]')].map((n) => n.textContent);
};

afterEach(() => { document.body.innerHTML = ""; });

describe("the Watch this page question", () => {
  it("adds nothing for a plain address", () => {
    expect(show("https://shop.example/prices")()).toEqual([]);
  });
  it("warns when the address still carries a query", () => {
    expect(show("https://shop.example/search?q=shoes")()).toEqual([WATCH_QUERY_NOTE]);
  });
  it("says when a sign-in key was left out, and never shows the key", () => {
    const notes = show("https://shop.example/reset?token=abc123&lang=en");
    expect(notes()).toEqual([WATCH_STRIPPED_NOTE, WATCH_QUERY_NOTE]);
    expect(document.body.textContent).not.toContain("abc123");
  });
});
