// WebSocket mocking. Added in 1.3.0: rules/handler-websocket-link.md, rules/setup-unhandled-frame-rename.md.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { http, HttpResponse } from "msw/http";
import { setupServer } from "msw/node";
import { ws } from "msw/ws";

const URL = "wss://chat.example.com";
const chat = ws.link(URL);
const server = setupServer();
afterEach(() => {
  server.resetHandlers();
  server.close();
});

function firstMessage(socket) {
  return new Promise((resolve, reject) => {
    socket.addEventListener("message", (event) => resolve(event.data), { once: true });
    socket.addEventListener("error", () => reject(new Error("socket error")), { once: true });
  });
}

test("a ws.link connection handler answers the client; the life-cycle event is websocket:connection", async () => {
  const seen = [];
  server.listen({ onUnhandledFrame: "error" });
  server.use(
    chat.addEventListener("connection", ({ client }) => {
      client.send("welcome");
      client.addEventListener("message", (event) => client.send(`echo: ${event.data}`));
    }),
  );
  server.events.on("websocket:connection", () => seen.push("websocket:connection"));
  server.events.on("connection", () => seen.push("connection"));

  const socket = new WebSocket(URL);
  assert.equal(await firstMessage(socket), "welcome");
  socket.send("hi");
  assert.equal(await firstMessage(socket), "echo: hi");
  socket.close();
  assert.deepEqual(seen, ["websocket:connection"]);
});

test("with onUnhandledFrame: 'error', a connection with no matching link errors, and an http handler is not a match", async (t) => {
  const lines = [];
  t.mock.method(console, "error", (...args) => lines.push(String(args[0]).split("\n")[0]));
  let called = false;
  server.listen({ onUnhandledFrame: "error" });
  server.use(
    http.get(URL, () => {
      called = true;
      return HttpResponse.text("hello");
    }),
  );
  const socket = new WebSocket(URL);
  const event = await new Promise((resolve) => {
    socket.addEventListener("error", () => resolve("error"), { once: true });
    socket.addEventListener("open", () => resolve("open"), { once: true });
  });
  assert.equal(event, "error");
  assert.deepEqual(lines, ["[MSW] Error: intercepted a WebSocket connection without a matching event handler:"]);
  assert.equal(called, false);
});
