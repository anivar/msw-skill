// What an install refreshes and what a production build ships. Added in 1.4.0: rules/setup-file-organization.md,
// references/test-patterns.md, references/migration-v2-to-v3.md.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { msw } from "msw/vite";
import { build } from "vite";

test("msw 3 has no postinstall script, so an install does not refresh a committed worker script", () => {
  const manifest = JSON.parse(readFileSync(new URL("../node_modules/msw/package.json", import.meta.url), "utf8"));
  assert.equal(manifest.scripts?.postinstall, undefined);
});

// Builds a one-file app and reports whether the worker script and the fixture are in the output.
async function shipped(main, { plugins = [], publicWorker = false } = {}) {
  const root = mkdtempSync(fileURLToPath(new URL("../.build-", import.meta.url)));
  try {
    writeFileSync(join(root, "index.html"), '<script type="module" src="/main.js"></script>');
    writeFileSync(join(root, "main.js"), main);
    writeFileSync(join(root, "browser.js"), browser);
    if (publicWorker) {
      mkdirSync(join(root, "public"));
      writeFileSync(join(root, "public/mockServiceWorker.js"), "// worker");
    }
    await build({ root, plugins, logLevel: "silent", configFile: false, mode: "production" });
    const files = readdirSync(join(root, "dist"), { recursive: true }).map(String);
    const code = files.filter((f) => f.endsWith(".js")).map((f) => readFileSync(join(root, "dist", f), "utf8")).join("\n");
    return { worker: files.some((f) => f.endsWith("mockServiceWorker.js")), fixtures: code.includes("FIXTURE_MARKER") };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const browser = `
import { http, HttpResponse } from "msw/http";
import { setupWorker } from "msw/browser";
export const worker = setupWorker(http.get("/user", () => HttpResponse.json({ name: "FIXTURE_MARKER" })));
`;
const guarded = `if (import.meta.env.DEV) { const { worker } = await import("./browser.js"); await worker.start(); }`;
const startOnly = `import { worker } from "./browser.js"; if (import.meta.env.DEV) worker.start(); else console.log(worker);`;
const runtimeFlag = `if (localStorage.mocks) { const { worker } = await import("./browser.js"); await worker.start(); }`;

test("a production build drops handlers only when import.meta.env.DEV guards the import()", async () => {
  assert.deepEqual(await shipped(guarded), { worker: false, fixtures: false });
  assert.equal((await shipped(startOnly)).fixtures, true);
  assert.equal((await shipped(runtimeFlag)).fixtures, true);
});

test("a worker script in public/ is copied into the production build; msw/vite does not emit a guarded one", async () => {
  assert.equal((await shipped(guarded, { publicWorker: true })).worker, true);
  assert.equal((await shipped(guarded, { plugins: [msw()] })).worker, false);
  const virtual = `const { network } = await import("virtual:msw"); console.log(network);`;
  assert.equal((await shipped(virtual, { plugins: [msw()] })).worker, true);
  assert.equal((await shipped(`if (import.meta.env.DEV) { ${virtual} }`, { plugins: [msw()] })).worker, false);
});
