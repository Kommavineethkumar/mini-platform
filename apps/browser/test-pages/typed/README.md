# Pages to try Keep what you type with

Made-up pages, used by `src/core/typedPage.test.ts`, and to look at in a running Mini:

```sh
python3 -m http.server 8084 --bind 127.0.0.1 --directory apps/browser/test-pages/typed
```

Turn on Keep what you type in Settings › Advanced › Labs, open `http://127.0.0.1:8084/comment.html` in the Browser, type a few lines and reload.

| Page | What it is for |
|---|---|
| `comment.html` | A comment that goes off with its form, and a quick reply the page sends itself and shows |
| `editor.html` | A rich text editor that keeps its own copy and draws itself anew with each change |
| `note.html` | An editor with no script of its own, with words of the page in it |
| `job.html` | A form with several boxes, a long single line, and an ID number that is never kept |
| `pay.html` | A payment form: not even its note is kept |
| `signin.html` | A sign-in, and a recovery phrase with no form around it |
| `timeout.html` | A page that takes the box away and comes back blank |
| `thanks.html` | Where the forms go |
