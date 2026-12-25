---
title: Rename `onUnhandledRequest` to `onUnhandledFrame` Everywhere
impact: CRITICAL
description: msw 3 has no `onUnhandledRequest` option. TypeScript rejects it; plain JavaScript ignores it, so the default `'warn'` applies and unhandled requests reach the real network while the suite stays green.
tags: setup, onUnhandledFrame, onUnhandledRequest, migration, v3, strictness
---

# Rename `onUnhandledRequest` to `onUnhandledFrame`

## Problem

v2 code sets `server.listen({ onUnhandledRequest: 'error' })`. msw 3 renamed the option, because it now covers WebSocket connections as well as requests, and the old name is not an alias. A TypeScript project gets a type error (TS2353). A JavaScript setup file gets nothing: msw ignores the unknown key, applies `'warn'`, and a missing handler sends the request to the real network. Storybook addon READMEs and older guides still show the old name.

## Incorrect

```typescript
import { setupServer } from 'msw/node'

const server = setupServer()

// BUG: msw 3 ignores this key in JavaScript; the default 'warn' applies
// @ts-expect-error msw 3 renamed onUnhandledRequest to onUnhandledFrame
server.listen({ onUnhandledRequest: 'error' })
```

## Correct

```typescript
import { setupServer } from 'msw/node'

const server = setupServer()

server.listen({ onUnhandledFrame: 'error' })
```

## Why

Search the whole repository when upgrading, including JavaScript setup files, Storybook previews (`.storybook/preview.*`) and `worker.start()` calls: `grep -rn onUnhandledRequest`. The custom callback changed shape at the same time, from `(request, print)` to one `{ frame, defaults }` object; see `test-unhandled-request.md` and `references/server-api.md`. The claims check measures the ignored key on msw 3.0.13 (`.github/check/claims/unhandled.test.mjs`).
