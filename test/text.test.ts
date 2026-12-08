import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpError, isPermanent } from "../src/http.ts";
import { getChat, resolveProperties, saveCsat } from "../src/text.ts";
import { mockServer, testConfig } from "./mock.ts";

function chat(threadProperties: object, customer: object | null) {
  const users: object[] = [{ id: "agent@example.com", type: "agent", email: "agent@example.com" }];
  if (customer) users.push({ type: "customer", ...customer });
  return { id: "C1", thread: { id: "T1", properties: threadProperties }, users };
}

test("getChat asks for the closed thread and reads its rating and the customer email", async (t) => {
  const mock = await mockServer(() => ({ json: chat({}, { id: "u1", email: " A@B.com " }) }));
  t.after(mock.close);
  const cfg = testConfig({ textApiUrl: mock.url });

  assert.deepEqual(await getChat(cfg, "C1", "T1"), { rated: false, customerId: "u1", email: "a@b.com" });
  assert.equal(mock.calls[0].path, "/agent/action/get_chat");
  assert.deepEqual(mock.calls[0].body, { chat_id: "C1", thread_id: "T1" });
  assert.equal(mock.calls[0].headers.authorization, `Basic ${cfg.textToken}`);
});

test("getChat treats a score of 0 as rated", async (t) => {
  const mock = await mockServer(() => ({ json: chat({ rating: { score: 0 } }, { id: "u1", email: "a@b.com" }) }));
  t.after(mock.close);
  assert.equal((await getChat(testConfig({ textApiUrl: mock.url }), "C1", "T1")).rated, true);
});

test("getChat reports a missing email or customer as undefined", async (t) => {
  const replies = [chat({ rating: { comment: "x" } }, { id: "u1" }), chat({}, null)];
  const mock = await mockServer(() => ({ json: replies.shift() }));
  t.after(mock.close);
  const cfg = testConfig({ textApiUrl: mock.url });

  assert.deepEqual(await getChat(cfg, "C1", "T1"), { rated: false, customerId: "u1", email: undefined });
  assert.deepEqual(await getChat(cfg, "C1", "T1"), { rated: false, customerId: undefined, email: undefined });
});

const definitions = {
  properties: [
    { id: "p-score", name: "CSAT score", type: "number" },
    { id: "p-comment", name: "CSAT comment", type: "text" },
    { id: "p-chat", name: "CSAT chat ID", type: "string" },
    { id: "p-other", name: "Plan", type: "string" },
  ],
};

test("resolveProperties returns the three definition IDs", async (t) => {
  const mock = await mockServer(() => ({ json: definitions }));
  t.after(mock.close);
  const cfg = testConfig({ cdpUrl: mock.url });

  assert.deepEqual(await resolveProperties(cfg), { score: "p-score", comment: "p-comment", chatId: "p-chat" });
  assert.equal(mock.calls[0].path, "/v1/get_customer_properties_definitions");
  assert.equal(mock.calls[0].headers.authorization, `Basic ${cfg.textToken}`);
});

test("resolveProperties names a missing property or a wrong type", async (t) => {
  const missing = { properties: definitions.properties.filter((p) => p.name !== "CSAT comment") };
  const wrongType = { properties: definitions.properties.map((p) => (p.name === "CSAT score" ? { ...p, type: "string" } : p)) };
  const replies = [missing, wrongType];
  const mock = await mockServer(() => ({ json: replies.shift() }));
  t.after(mock.close);
  const cfg = testConfig({ cdpUrl: mock.url });

  await assert.rejects(resolveProperties(cfg), /CSAT comment/);
  await assert.rejects(resolveProperties(cfg), /CSAT score.*number/);
});

test("resolveProperties names the first property when the response has no list", async (t) => {
  const mock = await mockServer(() => ({ json: {} }));
  t.after(mock.close);
  await assert.rejects(resolveProperties(testConfig({ cdpUrl: mock.url })), /CSAT score/);
});

test("saveCsat sets all three properties on the customer", async (t) => {
  const mock = await mockServer(() => ({ json: {} }));
  t.after(mock.close);
  const cfg = testConfig({ cdpUrl: mock.url });
  const props = { score: "p-score", comment: "p-comment", chatId: "p-chat" };

  await saveCsat(cfg, props, "u1", { score: 4, comment: "ok", chatId: "C1" });
  await saveCsat(cfg, props, "u1", { score: 2, comment: null, chatId: "C1" });

  assert.equal(mock.calls[0].path, "/v1/set_customer_properties_values");
  assert.deepEqual(mock.calls[0].body, { customer_id: "u1", properties: { "p-score": 4, "p-comment": "ok", "p-chat": "C1" } });
  assert.deepEqual(mock.calls[1].body.properties["p-comment"], null);
});

test("an HTTP error carries the status, never the token or response body", async (t) => {
  const statuses = [404, 401, 429, 503, 301];
  const mock = await mockServer(() => ({ status: statuses.shift(), json: { error: "secret-body" } }));
  t.after(mock.close);
  const cfg = testConfig({ textApiUrl: mock.url });

  for (const [status, permanent] of [[404, true], [401, false], [429, false], [503, false], [301, true]] as const) {
    const err = await getChat(cfg, "C1", "T1").catch((e) => e);
    assert.ok(err instanceof HttpError);
    assert.equal(err.status, status);
    assert.equal(isPermanent(err), permanent);
    assert.doesNotMatch(err.message, /secret-body|account:token|YWNjb3VudDp0b2tlbg/);
  }
});

test("a 2xx response that is not JSON is permanent and never carries the body", async (t) => {
  const mock = await mockServer(() => ({ raw: "<html>secret-body</html>" }));
  t.after(mock.close);
  const err = await getChat(testConfig({ textApiUrl: mock.url }), "C1", "T1").catch((e) => e);
  assert.ok(err instanceof HttpError);
  assert.equal(err.status, 200);
  assert.equal(isPermanent(err), true);
  assert.doesNotMatch(err.message, /secret-body|html/);
});

test("a network error is not permanent", async () => {
  const err = await getChat(testConfig({ textApiUrl: "http://127.0.0.1:1" }), "C1", "T1").catch((e) => e);
  assert.ok(err instanceof HttpError);
  assert.equal(err.status, 0);
  assert.equal(isPermanent(err), false);
});
