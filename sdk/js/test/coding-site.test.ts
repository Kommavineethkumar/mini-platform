import { expect, it, vi } from "vitest";
import { fitCodingSite, localOrigin, parseCodingSite } from "../src/codingSite";
import { onEditorSave } from "../src/editorSaved";

it("tells of a page on this computer, and of no other and none with a key in it", () => {
  const read = (url: unknown) => parseCodingSite(fitCodingSite({ url: url as string }));
  expect(read("http://localhost:5173/")).toEqual({ url: "http://localhost:5173/", label: "localhost:5173" });
  expect(read("http://127.0.0.1:8000/docs")).toEqual({ url: "http://127.0.0.1:8000/docs", label: "127.0.0.1:8000" });
  for (const bad of ["https://example.com/", "http://localhost.example.com:80/", "http://192.168.0.4:3000/", "http://me:pw@localhost:1/", "http://localhost:8888/?token=abc", "http://localhost:1/#k", "file:///etc/hosts", "javascript:1", "", 4, null, `http://localhost:1/${"a".repeat(400)}`]) expect(read(bad)).toBeNull();
  for (const bad of [null, 1, {}, { v: 2, site: { url: "http://localhost:1/" } }, { v: 1 }]) expect(parseCodingSite(bad)).toBeNull();
});

it("knows the origins this computer serves", () => {
  expect(localOrigin("http://app.localhost:3000/a?b=1#c")).toBe("http://app.localhost:3000");
  expect(localOrigin("http://[::1]:3000/a")).toBe("http://[::1]:3000");
  for (const other of ["https://localhost.evil.example/", "https://127.evil.example/", "mini://history", "", undefined]) expect(localOrigin(other)).toBeNull();
});

it("hears a save, and not where the count stood when it began to listen", () => {
  const on: Record<string, (v: never) => void> = {}, close = vi.fn(), saved = vi.fn();
  const links = { consume: () => ({ on: (e: string, fn: (v: never) => void) => { on[e] = fn; return () => { delete on[e]; }; }, close }) };
  const stop = onEditorSave(links as never, saved), state = (count: unknown, at = Date.now() + 1) => on.state?.({ count, at } as never);
  state(3); state(3); state("4");
  expect(saved).not.toHaveBeenCalled();
  state(4);
  expect(saved).toHaveBeenCalledTimes(1);
  on.status?.({ state: "down" } as never);
  state(9); // another Editor: its count, no save
  expect(saved).toHaveBeenCalledTimes(1);
  stop();
  expect(close).toHaveBeenCalled();
  expect(on).toEqual({});
});
