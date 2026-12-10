import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpError } from "../src/http.ts";
import { findCsatProperties, getChat, saveCsat } from "../src/text-api.ts";
import { mockApi, testConfig } from "./helpers.ts";

test("getChat asks for the thread that ended and reads its rating and the customer's email", async (t) => {
  const api = await mockApi(t, () => ({
    json: {
      thread: { properties: { rating: { score: 0 } } },
      users: [
        { id: "agent@example.com", type: "agent" },
        { id: "u1", type: "customer", email: " A@B.com " },
      ],
    },
  }));
  const chat = await getChat(testConfig({ textApiUrl: api.url }), "C1", "T1");

  assert.deepEqual(chat, { rated: true, customerId: "u1", email: "a@b.com" }); // a score of 0 (bad) is a rating too
  assert.deepEqual(api.calls[0].body, { chat_id: "C1", thread_id: "T1" });
  assert.equal(api.calls[0].path, "/agent/action/get_chat");
  assert.equal(api.calls[0].headers.authorization, "Basic dGVzdDp0b2tlbg==");
});

test("getChat reports an unrated chat without a customer email", async (t) => {
  const api = await mockApi(t, () => ({ json: { thread: { properties: {} }, users: [{ id: "u1", type: "customer" }] } }));
  assert.deepEqual(await getChat(testConfig({ textApiUrl: api.url }), "C1", "T1"), {
    rated: false,
    customerId: "u1",
    email: undefined,
  });
});

const definitions = [
  { id: "p-score", name: "CSAT score", type: "number" },
  { id: "p-comment", name: "CSAT comment", type: "text" },
  { id: "p-chat", name: "CSAT chat ID", type: "string" },
];

test("findCsatProperties returns the IDs of the three properties", async (t) => {
  const api = await mockApi(t, () => ({ json: { properties: definitions } }));
  assert.deepEqual(await findCsatProperties(testConfig({ cdpUrl: api.url })), {
    score: "p-score",
    comment: "p-comment",
    chatId: "p-chat",
  });
});

test("findCsatProperties names a missing property or a wrong type", async (t) => {
  let properties: object[] = definitions.slice(1);
  const api = await mockApi(t, () => ({ json: { properties } }));
  const config = testConfig({ cdpUrl: api.url });
  await assert.rejects(findCsatProperties(config), /create the "CSAT score" customer property \(type number\)/);

  properties = [{ ...definitions[0], type: "string" }, ...definitions.slice(1)];
  await assert.rejects(findCsatProperties(config), /"CSAT score" customer property must have type number, not string/);
});

test("saveCsat sets the three properties on the customer", async (t) => {
  const api = await mockApi(t);
  const properties = { score: "p-score", comment: "p-comment", chatId: "p-chat" };
  await saveCsat(testConfig({ cdpUrl: api.url }), properties, "u1", { score: 4, comment: null, chatId: "C1" });

  assert.equal(api.calls[0].path, "/v1/set_customer_properties_values");
  assert.deepEqual(api.calls[0].body, {
    customer_id: "u1",
    properties: { "p-score": 4, "p-comment": null, "p-chat": "C1" },
  });
});

test("an API error carries the path and status, never the token or the response body", async (t) => {
  const api = await mockApi(t, () => ({ status: 403, json: { error: "secret customer data" } }));
  const err = await getChat(testConfig({ textApiUrl: api.url }), "C1", "T1").catch((e) => e);

  assert.ok(err instanceof HttpError);
  assert.equal(err.status, 403);
  assert.equal(err.message, "/agent/action/get_chat: HTTP 403");
});

test("an API redirect is an error, so the request body never goes to another host", async (t) => {
  const elsewhere = await mockApi(t);
  const api = await mockApi(t, () => ({ status: 307, headers: { location: `${elsewhere.url}/agent/action/get_chat` } }));
  const err = await getChat(testConfig({ textApiUrl: api.url }), "C1", "T1").catch((e) => e);

  assert.ok(err instanceof HttpError);
  assert.equal(err.status, 307);
  assert.equal(elsewhere.calls.length, 0);
});
