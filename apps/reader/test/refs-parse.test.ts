// What one entry of a reference list says, in the styles papers use, and what is left alone when it cannot be told apart.
import { describe, expect, it } from "vitest";
import { namesIn, parseEntry, whoOf } from "../src/refs/parse";

const read = (text: string, links: string[] = []) => { const p = parseEntry(text, links, 2026); return { who: whoOf(p), title: p.title, year: p.year, ...(p.doi ? { doi: p.doi } : {}), ...(p.arxiv ? { arxiv: p.arxiv } : {}), ...(p.url ? { url: p.url } : {}) }; };

describe("one entry of a reference list", () => {
  it.each([
    ["names, title, venue", "Ashish Vaswani, Noam Shazeer, Niki Parmar, Jakob Uszkoreit, and Illia Polosukhin. Attention is all you need. In Advances in Neural Information Processing Systems, pages 5998–6008, 2017.", { who: "Vaswani et al.", title: "Attention is all you need", year: "2017" }],
    ["initials first, and an arXiv id", "Jimmy Lei Ba, Jamie Ryan Kiros, and Geoffrey E Hinton. Layer normalization. arXiv preprint arXiv:1607.06450, 2016.", { who: "Ba et al.", title: "Layer normalization", year: "2016", arxiv: "1607.06450" }],
    ["initials with stops", "J. L. Ba, J. R. Kiros, and G. E. Hinton. Layer normalization. CoRR, abs/1607.06450, 2016.", { who: "Ba et al.", title: "Layer normalization", year: "2016", arxiv: "1607.06450" }],
    ["APA", "Kahneman, D., & Tversky, A. (1979). Prospect theory: An analysis of decision under risk. Econometrica, 47(2), 263–291. https://doi.org/10.2307/1914185", { who: "Kahneman and Tversky", title: "Prospect theory: An analysis of decision under risk", year: "1979", doi: "10.2307/1914185" }],
    ["APA with a day", "Lee, A. (2021, March 4). Why the tide turns twice. The Harbour Review. https://www.harbour.example/tides", { who: "Lee", title: "Why the tide turns twice", year: "2021", url: "https://www.harbour.example/tides" }],
    ["IEEE", "K. He, X. Zhang, S. Ren, and J. Sun, “Deep residual learning for image recognition,” in Proc. IEEE Conf. Comput. Vis. Pattern Recognit., Jun. 2016, pp. 770–778.", { who: "He et al.", title: "Deep residual learning for image recognition", year: "2016" }],
    ["Vancouver", "Smith JA, Doe B, Ray C, et al. Sea level rise and quay walls. J Coast Eng. 2017;12(3):45-67. doi:10.1000/jce.2017.45", { who: "Smith et al.", title: "Sea level rise and quay walls", year: "2017", doi: "10.1000/jce.2017.45" }],
    ["ACM", "Tianqi Chen and Carlos Guestrin. 2016. XGBoost: A Scalable Tree Boosting System. In Proceedings of the 22nd ACM SIGKDD Conference. ACM, 785–794. https://doi.org/10.1145/2939672.2939785", { who: "Chen and Guestrin", title: "XGBoost: A Scalable Tree Boosting System", year: "2016", doi: "10.1145/2939672.2939785" }],
    ["Springer", "Kingma, D.P., Ba, J.: Adam: a method for stochastic optimization. In: ICLR (2015)", { who: "Kingma and Ba", title: "Adam: a method for stochastic optimization", year: "2015" }],
    ["Chicago", "Ostrom, Elinor. 1990. Governing the Commons. Cambridge: Cambridge University Press.", { who: "Ostrom", title: "Governing the Commons", year: "1990" }],
    ["MLA", "Morrison, Toni, and Ann Lee. “The site of memory.” Inventing the Truth, 1995, pp. 83–102.", { who: "Morrison and Lee", title: "The site of memory", year: "1995" }],
    ["an organisation", "World Health Organization. (2020). Global report on water. https://www.who.example/water", { who: "World Health Organization", title: "Global report on water", year: "2020", url: "https://www.who.example/water" }],
    ["small words in names", "van der Maaten, L., & Hinton, G. (2008). Visualizing data using t-SNE. Journal of Machine Learning Research, 9, 2579–2605.", { who: "van der Maaten and Hinton", title: "Visualizing data using t-SNE", year: "2008" }],
    ["a question for a title", "Emily M. Bender and Alexander Koller. 2020. Climbing towards NLU: How far? In ACL.", { who: "Bender and Koller", title: "Climbing towards NLU: How far?", year: "2020" }],
  ])("%s", (_, text, want) => { expect(read(text)).toEqual(want); });

  it("keeps its venue where a volume or In gives it away", () => {
    expect(parseEntry("Kahneman, D., & Tversky, A. (1979). Prospect theory: An analysis. Econometrica, 47(2), 263–291.").publisher).toBe("Econometrica");
    expect(parseEntry("Ann Lee and Bob Ray. Attention for tides. In Advances in Harbour Systems, pages 5–8, 2017.").publisher).toBe("Advances in Harbour Systems");
    expect(parseEntry("Ann Lee and Bob Ray. Attention for tides. Cambridge: MIT Press, 2017.").publisher).toBeUndefined();
  });
  it("leaves out a title it cannot tell from the rest", () => {
    // Commas alone part the names, the title and the journal.
    expect(read("J. Smith, A. Doe, Tides of the north, J. Coast. Eng. 12 (2017) 1–5.")).toEqual({ who: "", title: undefined, year: "2017" });
    expect(read("J. Smith and A. Doe, Phys. Rev. Lett. 12, 345 (2017).")).toEqual({ who: "", title: undefined, year: "2017" });
    expect(read("Smith, J. (2017) Tides of the north, Journal of Coasts, vol. 12, pp. 1–5.").title).toBeUndefined();
    expect(read("See the harbour master's own notes, kept in the tower since 1911.")).toEqual({ who: "", title: undefined, year: "1911" });
  });
  it("gives no year when several stand in it, or when it is only a page", () => {
    expect(read("Harbour board minutes 1911 and 1912, bound with those of 1913 in one book.").year).toBeUndefined();
    expect(read("Harbour board. Pages 1998–2004 of the great book.").year).toBeUndefined();
    expect(read("Harbour board. The future in 2091.").year).toBeUndefined();
  });
  it("believes the PDF's own link over one a line break cut", () => {
    expect(read("Ann Lee and Bob Ray. Tides we knew. Coast, 2019. https://doi.org/10.1145/ 3292500.3330701", ["https://doi.org/10.1145/3292500.3330701"]).doi).toBe("10.1145/3292500.3330701");
    expect(read("Ann Lee and Bob Ray. Tides we knew. Coast, 2019. https://doi.org/10.1145/ 3292500.3330701").doi).toBeUndefined();
    expect(read("Ann Lee and Bob Ray. Tides we knew. 2019. https://doi.org/10.48550/arXiv.1706.03762")).toMatchObject({ arxiv: "1706.03762" });
  });
  it("takes no address that is not the web's", () => {
    expect(read("Ann Lee. Tides we knew. 2019. javascript:alert(1) file:///etc/passwd", ["javascript:alert(1)"])).toEqual({ who: "Lee", title: "Tides we knew", year: "2019" });
  });
});

describe("names", () => {
  it("reads each as a person, or none at all", () => {
    expect(namesIn("Ba, J. L., Kiros, J. R., & Hinton, G. E.")).toEqual(["Ba, J. L.", "Kiros, J. R.", "Hinton, G. E."]);
    expect(namesIn("Smith JA, Doe B")).toEqual(["Smith, J. A.", "Doe, B."]);
    expect(namesIn("Smith, J.; Doe, A. B.")).toEqual(["Smith, J.", "Doe, A. B."]);
    expect(namesIn("Vaswani, Ashish, Noam Shazeer, and Niki Parmar")).toEqual(["Vaswani, Ashish", "Noam Shazeer", "Niki Parmar"]);
    expect(namesIn("Attention is all you need")).toBeNull();
    expect(namesIn("J. Smith and A. Doe, Phys. Rev")).toBeNull();
    expect(namesIn("")).toBeNull();
  });
});
