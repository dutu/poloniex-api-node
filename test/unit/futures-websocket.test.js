import assert from 'node:assert/strict'
import { generateKeyPairSync, verify } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { it } from 'node:test'
import { scheduler } from 'node:timers/promises'
import { ForeverWebSocket } from 'forever-websocket'
import { PoloniexFutures } from 'poloniex-api-node'

const credentials = { apiKey: 'test-key', apiSecret: 'test-secret' }

function createSocket(t) {
  const socket = new EventEmitter()
  socket.addEventListener = (event, listener, options) => {
    if (options?.once) socket.once(event, listener)
    else socket.on(event, listener)
  }
  socket.removeEventListener = socket.off
  socket.readyState = 0
  socket.send = t.mock.fn()
  socket.open = () => {
    socket.readyState = 1
    socket.emit('open')
  }
  socket.close = () => {
    socket.readyState = 3
    socket.emit('close', 1000, Buffer.alloc(0))
  }
  socket.terminate = socket.close
  return socket
}

it('opens Futures sockets by default and requires credentials only for private sockets', function (t) {
  const connect = t.mock.method(ForeverWebSocket.prototype, 'connect', () => {})
  const publicClient = new PoloniexFutures()
  assert.equal(publicClient.newPublicWebSocket().url, 'wss://ws.poloniex.com/ws/v3/public')
  assert.throws(() => publicClient.newAuthenticatedWebSocket(), /requires apiKey and either apiSecret or ed25519PrivateKey/)
  const client = new PoloniexFutures(credentials)
  assert.equal(client.newAuthenticatedWebSocket().url, 'wss://ws.poloniex.com/ws/v3/private')
  client.newAuthenticatedWebSocket({ automaticOpen: false })
  assert.equal(connect.mock.callCount(), 2)
})

it('public sockets use the Poloniex heartbeat and forward subscription messages', async function (t) {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  const socket = createSocket(t)
  const ws = new PoloniexFutures().newPublicWebSocket({ automaticOpen: false, reconnect: null })
  ws.updateOptions({ createWebSocket: () => socket })
  await ws.connect()
  socket.open()
  assert.equal(socket.send.mock.callCount(), 0)
  const subscription = { event: 'subscribe', channel: ['symbol'], symbols: ['BTC_USDT_PERP'] }
  ws.send(subscription)
  t.mock.timers.tick(20000)
  ws.close()
  t.mock.timers.tick(20000)
  assert.deepEqual(socket.send.mock.calls.map(call => JSON.parse(call.arguments[0])), [
    subscription, { event: 'ping' }
  ])
})

async function connectAndReconnect(t, ws) {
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

  assert.equal(createWebSocket.mock.callCount(), 2)
  return [first, second]
}

it('authenticates with a fresh HMAC signature on the initial connection and reconnect', async function (t) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: 1700000000000 })
  const ws = new PoloniexFutures(credentials).newAuthenticatedWebSocket({
    automaticOpen: false, reconnect: { initialDelay: 100, randomizeDelay: false }
  })
  const [first, second] = await connectAndReconnect(t, ws)
  // Vectors for GET\n/ws\nsignTimestamp=<timestamp>, the V3 authentication signing path.
  for (const [socket, signTimestamp, signature] of [
    [first, 1700000000000, 'DsLesOsJLFNuHs8UZAbKMbf9V+ZKGdiIVdarvMouM54='],
    [second, 1700000000100, 'pWCIU7bltupNZieQccAdoSI7RfkK+R+QWkYWSYlZD2k=']
  ]) {
    assert.equal(socket.send.mock.callCount(), 1)
    assert.deepEqual(JSON.parse(socket.send.mock.calls[0].arguments[0]), {
      event: 'subscribe', channel: ['auth'], params: { key: credentials.apiKey, signTimestamp, signature }
    })
  }
})

it('authenticates with a fresh Ed25519 signature on the initial connection and reconnect', async function (t) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: 1700000000000 })
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const client = new PoloniexFutures({ ...credentials, ed25519PrivateKey: privateKey })
  const ws = client.newAuthenticatedWebSocket({
    automaticOpen: false, reconnect: { initialDelay: 100, randomizeDelay: false }
  })
  const [first, second] = await connectAndReconnect(t, ws)
  for (const [socket, signTimestamp] of [[first, 1700000000000], [second, 1700000000100]]) {
    assert.equal(socket.send.mock.callCount(), 1)
    const message = JSON.parse(socket.send.mock.calls[0].arguments[0])
    const { signature } = message.params
    assert.deepEqual(message, {
      event: 'subscribe',
      channel: ['auth'],
      params: { key: credentials.apiKey, signTimestamp, signatureMethod: 'Ed25519', signature }
    })
    const payload = `GET\n/ws\nsignTimestamp=${signTimestamp}`
    assert.ok(verify(null, Buffer.from(payload), publicKey, Buffer.from(signature, 'base64')))
  }
})
