# Test Patterns Reference

## Table of Contents

- [Setup for Vitest](#setup-for-vitest)
- [Setup for Jest](#setup-for-jest)
- [Per-Test Overrides](#per-test-overrides)
- [Concurrent Test Isolation](#concurrent-test-isolation)
- [Handler Organization](#handler-organization)
- [Higher-Order Resolvers](#higher-order-resolvers)
- [Dynamic Mock Scenarios](#dynamic-mock-scenarios)
- [Cache Clearing for React Query / SWR / Apollo](#cache-clearing)
- [Conditional Browser Mocking](#conditional-browser-mocking)

## Setup for Vitest

```typescript
// vitest.setup.ts
import { beforeAll, afterEach, afterAll } from 'vitest'
import { server } from './src/mocks/node'

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())
```

```typescript
// vitest.config.ts
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    setupFiles: ['./vitest.setup.ts'],
  },
})
```

## Setup for Jest

msw 3 is ESM-only, and Jest's default CommonJS runtime cannot `require()` it. The CommonJS setup that worked for msw 2 fails before any test runs:

```text
Must use import to load ES Module: node_modules/msw/lib/node/index.js
```

Pick one of two routes (measured with Jest 30.5.2, jest-fixed-jsdom 0.0.11, msw 3.0.13 and @mswjs/interceptors 0.45.16):

| Node.js | Route | What changes |
|---------|-------|--------------|
| 24.9 or later | Jest `require()`s the ES module itself | Run Jest with `NODE_OPTIONS=--experimental-vm-modules`; the config and setup files stay CommonJS |
| 22 | Native ESM in Jest | `"type": "module"` (or `.mjs` files), `transform: {}` in the config, `import` syntax, and the same `NODE_OPTIONS` flag |

Without the flag, neither route loads msw. On Node.js 22 the flag alone is not enough: the files that import msw must be ES modules.

```javascript
// jest.config.js (Node.js 24.9+, CommonJS project)
// npm i -D jest-fixed-jsdom
module.exports = {
  setupFiles: ['./jest.polyfills.js'],
  setupFilesAfterEnv: ['./jest.setup.js'],
  // jest-environment-jsdom replaces Node.js globals with polyfills and drops TextEncoder and
  // fetch, which msw needs ("ReferenceError: TextEncoder is not defined"). jest-fixed-jsdom is
  // jsdom with most Node.js globals put back, and it sets the export conditions msw/node needs.
  testEnvironment: 'jest-fixed-jsdom',
}
```

```json
{
  "scripts": {
    "test": "NODE_OPTIONS=--experimental-vm-modules jest"
  }
}
```

```javascript
// jest.config.js (Node.js 22, "type": "module" in package.json)
export default {
  setupFiles: ['./jest.polyfills.js'],
  setupFilesAfterEnv: ['./jest.setup.js'],
  testEnvironment: 'jest-fixed-jsdom',
  transform: {}, // no transform: Jest loads the files as ES modules
}
```

```javascript
// jest.polyfills.js — with "type": "module", import the two functions from 'node:timers' instead
const { setImmediate, clearImmediate } = require('node:timers')
Object.assign(globalThis, { setImmediate, clearImmediate })
```

`jest-fixed-jsdom` 0.0.11 does not put `setImmediate` back, and @mswjs/interceptors 0.45.16 needs it to send a response body. Without the polyfill file, a mocked `fetch` never resolves and the test times out with `ReferenceError: setImmediate is not defined`. An older msw 3 does not avoid this: a fresh install of msw 3.0.8 gets the same interceptors version.

```typescript
// jest.setup.js — the same file on both routes, as an ES module
import { server } from './src/mocks/node'

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())
```

A Node-only suite (no DOM) uses `testEnvironment: 'node'` and needs no jsdom package and no polyfill file. TypeScript test files on the native ESM route need a transform that keeps ESM, such as `ts-jest` with `useESM`. Upstream calls `jest-fixed-jsdom` a workaround and recommends Vitest, which needs none of this.

## Per-Test Overrides

Use `server.use()` to add handlers that only last until `resetHandlers()` runs in `afterEach`.

### Override for error state

```tsx
test('shows error when API fails', async () => {
  server.use(
    http.get('/api/user', () => {
      return new HttpResponse(null, { status: 500 })
    })
  )

  render(<UserProfile />)
  await waitFor(() => {
    expect(screen.getByText('Something went wrong')).toBeInTheDocument()
  })
})
```

### Override for empty state

```tsx
test('shows empty state', async () => {
  server.use(
    http.get('/api/posts', () => HttpResponse.json([]))
  )

  render(<PostList />)
  await waitFor(() => {
    expect(screen.getByText('No posts yet')).toBeInTheDocument()
  })
})
```

### Override for slow response (loading state)

```tsx
import { delay } from 'msw/utils/delay'
import { http, HttpResponse } from 'msw/http'

test('shows loading state', async () => {
  server.use(
    http.get('/api/user', async () => {
      await delay('infinite')
      return HttpResponse.json({ name: 'John' })
    })
  )

  render(<UserProfile />)
  expect(screen.getByText('Loading...')).toBeInTheDocument()
})
```

### One-time override for retry testing

```tsx
test('retries after failure', async () => {
  server.use(
    // First request fails, then handler is consumed
    http.get('/api/data', () => {
      return new HttpResponse(null, { status: 500 })
    }, { once: true })
  )
  // After one-time handler consumed, default handler responds with success

  render(<DataLoader />)
  await waitFor(() => {
    expect(screen.getByText('Data loaded')).toBeInTheDocument()
  })
})
```

## Concurrent Test Isolation

Use `server.boundary()` to prevent handler leakage between concurrent tests:

```typescript
it.concurrent('admin flow', server.boundary(async () => {
  server.use(
    http.get('/api/me', () => HttpResponse.json({ role: 'admin' }))
  )
  // Only this test sees the admin override
}))

it.concurrent('guest flow', server.boundary(async () => {
  server.use(
    http.get('/api/me', () => HttpResponse.json({ role: 'guest' }))
  )
  // Only this test sees the guest override
}))
```

## Handler Organization

Recommended directory structure:

```
src/mocks/
├── handlers.ts          # Aggregates and exports all handlers
├── handlers/
│   ├── user.ts          # User-related handlers
│   ├── posts.ts         # Post-related handlers
│   └── auth.ts          # Auth-related handlers
├── node.ts              # setupServer(...handlers)
└── browser.ts           # setupWorker(...handlers)
```

### handlers/user.ts

```typescript
import { http, HttpResponse } from 'msw/http'

export const userHandlers = [
  http.get('/api/users', () => {
    return HttpResponse.json([
      { id: '1', name: 'John' },
      { id: '2', name: 'Jane' },
    ])
  }),

  http.get('/api/users/:id', ({ params }) => {
    return HttpResponse.json({ id: params.id, name: 'John' })
  }),

  http.post('/api/users', async ({ request }) => {
    const body = await request.json()
    return HttpResponse.json(body, { status: 201 })
  }),
]
```

### handlers.ts

```typescript
import { userHandlers } from './handlers/user'
import { postHandlers } from './handlers/posts'
import { authHandlers } from './handlers/auth'

export const handlers = [
  ...authHandlers,
  ...userHandlers,
  ...postHandlers,
]
```

## Higher-Order Resolvers

Factory functions for reusable response patterns:

### Authentication wrapper

```typescript
import { http, HttpResponse, type HttpResponseResolver } from 'msw/http'

function withAuth(resolver: HttpResponseResolver): HttpResponseResolver {
  return async (info) => {
    const token = info.request.headers.get('Authorization')
    if (!token) {
      return new HttpResponse(null, { status: 401 })
    }
    return resolver(info)
  }
}

// Usage
http.get('/api/profile', withAuth(({ request }) => {
  return HttpResponse.json({ name: 'John' })
}))
```

### Paginated response wrapper

```typescript
function withPagination<T>(items: T[]): HttpResponseResolver {
  return ({ request }) => {
    const url = new URL(request.url)
    const page = Number(url.searchParams.get('page') ?? '1')
    const limit = Number(url.searchParams.get('limit') ?? '10')
    const start = (page - 1) * limit
    const paginatedItems = items.slice(start, start + limit)

    return HttpResponse.json({
      data: paginatedItems,
      total: items.length,
      page,
      totalPages: Math.ceil(items.length / limit),
    })
  }
}

http.get('/api/posts', withPagination(allPosts))
```

## Dynamic Mock Scenarios

Create scenario-specific handler sets for reuse across tests:

```typescript
function createUserHandlers(scenario: 'happy' | 'error' | 'empty') {
  switch (scenario) {
    case 'happy':
      return http.get('/api/user', () =>
        HttpResponse.json({ name: 'John', email: 'john@example.com' }))
    case 'error':
      return http.get('/api/user', () =>
        new HttpResponse(null, { status: 500 }))
    case 'empty':
      return http.get('/api/user', () =>
        new HttpResponse(null, { status: 404 }))
  }
}

test('error scenario', async () => {
  server.use(createUserHandlers('error'))
  // ...
})
```

### Multi-endpoint scenario

```typescript
function createScenario(scenario: 'authenticated' | 'anonymous') {
  if (scenario === 'authenticated') {
    return [
      http.get('/api/me', () => HttpResponse.json({ id: '1', name: 'John' })),
      http.get('/api/settings', () => HttpResponse.json({ theme: 'dark' })),
    ]
  }
  return [
    http.get('/api/me', () => new HttpResponse(null, { status: 401 })),
  ]
}

test('authenticated dashboard', async () => {
  server.use(...createScenario('authenticated'))
  // ...
})
```

## Cache Clearing

### React Query

Create a fresh `QueryClient` per test to avoid stale cache:

```tsx
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

function renderWithClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>
  )
}
```

### SWR

Use `SWRConfig` with a fresh cache per test:

```tsx
import { SWRConfig } from 'swr'

function renderWithSWR(ui: React.ReactElement) {
  return render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      {ui}
    </SWRConfig>
  )
}
```

### Apollo Client

Create a fresh `InMemoryCache` per test:

```tsx
import { ApolloClient, HttpLink, InMemoryCache } from '@apollo/client'
import { ApolloProvider } from '@apollo/client/react'

function renderWithApollo(ui: React.ReactElement) {
  const client = new ApolloClient({
    link: new HttpLink({ uri: '/graphql' }),
    cache: new InMemoryCache(),
  })
  return render(
    <ApolloProvider client={client}>{ui}</ApolloProvider>
  )
}
```

In Apollo Client 4, `ApolloProvider` is exported from `@apollo/client/react`, not from `@apollo/client`. The client takes an `HttpLink`: it ignores a `uri` option, and its queries then fail.

## Conditional Browser Mocking

Browser mocking needs the worker script served at `/mockServiceWorker.js`. On Vite, add the `msw/vite` plugin (v3), which serves it. Use Vite 6.4.6, 7.3.8, 8.1.7, 8.2.6, 8.3.7 or later: on older versions, anyone who can reach a dev server started with `--host` can run code on your machine (CVE-2026-140097, known to be exploited). Elsewhere, run `npx msw init <PUBLIC_DIR> --save` and commit the generated `mockServiceWorker.js`; run `npx msw init` again after every msw upgrade (see `rules/setup-file-organization.md`). Without either, `worker.start()` fails because the registration 404s.

Enable mocking only in development:

```tsx
// src/main.tsx
async function enableMocking() {
  if (!import.meta.env.DEV) { // Vite; with webpack, process.env.NODE_ENV !== 'development'
    return
  }
  const { worker } = await import('./mocks/browser')
  return worker.start({ onUnhandledFrame: 'bypass' })
}

enableMocking().then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(<App />)
})
```

Keep the `import()` itself behind the build-time check. A static import of `./mocks/browser`, or a runtime flag such as `localStorage.mocks`, puts the handlers and their fixture data in the production bundle, also when `worker.start()` never runs (`.github/check/claims/build.test.mjs`).

### In Storybook

```typescript
// .storybook/preview.ts
import { setupWorker } from 'msw/browser'
import { mswLoader } from 'msw-storybook-addon/csf3'
import { handlers } from '../src/mocks/handlers'

export default {
  loaders: [
    mswLoader(async () => {
      const worker = setupWorker(...handlers)
      await worker.start({ onUnhandledFrame: 'bypass' })
      return worker
    }),
  ],
}
```

Install `msw-storybook-addon@3.0.3` exactly: 3.0.4 declares the peer range `msw ^2.0.0`, so npm refuses it beside msw 3 (ERESOLVE). Use Storybook 8.6.19, 9.1.21, 10.6.2 or a stable 11: older dev servers let a website you visit inject code (GHSA-f2ph-cmg5-wxc8).

msw-storybook-addon 3 has no `initialize()` export. In CSF 3.0, pass a setup function to `mswLoader` from `msw-storybook-addon/csf3`. The addon deprecates this CSF 3.0 loader API. With CSF Next, pass the same function to the default export: `definePreview({ addons: [addonMsw(setup)] })`. Handlers given to `setupWorker()` stay active when the addon resets handlers between stories. The addon README still passes `onUnhandledRequest`; msw 3 renamed that option to `onUnhandledFrame`.
