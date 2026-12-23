import assert from 'node:assert/strict'
import { it } from 'node:test'
import { PoloniexFutures } from 'poloniex-api-node'

const futures = new PoloniexFutures({ restTimeout: 10000 })
const market = { symbol: 'BTC_USDT_PERP' }
const candle = { ...market, interval: 'MINUTE_1', limit: 1 }

for (const [method, params] of [
  ['getOrderBook', { ...market, limit: 5 }],
  ['getCandles', candle],
  ['getTrades', { ...market, limit: 1 }],
  ['getLiquidationOrders', { ...market, limit: 1 }],
  ['getTicker', market],
  ['getIndexPrice', market],
  ['getIndexPriceComponents', market],
  ['getIndexPriceCandles', candle],
  ['getPremiumIndexCandles', candle],
  ['getMarkPrice', market],
  ['getMarkPriceCandles', candle],
  ['getAllInstruments'],
  ['getInstruments', market],
  ['getFundingRate', market],
  ['getFundingRateHistory', { ...market, limit: 1 }],
  ['getOpenInterest', market],
  ['getInsuranceFund'],
  ['getFuturesRiskLimit', market],
  ['getLimitPrice', market]
]) {
  it(`Futures ${method} returns market data`, async function () {
    const response = await futures[method](params)
    assert.ok(response?.code === 200 || response?.code === '200', 'Expected a successful Futures envelope')
    assert.ok(response.data !== null && typeof response.data === 'object', 'Expected market data')
  })
}
