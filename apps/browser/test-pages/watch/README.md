# A page to break under a watch

One made-up shop page that can fail in every way a watched page can. `src/watch/trouble.site.test.ts` watches it over real HTTP, breaks
it, changes its price while it is broken, mends it, and checks that Mini gave the right reason, told of no change meanwhile, and found the
new price afterwards.

```sh
node apps/browser/test-pages/watch/serve.mjs
```

Type a way it should break (`signedOut`, `human`, `gone`, …; the list is `WAYS` in `serve.mjs`) and press Return; an empty line mends it.
Mini watches only public addresses, so to try it in a running Mini, put the shop behind a public address of your own.
