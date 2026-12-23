import { it } from 'node:test'
import Poloniex from 'poloniex-api-node'
import { checkWebSocket, scenarioTimeout, socketOptions } from '../../../helpers/websocket.js'

it('Public WebSocket opens, subscribes to symbols, receives a pong and closes',
  { timeout: scenarioTimeout }, async function (t) {
    const ws = new Poloniex().newPublicWebSocket(socketOptions)
    await checkWebSocket(ws, t.signal, { channel: 'symbols', symbol: 'BTC_USDT' })
  })
