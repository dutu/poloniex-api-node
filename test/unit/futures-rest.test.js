import assert from 'node:assert/strict'
import { createHmac, generateKeyPairSync, verify } from 'node:crypto'
import { afterEach, beforeEach, it } from 'node:test'
import axios from 'axios'
import { PoloniexFutures } from 'poloniex-api-node'

const symbol = 'BTC_USDT_PERP'
const market = { symbol }
const candle = { symbol, interval: 'MINUTE_1', limit: 1 }
const order = { symbol, side: 'BUY', type: 'LIMIT', px: '60000', sz: '1' }
const ids = { ordId: '331378951169769472' }
const margin = { symbol, mgnMode: 'CROSS' }
const credentials = { apiKey: 'test-key', apiSecret: 'test-secret' }
const timestamp = 1700000000000
const restUrl = 'https://api.poloniex.com'
const originalAdapter = axios.defaults.adapter
const originalTransformRequest = axios.defaults.transformRequest
const responseBody = { code: 200, msg: 'Success', data: [{ code: '10014', msg: 'Per-item failure' }] }

let client
let adapter

beforeEach(function (t) {
  t.mock.method(Date, 'now', () => timestamp)
  client = new PoloniexFutures({ ...credentials, recvWindow: 1500, restTimeout: 5000 })
  adapter = t.mock.fn(async () => ({ status: 200, data: responseBody }))
  axios.defaults.adapter = adapter
})

afterEach(function () {
  axios.defaults.adapter = originalAdapter
  axios.defaults.transformRequest = originalTransformRequest
})

function checkRequest(method, path, input, authenticated) {
  assert.equal(adapter.mock.callCount(), 1)
  const [config] = adapter.mock.calls[0].arguments
  assert.equal(config.method, method.toLowerCase())
  assert.equal(config.url, restUrl + path)
  assert.equal(config.maxRedirects, 0)
  assert.equal(config.timeout, 5000)

  if (method === 'GET') {
    assert.equal(config.data, undefined)
    assert.deepEqual(config.params, input ?? {})
  } else {
    assert.equal(config.data, input === undefined ? undefined : JSON.stringify(input))
    assert.equal(config.headers.get('Content-Type'), 'application/json')
  }

  if (authenticated) {
    assert.equal(config.headers.key, credentials.apiKey)
    assert.equal(config.headers.signatureMethod, 'HmacSHA256')
    assert.equal(config.headers.signTimestamp, String(timestamp))
    assert.equal(config.headers.recvWindow, '1500')
  } else {
    for (const header of ['key', 'signature', 'signatureMethod', 'signTimestamp', 'recvWindow']) {
      assert.equal(config.headers.has(header), false)
    }
  }
  return config
}

for (const [name, endpoint, input] of [
  ['getOrderBook', 'orderBook', { symbol, limit: 5 }],
  ['getCandles', 'candles', candle],
  ['getTrades', 'trades', market],
  ['getLiquidationOrders', 'liquidationOrder', market],
  ['getTicker', 'tickers'],
  ['getIndexPrice', 'indexPrice'],
  ['getIndexPriceComponents', 'indexPriceComponents', market],
  ['getIndexPriceCandles', 'indexPriceCandlesticks', candle],
  ['getPremiumIndexCandles', 'premiumIndexCandlesticks', candle],
  ['getMarkPrice', 'markPrice'],
  ['getMarkPriceCandles', 'markPriceCandlesticks', candle],
  ['getAllInstruments', 'allInstruments'],
  ['getInstruments', 'instruments', market],
  ['getFundingRate', 'fundingRate', market],
  ['getFundingRateHistory', 'fundingRate/history', market],
  ['getOpenInterest', 'openInterest', market],
  ['getInsuranceFund', 'insurance'],
  ['getFuturesRiskLimit', 'riskLimit', margin],
  ['getLimitPrice', 'limitPrice', { symbol: symbol + ',ETH_USDT_PERP' }]
]) {
  it(`${name} maps to the public V3 REST endpoint`, async function () {
    assert.equal(await client[name](input), responseBody)
    checkRequest('GET', '/v3/market/' + endpoint, input, false)
  })
}

