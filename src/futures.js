import Debug from 'debug'
import {
  createPoloniexWebSocket, createRequestError, parseEd25519PrivateKey, sendRequest, signEd25519, signHmac
} from './transport.js'

const restUrl = 'https://api.poloniex.com'
const wsUrl = 'wss://ws.poloniex.com/ws/v3'
const dbg_wsPub = Debug('plx:futures:ws:pub')
const dbg_wsAuth = Debug('plx:futures:ws:auth')

function hasValue(value) {
  return value !== undefined && value !== null && (typeof value !== 'string' || value.trim() !== '')
}

function checkParameters(params = {}, required) {
  if (params === null || typeof params !== 'object' || Array.isArray(params)) {
    throw new TypeError('Expected request parameters as an object')
  }
  for (const name of required) {
    if (!Object.hasOwn(params, name) || !hasValue(params[name])) {
      throw new Error(`Missing required parameter: ${name}`)
    }
    if (name === 'symbol' && typeof params.symbol !== 'string') {
      throw new TypeError('symbol must be a string')
    }
  }
}

function checkOrderIds(params) {
  if (![params.ordId, params.clOrdId].some(hasValue)) {
    throw new Error('Either ordId or clOrdId is required')
  }
}

function serializeQuery(params) {
  return Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => {
      if (!['string', 'number', 'boolean', 'bigint'].includes(typeof value) ||
          (typeof value === 'number' && !Number.isFinite(value))) {
        throw new TypeError(`Invalid query parameter: ${key}`)
      }
      return `${encodeURIComponent(key)}=${encodeURIComponent(value)}`
    })
    .sort()
    .join('&')
}

function getResponseMessage(data) {
  if ([401, '401', 403, '403'].includes(data?.code)) return undefined
  return typeof data?.msg === 'string' ? data.msg : data?.message
}

/** Poloniex Futures V3 client with HMAC-SHA256 and Ed25519 authentication. */
export class PoloniexFutures {
  #apiKey
  #apiSecret
  #ed25519PrivateKey
  #recvWindow
  #restTimeout

  constructor({ apiKey = '', apiSecret = '', ed25519PrivateKey, recvWindow, restTimeout } = {}) {
    this.#apiKey = apiKey
    this.#apiSecret = apiSecret
    if (ed25519PrivateKey !== undefined) {
      this.#ed25519PrivateKey = parseEd25519PrivateKey(ed25519PrivateKey)
    }
    this.#recvWindow = recvWindow
    this.#restTimeout = restTimeout
  }

  #checkCredentials() {
    if (typeof this.#apiKey !== 'string' || !this.#apiKey.trim() ||
        (!this.#ed25519PrivateKey && (typeof this.#apiSecret !== 'string' || !this.#apiSecret.trim()))) {
      throw new Error('Futures authentication requires apiKey and either apiSecret or ed25519PrivateKey')
    }
  }

  #sign(payload) {
    return this.#ed25519PrivateKey
      ? signEd25519(this.#ed25519PrivateKey, payload)
      : signHmac(this.#apiSecret, payload)
  }

  async #requestPub(endpoint, params, required = []) {
    checkParameters(params, required)
    return this.#request('GET', '/market' + endpoint, params, false)
  }

