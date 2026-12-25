---
title: Organize Mocks in `src/mocks/` with Separate Handler, Server, and Worker Files
impact: HIGH
description: Keep shared handlers in `handlers.ts`, server setup in `node.ts`, and worker setup in `browser.ts`. Avoid inline handlers in test files.
tags: setup, organization, handlers, node, browser, file-structure
---

# Organize Mocks in `src/mocks/`

## Problem

Developers define handlers inline in every test file, duplicating mock definitions and making it impossible to maintain consistent mock behavior across the test suite.

## Incorrect

```typescript
// test/user.test.ts — handlers defined inline
const server = setupServer(
  http.get('/api/user', () => HttpResponse.json({ name: 'John' })),
  http.get('/api/posts', () => HttpResponse.json([])),
)
```

```typescript
// test/posts.test.ts — same handlers duplicated
const server = setupServer(
  http.get('/api/user', () => HttpResponse.json({ name: 'John' })),
  http.get('/api/posts', () => HttpResponse.json([{ id: 1 }])),
)
```

## Correct

```
src/mocks/
├── handlers.ts    # Shared happy-path handlers
├── node.ts        # Server setup for tests / SSR
└── browser.ts     # Worker setup for Storybook / dev
```

```typescript
// src/mocks/handlers.ts
import { http, HttpResponse } from 'msw/http'

export const handlers = [
  http.get('/api/user', () => {
    return HttpResponse.json({ name: 'John' })
  }),
  http.get('/api/posts', () => {
    return HttpResponse.json([{ id: 1, title: 'First Post' }])
  }),
]
```

```typescript
// src/mocks/node.ts
import { setupServer } from 'msw/node'
import { handlers } from './handlers'

export const server = setupServer(...handlers)
```

Browser setup needs one extra step: the worker script must exist on disk before `worker.start()` will work.

```bash
npx msw init <PUBLIC_DIR> --save
```

This copies `mockServiceWorker.js` into your public directory — commit it, and verify it is served at `/mockServiceWorker.js`. The `--save` flag records `msw.workerDirectory` in `package.json`, so that a later `npx msw init` with no arguments copies to the same place. msw 3 has no postinstall script (msw 2 had one): installing a new msw leaves the old worker in place, without its fixes. Run `npx msw init` after every msw upgrade and commit the result.

On Vite projects, the `msw/vite` plugin (v3) serves the worker script instead — no init step needed, and the script always matches the installed msw. Delete `public/mockServiceWorker.js` when you move to the plugin: Vite copies everything in `public/` into the production build. Import `virtual:msw` only behind `import.meta.env.DEV`: without the guard, the production build contains the worker script and the handlers. `msw({ mode: 'worker-only' })` always emits the worker script.

```typescript
// src/mocks/browser.ts
import { setupWorker } from 'msw/browser'
import { handlers } from './handlers'

export const worker = setupWorker(...handlers)
```

```typescript
// test/user.test.ts — uses shared server, overrides only what's needed
import { http, HttpResponse } from 'msw/http'
import { server } from '../src/mocks/node'

test('shows error state', () => {
  server.use(
    http.get('/api/user', () => new HttpResponse(null, { status: 500 }))
  )
  // ...
})
```

## Why

Centralizing handlers ensures consistent mock behavior across tests, Storybook, and development. The `handlers.ts` file defines happy-path defaults; individual tests use `server.use()` to override only the endpoints they need for error or edge-case scenarios. This eliminates duplication and makes updating API mocks a single-file change.
