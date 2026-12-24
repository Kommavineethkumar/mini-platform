// A small shop whose page breaks on purpose, in one way for each reason a watched page cannot be checked (README.md beside this file).
// src/watch/trouble.site.test.ts runs it. By hand: node apps/browser/test-pages/watch/serve.mjs
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

const page = (title, body, head = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${head}</head><body>${body}</body></html>`;
const MENU = "<nav><p>Harbour Books</p><p>New books</p><p>Used books</p><p>Opening hours</p></nav>";
const FOOT = "<footer><p>12 Quay Street</p><p>Terms</p><p>Privacy</p></footer>";
const book = (price) => page("The Lighthouse Year", `${MENU}<h1>The Lighthouse Year</h1><p>A keeper spends one whole year alone on the rock and writes down every storm.</p><p>Price: ${price}</p><p>Four copies are left in our shop by the water.</p><p>Hardback with 312 pages and eleven drawings by the keeper.</p><p>We send it the same day when you order before noon.</p>${FOOT}`);
const nothing = page("Harbour Books", `${MENU}<h1>We looked everywhere</h1><p>But that shelf is empty.</p>${FOOT}`);

/** Every way the shop can break, and the reason the watcher should give. */
export const WAYS = {
  signedOut: "sign_in", loginWindow: "sign_in",
  human: "human_check", humanBox: "human_check",
  gone: "gone", goneQuietly: "gone", goneToFront: "gone",
  moved: "moved",
  refused: "refused",
  down: "site_error", downQuietly: "site_error",
  hangUp: "offline",
  busy: "slow_down",
  slow: "slow",
  large: "too_large",
  empty: "empty",
  file: "not_a_page",
};

/** `way`: how /shop answers now ("" is well), `price`: what the book costs. Both can be changed while it runs. */
export function start(port = 0) {
  const shop = { way: "", price: "18.00", url: "", stop: async () => {} };
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://local").pathname;
    const send = (status, html, headers = {}) => { res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...headers }); res.end(html); };
    const go = (to) => send(302, "", { location: to });
    if (path === "/") return send(200, page("Harbour Books", `${MENU}<h1>Welcome</h1><p>Books by the water since 1974. Come in and look around, the kettle is always on and the cat likes visitors of every age and size.</p>${FOOT}`));
    if (path === "/login") return send(200, page("Your account", `${MENU}<h1>Welcome back</h1><form><input name="user"><input type="password" name="pass"></form>${FOOT}`));
    if (path === "/used") return send(200, page("Used books", `${MENU}<h1>Used books about the sea</h1><p>Eleven books are here today, all of them read at least once and most of them read twice by people who love boats.</p>${FOOT}`));
    if (path === "/books/the-lighthouse-year") return send(200, book(shop.price));
    if (path !== "/shop") return send(404, nothing);
    switch (shop.way) {
      case "": return send(200, book(shop.price));
      case "renamed": return go("/books/the-lighthouse-year"); // the same page at a new address: nothing is wrong
      case "signedOut": return go("/login?next=%2Fshop");
      case "loginWindow": return send(401, page("Sign-in needed", "<p>Sign-in needed</p>"), { "www-authenticate": 'Basic realm="Harbour Books"' });
      case "human": return send(403, page("One moment", "<p>Please wait</p>", "<script>window._cf_chl_opt = {};</script>"));
      case "humanBox": return send(200, page("One more step", '<p>Tick the box to go on. This helps us keep the shop open for everybody who comes here to read about ships and storms.</p><div class="h-captcha"></div><script src="https://js.hcaptcha.com/1/api.js" async></script>'));
      case "gone": return send(404, nothing);
      case "goneQuietly": return send(200, page("Page not found", `${MENU}<h1>We looked everywhere</h1><p>But that shelf is empty. Try the new books, the used books, or ask us at the counter between nine and five on every day but Sunday.</p>${FOOT}`));
      case "goneToFront": return go("/");
      case "moved": return go("/used");
      case "refused": return send(403, page("Harbour Books", "<p>This page is not for visitors from where you are.</p>"));
      case "down": return send(500, page("Error", "<p>Something broke here</p>"));
      case "downQuietly": return send(200, page("Down for maintenance", "<p>We are painting the shelves and moving the cat to a warmer window, so the shop is closed for a few hours. Please come back around noon and bring a biscuit.</p>"));
      case "busy": return send(429, page("Slow down", "<p>Too many visits</p>"), { "retry-after": "5400" });
      case "hangUp": return res.socket?.destroy();
      case "slow": return undefined;
      case "large": {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        const some = `<p>${"All the books there are. ".repeat(4000)}</p>`;
        const more = () => { while (!res.destroyed) if (!res.write(some)) { res.once("drain", more); return; } };
        return more();
      }
      case "empty": return send(200, page("", ""));
      case "file": return send(200, "%PDF-1.7", { "content-type": "application/pdf" });
      default: return send(404, nothing);
    }
  });
  return new Promise((done) => server.listen(port, "127.0.0.1", () => {
    const at = server.address();
    shop.url = `http://127.0.0.1:${at && typeof at === "object" ? at.port : port}`;
    shop.stop = () => new Promise((end) => { server.closeAllConnections(); server.close(() => end()); });
    done(shop);
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const shop = await start(8091);
  console.log(`The shop is at ${shop.url}/shop. Type how it should break, or nothing to mend it:\n${Object.keys(WAYS).join(", ")}`);
  process.stdin.setEncoding("utf8").on("data", (typed) => { shop.way = String(typed).trim(); console.log(shop.way ? `Now: ${shop.way}` : "Mended"); });
}
