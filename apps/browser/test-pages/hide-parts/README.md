# Pages to try Hide parts of a site on

Small made-up pages for **Hide parts of a site** ([design note](../../../../docs/design/hide-parts.md)). `src/core/hideParts.page.test.ts` runs the same files.

```
python3 serve.py 8098
```

Then open `http://127.0.0.1:8098/` in Mini with the switch on. The server puts new letters in for `%HASH%` each time, as a build tool does.

| Page | What should happen |
|---|---|
| `news` | The bar that follows, the offer, the chat bubble and "Recommended for you" can each be hidden, and stay away when the page loads again. The article can't. The header has a search field and can |
| `built` | The same with class names that change with every load |
| `late` | The chat bubble comes two and a half seconds after the page. Hidden once, it doesn't show again |
| `wall` | The box that asks to subscribe stays, and so does the dimmed ground behind it |
| `offer` | A newsletter box over the whole page holds the page still. Hidden, the page scrolls again |
| `gone` | "Tip of the day" is hidden; `gone?next` has another part in its place, and nothing is hidden there |
| `forms` | The password box, the card form and the cookie notice stay |
