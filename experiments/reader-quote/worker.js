export default {
  async "quote.format.v1"({ text }) {
    if (typeof text !== "string" || !text.trim() || text.length > 8192) {
      throw new Error("Select a passage of up to 8,192 characters.");
    }
    return { text: text.split(/\r\n?|\n/).map(line => line ? `> ${line}` : ">").join("\n") };
  },
};
