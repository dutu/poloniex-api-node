import assert from 'node:assert/strict'
import { generateKeyPairSync, verify } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import https from 'node:https'
import { beforeEach, describe, it } from 'node:test'
import { scheduler } from 'node:timers/promises'
import { stripVTControlCharacters } from 'node:util'
import Debug from 'debug'
import { ForeverWebSocket } from 'forever-websocket'
import Poloniex from 'poloniex-api-node'
import { checkWebSocket, socketOptions } from '../helpers/websocket.js'

const publicChannel = { channel: 'symbols', symbol: 'BTC_USDT' }
const privateChannel = { channel: 'balances', authenticate: true }
const hmacCredentials = { apiKey: 'test-key', apiSecret: 'test-secret' }
// Precomputed for GET\n/ws\nsignTimestamp=<timestamp> on open and reconnect.
const initialAuth = {
  key: 'test-key', signTimestamp: 1700000000000, signature: 'DsLesOsJLFNuHs8UZAbKMbf9V+ZKGdiIVdarvMouM54='
}
const reconnectAuth = {
  key: 'test-key', signTimestamp: 1700000000100, signature: 'pWCIU7bltupNZieQccAdoSI7RfkK+R+QWkYWSYlZD2k='
}

// Keep the real connection managers and event forwarding in forever-websocket.
function createSocket(t) {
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
  socket.open = () => {
    socket.readyState = 1
    socket.emit('open')
  }
  return socket
}

function mockSocket(t, ws) {
  const socket = createSocket(t)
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
    socket.open()
  })
  return socket
}