for (const [name, method, endpoint, input] of [
  ['getAccountBalance', 'GET', 'account/balance'],
  ['getAccountBills', 'GET', 'account/bills', { limit: 3 }],
  ['createOrder', 'POST', 'trade/order', order],
  ['createMultipleOrders', 'POST', 'trade/orders', [order, { ...order, sz: '2' }]],
  ['cancelOrder', 'DELETE', 'trade/order', { symbol, ...ids }],
  ['cancelMultipleOrders', 'DELETE', 'trade/batchOrders', { symbol, ordIds: [ids.ordId] }],
  ['cancelAllOrders', 'DELETE', 'trade/allOrders', market],
  ['closePosition', 'POST', 'trade/position', margin],
  ['closeAllPositions', 'POST', 'trade/positionAll'],
  ['getOpenOrders', 'GET', 'trade/order/opens', market],
  ['getTradesHistory', 'GET', 'trade/order/trades', market],
  ['getOrdersHistory', 'GET', 'trade/order/history', market],
  ['getOrder', 'GET', 'trade/order/details', ids],
  ['getOpenPositions', 'GET', 'trade/position/opens', market],
  ['getPositionsHistory', 'GET', 'trade/position/history'],
  ['adjustIsolatedMargin', 'POST', 'trade/position/margin', { symbol, amt: '1', type: 'ADD' }],
  ['getLeverages', 'GET', 'position/leverages', market],
  ['setLeverage', 'POST', 'position/leverage', { ...margin, posSide: 'BOTH', lever: '2' }],
  ['setPositionMode', 'POST', 'position/mode', { posMode: 'ONE_WAY' }],
  ['getPositionMode', 'GET', 'position/mode'],
  ['getPositionRiskLimit', 'GET', 'position/riskLimit', margin],
  ['setMarginMode', 'POST', 'position/switchIsolated', margin],
  ['getMarginMode', 'GET', 'position/marginType', market],
  ['getLeverage', 'GET', 'position/leverage', market]
]) {
  it(`${name} maps to the authenticated V3 REST endpoint`, async function () {
    assert.equal(await client[name](input), responseBody)
    checkRequest(method, '/v3/' + endpoint, input, true)
  })
}

function checkSignature(config, payload) {
  const expected = createHmac('sha256', credentials.apiSecret).update(payload).digest('base64')
  assert.equal(config.headers.signature, expected)
}

it('signs the full V3 path and the same encoded query Axios sends', async function () {
  const params = Object.freeze({ symbol, limit: 5, clOrdId: 'é +/&=', from: undefined, sTime: null })
  await client.getOpenOrders(params)
  const path = '/v3/trade/order/opens'
  const config = checkRequest('GET', path, params, true)
  const query = 'clOrdId=%C3%A9%20%2B%2F%26%3D&limit=5&symbol=BTC_USDT_PERP'
  assert.equal(axios.getUri(config), restUrl + path + '?' + query)
  checkSignature(config, `GET\n${path}\nclOrdId=%C3%A9%20%2B%2F%26%3D&limit=5&signTimestamp=${timestamp}&symbol=BTC_USDT_PERP`)
})

for (const [name, method, path, input, body] of [
  ['getAccountBalance', 'GET', '/v3/account/balance', undefined, undefined],
  ['createOrder', 'POST', '/v3/trade/order', { ...order, clOrdId: 'é +/&=' },
    '{"symbol":"BTC_USDT_PERP","side":"BUY","type":"LIMIT","px":"60000","sz":"1","clOrdId":"é +/&="}'],
  ['createMultipleOrders', 'POST', '/v3/trade/orders', [order],
    '[{"symbol":"BTC_USDT_PERP","side":"BUY","type":"LIMIT","px":"60000","sz":"1"}]'],
  ['cancelMultipleOrders', 'DELETE', '/v3/trade/batchOrders', { symbol, clOrdIds: ['client-1'] },
    '{"symbol":"BTC_USDT_PERP","clOrdIds":["client-1"]}'],
  ['cancelAllOrders', 'DELETE', '/v3/trade/allOrders', undefined, '{}'],
  ['closePosition', 'POST', '/v3/trade/position', { symbol: '', mgnMode: 'CROSS' },
    '{"symbol":"","mgnMode":"CROSS"}'],
  ['closeAllPositions', 'POST', '/v3/trade/positionAll', undefined, undefined]
]) {
  it(`${name} signs the serialized body or timestamp as applicable`, async function () {
    await client[name](input)
    const [config] = adapter.mock.calls[0].arguments
    assert.equal(config.data, body)
    const prefix = body === undefined ? '' : `requestBody=${body}&`
    checkSignature(config, `${method}\n${path}\n${prefix}signTimestamp=${timestamp}`)
  })
}

it('passes an explicit zero timeout and omits an unconfigured receive window', async function () {
  await new PoloniexFutures({ ...credentials, restTimeout: 0 }).getAccountBalance()
  const [config] = adapter.mock.calls[0].arguments
  assert.equal(config.timeout, 0)
  assert.equal(config.headers.has('recvWindow'), false)
})

