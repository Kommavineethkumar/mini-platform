import { expect, it } from "vitest";
import { isMain, mainOf, requestPage, requestWord, webPlace } from "../src/commit/web";

const page = (url: string, branch = "honey/jars #2") => { const p = webPlace(url); return p && requestPage(p, branch); };

it("the page of every kind of place, from each way git writes its address", () => {
  for (const url of ["https://github.com/a/b.git", "https://user:pw@github.com/a/b", "git@github.com:a/b.git", "ssh://git@github.com/a/b.git", "ssh://git@github.com:22/a/b"]) {
    expect(page(url)).toBe("https://github.com/a/b/compare/honey/jars%20%232?expand=1");
  }
  expect(page("git@gitlab.com:group/sub/shop.git")).toBe("https://gitlab.com/group/sub/shop/-/merge_requests/new?merge_request%5Bsource_branch%5D=honey%2Fjars%20%232");
  expect(page("https://me@bitbucket.org/a/b.git", "x")).toBe("https://bitbucket.org/a/b/pull-requests/new?source=x");
  expect(page("git@ssh.dev.azure.com:v3/org/Our%20Project/repo", "x")).toBe("https://dev.azure.com/org/Our%20Project/_git/repo/pullrequestcreate?sourceRef=x");
  expect(page("https://org@dev.azure.com/org/proj/_git/repo", "x")).toBe("https://dev.azure.com/org/proj/_git/repo/pullrequestcreate?sourceRef=x");
  expect(page("https://codeberg.org/a/b.git", "x")).toBe("https://codeberg.org/a/b/compare/x");
});
it("a server of one's own is known by its name, and keeps the port only when it is the web's", () => {
  expect(page("https://gitlab.example.com:8443/a/b.git", "x")).toBe("https://gitlab.example.com:8443/a/b/-/merge_requests/new?merge_request%5Bsource_branch%5D=x");
  expect(page("ssh://git@gitea.example.com:2222/a/b.git", "x")).toBe("https://gitea.example.com/a/b/compare/x");
  expect(webPlace("git@github.example.com:a/b")?.host).toBe("github");
});
it("is not offered for a place that is not known, or an address that is none", () => {
  for (const url of ["/srv/b.git", "../b.git", "file:///srv/b", "https://example.com/a/b", "git@example.com:a/b", "https://github.com.example.com/a/b", "https://github.com/a", "https://github.com/a/b/c", "https://github.com/../b", "https://github.com/a/b?x=1", "C:\\repo\\b", "gitlab:a/b", ""]) expect(webPlace(url), url).toBeNull();
});
it("says what the place calls it, and which branch is the main one", () => {
  expect([requestWord({ host: "gitlab", base: "" }), requestWord({ host: "gitea", base: "" })]).toEqual(["Open a merge request", "Open a pull request"]);
  expect([mainOf("ref: refs/remotes/origin/develop\n", "origin"), mainOf("ref: refs/remotes/up/main", "origin"), mainOf("", "origin")]).toEqual(["develop", null, null]);
  expect([isMain("develop", "develop"), isMain("main", "develop"), isMain("main", null), isMain("spring", null)]).toEqual([true, false, true, false]);
});