describe('WebSocket initialization', function () {
  it('opens both connections by default and supports deferred opening', function (t) {
    const connect = t.mock.method(ForeverWebSocket.prototype, 'connect', () => {})
    const polo = new Poloniex(hmacCredentials)
    polo.newPublicWebSocket()
    polo.newAuthenticatedWebSocket()
    assert.equal(connect.mock.callCount(), 2)
    polo.newPublicWebSocket({ automaticOpen: undefined })
    const pub = polo.newPublicWebSocket(socketOptions)
    const auth = polo.newAuthenticatedWebSocket(socketOptions)
    assert.equal(connect.mock.callCount(), 3)
    assert.equal(pub.readyState, undefined)
    assert.equal(auth.readyState, undefined)
    assert.equal(pub.url, 'wss://ws.poloniex.com/ws/public')
    assert.equal(auth.url, 'wss://ws.poloniex.com/ws/private')
  })

  const ed25519PrivateKey = generateKeyPairSync('ed25519').privateKey
  for (const [label, credentials, canAuthenticate] of [
    ['no credentials', {}, false],
    ['only an API key', { apiKey: hmacCredentials.apiKey }, false],
    ['only an API secret', { apiSecret: hmacCredentials.apiSecret }, false],
    ['only a private key', { ed25519PrivateKey }, false],
    ['Ed25519 credentials', { apiKey: 'ed25519-api-key', ed25519PrivateKey }, true],
    ['HMAC credentials', hmacCredentials, true],
    ['HMAC and Ed25519 credentials', { ...hmacCredentials, ed25519PrivateKey }, true]
  ]) {
    it(`checks private and public WebSocket availability with ${label}`, function (t) {
      const connect = t.mock.method(ForeverWebSocket.prototype, 'connect', () => {})
      const polo = new Poloniex(credentials)
      if (canAuthenticate) {
        assert.equal(polo.newAuthenticatedWebSocket().url, 'wss://ws.poloniex.com/ws/private')
      } else {
        const error = {
          name: 'Error',
          message: 'Private WebSocket authentication requires apiKey and either apiSecret or ed25519PrivateKey'
        }
        assert.throws(() => polo.newAuthenticatedWebSocket(), error)
        assert.throws(() => polo.newAuthenticatedWebSocket({ automaticOpen: false }), error)
      }

      const privateConnectCount = canAuthenticate ? 1 : 0
      assert.equal(connect.mock.callCount(), privateConnectCount)
      assert.equal(polo.newPublicWebSocket().url, 'wss://ws.poloniex.com/ws/public')
      assert.equal(connect.mock.callCount(), privateConnectCount + 1)
    })
  }

  it('forwards handshake options while keeping the private endpoint fixed', async function (t) {
    const request = t.mock.method(https, 'request', () => {
      throw new Error('Stop before opening a network connection')
    })
    const factory = t.mock.fn()
    const ws = new Poloniex(hmacCredentials).newAuthenticatedWebSocket({
      automaticOpen: false, reconnect: null, handshakeTimeout: 2500,
      createWebSocket: factory, createConnection: factory, followRedirects: true
    })
    await ws.connect()
    assert.equal(factory.mock.callCount(), 0)
    assert.equal(request.mock.callCount(), 1)
    const [options] = request.mock.calls[0].arguments
    assert.equal(options.host, 'ws.poloniex.com')
    assert.equal(options.path, '/ws/private')
    assert.equal(options.timeout, 2500)
    assert.equal(options.followRedirects, false)
    assert.notEqual(options.createConnection, factory)
  })

  it('sends only the default heartbeat on public connections and stops on close', async function (t) {
    t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
    const ws = new Poloniex().newPublicWebSocket({ automaticOpen: false })
    const socket = mockSocket(t, ws)
    await ws.connect()
    t.mock.timers.tick(19999)
    assert.equal(socket.send.mock.callCount(), 0)
    t.mock.timers.tick(1)
    assert.equal(socket.send.mock.callCount(), 1)
    assert.deepEqual(JSON.parse(socket.send.mock.calls[0].arguments[0]), { event: 'ping' })
    ws.close()
    t.mock.timers.tick(60000)
    assert.equal(socket.send.mock.callCount(), 1)
  })

  it('forwards custom ping and inactivity timeout without changing caller options', async function (t) {
    t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
    const options = Object.freeze({
      automaticOpen: false, reconnect: null, timeout: 1500,
      ping: Object.freeze({ interval: 1000, data: { event: 'custom' } })
    })
    const ws = new Poloniex().newPublicWebSocket(options)
    const socket = mockSocket(t, ws)
    await ws.connect()
    t.mock.timers.tick(1000)
    assert.equal(socket.send.mock.callCount(), 1)
    assert.deepEqual(JSON.parse(socket.send.mock.calls[0].arguments[0]), options.ping.data)
    t.mock.timers.tick(500)
    assert.equal(socket.close.mock.callCount(), 1)
    t.mock.timers.tick(60000)
    assert.equal(ws.connect.mock.callCount(), 1)
  })

  it('forwards connectTimeout for deferred connections', async function (t) {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const ws = new Poloniex().newPublicWebSocket({ automaticOpen: false, connectTimeout: 500, reconnect: null })
    const socket = createSocket(t)
    ws.updateOptions({ createWebSocket: () => socket })
    await ws.connect()
    t.mock.timers.tick(500)
    assert.equal(socket.terminate.mock.callCount(), 1)
  })

  it('uses HMAC on private connections and restores the heartbeat even with an Ed25519 REST key', async function (t) {
    t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: initialAuth.signTimestamp })
    const polo = new Poloniex({
      apiKey: 'test-key', apiSecret: 'test-secret', ed25519PrivateKey: generateKeyPairSync('ed25519').privateKey
    })
    const ws = polo.newAuthenticatedWebSocket({
      automaticOpen: false, reconnect: { initialDelay: 100, randomizeDelay: false }
    })
    const first = createSocket(t)
    const second = createSocket(t)
    const createWebSocket = t.mock.fn(() => second)
    createWebSocket.mock.mockImplementationOnce(() => first)
    ws.updateOptions({ createWebSocket })
    await ws.connect()
    first.open()
    first.close()
    t.mock.timers.tick(100)
    await scheduler.yield()
    second.open()

    for (const [socket, params] of [[first, initialAuth], [second, reconnectAuth]]) {
      assert.equal(socket.send.mock.callCount(), 1)
      assert.deepEqual(JSON.parse(socket.send.mock.calls[0].arguments[0]), {
        event: 'subscribe', channel: ['auth'], params
      })
    }
    t.mock.timers.tick(19999)
    assert.equal(second.send.mock.callCount(), 1)
    t.mock.timers.tick(1)
    assert.deepEqual(JSON.parse(second.send.mock.calls[1].arguments[0]), { event: 'ping' })
    ws.close()
    t.mock.timers.tick(60000)
    assert.equal(createWebSocket.mock.callCount(), 2)
  })

  it('sends a fresh Ed25519 signature on open and reconnect', async function (t) {
    t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: initialAuth.signTimestamp })
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
    const apiKey = 'ed25519-api-key'
    const ws = new Poloniex({ apiKey, ed25519PrivateKey: privateKey, recvWindow: 1500 })
      .newAuthenticatedWebSocket({
        automaticOpen: false, reconnect: { initialDelay: 100, randomizeDelay: false }
      })
    const first = createSocket(t)
    const second = createSocket(t)
    const createWebSocket = t.mock.fn(() => second)
    createWebSocket.mock.mockImplementationOnce(() => first)
    ws.updateOptions({ createWebSocket })
    await ws.connect()
    first.open()
    first.close()
    t.mock.timers.tick(100)
    await scheduler.yield()
    second.open()
    ws.close()

    for (const [socket, timestamp] of [[first, initialAuth.signTimestamp], [second, reconnectAuth.signTimestamp]]) {
      assert.equal(socket.send.mock.callCount(), 1)
      const message = JSON.parse(socket.send.mock.calls[0].arguments[0])
      const { signature } = message.params
      assert.deepEqual(message, {
        event: 'subscribe',
        channel: ['auth'],
        params: { key: apiKey, signTimestamp: timestamp, signature, signatureMethod: 'Ed25519' }
      })
      const payload = Buffer.from(`GET\n/ws\nsignTimestamp=${timestamp}`)
      const decodedSignature = Buffer.from(signature, 'base64')
      assert.equal(signature, decodedSignature.toString('base64'))
      assert.ok(verify(null, payload, publicKey, decodedSignature))
    }
  })

  it('disables the default heartbeat with ping: null', async function (t) {
    t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
    const ws = new Poloniex().newPublicWebSocket({ automaticOpen: false, ping: null })
    const socket = mockSocket(t, ws)
    await ws.connect()
    t.mock.timers.tick(60000)
    assert.equal(socket.send.mock.callCount(), 0)
    ws.close()
  })

  it('logs only lifecycle events without replacing send or adding an error listener', async function (t) {
    const namespaces = Debug.disable()
    t.after(() => Debug.enable(namespaces))
    const polo = new Poloniex({ apiKey: 'test-key', apiSecret: 'test-secret' })
    assert.deepEqual(polo.newPublicWebSocket(socketOptions).eventNames(), [])
    Debug.enable('plx:ws:*')
    const log = t.mock.method(Debug, 'log', () => {})
    for (const ws of [polo.newPublicWebSocket(socketOptions), polo.newAuthenticatedWebSocket(socketOptions)]) {
      assert.equal(ws.send, ForeverWebSocket.prototype.send)
      const socket = mockSocket(t, ws)
      await ws.connect()
      ws.send({ event: 'subscribe', channel: ['orders'] })
      socket.message({ channel: 'balances', data: 'sensitive' })
      assert.equal(ws.listenerCount('error'), 0)
      const onError = t.mock.fn()
      ws.once('error', onError)
      const error = new Error('sensitive')
      socket.emit('error', error)
      assert.equal(onError.mock.callCount(), 1)
      assert.equal(onError.mock.calls[0].arguments[0], error)
      socket.readyState = 3
      socket.emit('close', 1000, Buffer.from('sensitive'))
    }
    const messages = log.mock.calls.map(call => stripVTControlCharacters(call.arguments.join(' ')))
    assert.equal(messages.length, 4)
    for (const [index, label] of ['pub open', 'pub close', 'auth open', 'auth close'].entries()) {
      assert.ok(messages[index].includes('plx:ws:' + label))
    }
    assert.doesNotMatch(messages.join(' '), /test-key|test-secret|signature|subscribe|orders|balances|sensitive/)
  })
})

describe('WebSocket scenarios', function () {
  beforeEach(function (t) {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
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
    t.mock.method(Date, 'now', () => initialAuth.signTimestamp)
    const polo = new Poloniex({ apiKey: 'test-key', apiSecret: 'test-secret', recvWindow: 1500 })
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
    assert.deepEqual(socket.send.mock.calls.map(call => JSON.parse(call.arguments[0])), [
      { event: 'subscribe', channel: ['auth'], params: initialAuth },
      { event: 'subscribe', channel: ['balances'] }
    ])
  })

  it('rejects failed authentication without subscribing or exposing the response', async function (t) {
    const ws = new Poloniex(hmacCredentials).newAuthenticatedWebSocket(socketOptions)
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
    const ws = new Poloniex(hmacCredentials).newAuthenticatedWebSocket(socketOptions)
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
