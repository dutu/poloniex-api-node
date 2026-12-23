import assert from 'node:assert/strict'
import { it } from 'node:test'
import Debug from 'debug'
import { PoloniexFutures } from 'poloniex-api-node'
import { checkWebSocket, scenarioTimeout, socketOptions } from '../../../test/helpers/websocket.js'

const { apiKey, apiSecret } = process.env
if (!apiKey?.trim() || !apiSecret?.trim()) {
  throw new Error('Futures integration tests require both apiKey and apiSecret environment variables.')
}

Debug.disable()
const futures = new PoloniexFutures({ apiKey, apiSecret, restTimeout: 10000 })
const market = { symbol: 'BTC_USDT_PERP' }
const page = { limit: 1 }

for (const [method, params] of [
  ['getAccountBalance'],
  ['getAccountBills', page],
  ['getOpenOrders', { ...market, ...page }],
  ['getTradesHistory', page],
  ['getOrdersHistory', page],
  ['getOpenPositions', market],
  ['getPositionsHistory', page],
  ['getLeverages', market],
  ['getPositionMode'],
  ['getPositionRiskLimit', market]
]) {
  it(`Futures ${method} returns authenticated data`, async function () {
    let response
    try {
      response = await futures[method](params)
    } catch (error) {
      // Avoid including private response data in test output.
      assert.fail(`Futures read failed (HTTP status ${error.status ?? 'unavailable'})`)
    }
    assert.ok(response?.code === 200 || response?.code === '200', 'Expected a successful Futures envelope')
    assert.ok(Object.hasOwn(response, 'data'), 'Expected an authenticated response with a data field')
  })
}

it('Futures private WebSocket authenticates, subscribes to account data, receives a pong and closes',
  { timeout: scenarioTimeout }, async function (t) {
    const ws = futures.newAuthenticatedWebSocket(socketOptions)
    await checkWebSocket(ws, t.signal, { channel: 'account', authenticate: true })
  })
