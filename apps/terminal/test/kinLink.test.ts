// Kin: a link followed in a session names that session's sidebar row, only while the row is listed (src/sessions.ts linkData).
import { describe, expect, it } from "vitest";
import { linkData, orderSessions, sidebarEntries } from "../src/sessions";

const list = orderSessions([
  { id: "p1", cwd: "/home/v/mini", shell: "/bin/zsh", status: "running", startedAt: 10 },
  { id: "p2", cwd: "/tmp", shell: "/bin/bash", status: "exited", exitCode: 0 },
]);

describe("open.url from a session", () => {
  it("names the live session it was followed in, by the id its row has", () => {
    expect(linkData("https://a.example/", "p1", list)).toEqual({ url: "https://a.example/", kinFrom: "p1" });
    expect(sidebarEntries(list, "p1").map((e) => e.id)).toContain("p1");
  });
  it("names nothing for an ended session (it has no row), an unknown one or none", () => {
    expect(sidebarEntries(list, null).map((e) => e.id)).not.toContain("p2");
    expect(linkData("https://a.example/", "p2", list)).toEqual({ url: "https://a.example/" });
    expect(linkData("https://a.example/", "zz", list)).toEqual({ url: "https://a.example/" });
    expect(linkData("https://a.example/", null, list)).toEqual({ url: "https://a.example/" });
  });
});
