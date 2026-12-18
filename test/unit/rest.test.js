import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, it } from 'node:test'
import axios from 'axios'
import Poloniex from 'poloniex-api-node'

const symbol = 'BTC_USDT'
const order = { symbol, side: 'SELL', type: 'LIMIT', price: '60000', quantity: '1' }
const timestamp = 1700000000000
const originalAdapter = axios.defaults.adapter
let polo
let adapter

beforeEach(function (t) {
  t.mock.method(Date, 'now', () => timestamp)
  polo = new Poloniex({ apiKey: 'test-key', apiSecret: 'test-secret' })
  adapter = t.mock.fn(async () => ({ data: { id: '42' } }))
  axios.defaults.adapter = adapter
})

afterEach(function () {
  axios.defaults.adapter = originalAdapter
})

function request(method, path) {
  assert.equal(adapter.mock.callCount(), 1)
  const [config] = adapter.mock.calls[0].arguments
  assert.equal(config.method, method.toLowerCase())
  assert.equal(config.url, 'https://api.poloniex.com' + path)
  if (method === 'GET') assert.equal(config.data, undefined)
  return config
}

function checkHeaders(headers, payload, expectedSignature) {
  assert.equal(headers.get('Content-Type'), 'application/json')
  assert.equal(headers.key, 'test-key')
  assert.equal(headers.signatureMethod, 'HmacSHA256')
  assert.equal(headers.signTimestamp, String(timestamp))
  if (expectedSignature) assert.equal(headers.signature, expectedSignature)
  assert.equal(headers.signature, createHmac('sha256', 'test-secret').update(payload).digest('base64'))
}

describe('Public REST', function () {
  it('uses the symbol in the path and returns response data without authentication', async function () {
    const prices = { symbol, price: '60000' }
    adapter.mock.mockImplementation(async () => ({ data: prices }))
    assert.deepEqual(await polo.getPrices({ symbol, getApiCallRateInfo: false }), prices)
    const { headers, params } = request('GET', '/markets/BTC_USDT/price')
    assert.deepEqual(params, {})
    assert.equal(headers.key, undefined)
    assert.equal(headers.signature, undefined)
    assert.equal(headers.signatureMethod, undefined)
    assert.equal(headers.signTimestamp, undefined)
  })

  for (const [name, endpoint, query] of [
    ['getOrderBook', 'orderBook', { limit: 100, scale: '1' }],
    ['getCandles', 'candles', { interval: 'HOUR_1' }],
    ['getTrades', 'trades', { limit: 5 }]
  ]) {
    it(`${name}() keeps the symbol out of the query`, async function () {
      const input = Object.freeze({ symbol, ...query })
      await polo[name](input)
      assert.deepEqual(request('GET', `/markets/${symbol}/${endpoint}`).params, query)
    })
  }

  it('allows a public request without arguments', async function () {
    const result = polo.getTimestamp()
    assert.ok(result instanceof Promise)
    assert.deepEqual(await result, { id: '42' })
    assert.deepEqual(request('GET', '/timestamp').params, {})
  })

  it('preserves transport error messages and codes', async function () {
    adapter.mock.mockImplementation(async () => {
      throw Object.assign(new Error('Connection reset'), { code: 'ECONNRESET' })
    })
    await assert.rejects(polo.getTimestamp(), { message: 'Connection reset', code: 'ECONNRESET' })
  })
})

