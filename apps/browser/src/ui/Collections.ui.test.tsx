// The keyboard in one collection (Collections.tsx).
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { collections, collectionsStatus, openedCollection } from "../collections";
import type { Collection } from "../core/collections";
import { CollectionsPage, type CollectionsPageProps } from "./Collections";

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, root); collections.value = []; openedCollection.value = {}; });

it("goes on at the first card that Show more brought", async () => {
  const cards = Array.from({ length: 90 }, (_, i) => ({ id: `k${i}`, kind: "page" as const, url: `https://cards.fixture.invalid/${i}`, title: `Card ${i}`, addedAt: i + 1 }));
  collections.value = [{ id: "c1", v: 1, name: "House", createdAt: 1, cards } as Collection];
  collectionsStatus.value = "ready"; openedCollection.value = { v: "c1" };
  const none = () => {};
  await act(async () => { render(h(CollectionsPage, { viewerId: "v", onOpen: none } as unknown as CollectionsPageProps), root); await new Promise((r) => setTimeout(r, 20)); });
  const open = () => [...root.querySelectorAll(".co-open")], before = open().length, more = [...root.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Show more"));
  await act(async () => { more?.focus(); more?.click(); });
  expect([before, open().length, open().indexOf(document.activeElement as Element)]).toEqual([60, 90, 60]);
});
