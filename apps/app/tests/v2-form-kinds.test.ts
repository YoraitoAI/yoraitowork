import { afterEach, describe, expect, test } from "bun:test";

import { createClientV2 } from "../src/app/lib/opencode-v2-adapter";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

// The form the engine raises before its first web search, as captured from a running engine.
const webSearchForm = {
  id: "frm_1",
  sessionID: "ses_1",
  title: "Web Search",
  metadata: { kind: "websearch.provider" },
  fields: [{
    key: "choice",
    description: "Allow OpenCode to search the web for up-to-date information?",
    required: true,
    type: "string",
    options: [
      { value: "allow", label: "Allow search via Exa, Firecrawl, Parallel, Tavily, TinyFish" },
      { value: "choose", label: "Choose another provider" },
      { value: "disable", label: "Disable web search" },
    ],
    custom: false,
  }],
};
const plainQuestion = { id: "frm_2", sessionID: "ses_1", metadata: { kind: "question" }, fields: [{ key: "a", type: "string", description: "Pick one", options: [{ value: "x", label: "X" }] }] };
const otherKind = { id: "frm_3", sessionID: "ses_1", metadata: { kind: "integration.connect" }, fields: [{ key: "k", type: "string", description: "Paste a key", options: [] }] };

function engine(forms: unknown[], replies: Array<{ url: string; body: unknown }> = []) {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (request.method === "POST") replies.push({ url: request.url, body: await request.json() });
    return new Response(request.method === "GET" ? JSON.stringify({ data: forms }) : null, { status: request.method === "GET" ? 200 : 204, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

const client = () => createClientV2("http://127.0.0.1:9", "C:/work", { token: "t" });

describe("engine forms the question prompt shows", () => {
  test("the web search provider question is listed, with its options and no free text", async () => {
    engine([webSearchForm]);
    const listed = await client().question.list({ sessionID: "ses_1" });
    expect(listed.data).toHaveLength(1);
    const question = listed.data?.[0]?.questions[0];
    expect(question?.question).toBe("Allow OpenCode to search the web for up-to-date information?");
    expect(question?.options.map((option) => option.label)).toEqual(["Allow search via Exa, Firecrawl, Parallel, Tavily, TinyFish", "Choose another provider", "Disable web search"]);
    expect(question?.custom).toBe(false);
  });

  test("choosing an option replies with the option's value, which is what the engine reads", async () => {
    const replies: Array<{ url: string; body: unknown }> = [];
    engine([webSearchForm], replies);
    const api = client();
    await api.question.list({ sessionID: "ses_1" });
    await api.question.reply({ requestID: "frm_1", sessionID: "ses_1", answers: [["Allow search via Exa, Firecrawl, Parallel, Tavily, TinyFish"]] });
    expect(replies).toHaveLength(1);
    expect(replies[0]?.url).toContain("/api/session/ses_1/form/frm_1/reply");
    expect(replies[0]?.body).toEqual({ answer: { choice: "allow" } });
  });

  test("plain questions still work, and a form of another kind is still left alone", async () => {
    engine([plainQuestion, otherKind, webSearchForm]);
    const listed = await client().question.list({ sessionID: "ses_1" });
    expect(listed.data?.map((item) => item.id)).toEqual(["frm_2", "frm_1"]);
  });
});