describe('Authenticated REST', function () {
  it('signs the sorted, encoded query and timestamp', async function () {
    const params = { type: 'trade/fee +&', limit: 10 }
    assert.deepEqual(await polo.getAccountsActivity(params), { id: '42' })
    const config = request('GET', '/accounts/activity')
    assert.deepEqual(config.params, params)
    assert.equal(config.paramsSerializer.serialize(config.params), 'limit=10&type=trade%2Ffee%20%2B%26')
    checkHeaders(config.headers, `GET\n/accounts/activity\nlimit=10&signTimestamp=${timestamp}&type=trade%2Ffee%20%2B%26`,
      'HzEvLEoFip8pbwSmenIzuFMBIsZSfqkVFsMGOuleMCU=')
  })

  it('puts the account ID in the path only', async function () {
    await polo.getAccountsBalances({ id: '42', getApiCallRateInfo: false })
    const config = request('GET', '/accounts/42/balances')
    assert.deepEqual(config.params, {})
    checkHeaders(config.headers, `GET\n/accounts/42/balances\nsignTimestamp=${timestamp}`)
  })

  it('signs an authenticated request without arguments', async function () {
    const result = polo.getAccountsInfo()
    assert.ok(result instanceof Promise)
    await result
    const config = request('GET', '/accounts')
    assert.deepEqual(config.params, {})
    checkHeaders(config.headers, `GET\n/accounts\nsignTimestamp=${timestamp}`,
      'NqgtoAyxgZkj1zAzk3pgiDptdELI1Y+NmXxkt4cekog=')
  })

  it('keeps cancellation parameters out of the body for a single order', async function () {
    await polo.cancelOrder({ id: '42', symbol, getApiCallRateInfo: false })
    const config = request('DELETE', '/orders/42')
    assert.equal(config.data, undefined)
    checkHeaders(config.headers, `DELETE\n/orders/42\nsignTimestamp=${timestamp}`,
      '1lkcRR3CzXoGKLPdWR7pj6dj/mlMnCpmZw0dycbYS1w=')
  })

  it('excludes the order ID from the query and signature', async function () {
    await polo.getOrderDetails(Object.freeze({ id: '42' }))
    const config = request('GET', '/orders/42')
    assert.deepEqual(config.params, {})
    checkHeaders(config.headers, `GET\n/orders/42\nsignTimestamp=${timestamp}`)
  })

  for (const id of ['42', 'cid:my-order']) {
    it(`getSmartOrderDetails() signs and sends GET /smartorders/${id}`, async function () {
      await polo.getSmartOrderDetails({ id })
      const config = request('GET', `/smartorders/${id}`)
      assert.deepEqual(config.params, {})
      checkHeaders(config.headers, `GET\n/smartorders/${id}\nsignTimestamp=${timestamp}`)
    })
  }

  const transfer = { currency: 'BTC', amount: '1', fromAccount: 'SPOT', toAccount: 'FUTURES' }
  const subaccountTransfer = {
    currency: 'BTC', amount: '1', fromAccountId: '5', fromAccountType: 'SPOT',
    toAccountId: '6', toAccountType: 'SPOT'
  }
  const changes = { price: '50000' }
  const signatures = {
    createOrder: '9QH8ScQMEEleyDFl1daYxil4M5AIgdmq++VWld1Bw7A=',
    replaceOrder: 'WtcYNiu7sNTgyteIRD4tz1AAexfUVybilVjaPUSntv4=',
    cancelBatchOrders: 'U16m0SiCoIJeCUiyXwBy4Rw/iKvPIaHx7MlvygW7YIU='
  }
  for (const [name, method, path, input, body = input] of [
    ['accountsTransfer', 'POST', '/accounts/transfer', transfer],
    ['subaccountsTransfer', 'POST', '/subaccounts/transfer', subaccountTransfer],
    ['createNewCurrencyAddress', 'POST', '/wallets/address', { currency: 'ETH' }],
    ['withdrawCurrency', 'POST', '/wallets/withdraw', { currency: 'ETH', amount: '1', address: 'test' }],
    ['createOrder', 'POST', '/orders', { ...order, clientOrderId: 'café-東京' }],
    ['createBatchOrders', 'POST', '/orders/batch', { orders: [order, { ...order, side: 'BUY' }] }],
    ['replaceOrder', 'PUT', '/orders/42', { id: '42', ...changes }, changes],
    ['cancelOrder', 'DELETE', '/orders/42', { id: '42' }, {}],
    ['cancelBatchOrders', 'DELETE', '/orders/cancelByIds', { orderIds: ['42', '43'] }],
    ['cancelAllOrders', 'DELETE', '/orders', { symbols: [symbol] }],
    ['setKillSwitch', 'POST', '/orders/killSwitch', { timeout: '60' }],
    ['createSmartOrder', 'POST', '/smartorders', { ...order, stopPrice: '59000' }],
    ['replaceSmartOrder', 'PUT', '/smartorders/42', { id: '42', ...changes }, changes],
    ['cancelSmartOrder', 'DELETE', '/smartorders/42', { id: '42' }, {}],
    ['cancelBatchSmartOrders', 'DELETE', '/smartorders/cancelByIds', { orderIds: ['42'] }],
    ['cancelAllSmartOrders', 'DELETE', '/smartorders', { symbols: [symbol] }]
  ]) {
    it(`${name}() signs and sends ${method} ${path}`, async function () {
      const response = name === 'createNewCurrencyAddress' ? { address: 'test-address' } : { id: '42' }
      adapter.mock.mockImplementation(async () => ({ data: response }))
      const options = Object.freeze({ ...input, getApiCallRateInfo: false })
      const result = polo[name](options)
      assert.ok(result instanceof Promise)
      assert.deepEqual(await result, response)
      const config = request(method, path)
      assert.deepEqual(config.params, {})
      assert.equal(config.data, Object.keys(body).length ? JSON.stringify(body) : undefined)
      const prefix = Object.keys(body).length ? `requestBody=${config.data}&` : ''
      checkHeaders(config.headers, `${method}\n${path}\n${prefix}signTimestamp=${timestamp}`, signatures[name])
    })
  }

  for (const [name, input, message] of [
    ['withdrawCurrency', { currency: 'ETH' }, 'Missing amount'],
    ['createOrder', order, 'Insufficient balance'],
    ['createBatchOrders', { orders: [order] }, 'Parameter error'],
    ['replaceOrder', { id: '00000' }, 'Unknown order']
  ]) {
    it(`${name}() reports the exchange status, message and code`, async function () {
      adapter.mock.mockImplementation(async () => {
        throw new axios.AxiosError('Request failed', 'ERR_BAD_REQUEST', null, null, {
          status: 400, statusText: 'Bad Request', data: { message, code: 123 }
        })
      })
      await assert.rejects(polo[name](input), { name: 'Error', message: '400 Bad Request: ' + message, code: 123 })
    })
  }
})

