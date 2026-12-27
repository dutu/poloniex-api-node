import assert from 'node:assert/strict'
import { on } from 'node:events'

// Keep live tests short. Unit tests check the production interval with a mock clock.
const pingInterval = 2000
const closeTimeout = 3000

export const socketOptions = {
  automaticOpen: false,
  reconnect: null,
  ping: { interval: pingInterval, data: { event: 'ping' } }
}

export const scenarioTimeout = 45000

export async function checkWebSocket(ws, signal, { channel, symbol, authenticate = false }) {
  const opened = Promise.withResolvers()
  const closed = Promise.withResolvers()
  const failed = Promise.withResolvers()
  let operation = 'opening'
  let closing = false

  function fail(reason) {
    failed.reject(new Error(`WebSocket ${reason} during ${operation}`))
  }

  function onClose(code) {
    // Capture the state before forever-websocket releases the closed transport.
    closed.resolve({ code, readyState: ws.readyState })
    if (!closing) fail(`closed unexpectedly (${code})`)
  }

  const onError = () => fail('error')
  const onAbort = () => fail('cancelled')
  ws.once('open', opened.resolve)
  ws.once('close', onClose)
  ws.on('error', onError)
  signal.addEventListener('abort', onAbort, { once: true })
  // Buffer even an immediate authentication reply from the open handler.
  const messages = on(ws, 'message')

  async function wait(label, action, timeout = 10000) {
    operation = label
    const timer = setTimeout(() => fail('timed out'), timeout)
    try {
      return await Promise.race([failed.promise, action()])
    } finally {
      clearTimeout(timer)
    }
  }

  async function receive(matches) {
    while (true) {
      // Never include raw errors, JSON or account data in test diagnostics.
      const { value, done } = await messages.next().catch(() => {
        throw new Error(`WebSocket error during ${operation}`)
      })
      if (done) return
      let data
      try {
        data = JSON.parse(value[0])
      } catch {
        assert.fail(`Invalid WebSocket JSON during ${operation}`)
      }
      if (data?.event === 'error') assert.fail(`WebSocket rejected ${operation}`)
      if (matches(data)) return data
    }
  }

  try {
    await wait('opening', () => Promise.all([ws.connect(), opened.promise]))
    assert.equal(ws.readyState, 1, 'WebSocket did not open')

    if (authenticate) {
      const auth = await wait('authentication', () => receive(data => data?.channel === 'auth'))
      assert.ok(auth.data?.success === true, 'WebSocket authentication failed')
    }

    await wait(`${channel} subscription`, () => {
      const subscription = { event: 'subscribe', channel: [channel] }
      if (symbol) subscription.symbols = [symbol]
      ws.send(subscription)
      return receive(data => data?.event === 'subscribe' && data.channel === channel &&
        (!symbol || (Array.isArray(data.symbols) && data.symbols.includes(symbol))))
    })
    await wait('heartbeat pong', () => receive(data => data?.event === 'pong'), pingInterval + 5000)

    const { code, readyState } = await wait('close handshake', () => {
      closing = true
      ws.close(1000)
      return closed.promise
    }, closeTimeout)
    assert.ok(code === 1000 || code === 1005, `Unexpected WebSocket close code ${code}`)
    assert.equal(readyState, 3, 'WebSocket did not close')
  } finally {
    signal.removeEventListener('abort', onAbort)
    ws.off('open', opened.resolve)
    await messages.return()
    // A failed handshake can emit an asynchronous error before close.
    let timer
    try {
      if (ws.readyState !== undefined && ws.readyState !== 3) {
        timer = setTimeout(() => closed.reject(new Error('WebSocket teardown timed out')), closeTimeout)
        ws.terminate()
        await closed.promise
      }
    } finally {
      clearTimeout(timer)
      ws.off('close', onClose)
      ws.off('error', onError)
    }
  }
}
