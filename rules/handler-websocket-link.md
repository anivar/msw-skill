---
title: Mock WebSocket with `ws.link()`, and Name Its Two `connection` Events Correctly
impact: HIGH
description: A WebSocket mock is a `ws.link(url)` whose `addEventListener('connection')` gets each client. The life-cycle event on `server.events` is `websocket:connection` in v3; the link's own event keeps the name `connection`.
tags: handler, websocket, ws, link, connection, events, v3
---

# Mock WebSocket with `ws.link()`

## Problem

A WebSocket is not a request, so `http.get('wss://...')` never matches it. In v3 there are two events with similar names: the link's own `connection` event, where the mock talks to the client, and the `websocket:connection` life-cycle event on `server.events`, which only observes. v2 code that listens to `server.events.on('connection', ...)` is never called on msw 3.

## Incorrect

```typescript
import { http, HttpResponse } from 'msw/http'
import { setupServer } from 'msw/node'

// BUG: an HTTP handler never sees a WebSocket connection
const handlers = [
  http.get('wss://chat.example.com', () => HttpResponse.text('hello')),
]
const server = setupServer(...handlers)

// BUG: msw 3 renamed this life-cycle event to 'websocket:connection'
// @ts-expect-error msw 3 renamed the 'connection' event to 'websocket:connection'
server.events.on('connection', () => {})
```

## Correct

```typescript
import { ws } from 'msw/ws'
import { setupServer } from 'msw/node'

const chat = ws.link('wss://chat.example.com')

export const handlers = [
  // The link's own event: one call per client that connects
  chat.addEventListener('connection', ({ client }) => {
    client.send('welcome')
    client.addEventListener('message', (event) => {
      client.send(`echo: ${event.data}`)
    })
  }),
]

const server = setupServer(...handlers)

// The life-cycle event: observe connections, for example to assert one happened
server.events.on('websocket:connection', () => {
  // ...
})
```

## Why

`ws.link(url)` intercepts `WebSocket` connections to that URL; without `server.connect()` inside the handler, the handler is the server. Per-test overrides work as for HTTP: `server.use(chat.addEventListener('connection', ...))` in a test, removed by `resetHandlers()`. `onUnhandledFrame: 'error'` covers WebSocket connections too, so a connection with no matching link fails the test instead of reaching the network. See `references/handler-api.md` for the `client` and `server` members.
