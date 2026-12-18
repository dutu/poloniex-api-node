import assert from 'node:assert/strict'
import { describe } from 'node:test'
import { polo } from './client.js'
import { testWebSocket } from '../websocket.js'

describe('Authenticated WebSocket', function () {
  testWebSocket(
    () => polo.newAuthenticatedWebSocket({ reconnect: null }),
    'should authenticate automatically and confirm subscription',
    async function (ws, waitForMessage) {
      await waitForMessage(data => {
        if (data.channel !== 'auth') return false
        assert.ok(data.data?.success, 'WebSocket authentication failed')
        return true
      })
      ws.send({ event: 'subscribe', channel: ['balances'] })
      await waitForMessage(data => data.event === 'subscribe' && data.channel === 'balances')
    }
  )
})
