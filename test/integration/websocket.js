import assert from 'node:assert/strict'
import { on, once } from 'node:events'
import { after, before, it } from 'node:test'

// Use the underlying socket for cancellable waits. forever-websocket does
// not reliably remove listeners through its removeListener() method.
export function testWebSocket(connect, subscriptionTest, subscribe) {
  let ws

  before(function () {
    ws = connect()
    // Handle errors between waits as well as during teardown.
    ws.on('error', () => {})
  })

  after(function () {
    if (ws && ws.readyState !== 3) ws.terminate()
  })

  it('should connect and emit open', async function (t) {
    await once(ws.ws, 'open', { signal: t.signal })
    assert.equal(ws.readyState, 1)
  })

  async function waitForMessage(matches, signal) {
    assert.equal(ws.readyState, 1)
    for await (const [message] of on(ws.ws, 'message', { signal, close: ['close'] })) {
      let data
      try {
        data = JSON.parse(message)
      } catch {
        assert.fail('Invalid WebSocket JSON')
      }
      if (matches(data)) return
    }
    assert.fail('WebSocket closed before the expected message')
  }

  it(subscriptionTest, async function (t) {
    await subscribe(ws, matches => waitForMessage(matches, t.signal))
  })

  // Task 4: the server can close around the first automatic ping (30s).
  // The shared connection then also makes the explicit close test fail.
  it('should receive pong messages', async function (t) {
    await waitForMessage(data => data.event === 'pong', t.signal)
  })

  it('can be closed', async function (t) {
    assert.equal(ws.readyState, 1)
    const closed = once(ws.ws, 'close', { signal: t.signal })
    ws.close()
    await closed
    assert.equal(ws.readyState, 3)
  })
}
