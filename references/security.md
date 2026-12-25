# Security Reference

What to check in a project that uses msw: patched versions, requests that reach the real network from a mocked test, and mock code in a production build. msw itself has no published advisory; the tools around it do, and two msw 3 fixes with a security effect shipped as ordinary bug fixes.

## Contents

- Patched versions
- After an msw upgrade
- Requests that reach the real network
- What a production build ships
- Secrets in mocks

## Patched versions

| Package | Use at least | What older versions allow | Applies when |
|---------|--------------|---------------------------|--------------|
| msw | 3.0.13 | Before 3.0.10, the worker script answers a page opened in a new tab with the mocks of another open page | You use `setupWorker` |
| `@mswjs/interceptors` | 0.45.11 (msw 3.0.5 and later require it) | A header value that contains `: ` becomes extra headers, such as a second `Authorization` | A `fetch` reaches the real server: `passthrough()`, `bypass()` or an unhandled request |
| Vite | 6.4.6, 7.3.8, 8.1.7, 8.2.6, 8.3.7 or any 8.4 | Remote code execution without login: [GHSA-p4f5-76q4-ffq7](https://github.com/advisories/GHSA-p4f5-76q4-ffq7), CVE-2026-140097, in the CISA list of exploited vulnerabilities. Vite 4 and 5 have no fix | The dev server is on the network (`--host` or `server.host`) |
| Storybook | 8.6.19, 9.1.21, 10.6.2 or any stable 11 | Code injection by a website you visit ([GHSA-f2ph-cmg5-wxc8](https://github.com/advisories/GHSA-f2ph-cmg5-wxc8)) or by a host on your network ([GHSA-px85-f4q5-jh77](https://github.com/advisories/GHSA-px85-f4q5-jh77)) | `storybook dev` is running; a built Storybook is not affected |
| Vitest Browser Mode or UI | 4.1.12, 5.0.5 | Before 5.0.5, `.env` files and private keys are served ([GHSA-p458-7748-mcp3](https://github.com/advisories/GHSA-p458-7748-mcp3)); 4.1.7 and earlier also allow remote code execution ([GHSA-g8mr-85jm-7xhm](https://github.com/advisories/GHSA-g8mr-85jm-7xhm)) | You use `--ui`, `--api` or Browser Mode; plain `vitest` opens no server |
| Node.js 26 | 26.15.1 | Memory corruption in `JSON.parse()` on malformed input (CVE-2026-143945). Node.js 22 and 24 are not affected | The process parses untrusted JSON |

The msw peer range `vite >=6` accepts every affected Vite 6, 7 and 8, so installing msw does not protect you. Run `npm audit` for the packages this table does not name. It reports neither of the first two rows, because no advisory exists for them.

## After an msw upgrade

1. Refresh the dependencies of msw, not only msw: `npm update @mswjs/interceptors tough-cookie`.
2. If the project commits `mockServiceWorker.js`, run `npx msw init` and commit the result. msw 3 does not do this on install. An old worker script keeps its old behaviour; msw prints only a warning that the versions differ.

## Requests that reach the real network

`server.listen({ onUnhandledFrame: 'error' })` is the right default, but these still leave the test with their headers, cookies and body. Each one is measured in `.github/check/claims/leaks.test.mjs`.

| Case | Blocked by `'error'`? | Rule |
|------|-----------------------|------|
| No handler matches | Yes | `rules/test-unhandled-request.md` |
| The v2 option name `onUnhandledRequest` in JavaScript | No: the option is ignored | `rules/setup-unhandled-frame-rename.md` |
| A matched handler returns nothing | No, and silent | `rules/test-unhandled-request.md` |
| The path looks like a static asset (`/users.json`) | No, and silent | `rules/test-unhandled-request.md` |
| A custom callback calls `defaults.error()` without a `throw` | No: it only prints | `references/server-api.md` |
| `passthrough()` and `fetch(bypass(request))` | No, by design | `rules/util-bypass-vs-passthrough.md` |

To prove that a suite is closed, run it without network access.

## What a production build ships

Measured with real Vite builds in `.github/check/claims/build.test.mjs`:

| Setup | Worker script in the build | Handlers and fixtures in the build |
|-------|----------------------------|------------------------------------|
| `import()` behind `import.meta.env.DEV`, with `msw/vite` | No | No |
| The same guard, with `mockServiceWorker.js` in `public/` | Yes | No |
| Static import, guard only around `worker.start()` | Only from `public/` | Yes |
| Runtime flag (`localStorage`, query string) | Only from `public/` | Yes |
| `virtual:msw` without a guard | Yes | Yes, if you add handlers |

A leftover worker script does nothing until a page registers it, so treat it as clean-up, not as a vulnerability. Fixtures in a public bundle are readable by everyone.

## Secrets in mocks

- Use invented tokens, names and card numbers in handlers. A build mistake or a public repository publishes them.
- `'warn'` and `'error'` print the request body to the console, and so to CI logs.
- Life-cycle listeners receive raw `Authorization` and `Set-Cookie` headers. Log the method and URL only.
- In the browser, msw stores mock cookies in `localStorage` in clear text; see `rules/response-use-httpresponse.md`.
