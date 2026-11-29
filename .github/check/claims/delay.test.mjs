// delay() in Node.js. Measured in 1.3.0: rules/util-delay-behavior.md.
import assert from "node:assert/strict";
import { test } from "node:test";
import { delay } from "msw/utils/delay";

async function elapsed(fn) {
  const start = performance.now();
  await fn();
  return performance.now() - start;
}

test("delay() and delay('real') resolve within a few milliseconds in Node.js", async () => {
  assert.ok((await elapsed(() => delay())) < 50);
  assert.ok((await elapsed(() => delay("real"))) < 50);
});

test("delay(ms) waits that long in Node.js", async () => {
  assert.ok((await elapsed(() => delay(200))) >= 195);
});
