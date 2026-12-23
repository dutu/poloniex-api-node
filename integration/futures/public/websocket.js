import { it } from 'node:test'
import { PoloniexFutures } from 'poloniex-api-node'
import { checkWebSocket, scenarioTimeout, socketOptions } from '../../../test/helpers/websocket.js'

it('Futures public WebSocket subscribes to symbol data, receives a pong and closes',
  { timeout: scenarioTimeout }, async function (t) {
    const ws = new PoloniexFutures().newPublicWebSocket(socketOptions)
    await checkWebSocket(ws, t.signal, { channel: 'symbol', symbol: 'BTC_USDT_PERP' })
  })