describe('v4 rate query migration', function () {
  it('does not expose the removed properties', function () {
    assert.equal('apiCallRates' in polo, false)
    assert.equal('apiCallRateLimits' in polo, false)
  })

  it('rejects legacy queries on every REST method before signing or dispatch', async function () {
    const options = Object.freeze({ id: '42', symbol, getApiCallRateInfo: true })
    for (const name of Object.getOwnPropertyNames(Poloniex.prototype)) {
      if (['constructor', 'newPublicWebSocket', 'newAuthenticatedWebSocket'].includes(name)) continue
      const result = polo[name](options)
      assert.ok(result instanceof Promise, name)
      await assert.rejects(result, /getApiCallRateInfo was removed in version 4/, name)
    }
    assert.equal(Date.now.mock.callCount(), 0)
    assert.equal(adapter.mock.callCount(), 0)
  })

  it('blocks truthy options even when inherited or non-enumerable', async function () {
    const options = Object.create({ getApiCallRateInfo: 'yes' })
    await assert.rejects(polo.withdrawCurrency(options), /getApiCallRateInfo/)
    const cancel = Object.defineProperty({ id: '42' }, 'getApiCallRateInfo', { value: 1 })
    await assert.rejects(polo.cancelOrder(cancel), /getApiCallRateInfo/)
    assert.equal(adapter.mock.callCount(), 0)
  })
})

describe('required path parameters', function () {
  const required = [
    ['getMarkPriceComponents', 'symbol'],
    ['getOrderBook', 'symbol'],
    ['getCandles', 'symbol'],
    ['getTrades', 'symbol'],
    ['replaceOrder', 'id'],
    ['getOrderDetails', 'id'],
    ['cancelOrder', 'id'],
    ['replaceSmartOrder', 'id'],
    ['getSmartOrderDetails', 'id'],
    ['cancelSmartOrder', 'id'],
    ['getOrderTrades', 'id']
  ]

  for (const [name, parameter] of required) {
    it(`${name}() rejects a missing or blank ${parameter} before signing or dispatch`, async function () {
      for (const requestParameters of [undefined, {}, { [parameter]: '   ' }]) {
        const result = polo[name](requestParameters)
        assert.ok(result instanceof Promise, name)
        await assert.rejects(result, { message: `Missing required parameter: ${parameter}` }, name)
      }
      assert.equal(Date.now.mock.callCount(), 0)
      assert.equal(adapter.mock.callCount(), 0)
    })
  }
})