  async #requestAuth(method, endpoint, params, required = []) {
    checkParameters(params, required)
    return this.#request(method, endpoint, params, true)
  }

  async #request(method, endpoint, params, authenticated) {
    const path = '/v3' + endpoint
    const config = { method, url: restUrl + path }
    if (this.#restTimeout !== undefined) config.timeout = this.#restTimeout

    const isGet = method === 'GET'
    if (isGet) {
      params = { ...params }
      if (Object.hasOwn(params, 'signTimestamp')) {
        throw new Error('signTimestamp is reserved for authentication')
      }
      const query = serializeQuery(params)
      config.params = params
      config.paramsSerializer = { serialize: () => query }
    } else {
      if (params !== undefined) config.data = JSON.stringify(params)
      // Axios must send the serialized body used in the signature.
      config.transformRequest = [data => data]
    }

    if (authenticated) {
      this.#checkCredentials()
      const signTimestamp = Date.now()
      let payload = `signTimestamp=${signTimestamp}`
      if (isGet) {
        payload = serializeQuery({ ...params, signTimestamp })
      } else if (config.data !== undefined) {
        payload = `requestBody=${config.data}&${payload}`
      }
      config.headers = {
        'Content-Type': 'application/json',
        key: this.#apiKey,
        signatureMethod: this.#ed25519PrivateKey ? 'Ed25519' : 'HmacSHA256',
        signTimestamp,
        signature: this.#sign(`${method}\n${path}\n${payload}`)
      }
      if (this.#recvWindow !== undefined) config.headers.recvWindow = String(this.#recvWindow)
    }

    const credentials = [this.#apiKey, this.#apiSecret, config.headers?.signature]
    const response = await sendRequest(config, path, credentials, getResponseMessage)
    const code = response.data?.code
    if (code !== undefined && code !== 200 && code !== '200') {
      throw createRequestError({ response }, method, path, credentials, getResponseMessage)
    }
    return response.data
  }

  // Market data

  getOrderBook(params) {
    return this.#requestPub('/orderBook', params, ['symbol'])
  }

  getCandles(params) {
    return this.#requestPub('/candles', params, ['symbol', 'interval'])
  }

  getTrades(params) {
    return this.#requestPub('/trades', params, ['symbol'])
  }

  getLiquidationOrders(params) {
    return this.#requestPub('/liquidationOrder', params)
  }

  getTicker(params) {
    return this.#requestPub('/tickers', params)
  }

  getIndexPrice(params) {
    return this.#requestPub('/indexPrice', params)
  }

  getIndexPriceComponents(params) {
    return this.#requestPub('/indexPriceComponents', params, ['symbol'])
  }

  getIndexPriceCandles(params) {
    return this.#requestPub('/indexPriceCandlesticks', params, ['symbol', 'interval'])
  }

  getPremiumIndexCandles(params) {
    return this.#requestPub('/premiumIndexCandlesticks', params, ['symbol', 'interval'])
  }

  getMarkPrice(params) {
    return this.#requestPub('/markPrice', params)
  }

  getMarkPriceCandles(params) {
    return this.#requestPub('/markPriceCandlesticks', params, ['symbol', 'interval'])
  }

  getAllInstruments(params) {
    return this.#requestPub('/allInstruments', params)
  }

  getInstruments(params) {
    return this.#requestPub('/instruments', params, ['symbol'])
  }

  getFundingRate(params) {
    return this.#requestPub('/fundingRate', params, ['symbol'])
  }

  getFundingRateHistory(params) {
    return this.#requestPub('/fundingRate/history', params)
  }

  getOpenInterest(params) {
    return this.#requestPub('/openInterest', params, ['symbol'])
  }

  getInsuranceFund() {
    return this.#requestPub('/insurance')
  }

  getFuturesRiskLimit(params) {
    return this.#requestPub('/riskLimit', params, ['symbol'])
  }

  getLimitPrice(params) {
    return this.#requestPub('/limitPrice', params, ['symbol'])
  }

  // Account

  getAccountBalance() {
    return this.#requestAuth('GET', '/account/balance', undefined)
  }

  getAccountBills(params) {
    return this.#requestAuth('GET', '/account/bills', params)
  }

  // Trading

  createOrder(params) {
    return this.#requestAuth('POST', '/trade/order', params, ['symbol', 'side', 'type', 'sz'])
  }

  async createMultipleOrders(orders) {
    if (!Array.isArray(orders) || orders.length === 0) {
      throw new TypeError('Expected a non-empty array of orders')
    }
    for (const order of orders) checkParameters(order, ['symbol', 'side', 'type', 'sz'])
    return this.#request('POST', '/trade/orders', orders, true)
  }

  async cancelOrder(params) {
    checkParameters(params, ['symbol'])
    checkOrderIds(params)
    return this.#requestAuth('DELETE', '/trade/order', params)
  }

  async cancelMultipleOrders(params) {
    checkParameters(params, ['symbol'])
    for (const key of ['ordIds', 'clOrdIds']) {
      if (params[key] !== undefined && (!Array.isArray(params[key]) ||
          !params[key].every(id => typeof id === 'string' && id.trim()))) {
        throw new TypeError(`${key} must be an array of order ID strings`)
      }
    }
    if (!params.ordIds?.length && !params.clOrdIds?.length) {
      throw new Error('Either ordIds or clOrdIds is required')
    }
    return this.#requestAuth('DELETE', '/trade/batchOrders', params)
  }

  async cancelAllOrders(params = {}) {
    checkParameters(params, [])
    const prototype = Object.getPrototypeOf(params)
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('Expected cancel filters as a plain object')
    }

    // Copy validated filters so JSON serialization cannot silently drop them.
    const filters = {}
    for (const name of Object.getOwnPropertyNames(params)) {
      const value = params[name]
      if (name === 'symbol') {
        if (typeof value !== 'string' || !value.trim()) throw new TypeError('symbol must be a non-empty string')
      } else if (name === 'side') {
        if (typeof value !== 'string' || !['', 'BUY', 'SELL'].includes(value.toUpperCase())) {
          throw new TypeError('side must be BUY, SELL or an empty string')
        }
      } else {
        throw new TypeError(`Unknown cancel filter: ${name}`)
      }
      filters[name] = value
    }
    return this.#requestAuth('DELETE', '/trade/allOrders', filters)
  }

  async closePosition(params = {}) {
    // An explicitly empty symbol is documented as closing all matching positions.
    if (params?.symbol !== '' || !Object.hasOwn(params, 'symbol')) checkParameters(params, ['symbol'])
    return this.#requestAuth('POST', '/trade/position', params, ['mgnMode'])
  }

  closeAllPositions() {
    return this.#requestAuth('POST', '/trade/positionAll', undefined)
  }

  getOpenOrders(params) {
    return this.#requestAuth('GET', '/trade/order/opens', params)
  }

  getTradesHistory(params) {
    return this.#requestAuth('GET', '/trade/order/trades', params)
  }

  getOrdersHistory(params) {
    return this.#requestAuth('GET', '/trade/order/history', params)
  }

  async getOrder(params = {}) {
    checkParameters(params, [])
    checkOrderIds(params)
    return this.#requestAuth('GET', '/trade/order/details', params)
  }

  // Positions

  getOpenPositions(params) {
    return this.#requestAuth('GET', '/trade/position/opens', params)
  }

  getPositionsHistory(params) {
    return this.#requestAuth('GET', '/trade/position/history', params)
  }

  adjustIsolatedMargin(params) {
    return this.#requestAuth('POST', '/trade/position/margin', params, ['symbol', 'amt', 'type'])
  }

  getLeverages(params) {
    return this.#requestAuth('GET', '/position/leverages', params, ['symbol'])
  }

  setLeverage(params) {
    return this.#requestAuth('POST', '/position/leverage', params, ['symbol', 'mgnMode', 'posSide', 'lever'])
  }

  setPositionMode(params) {
    return this.#requestAuth('POST', '/position/mode', params, ['posMode'])
  }

  getPositionMode() {
    return this.#requestAuth('GET', '/position/mode', undefined)
  }

  getPositionRiskLimit(params) {
    return this.#requestAuth('GET', '/position/riskLimit', params, ['symbol'])
  }

  /** @deprecated Poloniex retired the standalone margin mode switch. */
  setMarginMode(params) {
    return this.#requestAuth('POST', '/position/switchIsolated', params, ['symbol', 'mgnMode'])
  }

  /** @deprecated Poloniex retired the standalone margin mode query. */
  getMarginMode(params) {
    return this.#requestAuth('GET', '/position/marginType', params, ['symbol'])
  }

  /** @deprecated Use getLeverages() for the current endpoint. */
  getLeverage(params) {
    return this.#requestAuth('GET', '/position/leverage', params, ['symbol'])
  }

  newPublicWebSocket(options = {}) {
    return createPoloniexWebSocket(wsUrl + '/public', options, dbg_wsPub)
  }

  newAuthenticatedWebSocket(options = {}) {
    this.#checkCredentials()
    const ws = createPoloniexWebSocket(wsUrl + '/private', options, dbg_wsAuth)
    ws.on('open', () => {
      // The WebSocket signature uses /ws, regardless of the connection URL.
      const signTimestamp = Date.now()
      const signature = this.#sign(`GET\n/ws\nsignTimestamp=${signTimestamp}`)
      ws.send({
        event: 'subscribe',
        channel: ['auth'],
        params: {
          key: this.#apiKey,
          signTimestamp,
          signature,
          ...(this.#ed25519PrivateKey && { signatureMethod: 'Ed25519' })
        }
      })
    })
    return ws
  }
}
