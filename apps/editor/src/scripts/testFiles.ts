// Whether a file may hold tests, by its name alone: the reader of tests (testRuns.ts) loads with the first such file.
const JS = /\.[mc]?[jt]sx?$/;
/** "cart.test.ts", "cart.spec.js": what every runner takes for tests. */
export const PLAINLY_JS = /\.(?:test|spec)\.[mc]?[jt]sx?$/;
export const mayHoldTests = (path: string): boolean =>
  PLAINLY_JS.test(path) || (JS.test(path) && !path.endsWith(".d.ts") && /(?:^|\/)(?:tests?|specs?|__tests__|e2e)\//.test(path)) || /(?:^|\/)(?:test_[^/]*|[^/]*_test)\.py$/.test(path) || /_test\.go$/.test(path) || path.endsWith(".rs");
/** Whether a file's own name or folder says it is for tests, in every language here. Rust's tests beside the code are not told by a name. */
export const isTestFile = (path: string): boolean =>
  (mayHoldTests(path) && !path.endsWith(".rs")) || /(?:^|\/)tests\/[^/]+(?:\/main)?\.rs$/.test(path) || /(?:_spec|_test)\.rb$|(?:^|\/)test_[^/]*\.rb$/.test(path) || /(?:^|\/)(?:Test[A-Z]\w*|\w+(?:Tests?|IT))\.(?:java|kt)$/.test(path);
/** The kinds of file that have tests, or are some. */
export const isCode = (path: string): boolean => /\.(?:[mc]?[jt]sx?|vue|svelte|py|go|rs|java|kt|rb)$/.test(path) && !/\.d\.[mc]?ts$/.test(path);
