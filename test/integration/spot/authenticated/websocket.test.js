import { it } from 'node:test'
import { polo } from './client.js'
import { checkWebSocket, scenarioTimeout, socketOptions } from '../../../helpers/websocket.js'

it('Authenticated WebSocket authenticates, subscribes to balances, receives a pong and closes',
  { timeout: scenarioTimeout }, async function (t) {
    const ws = polo.newAuthenticatedWebSocket(socketOptions)
    await checkWebSocket(ws, t.signal, { channel: 'balances', authenticate: true })
  })
