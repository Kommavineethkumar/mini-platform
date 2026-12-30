//! What a page does between its page-load events. The system's web views say when a document began to arrive and when it was in, and
//! nothing more: not that a link was followed to a site that is still thinking, not that Back only moved within the page, not that a
//! load came to nothing. The page's address and whether it is loading are looked at every tick anyway (`Native::tick`); this says what
//! a look means, so the Browser shows a page as loading for exactly as long as it is.
use crate::registry::Entry;

/// What to tell the page's app after a look.
#[derive(Debug, PartialEq, Eq)]
pub enum Tell {
    Nothing,
    /// The page set out for an address by itself (a link, a form). Its site has not answered, so the page still shows the old one.
    Starting,
    /// The page's address is another one and no load event said so: it moved within the page, or was changed by the page.
    Moved { loading: Option<bool> },
    /// The page was sent somewhere, and that ended where it already was: another part of the page, or an answer without a document. A page
    /// that was never anywhere has no address.
    Stayed,
}

/// A page on its way: since how many load events, and to where when the page itself set out.
#[derive(Debug, PartialEq, Eq)]
struct Way {
    events: u32,
    to: Option<String>,
}

#[derive(Debug, Default)]
pub struct PageWatch {
    way: Option<Way>,
}

impl PageWatch {
    /// Mini sent the page somewhere (an address, Back, Reload); the app knows, so that is not told.
    pub fn sent(&mut self, page: &Entry) {
        self.way = Some(Way { events: page.load_events, to: None });
    }

    /// `loading`: what the web view says, `None` where it cannot say (Windows, whose address changes only with the document).
    pub fn look(&mut self, page: &Entry, url: &str, loading: Option<bool>) -> Tell {
        if self.way.as_ref().is_some_and(|w| w.events != page.load_events) {
            self.way = None; // its load events told how that went
        }
        if loading == Some(true) && (self.way.is_some() || !page.loading) {
            // The address is already the new one while the page is still the old one.
            if self.way.as_ref().is_some_and(|w| w.to.as_deref().is_none_or(|to| to == url)) {
                return Tell::Nothing;
            }
            self.way = Some(Way { events: page.load_events, to: Some(url.to_string()) });
            return Tell::Starting;
        }
        let stayed = self.way.take().is_some();
        if page.url != url && !url.is_empty() {
            Tell::Moved { loading }
        } else if stayed && loading == Some(false) {
            Tell::Stayed
        } else {
            Tell::Nothing
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::registry::tests::entry;

    fn page(url: &str) -> Entry {
        Entry { url: url.into(), ..entry("dev.mini.browser", "v1") }
    }
    const A: &str = "https://a.test/";

    #[test]
    fn a_link_to_a_slow_site_is_told_once_and_not_as_the_new_address() {
        let (p, mut w) = (page(A), PageWatch::default());
        assert_eq!(w.look(&p, "https://slow.test/", Some(true)), Tell::Starting);
        assert_eq!(w.look(&p, "https://slow.test/", Some(true)), Tell::Nothing);
        // It came: the load events have said so, and the look has nothing to add.
        let came = Entry { url: "https://slow.test/".into(), load_events: 2, ..p };
        assert_eq!(w.look(&came, "https://slow.test/", Some(false)), Tell::Nothing);
    }

    #[test]
    fn an_address_mini_asked_for_is_not_told_before_its_site_answers() {
        let (p, mut w) = (Entry { loading: true, load_events: 3, ..page(A) }, PageWatch::default());
        w.sent(&p);
        assert_eq!(w.look(&p, "https://slow.test/", Some(true)), Tell::Nothing);
        assert_eq!(w.look(&p, "https://slow.test/", Some(true)), Tell::Nothing);
    }

    #[test]
    fn a_move_within_the_page_ends_the_load_that_was_asked_for() {
        let (p, mut w) = (Entry { loading: true, ..page(A) }, PageWatch::default());
        w.sent(&p);
        assert_eq!(w.look(&p, "https://a.test/#part", Some(false)), Tell::Moved { loading: Some(false) });
        // The same part once more: nothing changes at all, and that is told too.
        let p = Entry { url: "https://a.test/#part".into(), ..p };
        w.sent(&p);
        assert_eq!(w.look(&p, "https://a.test/#part", Some(true)), Tell::Nothing);
        assert_eq!(w.look(&p, "https://a.test/#part", Some(false)), Tell::Stayed);
        assert_eq!(w.look(&p, "https://a.test/#part", Some(false)), Tell::Nothing);
    }

    #[test]
    fn a_link_that_brings_no_document_leaves_the_page_where_it_was() {
        let (p, mut w) = (page(A), PageWatch::default());
        assert_eq!(w.look(&p, "https://a.test/file.zip", Some(true)), Tell::Starting);
        assert_eq!(w.look(&p, A, Some(false)), Tell::Stayed);
    }

    #[test]
    fn a_page_that_changes_its_address_while_the_rest_of_it_comes_is_told_as_loading() {
        let (p, mut w) = (Entry { loading: true, load_events: 1, ..page(A) }, PageWatch::default());
        assert_eq!(w.look(&p, "https://a.test/start", Some(true)), Tell::Moved { loading: Some(true) });
    }

    #[test]
    fn a_web_view_that_cannot_say_whether_it_loads_is_told_by_its_address_alone() {
        let (p, mut w) = (page(A), PageWatch::default());
        w.sent(&p);
        assert_eq!(w.look(&p, A, None), Tell::Nothing);
        assert_eq!(w.look(&p, "https://a.test/two", None), Tell::Moved { loading: None });
        assert_eq!(w.look(&p, "", None), Tell::Nothing);
    }
}
