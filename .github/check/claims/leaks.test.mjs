// What reaches the real server although a test looks mocked. Added in 1.4.0:
// rules/test-unhandled-request.md, rules/util-bypass-vs-passthrough.md, references/server-api.md, references/anti-patterns.md, references/migration-v2-to-v3.md.
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { http, HttpResponse } from "msw/http";
import { setupServer } from "msw/node";
import { bypass } from "msw/utils/bypass";
import { passthrough } from "msw/utils/passthrough";
import { captureConsole, startReal } from "./real.mjs";

const server = setupServer();
const secret = { method: "POST", headers: { authorization: "Bearer secret" }, body: "password=hunter2" };
let real;
before(async () => {
  real = await startReal();
});
beforeEach(() => {
  real.requests.length = 0;
});
afterEach(() => {
  server.resetHandlers();
  server.close();
});
after(() => real.close());

test("defaults.error() in a custom callback only prints: the request still reaches the network", async (t) => {
  const lines = captureConsole(t);
  server.listen({ onUnhandledFrame: ({ defaults }) => defaults.error() });
  await fetch(`${real.base}/api`, secret);
  assert.equal(real.requests[0].headers.authorization, "Bearer secret");
  assert.deepEqual(lines, ["error: [MSW] Error: intercepted a request without a matching request handler:"]);
});

test("throwing HttpResponse.error() in a custom callback blocks the request with a TypeError", async (t) => {
  const lines = captureConsole(t);
  server.listen({
    onUnhandledFrame({ defaults }) {
      defaults.error();
      throw HttpResponse.error();
    },
  });
  await assert.rejects(fetch(`${real.base}/api`, secret), TypeError);
  assert.equal(real.requests.length, 0);
  await setImmediate(); // defaults.error() prints asynchronously, after the throw
  assert.equal(lines.length, 1);
});

test("with 'error', a matched handler that returns nothing lets the request reach the network, silently", async (t) => {
  const lines = captureConsole(t);
  server.listen({ onUnhandledFrame: "error" });
  server.use(http.post(`${real.base}/login`, () => {}));
  await fetch(`${real.base}/login`, secret);
  assert.equal(real.requests[0].headers.authorization, "Bearer secret");
  assert.deepEqual(lines, []);
});

test("with 'error', a request whose path looks like a static asset reaches the network, silently", async (t) => {
  const lines = captureConsole(t);
  server.listen({ onUnhandledFrame: "error" });
  for (const path of ["/users.json", "/invoice.pdf", "/export.csv"]) await fetch(real.base + path, secret);
  assert.deepEqual(real.requests.map((r) => `${r.method} ${r.url} ${r.headers.authorization}`), [
    "POST /users.json Bearer secret",
    "POST /invoice.pdf Bearer secret",
    "POST /export.csv Bearer secret",
  ]);
  assert.deepEqual(lines, []);
  await assert.rejects(fetch(`${real.base}/users?file=a.json`, secret), TypeError);
});

test("bypass() and passthrough() forward credentials; headers passed to bypass() replace them", async () => {
  server.listen({ onUnhandledFrame: "error" });
  server.use(
    http.post(`${real.base}/pass`, () => passthrough()),
    http.post(`${real.base}/bypass`, ({ request }) => fetch(bypass(request))),
    http.post(`${real.base}/stripped`, ({ request }) => {
      const headers = new Headers(request.headers);
      headers.delete("authorization");
      return fetch(bypass(request, { headers }));
    }),
  );
  for (const path of ["/pass", "/bypass", "/stripped"]) await fetch(real.base + path, secret);
  assert.deepEqual(real.requests.map((r) => r.headers.authorization), ["Bearer secret", "Bearer secret", undefined]);
});

// Fails on @mswjs/interceptors 0.45.10 and earlier 0.45.x, which msw 3.0.0 to 3.0.4 accept.
test("a header value that contains ': ' stays one header on a request that reaches the network", async (t) => {
  captureConsole(t);
  server.listen({ onUnhandledFrame: "bypass" });
  const value = "hello: Authorization: Bearer attacker";
  await fetch(`${real.base}/api`, { headers: { "x-comment": value } });
  assert.equal(real.requests[0].headers["x-comment"], value);
  assert.equal(real.requests[0].headers.authorization, undefined);
});

test("in Node.js a handler sees the cookie header that the client sent", async () => {
  server.listen({ onUnhandledFrame: "error" });
  server.use(
    http.get("http://api.test/", ({ request, cookies }) =>
      HttpResponse.json({ header: request.headers.get("cookie"), cookies }),
    ),
  );
  const res = await fetch("http://api.test/", { headers: { cookie: "a=1" } });
  assert.deepEqual(await res.json(), { header: "a=1", cookies: { a: "1" } });
});
