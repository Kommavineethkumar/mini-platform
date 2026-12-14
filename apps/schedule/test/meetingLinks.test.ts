// Meeting links: the web addresses in an event's notes, and a name for the tab group they would open in. Only https, no
// user names or passwords, nothing on the person's own machine or a private network, each once, at most eight. Pure.
import { describe, expect, it } from "vitest";
import { MEETING_GROUP_FALLBACK, MEETING_GROUP_MAX, MEETING_LINKS_MAX, meetingLinks } from "../src/meetingLinks";
import type { ScheduleEvent } from "../src/model";

const ev = (title: string, notes?: string, link?: string): Pick<ScheduleEvent, "title" | "notes" | "link"> => ({ title, notes, link });
const urlsOf = (notes: string, link?: string) => meetingLinks(ev("Sync", notes, link)).urls;

describe("the links in a meeting's notes", () => {
  it("are https, in the order written, with query and fragment kept", () => {
    expect(urlsOf("Agenda https://docs.example/a/b?tab=2#top then ticket https://jira.example/browse/ABC-1")).toEqual([
      "https://docs.example/a/b?tab=2#top", "https://jira.example/browse/ABC-1",
    ]);
  });

  it("keep the whole query", () => {
    expect(urlsOf("https://docs.example/d?id=9&x=1")).toEqual(["https://docs.example/d?id=9&x=1"]);
  });

  it("leave out http", () => {
    expect(urlsOf("http://a.example/x")).toEqual([]);
  });

  it("leave out javascript:, data: and mailto:", () => {
    expect(urlsOf("javascript:alert(1) mailto:x@y.z data:text/html,hi")).toEqual([]);
  });

  it("do not read a link out of an http link's query", () => {
    expect(urlsOf("http://a.example/x?next=https://b.example")).toEqual([]);
  });

  it("leave out a user name or password, and keep a good link next to them", () => {
    expect(urlsOf("https://user:pw@a.example/x https://user@a.example/x https://good.example/ok")).toEqual(["https://good.example/ok"]);
  });

  it("leave out addresses that do not parse or have no host", () => {
    expect(urlsOf("https:// and https://[bad")).toEqual([]);
  });

  it("lose the closing marks of a sentence or a bracket, and keep balanced brackets", () => {
    expect(urlsOf("(https://docs.example/a/b).")).toEqual(["https://docs.example/a/b"]);
    expect(urlsOf("https://a.example/x,")).toEqual(["https://a.example/x"]);
    expect(urlsOf("https://a.example/x!")).toEqual(["https://a.example/x"]);
    expect(urlsOf("https://en.example/wiki/A_(b)")).toEqual(["https://en.example/wiki/A_(b)"]);
  });

  it("keep square brackets in the query, as filters use them", () => {
    expect(urlsOf("https://a.example/search?filter[status]=open&x=1")).toEqual(["https://a.example/search?filter[status]=open&x=1"]);
    expect(urlsOf("https://a.example/?ids[]=1&ids[]=2.")).toEqual(["https://a.example/?ids[]=1&ids[]=2"]);
    expect(urlsOf("https://a.example/p#a[0]")).toEqual(["https://a.example/p#a[0]"]);
  });

  it("lose a square bracket that only closes a bracket around the link", () => {
    expect(urlsOf("[https://a.example/x]")).toEqual(["https://a.example/x"]);
    expect(urlsOf("[https://a.example/?x=1]")).toEqual(["https://a.example/?x=1"]);
    expect(urlsOf("[https://a.example/?x=1](https://a.example/?x=1)")).toEqual(["https://a.example/?x=1"]);
    expect(urlsOf("[docs](https://a.example/x)")).toEqual(["https://a.example/x"]);
  });

  it("are left out, not cut short, when a bracket, quote or backtick ends the match in the middle of an address", () => {
    expect(urlsOf("https://a.example/x[1]")).toEqual([]);
    expect(urlsOf("https://a.example/?q='x y'")).toEqual([]);
    expect(urlsOf("https://a.example/?q='x'")).toEqual([]);
    expect(urlsOf('https://a.example/?q="x"')).toEqual([]);
    expect(urlsOf("https://a.example/?q=`x`")).toEqual([]);
    expect(urlsOf("https://a.example/?ids[]=1 https://good.example/ok")).toEqual(["https://a.example/?ids[]=1", "https://good.example/ok"]);
  });

  it("keep a link that is wrapped in quotes or backticks", () => {
    expect(urlsOf('see "https://a.example/x" now')).toEqual(["https://a.example/x"]);
    expect(urlsOf("see 'https://a.example/x'.")).toEqual(["https://a.example/x"]);
    expect(urlsOf("run `https://a.example/x`")).toEqual(["https://a.example/x"]);
    expect(urlsOf("<https://a.example/x>")).toEqual(["https://a.example/x"]);
  });

  it("lose * _ ~ only when the link was wrapped in that mark", () => {
    expect(urlsOf("**https://a.example/x**")).toEqual(["https://a.example/x"]);
    expect(urlsOf("_https://a.example/x_")).toEqual(["https://a.example/x"]);
    expect(urlsOf("~~https://a.example/x~~")).toEqual(["https://a.example/x"]);
    expect(urlsOf("https://en.example/wiki/Foo_")).toEqual(["https://en.example/wiki/Foo_"]);
    expect(urlsOf("https://a.example/~")).toEqual(["https://a.example/~"]);
    expect(urlsOf("https://a.example/a*")).toEqual(["https://a.example/a*"]);
  });

  it("lose a sentence mark at the end, even one that was part of the query (the chosen behaviour)", () => {
    expect(urlsOf("https://a.example/?q=x?")).toEqual(["https://a.example/?q=x"]);
    expect(urlsOf("https://a.example/?q=x;")).toEqual(["https://a.example/?q=x"]);
    expect(urlsOf("Is it https://a.example/x?")).toEqual(["https://a.example/x"]);
  });

  it("write the host without a trailing dot, so it is one address", () => {
    expect(urlsOf("https://a.example/x https://a.example./x https://a.example../x")).toEqual(["https://a.example/x"]);
    expect(meetingLinks(ev("Sync", "https://docs.example./x")).hosts).toEqual(["docs.example"]);
  });
});

