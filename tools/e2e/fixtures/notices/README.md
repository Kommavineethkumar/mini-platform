# Cookie notices to try

Small pages for **Say no to cookie notices** ([design note](../../../../docs/design/cookie-notices.md)). Each has a consent tool's own marks, or one hard case. The page writes what the site heard. `apps/browser/src/core/notices.page.test.ts` runs the same files.

```
python3 -m http.server 8099 --bind 127.0.0.1
```

Then open `http://127.0.0.1:8099/` in Mini with the switch on.

| Pages | What should happen |
|---|---|
| Named after a tool (`onetrust`, `cookiebot`, `usercentrics`, …), `plain`, `lang-*`, `shadow`, `late` | "The site heard: no", and the box is gone |
| `google` | The next page opens and has the hand by its address |
| `two-steps` | "save, 0 optional on" |
| `only-accept`, `pay-or-accept`, `age`, `newsletter`, `terms`, `bakery`, `opt-out`, `links-away`, `covered`, `article` | Nothing is pressed (`opt-out` opens the site's settings and stops there) |
| `comes-back`, `stays` | Two tries, then it is left alone |
| `password` | Nothing while the password field has the keyboard |
| `opens-window` | The title says "No window opened" |
