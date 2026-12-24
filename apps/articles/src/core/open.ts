// What `main` is opened with: by a row in Mini's launcher, a widget, the Browser or another app's "Save to read later". One place, so
// the ones that open the view and the view itself agree. Pure.

export interface ArticlesParams {
  /** Open this post of this site; without a post, the site's own list. */
  site?: string;
  post?: string;
  /** Open this saved page. */
  saved?: string;
  /** The words it was found by: it opens where they stand, with them marked. */
  find?: string;
  /** Open this highlight of this article, by the ids Articles gave them. */
  article?: string;
  highlight?: string;
  tab?: "new" | "saved" | "sites";
  /** Open Add, with `url` in it when there is one. */
  add?: boolean;
  url?: string;
  /** A hand-over from another app (`share.url` in the manifest): Mini puts the intent and its data here. */
  intent?: string;
  data?: { url?: string; title?: string; excerpt?: string };
}

export const openPost = (site: string, post: string) => ({ site, post });
export const openSaved = (saved: string, find?: string) => ({ saved, ...(find ? { find } : {}) });
export const openSite = (site: string) => ({ tab: "sites" as const, site });
