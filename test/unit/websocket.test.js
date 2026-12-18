import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { beforeEach, describe, it } from 'node:test'
import { ForeverWebSocket } from 'forever-websocket'
import Poloniex from 'poloniex-api-node'

describe('WebSocket initialization', function () {
  beforeEach(function (t) {
    t.mock.method(ForeverWebSocket.prototype, 'connect', function () {
      this.ws = new EventEmitter()
      this.ws.send = t.mock.fn()
    })
  })

  it('defers opening both connections when requested', function () {
    const polo = new Poloniex()
    const options = { automaticOpen: false }
    assert.equal(polo.newPublicWebSocket(options).readyState, undefined)
    assert.equal(polo.newAuthenticatedWebSocket(options).readyState, undefined)
    assert.equal(ForeverWebSocket.prototype.connect.mock.callCount(), 0)
  })

  it('opens the public socket without authenticating and forwards messages', function (t) {
    const ws = new Poloniex().newPublicWebSocket()
    const receive = t.mock.fn()
    ws.on('message', receive)
    ws.ws.emit('open')
    assert.equal(ws.ws.send.mock.callCount(), 0)
    const message = Buffer.from('{"event":"pong"}')
    ws.ws.emit('message', message)
    assert.equal(receive.mock.calls[0].arguments[0], message)
  })

  it('sends a signed authentication subscription on open', function (t) {
    const signTimestamp = 1700000000000
    t.mock.method(Date, 'now', () => signTimestamp)
    const polo = new Poloniex({ apiKey: 'test-key', apiSecret: 'test-secret' })
    const ws = polo.newAuthenticatedWebSocket()
    assert.equal(ws.ws.send.mock.callCount(), 0)
    ws.ws.emit('open')
    assert.equal(ws.ws.send.mock.callCount(), 1)
    const signature = createHmac('sha256', 'test-secret')
      .update(`GET\n/ws\nsignTimestamp=${signTimestamp}`).digest('base64')
    assert.deepEqual(JSON.parse(ws.ws.send.mock.calls[0].arguments[0]), {
      event: 'subscribe',
      channel: ['auth'],
      params: { key: 'test-key', signTimestamp, signature }
    })
  })
})
