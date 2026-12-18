import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { beforeEach, describe, it } from 'node:test'
import { scheduler } from 'node:timers/promises'
import Debug from 'debug'
import { ForeverWebSocket } from 'forever-websocket'
import Poloniex from 'poloniex-api-node'
import { checkWebSocket, socketOptions } from '../helpers/websocket.js'

const publicChannel = { channel: 'symbols', symbol: 'BTC_USDT' }
const privateChannel = { channel: 'balances', authenticate: true }

// Keep the real connection managers and event forwarding in forever-websocket.
function mockSocket(t, ws) {
  const socket = new EventEmitter()
  socket.addEventListener = (event, listener, options) => {
    if (options?.once) socket.once(event, listener)
    else socket.on(event, listener)
  }
  socket.removeEventListener = socket.off
  socket.readyState = 0
  socket.send = t.mock.fn(data => socket.emit('sent', JSON.parse(data)))
  socket.message = data => socket.emit('message', Buffer.from(JSON.stringify(data)))
  socket.close = t.mock.fn(() => {
    socket.readyState = 3
    socket.emit('close', 1000, Buffer.alloc(0))
  })
  socket.terminate = t.mock.fn(() => socket.close())
  const createWebSocket = t.mock.fn(() => socket)
  ws.updateOptions({ createWebSocket })

  const registrations = [t.mock.method(ws, 'on'), t.mock.method(ws, 'once')]
  t.after(() => {
    assert.equal(socket.readyState, 3)
    assert.equal(createWebSocket.mock.callCount(), 1)
    for (const { arguments: [event, listener] } of registrations.flatMap(method => method.mock.calls)) {
      assert.ok(!ws.listeners(event).includes(listener), `Leaked wrapper ${event} listener`)
      assert.ok(!socket.listeners(event).includes(listener), `Leaked socket ${event} listener`)
    }
  })
  const connect = ws.connect.bind(ws)
  t.mock.method(ws, 'connect', async () => {
    await connect()
    socket.readyState = 1
    socket.emit('open')
  })
  return socket
}

describe('WebSocket initialization', function () {
  it('opens both connections by default and supports deferred opening', function (t) {
    const connect = t.mock.method(ForeverWebSocket.prototype, 'connect', () => {})
    const polo = new Poloniex()
    polo.newPublicWebSocket()
    polo.newAuthenticatedWebSocket()
    assert.equal(connect.mock.callCount(), 2)
    const pub = polo.newPublicWebSocket(socketOptions)
    const auth = polo.newAuthenticatedWebSocket(socketOptions)
    assert.equal(connect.mock.callCount(), 2)
    assert.equal(pub.readyState, undefined)
    assert.equal(auth.readyState, undefined)
    assert.equal(pub.url, 'wss://ws.poloniex.com/ws/public')
    assert.equal(auth.url, 'wss://ws.poloniex.com/ws/private')
  })

  it('sends the default public heartbeat after 30 seconds and stops on close', async function (t) {
    t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
    const ws = new Poloniex().newPublicWebSocket({ automaticOpen: false })
    const socket = mockSocket(t, ws)
    try {
      await ws.connect()
      t.mock.timers.tick(29999)
      assert.equal(socket.send.mock.callCount(), 0)
      t.mock.timers.tick(1)
      assert.equal(socket.send.mock.callCount(), 1)
      assert.deepEqual(JSON.parse(socket.send.mock.calls[0].arguments[0]), { event: 'ping' })
    } finally {
      ws.close()
    }
    t.mock.timers.tick(60000)
    assert.equal(socket.send.mock.callCount(), 1)
  })
})

