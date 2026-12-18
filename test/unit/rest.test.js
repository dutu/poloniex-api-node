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
  return config
}

function checkHeaders(headers, payload) {
  assert.equal(headers.get('Content-Type'), 'application/json')
  assert.equal(headers.key, 'test-key')
  assert.equal(headers.signatureMethod, 'HmacSHA256')
  assert.equal(headers.signTimestamp, String(timestamp))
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
  })

  it('passes optional order book parameters in the query', async function () {
    await polo.getOrderBook({ symbol, limit: 100, scale: '1' })
    const { params } = request('GET', '/markets/BTC_USDT/orderBook')
    assert.deepEqual(params, { symbol, limit: 100, scale: '1' })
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
    const params = { type: 'trade/fee', limit: 10 }
    assert.deepEqual(await polo.getAccountsActivity(params), { id: '42' })
    const config = request('GET', '/accounts/activity')
    assert.deepEqual(config.params, params)
    checkHeaders(config.headers, `GET\n/accounts/activity\nlimit=10&signTimestamp=${timestamp}&type=trade%2Ffee`)
  })

  it('puts the account ID in the path only', async function () {
    await polo.getAccountsBalances({ id: '42', getApiCallRateInfo: false })
    const config = request('GET', '/accounts/42/balances')
    assert.deepEqual(config.params, {})
    checkHeaders(config.headers, `GET\n/accounts/42/balances\nsignTimestamp=${timestamp}`)
  })

  const transfer = { currency: 'BTC', amount: '1', fromAccount: 'SPOT', toAccount: 'FUTURES' }
  const subaccountTransfer = {
    currency: 'BTC', amount: '1', fromAccountId: '5', fromAccountType: 'SPOT',
    toAccountId: '6', toAccountType: 'SPOT'
  }
  const changes = { price: '50000' }
  for (const [name, method, path, input, body = input] of [
    ['accountsTransfer', 'POST', '/accounts/transfer', transfer],
    ['subaccountsTransfer', 'POST', '/subaccounts/transfer', subaccountTransfer],
    ['createNewCurrencyAddress', 'POST', '/wallets/address', { currency: 'ETH' }],
    ['withdrawCurrency', 'POST', '/wallets/withdraw', { currency: 'ETH', amount: '1', address: 'test' }],
    ['createOrder', 'POST', '/orders', order],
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
      const result = await polo[name]({ ...input, getApiCallRateInfo: false })
      assert.deepEqual(result, response)
      const config = request(method, path)
      assert.deepEqual(config.params, {})
      assert.equal(config.data, JSON.stringify(body))
      const prefix = Object.keys(body).length ? `requestBody=${config.data}&` : ''
      checkHeaders(config.headers, `${method}\n${path}\n${prefix}signTimestamp=${timestamp}`)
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

describe('API call rate info', function () {
  const limits = { riPub: 10, nriPub: 200, riPriv: 10, nriPriv: 50 }

  it('starts all counters at zero and expires each increment after one second', function () {
    let now = timestamp
    Date.now.mock.mockImplementation(() => now)
    for (const key of Object.keys(limits)) {
      assert.equal(polo.apiCallRates[key], 0)
      polo.apiCallRates[key] = 10
    }
    now += 500
    for (const key of Object.keys(limits)) {
      assert.equal(polo.apiCallRates[key], 10)
      polo.apiCallRates[key] = 20
    }
    now += 500
    for (const key of Object.keys(limits)) assert.equal(polo.apiCallRates[key], 10)
    now += 500
    for (const key of Object.keys(limits)) assert.equal(polo.apiCallRates[key], 0)
  })

  it('replaceOrder() returns no classification for PUT /orders/{id}', function () {
    // The rate table currently only lists PUT /orders.
    const result = polo.replaceOrder({ id: '42', getApiCallRateInfo: true })
    assert.deepEqual(result, [undefined, undefined, undefined])
    assert.equal(adapter.mock.callCount(), 0)
  })

  for (const [name, key, params = {}] of [
    ['getSymbols', 'riPub'],
    ['getSymbols', 'nriPub', { symbol }],
    ['getCurrencies', 'riPub'],
    ['getCurrencies', 'riPub', { currency: 'BTC' }],
    ['getTimestamp', 'nriPub'],
    ['getPrices', 'nriPub'],
    ['getPrices', 'nriPub', { symbol }],
    ['getMarkPrice', 'nriPub'],
    ['getMarkPrice', 'nriPub', { symbol }],
    ['getMarkPriceComponents', 'nriPub', { symbol }],
    ['getOrderBook', 'nriPub', { symbol }],
    ['getCandles', 'nriPub', { symbol, interval: 'HOUR_1' }],
    ['getTrades', 'riPub', { symbol }],
    // The generic /markets/{symbol} pattern currently matches /markets/ticker24h first.
    ['getTicker', 'nriPub'],
    ['getTicker', 'riPub', { symbol }],
    ['getCollateralInfo', 'nriPub'],
    ['getCollateralInfo', 'nriPub', { currency: 'BTC' }],
    ['getBorrowRatesInfo', 'nriPub'],
    ['getAccountsInfo', 'nriPriv'],
    ['getAccountsBalances', 'nriPriv'],
    ['getAccountsBalances', 'nriPriv', { id: '42' }],
    ['accountsTransfer', 'nriPriv'],
    ['getAccountsActivity', 'riPriv'],
    ['getAccountsTransferRecords', 'riPriv'],
    ['getFeeInfo', 'riPriv'],
    ['getSubaccountsInfo', 'nriPriv'],
    ['getSubaccountsBalances', 'riPriv'],
    ['subaccountsTransfer', 'riPriv'],
    ['getSubaccountsTransferRecords', 'riPriv'],
    ['getDepositAddresses', 'riPriv'],
    ['createNewCurrencyAddress', 'riPriv'],
    ['withdrawCurrency', 'riPriv'],
    ['getMarginAccountInfo', 'nriPriv'],
    ['getMarginBorrowStatus', 'nriPriv'],
    ['getMarginMaxSize', 'nriPriv', { symbol }],
    ['createOrder', 'nriPriv', order],
    ['createBatchOrders', 'riPriv', { orders: [order] }]
  ]) {
    it(`${name}(${Object.keys(params).join(', ')}) reports ${key} without making a request`, function () {
      polo.apiCallRates[key] = 3
      assert.deepEqual(polo[name]({ ...params, getApiCallRateInfo: true }), [key, 3, limits[key]])
      assert.equal(adapter.mock.callCount(), 0)
    })
  }
})
