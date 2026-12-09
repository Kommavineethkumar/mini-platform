  it("characterizes an in-flight Edit & resend save acknowledgment after opening a different chat", async () => {
    const { c, data } = await setup();
    const original = chat([user("m1", "Original"), runItem("i1", "r1")],
      [{ role: "user", content: "Original" }, assistant("Reply of r1.")], { lastRunId: "r1", lastStatus: "done" });
    const other = chat([user("other-message", "Second chat")],
      [{ role: "user", content: "Second chat" }], { id: "conv_other", title: "Other" });
    await seed(c, other);
    await seed(c, original, [run("r1", { prompt: "Original" })]);
    const actual = c.store.saveConversation.bind(c.store);
    let entered!: () => void, release!: () => void;
    const written = new Promise<void>(resolve => { entered = resolve; });
    const hold = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(c.store, "saveConversation").mockImplementationOnce(async (value, opts) => {
      const saved = await actual(value, opts);
      entered();
      await hold;
      return saved;
    });
    const editing = c.editAndResend("m1", "Attempted revised text");
    await written;
    expect((data.get("conv:conv_1") as Conversation).items).toEqual([]);
    expect(await c.open(other.id)).toBe(true);
    release();
    const accepted = await editing;
    await idle(c);
    expect((data.get("conv:conv_other") as Conversation).items).toEqual(other.items);
    expect(accepted).toBe(true);
    expect(c.state.conv?.id).toBe(original.id);
    expect((data.get("conv:conv_1") as Conversation).items.filter(i => i.kind === "user").map(i => i.text)).toEqual(["Attempted revised text"]);
  });