describe("addresses on the person's own machine or a private network", () => {
  it("are left out", () => {
    // `https://[::1]/x` is blocked by the link pattern itself (a host never holds brackets), not by a check on the host.
    const private_ = [
      "https://localhost/x", "https://localhost./x", "https://app.localhost/x", "https://printer.local/x", "https://wiki.internal/x",
      "https://nas.lan/x", "https://intranet/x", "https://127.0.0.1/x", "https://192.168.0.1/x", "https://10.0.0.5/x",
      "https://0x7f.1/x", "https://2130706433/x", "https://[::1]/x", "https://router.home.arpa/x", "https://git.corp/x",
    ];
    for (const u of private_) expect(urlsOf(u), u).toEqual([]);
  });

  it("are left out when written with an explicit port, but the default port is fine", () => {
    expect(urlsOf("https://docs.example:8443/x")).toEqual([]);
    expect(urlsOf("https://docs.example:443/x")).toEqual(["https://docs.example/x"]);
  });

  it("leave a good public link next to them, and do not use up the cap", () => {
    expect(urlsOf("https://localhost/x https://docs.example/a https://10.0.0.5/ https://wiki.internal/")).toEqual(["https://docs.example/a"]);
    const many = Array.from({ length: 5 }, (_, i) => `https://192.168.0.${i + 1}/`).join(" ");
    const good = Array.from({ length: MEETING_LINKS_MAX }, (_, i) => `https://d${i}.example/`);
    expect(urlsOf(`${many} ${good.join(" ")}`)).toEqual(good);
  });
});

describe("repeats and the cap", () => {
  it("show each address once, even when only the case of the host differs", () => {
    expect(urlsOf("https://docs.example/a https://docs.example/a https://Docs.Example/a")).toEqual(["https://docs.example/a"]);
  });

  it("keep addresses that differ in query or fragment", () => {
    expect(urlsOf("https://d.example/a?x=1 https://d.example/a?x=2 https://d.example/a#one")).toEqual([
      "https://d.example/a?x=1", "https://d.example/a?x=2", "https://d.example/a#one",
    ]);
  });

  it("stop at eight, in the order written", () => {
    const all = Array.from({ length: 10 }, (_, i) => `https://d${i}.example/`);
    expect(urlsOf(all.join(" "))).toEqual(all.slice(0, MEETING_LINKS_MAX));
    expect(MEETING_LINKS_MAX).toBe(8);
  });

  it("do not count links that were left out", () => {
    const bad = "http://a.example/1 http://a.example/2 http://a.example/3";
    const good = Array.from({ length: 8 }, (_, i) => `https://g${i}.example/`);
    expect(urlsOf(`${bad} ${good.join(" ")}`)).toEqual(good);
  });
});

