// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_SIGNS_SCRIPT, addressLeftOut, allowNearForTests, readSigns, responseLeftOut, signsLeftOut, type PageSigns } from "./pageWordsKeep";

const none = { never: [], signedIn: [] };
const left = (url: string, rules: Parameters<typeof addressLeftOut>[1] = none) => addressLeftOut(url, rules);

describe("by its address", () => {
  it("an ordinary page may be kept", () => {
    for (const u of ["https://news.example/2026/12/heron", "https://en.wikipedia.org/wiki/Heron", "https://docs.python.org/3/", "https://blog.example/?p=12", "http://old.example/a?s_id=3"]) expect(left(u), u).toBeNull();
  });
  it("banks, health, mail, sign-in, account and messaging pages never are", () => {
    for (const u of [
      "https://mail.google.com/mail/u/0/", "https://accounts.google.com/x", "https://login.shop.example/", "https://shop.example/account/orders", "https://www.chase.com/", "https://netbank.example.dk/",
      "https://mychart.clinic.example/", "https://web.whatsapp.com/", "https://acme.slack.com/archives/C1", "https://docs.google.com/document/d/1", "https://site.example/inbox", "https://claude.ai/chat/1",
      "file:///home/x.html", "mini://history", "nonsense",
    ]) expect(left(u), u).toBe("private-kind");
  });
  it("nothing on this computer or the person's own network", () => {
    for (const u of ["http://localhost:3000/", "http://127.0.0.1/", "http://192.168.1.1/admin-guide", "http://10.0.0.4/", "http://[::1]/", "http://[fd00::1]/", "http://nas/", "http://printer.local/", "http://wiki.corp/", "http://git.home.arpa/", "http://8.8.8.8/"]) expect(left(u), u).toBe("near");
    allowNearForTests(true);
    expect(left("http://127.0.0.1:81/a")).toBeNull();
    allowNearForTests(false);
  });
  it("neither search results nor an address with a key in it", () => {
    for (const u of ["https://www.google.com/search?q=heron", "https://duckduckgo.com/?q=heron", "https://shop.example/search?query=boots", "https://www.bing.com/search?q=a"]) expect(left(u), u).toBe("results");
    expect(left("https://files.example/read?token=abc123")).toBe("secret");
  });
  it("a site the person excluded or signed in to, with what is under it", () => {
    const rules = { never: ["paper.example"], signedIn: [{ host: "club.example", at: 1 }] };
    expect(left("https://m.paper.example/x", rules)).toBe("mine");
    expect(left("https://notpaper.example/x", rules)).toBeNull();
    expect(left("https://club.example/story", rules)).toBe("signed-in");
  });
});

const ask = (): PageSigns => { const s = readSigns(new Function(`return ${PAGE_SIGNS_SCRIPT}`)()); if (!s) throw new Error("no answer"); return s; };
const verdict = () => signsLeftOut("https://news.example/a", ask());
let seen = true;
beforeEach(() => { seen = true; vi.spyOn(Element.prototype, "getClientRects").mockImplementation(() => (seen ? [{}] : []) as unknown as DOMRectList); });
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ""; document.head.innerHTML = ""; document.title = ""; });
const article = () => { document.head.innerHTML = '<meta property="og:type" content="article">'; };

describe("by what the page shows", () => {
  it("an article, a shop or a page with a comment box may be kept", () => {
    document.body.innerHTML = '<article><p>Herons.</p></article><a href="/login">Sign in</a><textarea></textarea><input name="q"><input name="postcode">';
    expect(verdict()).toBeNull();
  });
  it("a page with a password, a code or a card box never is, an article or not, and never says what is typed", () => {
    for (const box of ['<input type="password" value="hunter2">', '<input autocomplete="one-time-code" value="123456">', '<input name="otp">', '<input id="card-cvv">', '<input autocomplete="shipping cc-number">']) {
      article(); document.body.innerHTML = box;
      expect(verdict(), box).toBe("box");
      expect(JSON.stringify(ask())).not.toMatch(/hunter2|123456/);
    }
    const host = document.createElement("div");
    host.attachShadow({ mode: "open" }).innerHTML = '<input type="password">';
    document.body.replaceChildren(host);
    expect(verdict()).toBe("box");
  });
  it("one that may be about the person is kept only when it says it is an article", () => {
    const signs: [string, () => void][] = [
      ["a way to sign out", () => { document.body.innerHTML = '<a href="/bye">Log out</a>'; }],
      ["a way to sign out, in German", () => { document.body.innerHTML = "<button>Abmelden</button>"; }],
      ["a link that signs out", () => { document.body.innerHTML = '<a href="/user/logout?x=1"><img></a>'; }],
      ["a box to write in", () => { document.body.innerHTML = '<div contenteditable="true"></div>'; }],
      ["unread mail", () => { document.title = "Posteingang (3) - ana@example.org"; }],
      ["a sign-in that is out of sight", () => { seen = false; document.body.innerHTML = '<input type="password">'; }],
    ];
    for (const [what, set] of signs) {
      document.head.innerHTML = ""; document.body.innerHTML = ""; document.title = ""; seen = true;
      set();
      expect(verdict(), what).toBe("personal");
      const m = document.createElement("script"); m.type = "application/ld+json"; m.textContent = '{"@context":"https://schema.org","@type":["Thing","NewsArticle"]}';
      document.head.append(m);
      expect(verdict(), what).toBeNull();
    }
    document.head.innerHTML = ""; document.body.innerHTML = ""; document.title = "";
    expect(signsLeftOut("https://app.tool.example/a", ask())).toBe("personal");
  });
  it("a site that asks for no copies gets its way", () => {
    document.head.innerHTML = '<meta name="robots" content="index, noarchive">';
    expect(verdict()).toBe("no-copy");
    expect(responseLeftOut({ noStore: true, private: null })).toBe("no-copy");
    expect(responseLeftOut({ noStore: null, private: true })).toBe("no-copy");
    expect(responseLeftOut({ noStore: false, private: false })).toBeNull();
    expect(responseLeftOut(null)).toBeNull();
  });
  it("says when it was scrolled, survives a page that breaks things, and takes only its own kind of answer", () => {
    expect(ask().scrolled).toBe(false);
    Object.defineProperty(window, "scrollY", { value: 900, configurable: true });
    expect(ask().scrolled).toBe(true);
    Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
    vi.spyOn(document, "querySelectorAll").mockImplementation(() => { throw new Error("mine"); });
    expect(new Function(`return ${PAGE_SIGNS_SCRIPT}`)()).toBeNull();
    for (const raw of [null, "x", {}, { url: "https://a.example", box: "no" }]) expect(readSigns(raw)).toBeNull();
  });
});
