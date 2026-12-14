import { beforeEach } from "vitest";

// The portal keeps GET replies in a module-level cache. Without this, a test is served the previous test's reply
// for the same account and path. Files that run in node have no window; they clear the cache themselves.
beforeEach(() => {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("mini:portal.invalidate"));
});