describe("the join link", () => {
  it("is not listed, nor the same address in the notes, but another notes link is", () => {
    const link = "https://meet.example/room?pw=1";
    expect(meetingLinks(ev("Sync", `Join ${link} and read https://docs.example/a`, link)).urls).toEqual(["https://docs.example/a"]);
    expect(meetingLinks(ev("Sync", "Nothing here", link)).urls).toEqual([]);
  });
});

describe("the hosts", () => {
  it("are lower case, without www., each once, in order of first use", () => {
    expect(meetingLinks(ev("Sync", "https://www.Docs.example/a https://docs.example/b https://jira.example/c https://docs.example/d")).hosts).toEqual([
      "docs.example", "jira.example",
    ]);
  });

  it("are empty when there are no links", () => {
    expect(meetingLinks(ev("Sync", "no links")).hosts).toEqual([]);
  });
});

describe("the group name", () => {
  const nameOf = (title: string) => meetingLinks(ev(title, "")).groupName;

  it("is the title as written when it is short enough", () => {
    expect(nameOf("Design review")).toBe("Design review");
    expect(nameOf("x".repeat(MEETING_GROUP_MAX))).toBe("x".repeat(40));
  });

  it("is cut to 40 characters with no trailing space", () => {
    const name = nameOf(`${"word ".repeat(30)}end`);
    expect(name.length).toBeLessThanOrEqual(MEETING_GROUP_MAX);
    expect(name).toBe(name.trim());
    expect(nameOf(`${"a".repeat(39)} ${"b".repeat(80)}`)).toBe("a".repeat(39));
  });

  it("turns line breaks and runs of spaces into single spaces", () => {
    expect(nameOf("  Weekly\n\n sync \t notes ")).toBe("Weekly sync notes");
  });

  it("falls back to Meeting for an empty or blank title", () => {
    expect(MEETING_GROUP_FALLBACK).toBe("Meeting");
    expect(nameOf("")).toBe("Meeting");
    expect(nameOf("  \n\t ")).toBe("Meeting");
  });

  it("does not end in half of an emoji", () => {
    const name = nameOf(`${"a".repeat(39)}😀b`);
    expect(name).toBe("a".repeat(39));
    expect(nameOf(`${"a".repeat(38)}😀b`)).toBe(`${"a".repeat(38)}😀`);
  });
});

describe("empty notes", () => {
  it("give no links but still a group name", () => {
    for (const notes of [undefined, "", "just some words"]) {
      expect(meetingLinks(ev("Standup", notes))).toEqual({ urls: [], hosts: [], groupName: "Standup" });
    }
  });
});

describe("the rule", () => {
  it("leaves its input alone", () => {
    const frozen = Object.freeze(ev("Sync", "https://docs.example/a"));
    expect(meetingLinks(frozen).urls).toEqual(["https://docs.example/a"]);
    expect(frozen.notes).toBe("https://docs.example/a");
  });

  it("does not throw on a join link that is not an address or not text, and hides nothing by it", () => {
    expect(meetingLinks(ev("t", "https://a.example/x", "not a url")).urls).toEqual(["https://a.example/x"]);
    expect(meetingLinks(ev("t", "https://a.example/x", "https://")).urls).toEqual(["https://a.example/x"]);
    expect(meetingLinks({ title: "t", notes: "https://a.example/x", link: 5 as unknown as string }).urls).toEqual(["https://a.example/x"]);
  });

  it("does not throw on a title or notes that are not text", () => {
    const bad = { title: 7, notes: { a: 1 }, link: undefined } as unknown as Pick<ScheduleEvent, "title" | "notes" | "link">;
    expect(meetingLinks(bad)).toEqual({ urls: [], hosts: [], groupName: MEETING_GROUP_FALLBACK });
    expect(meetingLinks({ title: undefined, notes: null, link: null } as unknown as Pick<ScheduleEvent, "title" | "notes" | "link">).urls).toEqual([]);
  });

  it("returns on a note made of repeated https:// and on a link followed by very many closing brackets", () => {
    expect(meetingLinks(ev("Sync", "https://".repeat(250))).urls).toEqual([]);
    // Closing marks are trimmed in one pass: a slow trim would run past the test timeout here.
    expect(urlsOf(`https://a.example/x${")".repeat(200_000)}`)).toEqual(["https://a.example/x"]);
    expect(urlsOf(`https://a.example/x${"]".repeat(200_000)}`)).toEqual(["https://a.example/x"]);
    expect(urlsOf(`(https://a.example/x${".)".repeat(100_000)}`)).toEqual(["https://a.example/x"]);
  });
});