it('preserves the signed JSON even when Axios defaults reformat request bodies', async function () {
  axios.defaults.transformRequest = [data => JSON.stringify(JSON.parse(data), null, 2)]
  const path = '/v3/trade/allOrders'
  const filters = { symbol, side: 'BUY' }
  await client.cancelAllOrders(filters)
  const config = checkRequest('DELETE', path, filters, true)
  checkSignature(config, `DELETE\n${path}\nrequestBody=${config.data}&signTimestamp=${timestamp}`)
})

it('keeps bodyless signed requests bodyless even when Axios defaults add a body', async function () {
  axios.defaults.transformRequest = [() => '{}']
  const path = '/v3/trade/positionAll'
  await client.closeAllPositions()
  const config = checkRequest('POST', path, undefined, true)
  checkSignature(config, `POST\n${path}\nsignTimestamp=${timestamp}`)
})

it('retains a cancel filter defined as a non-enumerable property', async function () {
  const filters = Object.defineProperty({}, 'symbol', { value: symbol })
  await client.cancelAllOrders(filters)
  checkRequest('DELETE', '/v3/trade/allOrders', market, true)
})

it('rejects cancel filters that cannot be sent as valid Futures fields', async function () {
  await assert.rejects(client.cancelAllOrders(new Map([['symbol', symbol]])), /plain object/)
  await assert.rejects(client.cancelAllOrders({ symobl: symbol }), /Unknown cancel filter: symobl/)
  await assert.rejects(client.cancelAllOrders({ symbol, toJSON: () => ({}) }), /Unknown cancel filter: toJSON/)
  await assert.rejects(client.cancelAllOrders({ symbol: undefined }), /symbol must be a non-empty string/)
  await assert.rejects(client.cancelAllOrders({ side: 'invalid' }), /side must be BUY, SELL or an empty string/)
  assert.equal(adapter.mock.callCount(), 0)
})

it('rejects invalid parameters locally', async function () {
  await assert.rejects(client.getOrderBook(), /Missing required parameter: symbol/)
  await assert.rejects(client.getLimitPrice({ symbol: ' ' }), /Missing required parameter: symbol/)
  await assert.rejects(client.getCandles(market), /Missing required parameter: interval/)
  await assert.rejects(client.createOrder({ ...order, sz: null }), /Missing required parameter: sz/)
  await assert.rejects(client.createMultipleOrders(), /non-empty array/)
  await assert.rejects(client.createMultipleOrders([order, { symbol }]), /Missing required parameter: side/)
  await assert.rejects(client.closePosition({ mgnMode: 'CROSS' }), /Missing required parameter: symbol/)
  await assert.rejects(client.cancelAllOrders(null), /parameters as an object/)
  await assert.rejects(client.cancelOrder(market), /Either ordId or clOrdId/)
  await assert.rejects(client.getOrder({ clOrdId: '' }), /Either ordId or clOrdId/)
  await assert.rejects(client.cancelMultipleOrders({ symbol, ordIds: [] }), /Either ordIds or clOrdIds/)
  await assert.rejects(client.cancelMultipleOrders({ symbol, ordIds: '1' }), /ordIds must be an array/)
  await assert.rejects(client.getOpenOrders({ signTimestamp: 1 }), /signTimestamp is reserved/)
  await assert.rejects(client.getTicker({ symbol: [symbol] }), /Invalid query parameter: symbol/)
  assert.equal(adapter.mock.callCount(), 0)
})

it('requires a Futures API key and a signing credential only for private requests', async function () {
  const client = new PoloniexFutures({ apiKey: 'key' })
  await assert.rejects(client.getAccountBalance(), /requires apiKey and either apiSecret or ed25519PrivateKey/)
  const { privateKey } = generateKeyPairSync('ed25519')
  await assert.rejects(new PoloniexFutures({ ed25519PrivateKey: privateKey }).getAccountBalance(), /requires apiKey/)
  assert.equal(adapter.mock.callCount(), 0)
  assert.equal(await client.getTicker(), responseBody)
})

it('validates the Ed25519 key at construction', function () {
  const { publicKey } = generateKeyPairSync('ed25519')
  const { privateKey } = generateKeyPairSync('x25519')
  for (const ed25519PrivateKey of ['invalid PEM', publicKey, privateKey]) {
    assert.throws(() => new PoloniexFutures({ ed25519PrivateKey }), {
      name: 'TypeError', message: 'ed25519PrivateKey must be an Ed25519 private key'
    })
  }
})

