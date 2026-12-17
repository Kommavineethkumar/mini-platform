import { beforeEach, describe, expect, it } from "vitest";
import { effect } from "@preact/signals";
import { forgetPageSharing, handleSharing, sharing } from "./pageSharing";

beforeEach(() => { for (const id of ["w1", "w2", "w3"]) forgetPageSharing(id); });

describe("the sharing signal", () => {
  it("holds a tab from the sharing event until the page stops", () => {
    handleSharing("w1", "a", { sharing: true });
    expect([...sharing.value]).toEqual(["a"]);
    handleSharing("w1", "a", { sharing: false });
    expect(sharing.value.size).toBe(0);
  });

  it("redraws readers only when a tab starts or stops, not on a repeat", () => {
    let runs = 0;
    const stop = effect(() => { void sharing.value; runs++; });
    handleSharing("w1", "a", { sharing: true });
    handleSharing("w1", "a", { sharing: true });
    handleSharing("w2", "a", { sharing: true });
    expect(runs).toBe(2);
    handleSharing("w1", "a", { sharing: false });
    expect(runs).toBe(2); // the other view of the tab still shares
    handleSharing("w2", "a", { sharing: false });
    expect(runs).toBe(3);
    stop();
  });

  it("forgets what a page view reported when it goes away, and only that view's", () => {
    handleSharing("w1", "a", { sharing: true });
    handleSharing("w2", "b", { sharing: true });
    forgetPageSharing("w1");
    expect([...sharing.value]).toEqual(["b"]);
    forgetPageSharing("w1");
    expect([...sharing.value]).toEqual(["b"]);
  });

  it("ignores an event without the flag", () => {
    handleSharing("w1", "a", { sharing: true });
    handleSharing("w1", "a", {});
    expect(sharing.value.has("a")).toBe(true);
    handleSharing("w3", "c", {});
    expect(sharing.value.has("c")).toBe(false);
  });
});
