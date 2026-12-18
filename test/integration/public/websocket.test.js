import { describe } from 'node:test'
import Poloniex from 'poloniex-api-node'
import { testWebSocket } from '../websocket.js'

describe('Public WebSocket', function () {
  testWebSocket(
    () => new Poloniex().newPublicWebSocket({ reconnect: null }),
    'should confirm subscription',
    async function (ws, waitForMessage) {
      ws.send({ event: 'subscribe', channel: ['symbols'], symbols: ['BTC_USDT'] })
      await waitForMessage(data =>
        data.event === 'subscribe' && data.channel === 'symbols' && data.symbols.includes('BTC_USDT'))
    }
  )
})