it('signs the encoded Futures GET query with an Ed25519 PEM key', async function () {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const ed25519PrivateKey = privateKey.export({ type: 'pkcs8', format: 'pem' })
  const client = new PoloniexFutures({ apiKey: credentials.apiKey, ed25519PrivateKey, recvWindow: 1500 })
  const path = '/v3/trade/order/opens'
  assert.equal(await client.getOpenOrders({ symbol, clOrdId: 'é +/&=' }), responseBody)
  const [config] = adapter.mock.calls[0].arguments
  assert.equal(config.headers.key, credentials.apiKey)
  assert.equal(config.headers.signatureMethod, 'Ed25519')
  assert.equal(config.headers.signTimestamp, String(timestamp))
  assert.equal(config.headers.recvWindow, '1500')
  assert.equal(axios.getUri(config), restUrl + path + '?clOrdId=%C3%A9%20%2B%2F%26%3D&symbol=BTC_USDT_PERP')
  const signature = Buffer.from(config.headers.signature, 'base64')
  assert.equal(signature.length, 64)
  assert.equal(signature.toString('base64'), config.headers.signature)
  const payload = `GET\n${path}\nclOrdId=%C3%A9%20%2B%2F%26%3D&signTimestamp=${timestamp}&symbol=BTC_USDT_PERP`
  assert.ok(verify(null, Buffer.from(payload), publicKey, signature))
})

it('signs the exact Futures POST body with Ed25519 when both signing credentials are supplied', async function () {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const client = new PoloniexFutures({ ...credentials, ed25519PrivateKey: privateKey })
  await client.createOrder(order)
  const [config] = adapter.mock.calls[0].arguments
  assert.equal(config.headers.signatureMethod, 'Ed25519')
  assert.equal(config.data, JSON.stringify(order))
  const payload = `POST\n/v3/trade/order\nrequestBody=${config.data}&signTimestamp=${timestamp}`
  assert.ok(verify(null, Buffer.from(payload), publicKey, Buffer.from(config.headers.signature, 'base64')))
})

it('reports V3 error envelopes even when HTTP succeeds', async function () {
  adapter.mock.mockImplementation(async () => ({
    status: 200, statusText: 'OK', data: { code: '24101', msg: 'Invalid symbol' }
  }))
  await assert.rejects(client.getTicker(), {
    message: '200 OK: Invalid symbol', code: '24101', status: 200, method: 'GET', path: '/v3/market/tickers'
  })
})

it('reports HTTP status, exchange code, retry header and V3 message', async function () {
  adapter.mock.mockImplementation(async () => {
    throw { response: { status: 429, statusText: 'Too Many Requests',
      headers: new axios.AxiosHeaders({ 'retry-after': '5' }),
      data: { code: 429, msg: 'Slow down' } } }
  })
  await assert.rejects(client.getAccountBills({ limit: 5 }), {
    message: '429 Too Many Requests: Slow down', code: 429, status: 429, statusText: 'Too Many Requests',
    retryAfter: '5', method: 'GET', path: '/v3/account/bills'
  })
})

it('keeps Axios credentials and echoed exchange details out of errors', async function () {
  adapter.mock.mockImplementation(async config => {
    throw { config, response: { status: 401, data: { code: 403, msg: 'sensitive account information' } } }
  })
  await assert.rejects(client.getAccountBalance(), error => {
    assert.equal(error.message, '401')
    assert.equal(error.code, 403)
    assert.equal(error.config, undefined)
    assert.equal(error.response, undefined)
    assert.equal(error.cause, undefined)
    return true
  })
  adapter.mock.mockImplementation(async () => ({ status: 200, data: { code: 403, msg: 'sensitive account information' } }))
  await assert.rejects(client.getAccountBalance(), { message: '200', code: 403 })
  adapter.mock.mockImplementation(async () => ({ status: 200, data: { code: 24101, msg: 'bad test-secret' } }))
  await assert.rejects(client.getAccountBalance(), { message: '200' })
})

it('reports a transport error without HTTP metadata', async function () {
  adapter.mock.mockImplementation(async () => {
    throw Object.assign(new Error('timeout of 5000ms exceeded'), { code: 'ECONNABORTED' })
  })
  await assert.rejects(client.getTicker(), {
    message: 'timeout of 5000ms exceeded', code: 'ECONNABORTED', status: undefined,
    retryAfter: undefined, method: 'GET', path: '/v3/market/tickers'
  })
})
