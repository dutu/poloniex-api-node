import assert from 'node:assert/strict'
import { createHmac, generateKeyPairSync, verify } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { inspect } from 'node:util'
import axios from 'axios'
import Poloniex from 'poloniex-api-node'

const symbol = 'BTC_USDT'
const order = { symbol, side: 'SELL', type: 'LIMIT', price: '60000', quantity: '1' }
const timestamp = 1700000000000
const originalAdapter = axios.defaults.adapter
const originalTimeout = axios.defaults.timeout
const originalTransformRequest = axios.defaults.transformRequest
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
  axios.defaults.timeout = originalTimeout
  axios.defaults.transformRequest = originalTransformRequest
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
    const client = new Poloniex({ apiKey: 'test-key', apiSecret: 'test-secret', recvWindow: 1500, restTimeout: 5000 })
    const prices = { symbol, price: '60000' }
    adapter.mock.mockImplementation(async () => ({ data: prices }))
    assert.deepEqual(await client.getPrices({ symbol, getApiCallRateInfo: false }), prices)
    const { headers, params, timeout } = request('GET', '/markets/BTC_USDT/price')
    assert.deepEqual(params, {})
    assert.equal(timeout, 5000)
    assert.equal(headers.key, undefined)
    assert.equal(headers.signature, undefined)
    assert.equal(headers.signatureMethod, undefined)
    assert.equal(headers.signTimestamp, undefined)
    assert.equal(headers.has('recvWindow'), false)
  })

  it('getCurrenciesV2() lists currencies without arguments or authentication', async function () {
    const currencies = [{ coin: 'USDT', networkList: [{ blockchain: 'TRX' }] }]
    adapter.mock.mockImplementation(async () => ({ data: currencies }))
    assert.deepEqual(await polo.getCurrenciesV2(), currencies)
    const { headers, params } = request('GET', '/v2/currencies')
    assert.deepEqual(params, {})
    assert.equal(headers.key, undefined)
    assert.equal(headers.signature, undefined)
  })

  it('getCurrenciesV2() puts the requested currency in the path only', async function () {
    const currency = { coin: 'USDT', networkList: [{ blockchain: 'TRX' }] }
    adapter.mock.mockImplementation(async () => ({ data: currency }))
    const options = Object.freeze({ currency: 'USDT', getApiCallRateInfo: false })
    assert.deepEqual(await polo.getCurrenciesV2(options), currency)
    const { headers, params } = request('GET', '/v2/currencies/USDT')
    assert.deepEqual(params, {})
    assert.equal(headers.key, undefined)
    assert.equal(headers.signature, undefined)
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

  it('uses the configured Axios default when restTimeout is omitted', async function () {
    axios.defaults.timeout = 2000
    await polo.getTimestamp()
    assert.equal(request('GET', '/timestamp').timeout, 2000)
  })

  it('passes an explicit zero restTimeout to Axios', async function () {
    axios.defaults.timeout = 2000
    await new Poloniex({ restTimeout: 0 }).getTimestamp()
    assert.equal(request('GET', '/timestamp').timeout, 0)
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

  it('signs and sends interest history pagination and time filters', async function () {
    const records = [{ id: '9007199254740993', currencyName: 'USDT', interest: '0.01' }]
    adapter.mock.mockImplementation(async () => ({ data: records }))
    const filters = Object.freeze({
      limit: 25, from: '9007199254740993', direction: 'PRE', startTime: 1699900000000, endTime: timestamp
    })
    assert.deepEqual(await polo.getAccountsInterestHistory(filters), records)
    const { headers, params, paramsSerializer } = request('GET', '/accounts/interest/history')
    assert.deepEqual(params, filters)
    const query = 'direction=PRE&endTime=1700000000000&from=9007199254740993&limit=25'
    assert.equal(paramsSerializer.serialize(params), `${query}&startTime=1699900000000`)
    checkHeaders(headers, `GET\n/accounts/interest/history\n${query}&signTimestamp=${timestamp}&startTime=1699900000000`)
  })

  it('uses the exchange defaults when interest history filters are omitted', async function () {
    await polo.getAccountsInterestHistory()
    const { headers, params } = request('GET', '/accounts/interest/history')
    assert.deepEqual(params, {})
    checkHeaders(headers, `GET\n/accounts/interest/history\nsignTimestamp=${timestamp}`)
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
    assert.equal(config.headers.has('recvWindow'), false)
    checkHeaders(config.headers, `GET\n/accounts\nsignTimestamp=${timestamp}`,
      'NqgtoAyxgZkj1zAzk3pgiDptdELI1Y+NmXxkt4cekog=')
  })

  for (const recvWindow of [1500, 0, -1]) {
    it(`sends recvWindow ${recvWindow} only as a header`, async function () {
      const polo = new Poloniex({ apiKey: 'test-key', apiSecret: 'test-secret', recvWindow })
      await polo.getAccountsInfo()
      const { headers, params, timeout } = request('GET', '/accounts')
      assert.equal(headers.get('recvWindow'), String(recvWindow))
      assert.deepEqual(params, {})
      assert.equal(timeout, axios.defaults.timeout)
      checkHeaders(headers, `GET\n/accounts\nsignTimestamp=${timestamp}`)
    })
  }

  it('keeps cancellation parameters out of the body for a single order', async function () {
    axios.defaults.transformRequest = [() => '{}']
    await polo.cancelOrder({ id: '42', symbol, getApiCallRateInfo: false })
    const config = request('DELETE', '/orders/42')
    assert.equal(config.data, undefined)
    checkHeaders(config.headers, `DELETE\n/orders/42\nsignTimestamp=${timestamp}`,
      '1lkcRR3CzXoGKLPdWR7pj6dj/mlMnCpmZw0dycbYS1w=')
  })

  for (const [name, path] of [['cancelAllOrders', '/orders'], ['cancelAllSmartOrders', '/smartorders']]) {
    for (const [label, args] of [['no arguments', []], ['an empty options object', [{}]]]) {
      it(`${name}() signs and sends an empty JSON object with ${label}`, async function () {
        await polo[name](...args)
        const { data, headers, params } = request('DELETE', path)
        assert.deepEqual(params, {})
        assert.equal(data, '{}')
        checkHeaders(headers, `DELETE\n${path}\nrequestBody={}&signTimestamp=${timestamp}`)
      })
    }
  }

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

  for (const [label, body] of [
    ['on-chain withdrawal', {
      coin: 'XRP', amount: '1.50', network: 'XRP', address: 'test-address', addressTag: '123', allowBorrow: false
    }],
    ['Poloniex account transfer', {
      coin: 'USDT', amount: '1.50', withdrawalType: '1', toAccount: 'recipient@example.test'
    }],
    ['HTX account transfer', {
      coin: 'USDT', amount: '1.50', withdrawalType: '4', toAccount: '42', withdrawOrderId: 'test-withdrawal'
    }]
  ]) {
    it(`withdrawCurrencyV2() signs and sends a v2 ${label}`, async function () {
      const response = { withdrawalRequestsId: 42 }
      adapter.mock.mockImplementation(async () => ({ data: response }))
      const options = Object.freeze({ ...body, getApiCallRateInfo: false })
      assert.deepEqual(await polo.withdrawCurrencyV2(options), response)
      const { data, headers, params } = request('POST', '/v2/wallets/withdraw')
      assert.deepEqual(params, {})
      assert.equal(data, JSON.stringify(body))
      checkHeaders(headers, `POST\n/v2/wallets/withdraw\nrequestBody=${data}&signTimestamp=${timestamp}`)
    })
  }

  it('serializes a signed order once and sends the JSON without Axios transforms', async function (t) {
    axios.defaults.transformRequest = [data => JSON.stringify(data, null, 2)]
    const body = { ...order, clientOrderId: 'café-1' }
    const toJSON = t.mock.fn(() => body)
    await polo.createOrder({ ...order, toJSON })

    const { data, headers } = request('POST', '/orders')
    assert.equal(toJSON.mock.callCount(), 1)
    assert.equal(data, JSON.stringify(body))
    checkHeaders(headers, `POST\n/orders\nrequestBody=${data}&signTimestamp=${timestamp}`)
  })

  it('signs and sends only the orders array without changing the supplied options', async function () {
    const client = new Poloniex({ apiKey: 'test-key', apiSecret: 'test-secret', recvWindow: 1500, restTimeout: 5000 })
    const orders = Object.freeze([
      Object.freeze({ ...order }),
      Object.freeze({ ...order, side: 'BUY', clientOrderId: 'buy-42' })
    ])
    const options = Object.freeze({ orders, getApiCallRateInfo: false })
    await client.createBatchOrders(options)

    const { data, headers, params, timeout } = request('POST', '/orders/batch')
    assert.deepEqual(params, {})
    assert.equal(timeout, 5000)
    assert.equal(headers.get('recvWindow'), '1500')
    assert.equal(data, JSON.stringify(orders))
    assert.deepEqual(JSON.parse(data), orders)
    checkHeaders(headers, `POST\n/orders/batch\nrequestBody=${data}&signTimestamp=${timestamp}`)
  })

  it('uses the same serialization for the batch body and signature', async function (t) {
    axios.defaults.transformRequest = [data => JSON.stringify(JSON.parse(data), null, 2)]
    const toJSON = t.mock.fn(() => ({ ...order, clientOrderId: String(toJSON.mock.callCount()) }))
    await polo.createBatchOrders({ orders: [{ toJSON }] })

    const { data, headers } = request('POST', '/orders/batch')
    assert.equal(toJSON.mock.callCount(), 1)
    checkHeaders(headers, `POST\n/orders/batch\nrequestBody=${data}&signTimestamp=${timestamp}`)
  })

  it('signs and sends an empty orders array for Poloniex to validate', async function () {
    await polo.createBatchOrders({ orders: [] })

    const { data, headers } = request('POST', '/orders/batch')
    assert.equal(data, '[]')
    checkHeaders(headers, `POST\n/orders/batch\nrequestBody=[]&signTimestamp=${timestamp}`)
  })

  it('rejects a truthy rate query before reading orders, signing or dispatching', async function () {
    const options = Object.create({ getApiCallRateInfo: 'yes' })
    Object.defineProperty(options, 'orders', { get: () => assert.fail('Unexpected orders access') })
    const result = polo.createBatchOrders(options)
    assert.ok(result instanceof Promise)
    await assert.rejects(result, /getApiCallRateInfo was removed in version 4/)
    assert.equal(Date.now.mock.callCount(), 0)
    assert.equal(adapter.mock.callCount(), 0)
  })

  it('returns a successful batch response with both accepted and rejected orders', async function () {
    const data = [{ id: '42', code: 200 }, { code: 21709, message: 'Insufficient balance' }]
    adapter.mock.mockImplementation(async () => ({ status: 200, data }))
    assert.equal(await polo.createBatchOrders({ orders: [order, order] }), data)
    request('POST', '/orders/batch')
  })

  it('returns HTTP 200 response data even when it contains a code and message', async function () {
    const data = { code: 200, message: 'Success' }
    adapter.mock.mockImplementation(async () => ({ status: 200, data }))
    assert.equal(await polo.getAccountsInfo(), data)
    request('GET', '/accounts')
  })
})

describe('Ed25519 REST authentication', function () {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' })

  function checkSignature(headers, payload) {
    assert.equal(headers.key, 'ed25519-api-key')
    assert.equal(headers.signatureMethod, 'Ed25519')
    assert.equal(headers.signTimestamp, String(timestamp))
    const signature = Buffer.from(headers.signature, 'base64')
    assert.equal(signature.length, 64)
    assert.equal(headers.signature, signature.toString('base64'))
    assert.ok(verify(null, Buffer.from(payload), publicKey, signature))
  }

  it('signs the encoded GET query with a PEM private key', async function () {
    const client = new Poloniex({ apiKey: 'ed25519-api-key', ed25519PrivateKey: pem, recvWindow: 1500 })
    const options = { symbols: 'BTC_USDT,ETH_USDT', limit: 5 }
    assert.deepEqual(await client.getTradesHistory(options), { id: '42' })

    const { headers, params, paramsSerializer } = request('GET', '/trades')
    assert.deepEqual(params, options)
    assert.equal(paramsSerializer.serialize(params), 'limit=5&symbols=BTC_USDT%2CETH_USDT')
    assert.equal(headers.get('recvWindow'), '1500')
    checkSignature(headers, `GET\n/trades\nlimit=5&signTimestamp=${timestamp}&symbols=BTC_USDT%2CETH_USDT`)
  })

  it('signs the JSON body with a private KeyObject', async function () {
    const client = new Poloniex({ apiKey: 'ed25519-api-key', ed25519PrivateKey: privateKey })
    await client.createOrder(order)

    const { data, headers, params } = request('POST', '/orders')
    assert.deepEqual(params, {})
    assert.equal(data, JSON.stringify(order))
    checkSignature(headers, `POST\n/orders\nrequestBody=${data}&signTimestamp=${timestamp}`)
  })

  it('signs the batch JSON array with a PEM buffer', async function () {
    const client = new Poloniex({ apiKey: 'ed25519-api-key', ed25519PrivateKey: Buffer.from(pem) })
    const orders = [order, { ...order, side: 'BUY' }]
    await client.createBatchOrders({ orders })

    const { data, headers, params } = request('POST', '/orders/batch')
    assert.deepEqual(params, {})
    assert.equal(data, JSON.stringify(orders))
    checkSignature(headers, `POST\n/orders/batch\nrequestBody=${data}&signTimestamp=${timestamp}`)
  })

  it('signs a single-order cancellation without a request body', async function () {
    const client = new Poloniex({ apiKey: 'ed25519-api-key', ed25519PrivateKey: privateKey })
    await client.cancelOrder({ id: '42' })

    const { data, headers, params } = request('DELETE', '/orders/42')
    assert.deepEqual(params, {})
    assert.equal(data, undefined)
    checkSignature(headers, `DELETE\n/orders/42\nsignTimestamp=${timestamp}`)
  })

  it('signs and sends an empty JSON object when cancelling all orders', async function () {
    const client = new Poloniex({ apiKey: 'ed25519-api-key', ed25519PrivateKey: privateKey })
    await client.cancelAllOrders()

    const { data, headers, params } = request('DELETE', '/orders')
    assert.deepEqual(params, {})
    assert.equal(data, '{}')
    checkSignature(headers, `DELETE\n/orders\nrequestBody={}&signTimestamp=${timestamp}`)
  })

  it('rejects invalid key material, public keys, and other key algorithms', function () {
    const otherPrivateKey = generateKeyPairSync('x25519').privateKey
    for (const ed25519PrivateKey of ['invalid PEM', publicKey, otherPrivateKey]) {
      assert.throws(() => new Poloniex({ ed25519PrivateKey }), {
        name: 'TypeError',
        message: 'ed25519PrivateKey must be an Ed25519 private key'
      })
    }
    assert.equal(adapter.mock.callCount(), 0)
  })
})

describe('REST request errors', function () {
  it('reports a structured error when a response interceptor returns no response', async function (t) {
    const interceptor = axios.interceptors.response.use(() => undefined)
    t.after(() => axios.interceptors.response.eject(interceptor))

    await assert.rejects(polo.getTimestamp(), {
      name: 'Error',
      message: /undefined.*reading 'data'/,
      code: undefined,
      status: undefined,
      statusText: undefined,
      retryAfter: undefined,
      method: 'GET',
      path: '/timestamp'
    })
    request('GET', '/timestamp')
  })

  it('reports redirects without requesting their destination', async function (t) {
    const requests = []
    const server = createServer((request, response) => {
      requests.push(request.url)
      if (request.url === '/redirected') {
        response.end('{}')
        return
      }
      response.writeHead(307, { Location: '/redirected' }).end()
    })
    t.after(() => new Promise(resolve => server.close(resolve)))
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')

    const httpAdapter = axios.getAdapter('http')
    axios.defaults.adapter = config => httpAdapter({
      ...config, url: new URL(config.url).pathname, baseURL: `http://127.0.0.1:${server.address().port}`, proxy: false
    })

    await assert.rejects(polo.getTimestamp(), { status: 307, path: '/timestamp' })
    await assert.rejects(polo.getAccountsInfo(), { status: 307, path: '/accounts' })
    assert.deepEqual(requests, ['/timestamp', '/accounts'])
  })

  for (const [label, exchangeCode, transportCode, code] of [
    ['numeric', 21709, 'ERR_BAD_REQUEST', 21709],
    ['zero', 0, 'ERR_BAD_REQUEST', 0],
    ['string', '21709', 'ERR_BAD_REQUEST', '21709'],
    ['null', null, 'ERR_BAD_REQUEST', 'ERR_BAD_REQUEST'],
    ['malformed', { privateAccount: 'private-value' }, 'ERR_BAD_REQUEST', 'ERR_BAD_REQUEST'],
    ['absent', undefined, undefined, undefined]
  ]) {
    it(`reports HTTP 400 when the Poloniex code is ${label}`, async function () {
      adapter.mock.mockImplementation(async () => {
        throw new axios.AxiosError('Request failed', transportCode, undefined, undefined, {
          status: 400, statusText: 'Bad Request', data: { message: 'Insufficient balance', code: exchangeCode }
        })
      })
      await assert.rejects(polo.createOrder(order), {
        name: 'Error', message: '400 Bad Request: Insufficient balance', code,
        status: 400, statusText: 'Bad Request', method: 'POST', path: '/orders'
      })
      request('POST', '/orders')
    })
  }

  for (const [label, retryAfter] of [
    ['seconds', '00120'],
    ['an HTTP date', 'Wed, 21 Oct 2015 07:28:00 GMT'],
    ['no Retry-After', undefined]
  ]) {
    it(`reports HTTP 429 with ${label} without retrying`, async function () {
      adapter.mock.mockImplementation(async () => {
        const headers = retryAfter === undefined ? {} : { 'rEtRy-AfTeR': retryAfter }
        throw new axios.AxiosError('Request failed', 'ERR_BAD_REQUEST', undefined, undefined, {
          status: 429, statusText: 'Too Many Requests', headers
        })
      })
      await assert.rejects(polo.getTimestamp(), {
        message: '429 Too Many Requests', status: 429, statusText: 'Too Many Requests', retryAfter,
        method: 'GET', path: '/timestamp'
      })
      request('GET', '/timestamp')
    })
  }

  for (const [label, statusText, data, message] of [
    ['an empty response', 'Service Unavailable', '', '503 Service Unavailable'],
    ['no status text', undefined, { message: 'Temporarily offline' }, '503: Temporarily offline'],
    ['no status text or detail', '', null, '503'],
    ['a duplicate message', 'Service Unavailable', { message: 'Service Unavailable' }, '503 Service Unavailable'],
    ['a message with the status prefix', 'Service Unavailable',
      { message: '503 Service Unavailable: Try later' }, '503 Service Unavailable: Try later'],
    ['a message with the status text prefix', 'Service Unavailable',
      { message: 'Service Unavailable: Try later' }, '503 Service Unavailable: Try later'],
    ['a message with the status code and no status text', undefined,
      { message: '503 Service Unavailable' }, '503 Service Unavailable'],
    ['an HTML body', 'Service Unavailable', '<html>Proxy error</html>', '503 Service Unavailable'],
    ['markup in the message', 'Service Unavailable', { message: '<p>Proxy error</p>' }, '503 Service Unavailable'],
    ['an object in the message', 'Service Unavailable', { message: { accountId: 42 } }, '503 Service Unavailable'],
    ['an array body', 'Service Unavailable', [{ message: 'Try later' }], '503 Service Unavailable']
  ]) {
    it(`reports HTTP 503 with ${label}`, async function () {
      adapter.mock.mockImplementation(async () => {
        throw new axios.AxiosError('Request failed', 'ERR_BAD_RESPONSE', undefined, undefined, {
          status: 503, statusText, data
        })
      })
      await assert.rejects(polo.getTimestamp(), {
        message, code: 'ERR_BAD_RESPONSE', status: 503, statusText: statusText || undefined
      })
      request('GET', '/timestamp')
    })
  }

  for (const [label, failure, code, message] of [
    ['connection reset', new Error('Connection reset'), 'ECONNRESET', 'Connection reset'],
    ['timeout', new axios.AxiosError('timeout of 1000ms exceeded', 'ECONNABORTED'), 'ECONNABORTED', 'timeout of 1000ms exceeded'],
    ['cancellation', new axios.CanceledError(), 'ERR_CANCELED', 'canceled'],
    ['URL in a transport error', new Error('Failed to fetch https://api.poloniex.com/?query=private-value'),
      'ERR_NETWORK', 'Request failed']
  ]) {
    it(`reports ${label} without HTTP metadata or retries`, async function () {
      adapter.mock.mockImplementation(async () => { throw Object.assign(failure, { code }) })
      await assert.rejects(polo.getTimestamp(), {
        name: 'Error', message, code, status: undefined, statusText: undefined, retryAfter: undefined,
        method: 'GET', path: '/timestamp'
      })
      request('GET', '/timestamp')
    })
  }

  for (const [label, status, statusText, detail] of [
    ['private account details', 401, 'Unauthorized', () => 'Authentication failed for private account private-value'],
    ['private account details', 403, 'Forbidden', () => 'Access denied for private account private-value'],
    ['a signature', 400, 'Bad Request', (config) => `Rejected ${config.headers.signature}`],
    ['configured credentials', 400, 'Bad Request', () => 'Invalid credentials for test-key and test-secret'],
    ['an authentication header', 400, 'Bad Request', () => 'Authorization: Bearer private-value'],
    ['a request body', 400, 'Bad Request', (config) => `Rejected order ${config.data}`]
  ]) {
    it(`omits ${label} from the HTTP ${status} error`, async function () {
      adapter.mock.mockImplementation(async (config) => {
        throw new axios.AxiosError(`Request failed for ${config.headers.key}`, 'ERR_BAD_REQUEST', config,
          { privateAccount: 'private-value' }, {
            status, statusText, data: { code: 601, message: detail(config), privateAccount: 'private-value' }
          })
      })
      await assert.rejects(polo.createOrder({ ...order, clientOrderId: 'private-value' }), (error) => {
        assert.equal(Object.getPrototypeOf(error), Error.prototype)
        assert.equal(error.message, `${status} ${statusText}`)
        assert.equal(error.code, 601)
        assert.match(error.stack, /^Error: /)
        assert.deepEqual(Object.getOwnPropertyNames(error).sort(),
          ['code', 'message', 'method', 'path', 'retryAfter', 'stack', 'status', 'statusText'])
        const signature = request('POST', '/orders').headers.signature
        const rendered = inspect(error, { showHidden: true })
        for (const sensitive of ['test-key', 'test-secret', signature, 'private-value']) {
          assert.ok(!rendered.includes(sensitive))
        }
        return true
      })
    })
  }

  it('reports the dynamic path of a failed authenticated request', async function () {
    const message = 'Order [42] unavailable (state=closed). See https://api-docs.poloniex.com/spot/error-code'
    adapter.mock.mockImplementation(async (config) => {
      throw new axios.AxiosError('Request failed', 'ERR_BAD_REQUEST', config, undefined, {
        status: 404,
        statusText: 'Not Found',
        data: { code: config.headers.key, message },
        headers: { 'Retry-After': config.headers.signature }
      })
    })
    await assert.rejects(polo.getOrderDetails({ id: '42' }), {
      message: `404 Not Found: ${message}`, code: 'ERR_BAD_REQUEST', retryAfter: undefined,
      status: 404, statusText: 'Not Found', method: 'GET', path: '/orders/42'
    })
    const { headers } = request('GET', '/orders/42')
    checkHeaders(headers, `GET\n/orders/42\nsignTimestamp=${timestamp}`)
  })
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