describe('WebSocket scenarios', function () {
  beforeEach(function (t) {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
    const namespaces = Debug.disable()
    Debug.enable(namespaces + ',-plx:ws:auth')
    t.after(() => Debug.enable(namespaces))
  })

  it('ignores unrelated messages and closes after subscription and pong', async function (t) {
    const ws = new Poloniex().newPublicWebSocket(socketOptions)
    const socket = mockSocket(t, ws)
    socket.once('sent', () => {
      socket.message({ event: 'subscribe', channel: 'ticker', symbols: ['BTC_USDT'] })
      socket.message({ event: 'subscribe', channel: 'symbols', symbols: ['ETH_USDT'] })
      socket.message({ event: 'subscribe', channel: 'symbols', symbols: ['BTC_USDT'] })
      socket.message({ event: 'pong' })
    })
    await checkWebSocket(ws, t.signal, publicChannel)
    assert.equal(socket.send.mock.callCount(), 1)
    assert.deepEqual(JSON.parse(socket.send.mock.calls[0].arguments[0]), {
      event: 'subscribe', channel: ['symbols'], symbols: ['BTC_USDT']
    })
    assert.equal(socket.close.mock.callCount(), 1)
    assert.equal(socket.terminate.mock.callCount(), 0)
  })

  it('authenticates on open before subscribing to balances', async function (t) {
    const signTimestamp = 1700000000000
    t.mock.method(Date, 'now', () => signTimestamp)
    const polo = new Poloniex({ apiKey: 'test-key', apiSecret: 'test-secret' })
    const ws = polo.newAuthenticatedWebSocket(socketOptions)
    const socket = mockSocket(t, ws)
    socket.once('sent', () => {
      socket.message({ channel: 'auth', data: { success: true } })
      socket.once('sent', () => {
        socket.message({ event: 'subscribe', channel: 'balances' })
        socket.message({ event: 'pong' })
      })
    })
    await checkWebSocket(ws, t.signal, privateChannel)
    const signature = createHmac('sha256', 'test-secret')
      .update(`GET\n/ws\nsignTimestamp=${signTimestamp}`).digest('base64')
    assert.deepEqual(socket.send.mock.calls.map(call => JSON.parse(call.arguments[0])), [
      { event: 'subscribe', channel: ['auth'], params: { key: 'test-key', signTimestamp, signature } },
      { event: 'subscribe', channel: ['balances'] }
    ])
  })

  it('rejects failed authentication without subscribing or exposing the response', async function (t) {
    const ws = new Poloniex().newAuthenticatedWebSocket(socketOptions)
    const socket = mockSocket(t, ws)
    socket.once('sent', () => socket.message({ channel: 'auth', data: { success: false, reason: 'sensitive' } }))
    await assert.rejects(checkWebSocket(ws, t.signal, privateChannel), { message: 'WebSocket authentication failed' })
    assert.equal(socket.send.mock.callCount(), 1)
    assert.equal(socket.terminate.mock.callCount(), 1)
  })

  it('rejects an unexpected close without closing twice', async function (t) {
    const ws = new Poloniex().newPublicWebSocket(socketOptions)
    const socket = mockSocket(t, ws)
    socket.once('sent', () => socket.close())
    await assert.rejects(checkWebSocket(ws, t.signal, publicChannel), /closed unexpectedly \(1000\) during symbols subscription/)
    assert.equal(socket.close.mock.callCount(), 1)
    assert.equal(socket.terminate.mock.callCount(), 0)
  })

  it('reports private socket errors without leaking details', async function (t) {
    const ws = new Poloniex().newAuthenticatedWebSocket(socketOptions)
    const socket = mockSocket(t, ws)
    socket.once('sent', () => {
      socket.message({ channel: 'auth', data: { success: true } })
      socket.once('sent', () => socket.emit('error', new Error('sensitive')))
    })
    await assert.rejects(checkWebSocket(ws, t.signal, privateChannel), {
      message: 'WebSocket error during balances subscription'
    })
    assert.equal(socket.terminate.mock.callCount(), 1)
  })

  it('times out when only unrelated confirmations arrive', async function (t) {
    const ws = new Poloniex().newPublicWebSocket(socketOptions)
    const socket = mockSocket(t, ws)
    const sent = once(socket, 'sent')
    const result = checkWebSocket(ws, t.signal, publicChannel)
    await sent
    socket.message({ event: 'subscribe', channel: 'symbols', symbols: ['ETH_USDT'] })
    socket.message({ event: 'pong' })
    // Let the message iterator process both frames before advancing the clock.
    await scheduler.yield()
    t.mock.timers.tick(10000)
    await assert.rejects(result, /timed out during symbols subscription/)
    assert.equal(socket.terminate.mock.callCount(), 1)
    t.mock.timers.tick(60000)
  })

  it('terminates a stalled close handshake', async function (t) {
    const ws = new Poloniex().newPublicWebSocket(socketOptions)
    const socket = mockSocket(t, ws)
    const closing = once(socket, 'closing')
    socket.close.mock.mockImplementationOnce(() => {
      socket.readyState = 2
      socket.emit('closing')
    })
    socket.once('sent', () => {
      socket.message({ event: 'subscribe', channel: 'symbols', symbols: ['BTC_USDT'] })
      socket.message({ event: 'pong' })
    })
    const result = checkWebSocket(ws, t.signal, publicChannel)
    await closing
    t.mock.timers.tick(3000)
    await assert.rejects(result, /timed out during close handshake/)
    assert.equal(socket.terminate.mock.callCount(), 1)
  })

  it('cleans up when the test is cancelled during a subscription', async function (t) {
    const ws = new Poloniex().newPublicWebSocket(socketOptions)
    const socket = mockSocket(t, ws)
    const controller = new AbortController()
    socket.once('sent', () => controller.abort())
    await assert.rejects(checkWebSocket(ws, controller.signal, publicChannel), /cancelled during symbols subscription/)
    assert.equal(socket.terminate.mock.callCount(), 1)
  })
})
