/** @module poloniex-api-node */

import { createHmac, createPrivateKey, KeyObject, sign } from 'node:crypto'
import axios from 'axios'
import Debug from 'debug'
import { ForeverWebSocket } from 'forever-websocket'

const dbg_wsPub = Debug('plx:ws:pub')
const dbg_wsAuth = Debug('plx:ws:auth')

/**
 * Creates a new Poloniex object
 * @class Poloniex
 * @param {String} [apiKey]
 * @param {String} [apiSecret] - HMAC-SHA256 secret
 * @param {String|Buffer|KeyObject} [ed25519PrivateKey] - PEM or private KeyObject for Ed25519 signing
 * @param {Number} [recvWindow] - Maximum age in milliseconds for signed REST requests
 * @param {Number} [restTimeout] - Axios timeout in milliseconds for REST requests
 * @returns this
 */
export default class Poloniex {
  /* API endpoints */
  static #baseUrl = {
    rest: 'https://api.poloniex.com',
    wsPrivate: 'wss://ws.poloniex.com/ws/private',
    wsPublic: 'wss://ws.poloniex.com/ws/public',
  }

  #apiKey
  #apiSecret
  #ed25519PrivateKey
  #recvWindow
  #restTimeout

  constructor({ apiKey = '', apiSecret = '', ed25519PrivateKey, recvWindow, restTimeout } = {}) {
    this.#apiKey = apiKey
    this.#apiSecret = apiSecret
    if (ed25519PrivateKey !== undefined) {
      const message = 'ed25519PrivateKey must be an Ed25519 private key'
      let key
      try {
        key = ed25519PrivateKey instanceof KeyObject ? ed25519PrivateKey : createPrivateKey(ed25519PrivateKey)
      } catch {
        throw new TypeError(message)
      }
      if (key.type !== 'private' || key.asymmetricKeyType !== 'ed25519') {
        throw new TypeError(message)
      }
      this.#ed25519PrivateKey = key
    }
    this.#recvWindow = recvWindow
    this.#restTimeout = restTimeout
  }

  /* Check the original options before omitting path parameters or signing. */
  static #rejectRateQuery(input) {
    if (input?.getApiCallRateInfo) {
      throw new Error('getApiCallRateInfo was removed in version 4. Remove the entire rate query.')
    }
  }

  static #prepareParameters(input = {}, pathKey, requiredPathParameter) {
    Poloniex.#rejectRateQuery(input)
    if (requiredPathParameter) {
      const value = input?.[requiredPathParameter]
      if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
        throw new Error(`Missing required parameter: ${requiredPathParameter}`)
      }
    }

    // A null pathKey marks endpoints that take no query or body parameters.
    if (pathKey === null) return {}
    if (!pathKey && !Object.hasOwn(input, 'getApiCallRateInfo')) return input
    const { getApiCallRateInfo, ...params } = input
    if (pathKey) delete params[pathKey]
    return params
  }

  static #createRequestError(err, method, path, credentials) {
    const response = err?.response
    const status = typeof response?.status === 'number' ? response.status : undefined
    const authenticationFailure = status === 401 || status === 403

    const safeString = (value) => {
      if (typeof value !== 'string') return undefined
      if (credentials.some((credential) => credential && value.includes(credential))) return undefined
      if (/\b(?:authorization|api[-_ ]?key|signature|signTimestamp)\s*[:=]/i.test(value)) return undefined
      return value
    }
    const safeCode = (value) => typeof value === 'number' ? value : safeString(value)

    // Keep diagnostic prose and omit markup and recognizable request data.
    const safeText = (value) => {
      const text = safeString(value)?.trim().replace(/:+$/, '').trimEnd()
      if (!text || /[\r\n]|<[/!a-z][^>]*>|\{\s*"/i.test(text)) return undefined
      if (/https?:\/\/(?:[^/\s?#]*@|\S*[?#])/i.test(text)) return undefined
      return text
    }

    const statusText = safeText(response?.statusText)
    const summary = [status, statusText].filter((value) => value !== undefined).join(' ')
    const responseMessage = authenticationFailure ? undefined : response?.data?.message
    const detail = safeText(response ? responseMessage : err?.message)

    let message = summary || detail || 'Request failed'
    if (summary && detail) {
      const lowerDetail = detail.toLowerCase()
      if (lowerDetail.startsWith(summary.toLowerCase() + ':') || (!statusText && detail.startsWith(`${status} `))) {
        message = detail
      } else if (statusText && lowerDetail.startsWith(statusText.toLowerCase() + ':')) {
        message = status === undefined ? detail : `${status} ${detail}`
      } else if (![summary, statusText, status?.toString()].some((part) => part?.toLowerCase() === lowerDetail)) {
        message = summary + ': ' + detail
      }
    }

    return Object.assign(new Error(message), {
      code: safeCode(response?.data?.code) ?? safeCode(err?.code),
      status,
      statusText,
      retryAfter: safeString(response?.headers?.get?.('retry-after')),
      method,
      path: path.split(/[?#]/, 1)[0]
    })
  }

  /* Public endpoints always use GET. */
  async #requestPub(path, requestParameters, pathKey, requiredPathParameter) {
    const params = Poloniex.#prepareParameters(requestParameters, pathKey, requiredPathParameter)
    return this.#sendRequest('GET', path, params)
  }

  /* Encode query parameters exactly as the signature does. */
  static #serializeQuery(input) {
    return Object.entries(input)
      .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
      .sort()
      .join('&')
  }

  /* Sign the same query or body that Axios will send. */
  async #requestAuth(method, path, requestParameters, pathKey, requiredPathParameter) {
    const input = Poloniex.#prepareParameters(requestParameters, pathKey, requiredPathParameter)
    const isGet = method === 'GET'
    const params = isGet ? input : {}
    const hasBodyParameters = !isGet && Object.keys(input).length > 0
    const requiresBody = method === 'DELETE' && (path === '/orders' || path === '/smartorders')
    const emptyBody = requiresBody && !hasBodyParameters ? '{}' : undefined
    const body = hasBodyParameters ? input : emptyBody
    const paramsSerializer = isGet ? { serialize: () => Poloniex.#serializeQuery(input) } : undefined
    const headers = this.#getRequestHeaders(method, path, input, emptyBody, this.#ed25519PrivateKey)
    return this.#sendRequest(method, path, params, body, headers, paramsSerializer)
  }

  async #sendRequest(method, path, params, data, headers, paramsSerializer) {
    const url = Poloniex.#baseUrl.rest + path
    if (headers && this.#recvWindow !== undefined) headers.recvWindow = String(this.#recvWindow)
    try {
      const response = await axios({
        method, url, headers, params, data, maxRedirects: 0,
        ...(paramsSerializer && { paramsSerializer }),
        ...(this.#restTimeout !== undefined && { timeout: this.#restTimeout })
      })
      return response.data
    } catch (err) {
      throw Poloniex.#createRequestError(err, method, path, [this.#apiKey, this.#apiSecret, headers?.signature])
    }
  }

  /* Generate signed request headers. */
  #getRequestHeaders(method, path, input = {}, serializedBody, ed25519PrivateKey) {
    const timestamp = Date.now()
    let requestString = `signTimestamp=${timestamp}`
    if (method === 'GET') {
      const values = [requestString]
      for (const [key, value] of Object.entries(input)) {
        values.push(`${key}=${encodeURIComponent(value)}`)
      }
      requestString = values.sort().join('&')
    } else if (serializedBody !== undefined || Object.keys(input).length > 0) {
      requestString = `requestBody=${serializedBody ?? JSON.stringify(input)}&${requestString}`
    }

    const payload = `${method}\n${path}\n${requestString}`
    const signature = ed25519PrivateKey
      ? sign(null, Buffer.from(payload), ed25519PrivateKey).toString('base64')
      : createHmac('sha256', this.#apiSecret).update(payload).digest('base64')
    return {
      'Content-Type': 'application/json',
      key: this.#apiKey,
      signatureMethod: ed25519PrivateKey ? 'Ed25519' : 'HmacSHA256',
      signature,
      signTimestamp: timestamp
    }
  }

  /**
   * Get symbols and their trade info.
   *
   * @param {Object} [requestParameters]
   * @param {String} [requestParameters.symbol] - a single symbol name
   * @returns {Promise<*>} - Poloniex response
   */
  getSymbols(requestParameters) {
    const path = ['/markets', requestParameters?.symbol].filter(Boolean).join('/')
    return this.#requestPub(path, requestParameters, 'symbol')
  }

  /**
   * Get supported currencies.
   *
   * @param {Object} [requestParameters]
   * @param {String} [requestParameters.currency] - a single currency
   * @returns {Promise<*>} - Poloniex response
   */
  getCurrencies(requestParameters) {
    const path = ['/currencies', requestParameters?.currency].filter(Boolean).join('/')
    return this.#requestPub(path, requestParameters, 'currency')
  }

  /**
   * Get v2 currency information, including per-network metadata.
   *
   * @param {Object} [requestParameters]
   * @param {String} [requestParameters.currency] - a single currency symbol
   * @returns {Promise<*>} - Poloniex response
   */
  getCurrenciesV2(requestParameters) {
    const path = ['/v2/currencies', requestParameters?.currency].filter(Boolean).join('/')
    return this.#requestPub(path, requestParameters, 'currency')
  }

  /**
   * Get current server time.
   *
   * @returns {Promise<*>} - Poloniex response
   */
  getTimestamp(requestParameters) {
    return this.#requestPub('/timestamp', requestParameters, null)
  }

  /**
   * Get the latest trade price for symbols.
   *
   * @param {Object} [requestParameters]
   * @param {String} [requestParameters.symbol] - a single symbol
   * @returns {Promise<*>} - Poloniex response
   */
  getPrices(requestParameters) {
    const path = ['/markets', requestParameters?.symbol, 'price'].filter(Boolean).join('/')
    return this.#requestPub(path, requestParameters, 'symbol')
  }

  /**
   * Get the latest mark price for cross margin symbols.
   *
   * @param {Object} [requestParameters]
   * @param {String} [requestParameters.symbol] - a single symbol
   * @returns {Promise<*>} - Poloniex response
   */
  getMarkPrice(requestParameters) {
    const path = ['/markets', requestParameters?.symbol, 'markPrice'].filter(Boolean).join('/')
    return this.#requestPub(path, requestParameters, 'symbol')
  }

  /**
   * Get components of the mark price for a given symbol.
   *
   * @param {Object} requestParameters
   * @param {String} requestParameters.symbol - a single symbol
   * @returns {Promise<*>} - Poloniex response
   */
  getMarkPriceComponents(requestParameters) {
    const path = ['/markets', requestParameters?.symbol, 'markPriceComponents'].filter(Boolean).join('/')
    return this.#requestPub(path, requestParameters, 'symbol', 'symbol')
  }

  /**
   * Get the order book for a given symbol.
   *
   * @param {Object} requestParameters
   * @param {String} requestParameters.symbol - a single symbol
   * @param {String} [requestParameters.scale] - controls aggregation by price
   * @param {Number} [requestParameters.limit] - controls aggregation by price
   * @returns {Promise<*>} - Poloniex response
   */
  getOrderBook(requestParameters) {
    const path = ['/markets', requestParameters?.symbol, 'orderBook'].filter(Boolean).join('/')
    return this.#requestPub(path, requestParameters, 'symbol', 'symbol')
  }

  /**
   * Returns OHLC for a symbol at given timeframe (interval).
   *
   * @param {Object} requestParameters
   * @param {String} requestParameters.symbol - a single symbol
   * @param {"MINUTE_1"|"MINUTE_5"|"MINUTE_10"|"MINUTE_15"|"MINUTE_30"|"HOUR_1"|"HOUR_2"|"HOUR_4"|"HOUR_6"|"HOUR_12"|"DAY_1"|"DAY_3"|"WEEK_1"|"MONTH_1"} requestParameters.interval - the unit of time to aggregate data by
   * @param {Number} [requestParameters.limit] - maximum number of records returned
   * @param {Number} [requestParameters.startTime] - filters by time
   * @param {Number} [requestParameters.endTime] - filters by time
   * @returns {Promise<*>} - Poloniex response
   */
  getCandles(requestParameters) {
    const path = ['/markets', requestParameters?.symbol, 'candles'].filter(Boolean).join('/')
    return this.#requestPub(path, requestParameters, 'symbol', 'symbol')
  }

  /**
   * Returns a list of recent trades.
   *
   * @param {Object} requestParameters
   * @param {String} requestParameters.symbol - a single symbol
   * @param {Number} [requestParameters.limit] - maximum number of records returned
   * @returns {Promise<*>} - Poloniex response
   */
  getTrades(requestParameters) {
    const path = ['/markets', requestParameters?.symbol, 'trades'].filter(Boolean).join('/')
    return this.#requestPub(path, requestParameters, 'symbol', 'symbol')
  }

  /**
   * Returns ticker in last 24 hours for all symbols.
   *
   * @param {Object} [requestParameters]
   * @param {String} [requestParameters.symbol] - a single symbol
   * @returns {Promise<*>} - Poloniex response
   */
  getTicker(requestParameters) {
    const path = ['/markets', requestParameters?.symbol, 'ticker24h'].filter(Boolean).join('/')
    return this.#requestPub(path, requestParameters, 'symbol')
  }

  /**
   * Get collateral information for currencies.
   *
   * @param {Object} [requestParameters]
   * @param {String} [requestParameters.currency] - a single currency
   * @returns {Promise<*>} - Poloniex response
   */
  getCollateralInfo(requestParameters) {
    const path = ['/markets', requestParameters?.currency, 'collateralInfo'].filter(Boolean).join('/')
    return this.#requestPub(path, requestParameters, 'currency')
  }

  /**
   * Get borrow rates information for all tiers and currencies.
   *
   * @returns {Promise<*>} - Poloniex response
   */
  getBorrowRatesInfo(requestParameters) {
    return this.#requestPub('/markets/borrowRatesInfo', requestParameters, null)
  }

  // Authenticated Methods

  /**
   * Get a list of all accounts of a use.
   *
   * @returns {Promise<*>} - Poloniex response
   */
  getAccountsInfo(requestParameters) {
    return this.#requestAuth('GET', '/accounts', requestParameters, null)
  }

  /**
   * Get a list of accounts of a user with each account’s id, type and balances.
   *
   * @param {Object} [requestParameters]
   * @param {String} [requestParameters.id] - a single account
   * @returns {Promise<*>} - Poloniex response
   */
  getAccountsBalances(requestParameters) {
    const path = ['/accounts', requestParameters?.id, 'balances'].filter(Boolean).join('/')
    return this.#requestAuth('GET', path, requestParameters, 'id')
  }

  /**
   * Get a list of activities such as airdrop, rebates, staking, credit/debit adjustments, and other (historical adjustments).
   *
   * @param {Object} [requestParameters]
   * @param {Number} [requestParameters.startTime] - trades filled before startTime will not be retrieved
   * @param {Number} [requestParameters.endTime] - trades filled after endTime will not be retrieved
   * @param {Number} [requestParameters.activityType] - type of activity
   * @param {Number} [requestParameters.limit] -  max number of records
   * @param {Number} [requestParameters.from] - it is 'id'. The query begin at ‘from', and the default is 0
   * @param {"PRE"|"NEXT"} [requestParameters.direction] - PRE, NEXT, default is NEXT
   * @param {String} [requestParameters.currency] - transferred currency
   * @returns {Promise<*>} - Poloniex response
   */
  getAccountsActivity(requestParameters) {
    return this.#requestAuth('GET', '/accounts/activity', requestParameters)
  }

  /**
   * Transfer amount of currency from an account to another account for a user.
   *
   * @param {Object} requestParameters
   * @param {String} requestParameters.currency - currency to transfer
   * @param {String} requestParameters.amount - amount to transfer
   * @param {String} requestParameters.fromAccount - account from which the currency is transferred
   * @param {String} requestParameters.toAccount - account to which the currency is transferred
   * @returns {Promise<*>} - Poloniex response
   */
  accountsTransfer(requestParameters) {
    return this.#requestAuth('POST', '/accounts/transfer', requestParameters)
  }

  /**
   * Get a list of transfer records of a user.
   *
   * @param {Object} [requestParameters]
   * @param {String} [requestParameters.id] - get a single transfer record corresponding to the transferId
   * @param {Number} [requestParameters.limit] - a single account
   * @param {Number} [requestParameters.from] - It is 'transferId'. The query begin at ‘from', and the default is 0
   * @param {"PRE"|"NEXT"} [requestParameters.direction] - PRE, NEXT, default is NEXT
   * @param {String} [requestParameters.currency] - transferred currency
   * @param {Number} [requestParameters.startTime] - transfers before start time will not be retrieved
   * @param {Number} [requestParameters.endTime] - transfers after end time will not be retrieved
   * @returns {Promise<*>} - Poloniex response
   */
  getAccountsTransferRecords(requestParameters) {
    const path = ['/accounts/transfer', requestParameters?.id].filter(Boolean).join('/')
    return this.#requestAuth('GET', path, requestParameters, 'id')
  }

  /**
   * Get fee rate.
   *
   * @returns {Promise<*>} - Poloniex response
   */
  getFeeInfo(requestParameters) {
    return this.#requestAuth('GET', '/feeinfo', requestParameters, null)
  }

  /**
   * Get margin interest records. Poloniex defaults to the last 7 days and
   * accepts time ranges up to 90 days.
   *
   * @param {Object} [requestParameters]
   * @param {Number} [requestParameters.limit] - maximum number of records (default 10, maximum 100)
   * @param {Number|String} [requestParameters.from] - record ID to start from (default 0)
   * @param {"PRE"|"NEXT"} [requestParameters.direction] - pagination direction (default NEXT)
   * @param {Number} [requestParameters.startTime] - start time in milliseconds since the Unix epoch
   * @param {Number} [requestParameters.endTime] - end time in milliseconds since the Unix epoch
   * @returns {Promise<*>} - Poloniex response
   */
  getAccountsInterestHistory(requestParameters) {
    return this.#requestAuth('GET', '/accounts/interest/history', requestParameters)
  }

  /**
   * Get a list of all the accounts within an Account Group for a user.
   *
   * @returns {Promise<*>} - Poloniex response
   */
  getSubaccountsInfo(requestParameters) {
    return this.#requestAuth('GET', '/subaccounts', requestParameters, null)
  }

  /**
   * Get balances information by currency and account type.
   *
   * @param {Object} [requestParameters]
   * @param {String} [requestParameters.id] - a single account
   * @returns {Promise<*>} - Poloniex response
   */
  getSubaccountsBalances(requestParameters) {
    const path = ['/subaccounts', requestParameters?.id, 'balances'].filter(Boolean).join('/')
    return this.#requestAuth('GET', path, requestParameters, 'id')
  }

  /**
   * Transfer amount of currency from an account and account type to another account and account type among the accounts in the account group.
   *
   * @param {Object} requestParameters
   * @param {String} requestParameters.currency - currency to transfer
   * @param {String} requestParameters.amount - amount to transfer
   * @param {String} requestParameters.fromAccountId - external UID of the from account
   * @param {"SPOT"|"FUTURES"} requestParameters.fromAccountType - from account type
   * @param {String} requestParameters.toAccountId - external UID of the to account
   * @param {"SPOT"|"FUTURES"} requestParameters.toAccountType - to account type
   * @returns {Promise<*>} - Poloniex response
   */
  subaccountsTransfer(requestParameters) {
    return this.#requestAuth('POST', '/subaccounts/transfer', requestParameters)
  }

  /**
   * Get a list of transfer records of a user.
   *
   * @param {Object} [requestParameters]
   * @param {String} [requestParameters.id] - get a single transfer record corresponding to the transferId
   * @param {Number} [requestParameters.limit] - max number of records
   * @param {Number} [requestParameters.from] - it is 'transferId'. The query begin at ‘from', and the default is 0
   * @param {"PRE"|"NEXT"} [requestParameters.direction] - PRE, NEXT, default is NEXT
   * @param {String} [requestParameters.currency] -  transferred currency
   * @param {String} [requestParameters.fromAccountId] - external UID of the from account
   * @param {"SPOT"|"FUTURES"} [requestParameters.fromAccountType] - from account type
   * @param {String} [requestParameters.toAccountId] - external UID of the to account
   * @param {"SPOT"|"FUTURES"} [requestParameters.toAccountType] - to account type
   * @param {Number} [requestParameters.startTime] - transfers before start time will not be retrieved
   * @param {Number} [requestParameters.endTime] - transfers after end time will not be retrieved
   * @returns {Promise<*>} - Poloniex response
   */
  getSubaccountsTransferRecords(requestParameters) {
    const path = ['/subaccounts/transfer', requestParameters?.id].filter(Boolean).join('/')
    return this.#requestAuth('GET', path, requestParameters, 'id')
  }

  /**
   * Get deposit addresses for a user.
   *
   * @param {Object} [requestParameters]
   * @param {String} [requestParameters.currency] - for a single the currency
   * @returns {Promise<*>} - Poloniex response
   */
  getDepositAddresses(requestParameters) {
    return this.#requestAuth('GET', '/wallets/addresses', requestParameters)
  }

  /**
   * Get deposit and withdrawal activity history.
   *
   * @param {Object} requestParameters
   * @param {Number} requestParameters.start - records before start time will not be retrieved
   * @param {Number} requestParameters.end - records after end time will not be retrieved
   * @param {"deposits"|"withdrawals"} [requestParameters.activityType] - type of activity
   * @returns {Promise<*>} - Poloniex response
   */
  getWalletsActivityRecords(requestParameters) {
    return this.#requestAuth('GET', '/wallets/activity', requestParameters)
  }

  /**
   * Create a new address for a currency.
   *
   * @param {Object} requestParameters
   * @param {String} requestParameters.currency - the currency to use for the deposit address
   * @returns {Promise<*>} - Poloniex response
   */
  createNewCurrencyAddress(requestParameters) {
    return this.#requestAuth('POST', '/wallets/address', requestParameters)
  }

  /**
   * Immediately places a withdrawal for a given currency.
   *
   * @param {Object} requestParameters
   * @param {String} requestParameters.currency - currency name
   * @param {String} requestParameters.amount - withdrawal amount
   * @param {String} requestParameters.address - withdrawal address
   * @param {String} [requestParameters.paymentId] - paymentId for currencies that use a command deposit address
   * @param {String} [requestParameters.allowBorrow] - allow to transfer borrowed funds
   * @returns {Promise<*>} - Poloniex response
   */
  withdrawCurrency(requestParameters) {
    return this.#requestAuth('POST', '/wallets/withdraw', requestParameters)
  }

  /**
   * Submit an on-chain withdrawal or transfer to a Poloniex or HTX account.
   *
   * Poloniex processes withdrawals without email confirmation. The API key must have withdrawal permission.
   *
   * @param {Object} requestParameters
   * @param {String} requestParameters.coin - currency symbol
   * @param {String} requestParameters.amount - withdrawal amount
   * @param {String} [requestParameters.network] - target network, required for on-chain withdrawals
   * @param {String} [requestParameters.address] - destination address, required for on-chain withdrawals
   * @param {String} [requestParameters.addressTag] - memo for currencies that use a shared deposit address
   * @param {Boolean} [requestParameters.allowBorrow] - allow withdrawal of borrowed funds (default false)
   * @param {String} [requestParameters.withdrawOrderId] - caller-supplied ID for idempotent submissions (up to 32 characters)
   * @param {"0"|"1"|"2"|"3"|"4"} [requestParameters.withdrawalType] - 0 on-chain (default), 1 Poloniex email, 2 Poloniex phone, 3 Poloniex UUID, 4 HTX UID
   * @param {String} [requestParameters.toAccount] - recipient account identifier for types 1–4
   * @returns {Promise<*>} - Poloniex response
   * @example
   * await polo.withdrawCurrencyV2({
   *   coin: 'ETH',
   *   amount: '1.50',
   *   network: 'ETH',
   *   address: '<recipient ETH address>'
   * })
   */
  withdrawCurrencyV2(requestParameters) {
    return this.#requestAuth('POST', '/v2/wallets/withdraw', requestParameters)
  }

  /**
   * Get account margin information.
   *
   * @param {Object} [requestParameters]
   * @param {"SPOT"} [requestParameters.accountType] - account type. Currently only SPOT is supported
   * @returns {Promise<*>} - Poloniex response
   */
  getMarginAccountInfo(requestParameters) {
    return this.#requestAuth('GET', '/margin/accountMargin', requestParameters)
  }

  /**
   * Get borrow status of currencies.
   *
   * @param {Object} [requestParameters]
   * @param {String} [requestParameters.currency] - currency name
   * @returns {Promise<*>} - Poloniex response
   */
  getMarginBorrowStatus(requestParameters) {
    return this.#requestAuth('GET', '/margin/borrowStatus', requestParameters)
  }

  /**
   * Get maximum and available buy/sell amount for a given symbol.
   *
   * @param {Object} requestParameters
   * @param {String} requestParameters.symbol - symbol name
   * @returns {Promise<*>} - Poloniex response
   */
  getMarginMaxSize(requestParameters) {
    return this.#requestAuth('GET', '/margin/maxSize', requestParameters)
  }

  /**
   * Create an order for an account.
   *
   * @param {Object} requestParameters
   * @param {String} requestParameters.symbol - symbol to trade
   * @param {"BUY"|"SELL"} requestParameters.side - BUY, SELL
   * @param {"GTC"|"IOC"|"FOK"} [requestParameters.timeInForce] - GTC, IOC, FOK
   * @param {"MARKET"|"LIMIT"|"LIMIT_MAKER"} [requestParameters.type] - MARKET, LIMIT, LIMIT_MAKER (for placing post only orders)
   * @param {"SPOT"} [requestParameters.accountType] - SPOT is the default and only supported one
   * @param {String} [requestParameters.price] - price is required for non-market orders
   * @param {String} [requestParameters.quantity] - base units for the order. Quantity is required for MARKET SELL or any LIMIT orders
   * @param {String} [requestParameters.amount] - quote units for the order. Amount is required for MARKET BUY order
   * @param {String} [requestParameters.clientOrderId] - maximum 64-character length
   * @param {Boolean} [requestParameters.allowBorrow] - allow order to be placed by borrowing funds
   * @returns {Promise<*>} - Poloniex response
   */
  createOrder(requestParameters) {
    return this.#requestAuth('POST', '/orders', requestParameters)
  }

  /**
   * Create multiple orders via a single request. Poloniex validates the batch.
   *
   * @param {Object} requestParameters
   * @param {Array<{
   *    symbol: String,
   *    side: "BUY"|"SELL",
   *    timeInForce: "GTC"|"IOC"|"FOK",
   *    type: "MARKET"|"LIMIT"|"LIMIT_MAKER",
   *    accountType: "SPOT",
   *    price: String,
   *    quantity: String,
   *    amount: String,
   *    clientOrderId: String
   * }>} requestParameters.orders - array of order objects sent as the JSON request body
   * @returns {Promise<*>} - Poloniex response
   * @example
   * await polo.createBatchOrders({
   *   orders: [
   *     { symbol: 'BTC_USDT', side: 'BUY', type: 'LIMIT', price: '59000', quantity: '0.01' },
   *     { symbol: 'BTC_USDT', side: 'SELL', type: 'LIMIT', price: '61000', quantity: '0.01' }
   *   ]
   * })
   */
  async createBatchOrders(requestParameters) {
    Poloniex.#rejectRateQuery(requestParameters)
    const orders = requestParameters?.orders
    const method = 'POST'
    const path = '/orders/batch'
    const body = JSON.stringify(orders)
    const headers = this.#getRequestHeaders(method, path, undefined, body, this.#ed25519PrivateKey)
    return this.#sendRequest(method, path, {}, body, headers)
  }

  /**
   * Cancel an existing active order, new or partially filled, and place a new order.
   *
   * @param {Object} requestParameters
   * @param {String} requestParameters.id - specify the existing order id. If id is a clientOrderId, prefix with cid: e.g. cid:myId-1
   * @param {String} [requestParameters.clientOrderId] - clientOrderId of the new order
   * @param {String} [requestParameters.price] - amended price
   * @param {String} [requestParameters.quantity] - amended quantity
   * @param {String} [requestParameters.amount] - amended amount (needed for MARKET buy)
   * @param {"MARKET"|"LIMIT"|"LIMIT_MAKER"} [requestParameters.type] - MARKET, LIMIT, LIMIT_MAKER (for placing post only orders)
   * @param {"GTC"|"IOC"|"FOK"} [requestParameters.timeInForce] - GTC, IOC, FOK
   * @param {Boolean} [requestParameters.allowBorrow] - allow order to be placed by borrowing funds
   * @param {Boolean} [requestParameters.proceedOnFailure] - new order should be placed if cancellation of the existing order fails
   * @returns {Promise<*>} - Poloniex response
   */
  async replaceOrder(requestParameters) {
    const path = ['/orders', requestParameters?.id].filter(Boolean).join('/')
    return this.#requestAuth('PUT', path, requestParameters, 'id', 'id')
  }

  /**
   * Get a list of active orders for an account.
   *
   * @param {Object} [requestParameters]
   * @param {String} [requestParameters.symbol] -  symbol to trade
   * @param {"BUY"|"SELL"} [requestParameters.side] - BUY, SELL
   * @param {String} [requestParameters.from] - it is 'orderId'. The query begin at ‘from', and it is 0 when you first query
   * @param {"PRE"|"NEXT"} [requestParameters.direction] - PRE, NEXT
   * @param {Number} [requestParameters.limit] - max number of records to return
   * @returns {Promise<*>} - Poloniex response
   */
  getOpenOrders(requestParameters) {
    return this.#requestAuth('GET', '/orders', requestParameters)
  }

  /**
   * Get an order’s status.
   *
   * @param {Object} requestParameters
   * @param {String} requestParameters.id - either orderId or clientOrderId (prefix with cid: )
   * @returns {Promise<*>} - Poloniex response
   */
  async getOrderDetails(requestParameters) {
    return this.#requestAuth('GET', `/orders/${requestParameters?.id}`, requestParameters, 'id', 'id')
  }

  /**
   * Cancel an active order.
   *
   * @param {Object} requestParameters
   * @param {String} requestParameters.id - order's id or its clientOrderId (prefix with cid: )
   * @returns {Promise<*>} - Poloniex response
   */
  async cancelOrder(requestParameters) {
    return this.#requestAuth('DELETE', `/orders/${requestParameters?.id}`, requestParameters, null, 'id')
  }

  /**
   * Batch cancel one or many active orders in an account by IDs.
   *
   * @param {Object} requestParameters
   * @param {Array<String>} [requestParameters.orderIds] - array of order ids. Required if clientOrderIds is null or empty
   * @param {Array<String>} [requestParameters.clientOrderIds] - array of order clientOrderIds. Required if orderIds is null or empty
   * @returns {Promise<*>} - Poloniex response
   */
  cancelBatchOrders(requestParameters) {
    return this.#requestAuth('DELETE', '/orders/cancelByIds', requestParameters)
  }

  /**
   * Cancel all orders in an account.
   *
   * @param {Object} [requestParameters]
   * @param {Array<String>} [requestParameters.symbols] - if specified, only orders with those symbols are canceled
   * @param {Array<"SPOT">} [requestParameters.accountTypes] - SPOT is the default and only supported one
   * @required
   * @returns {Promise<*>} - Poloniex response
   */
  cancelAllOrders(requestParameters) {
    return this.#requestAuth('DELETE', '/orders', requestParameters)
  }

  /**
   * Set a timer that cancels all regular and smartorders after the timeout has expired.
   *
   * @param {Object} requestParameters
   * @param {String} requestParameters.timeout - timer value in seconds
   * @returns {Promise<*>} - Poloniex response
   */
  setKillSwitch(requestParameters) {
    return this.#requestAuth('POST', '/orders/killSwitch', requestParameters)
  }

  /**
   * Get status of kill switch.
   *
   * @returns {Promise<*>} - Poloniex response
   */
  getKillSwitchStatus(requestParameters) {
    return this.#requestAuth('GET', '/orders/killSwitchStatus', requestParameters, null)
  }

  /**
   * Create a smart order for an account.
   *
   * @param {Object} requestParameters
   * @param {String} requestParameters.symbol - symbol to trade
   * @param {"BUY"|"SELL"} requestParameters.side - BUY, SELL
   * @param {"GTC"|"IOC"|"FOK"} [requestParameters.timeInForce] - GTC, IOC, FOK
   * @param {"STOP"|"STOP_LIMIT"} [requestParameters.type] - STOP, STOP_LIMIT
   * @param {"SPOT"} [requestParameters.accountType] - SPOT is the default and only supported one
   * @param {String} [requestParameters.price] - price is required for non-market orders
   * @param {String} [requestParameters.stopPrice] - price at which order is triggered
   * @param {String} [requestParameters.quantity] - base units for the order
   * @param {String} [requestParameters.amount] - quote units for the order
   * @param {String} [requestParameters.clientOrderId] - maximum 64-character length
   * @returns {Promise<*>} - Poloniex response
   */
  createSmartOrder(requestParameters) {
    return this.#requestAuth('POST', '/smartorders', requestParameters)
  }

  /**
   * Cancel an existing untriggered smart order and place a new smart order.
   *
   * @param {Object} requestParameters
   * @param {String} requestParameters.id - specify the existing order id. If id is a clientOrderId, prefix with cid: e.g. cid:myId-1
   * @param {String} [requestParameters.clientOrderId] - clientOrderId of the new order
   * @param {String} [requestParameters.price] - amended price
   * @param {String} [requestParameters.stopPrice] - amended price at which order is triggered
   * @param {String} [requestParameters.quantity] - amended quantity
   * @param {String} [requestParameters.amount] - amended amount (needed for MARKET buy)
   * @param {"STOP"|"STOP_LIMIT"} [requestParameters.type] - amended type; STOP, STOP_LIMIT
   * @param {"GTC"|"IOC"|"FOK"} [requestParameters.timeInForce] - amended timeInForce; GTC, IOC, FOK
   * @param {Boolean} [requestParameters.proceedOnFailure] - new order should be placed if cancellation of the existing order fails
   * @returns {Promise<*>} - Poloniex response
   */
  async replaceSmartOrder(requestParameters) {
    const path = ['/smartorders', requestParameters?.id].filter(Boolean).join('/')
    return this.#requestAuth('PUT', path, requestParameters, 'id', 'id')
  }

  /**
   * Get a list of (pending) smart orders for an account.
   *
   * @param {Object} [requestParameters]
   * @param {Number} [requestParameters.limit] - max number of records to return
   * @returns {Promise<*>} - Poloniex response
   */
  getSmartOpenOrders(requestParameters) {
    return this.#requestAuth('GET', '/smartorders', requestParameters)
  }

  /**
   * Get a smart order’s status.
   *
   * @param {Object} requestParameters
   * @param {String} requestParameters.id - smart order's id or its clientOrderId (prefix with cid: )
   * @returns {Promise<*>} - Poloniex response
   */
  async getSmartOrderDetails(requestParameters) {
    return this.#requestAuth('GET', `/smartorders/${requestParameters?.id}`, requestParameters, null, 'id')
  }

  /**
   * Cancel a smart order.
   *
   * @param {Object} requestParameters
   * @param {String} requestParameters.id - order's id or its clientOrderId (prefix with cid: )
   * @returns {Promise<*>} - Poloniex response
   */
  async cancelSmartOrder(requestParameters) {
    return this.#requestAuth('DELETE', `/smartorders/${requestParameters?.id}`, requestParameters, null, 'id')
  }

  /**
   * Batch cancel one or many smart orders in an account by IDs.
   *
   * @param {Object} requestParameters
   * @param {Array<String>} [requestParameters.orderIds] - array of order ids. Required if clientOrderIds is null or empty
   * @param {Array<String>} [requestParameters.clientOrderIds] - array of order clientOrderIds. Required if orderIds is null or empty
   * @required
   * @returns {Promise<*>} - Poloniex response
   */
  cancelBatchSmartOrders(requestParameters) {
    return this.#requestAuth('DELETE', '/smartorders/cancelByIds', requestParameters)
  }

  /**
   * Batch cancel all smart orders in an account.
   *
   * @param {Object} [requestParameters]
   * @param {Array<String>} [requestParameters.symbols] - if specified, only orders with those symbols are canceled
   * @param {Array<"SPOT">} [requestParameters.accountTypes] - SPOT is the default and only supported one
   * @required
   * @returns {Promise<*>} - Poloniex response
   */
  cancelAllSmartOrders(requestParameters) {
    return this.#requestAuth('DELETE', '/smartorders', requestParameters)
  }

  /**
   * Get a list of historical orders in an account.
   *
   * @param {Object} [requestParameters]
   * @param {"SPOT"} requestParameters.accountType - SPOT is the default and only supported one
   * @param {"MARKET"|"LIMIT"|"LIMIT_MAKER"} [requestParameters.type] - MARKET, LIMIT, LIMIT_MAKER
   * @param {"BUY"|"SELL"} requestParameters.side - BUY, SELL
   * @param {String} requestParameters.symbol - any supported symbol
   * @param {"Number"} [requestParameters.from] - an 'orderId'. The query begins at ‘from'
   * @param {"PRE"|"NEXT"} [requestParameters.direction] - PRE, NEXT The direction before or after ‘from'
   * @param {"String"} [requestParameters.states] - FAILED, FILLED, CANCELED, PARTIALLY_CANCELED. Multiple states can be specified and separated with comma
   * @param {"Number"} [requestParameters.limit] - max number of orders to return
   * @param {"Boolean"} [requestParameters.hideCancel] - whether canceled orders should not be retrieved
   * @param {"Number"} [requestParameters.startTime] - orders updated before startTime will not be retrieved
   * @param {"Number"} [requestParameters.endTime] - orders updated after endTime will not be retrieved
   * @returns {Promise<*>} - Poloniex response
   */
  getOrdersHistory(requestParameters) {
    return this.#requestAuth('GET', '/orders/history', requestParameters)
  }

  /**
   * Get a list of historical smart orders in an account.
   *
   * @param {Object} [requestParameters]
   * @param {"SPOT"} requestParameters.accountType - SPOT is the default and only supported one
   * @param {"STOP"|"STOP_LIMIT"} [requestParameters.type] - STOP, STOP_LIMIT
   * @param {"BUY"|"SELL"} requestParameters.side - BUY, SELL
   * @param {String} requestParameters.symbol - any supported symbol
   * @param {"Number"} [requestParameters.from] - an 'smart orderId'. The query begins at ‘from'.
   * @param {"PRE"|"NEXT"} [requestParameters.direction] - PRE, NEXT The direction before or after ‘from'
   * @param {"String"} [requestParameters.states] - FAILED, FILLED, CANCELED, PARTIALLY_CANCELED. Multiple states can be specified and separated with comma
   * @param {"Number"} [requestParameters.limit] - max number of orders to return
   * @param {"Boolean"} [requestParameters.hideCancel] - whether canceled smart orders should not be retrieved
   * @param {"Number"} [requestParameters.startTime] - orders updated before startTime will not be retrieved
   * @param {"Number"} [requestParameters.endTime] - orders updated after endTime will not be retrieved
   * @returns {Promise<*>} - Poloniex response
   */
  getSmartOrdersHistory(requestParameters) {
    return this.#requestAuth('GET', '/smartorders/history', requestParameters)
  }

  /**
   * Get a list of all trades for an account.
   *
   * @param {Object} [requestParameters]
   * @param {"Number"} [requestParameters.limit] - max number of orders to return
   * @param {"Number"} [requestParameters.startTime] - trades filled before startTime will not be retrieved
   * @param {"Number"} [requestParameters.endTime] - trades filled after endTime will not be retrieved
   * @param {"Number"} [requestParameters.from] - globally unique tradeid (use pageId value from response)
   * @param {"PRE"|"NEXT"} [requestParameters.direction] - PRE, NEXT The direction before or after ‘from'
   * @param {String} [requestParameters.symbols] - one or multiple symbols separated by comma
   * @returns {Promise<*>} - Poloniex response
   */
  getTradesHistory(requestParameters) {
    return this.#requestAuth('GET', '/trades', requestParameters)
  }

  /**
   * Get a list of all trades for an order specified by its orderId.
   *
   * @param {Object} requestParameters
   * @param {String} requestParameters.id - the associated order's id (order's clientOrderId is not supported)
   * @returns {Promise<*>} - Poloniex response
   */
  async getOrderTrades(requestParameters) {
    return this.#requestAuth('GET', `/orders/${requestParameters?.id}/trades`, requestParameters, null, 'id')
  }

  /* Keep the endpoint fixed and give each connection its own Poloniex heartbeat. */
  #createWebSocket(url, options, debug) {
    const { createWebSocket, createConnection, followRedirects, ...connectionOptions } = options
    // An explicit undefined would suppress forever-websocket's automatic open.
    if (connectionOptions.automaticOpen === undefined) delete connectionOptions.automaticOpen
    if (connectionOptions.ping === undefined) {
      connectionOptions.ping = { interval: 20000, data: { event: 'ping' } }
    }
    const ws = new ForeverWebSocket(url, connectionOptions)

    if (debug.enabled) {
      // An 'error' listener would suppress unhandled socket errors in debug mode.
      for (const event of ['open', 'close', 'connectTimeout', 'timeout', 'reconnected']) {
        ws.on(event, () => debug(event))
      }
    }

    return ws
  }

  /**
   * Connects to public channels. Sends a JSON ping every 20 seconds by default.
   *
   * @param {Object} [options] - Connection options forwarded to forever-websocket.
   * @returns {ForeverWebSocket} Public WebSocket instance.
   * @example
   * const ws = poloniex.newPublicWebSocket({ automaticOpen: false })
   * await ws.connect()
   */
  newPublicWebSocket(options = {}) {
    return this.#createWebSocket(Poloniex.#baseUrl.wsPublic, options, dbg_wsPub)
  }

  /**
   * Connects to private channels and authenticates on every open, including reconnects.
   * Uses HMAC if apiSecret is supplied, otherwise uses Ed25519.
   * Sends a JSON ping every 20 seconds by default.
   *
   * @param {Object} [options] - Connection options forwarded to forever-websocket.
   * @returns {ForeverWebSocket} Private WebSocket instance.
   * @throws {Error} Synchronously if apiKey is missing or neither signing credential is supplied.
   * @example
   * const ws = poloniex.newAuthenticatedWebSocket({ reconnect: null })
   */
  newAuthenticatedWebSocket(options = {}) {
    const ed25519PrivateKey = this.#apiSecret ? undefined : this.#ed25519PrivateKey
    if (!this.#apiKey || (!this.#apiSecret && !ed25519PrivateKey)) {
      throw new Error('Private WebSocket authentication requires apiKey and either apiSecret or ed25519PrivateKey')
    }
    const ws = this.#createWebSocket(Poloniex.#baseUrl.wsPrivate, options, dbg_wsAuth)

    ws.on('open', () => {
      const { key, signTimestamp, signature, signatureMethod } =
        this.#getRequestHeaders('GET', '/ws', undefined, undefined, ed25519PrivateKey)
      ws.send({
        event: "subscribe",
        channel: ["auth"],
        params: {
          key,
          signTimestamp,
          signature,
          ...(ed25519PrivateKey && { signatureMethod })
        }
      })
    })

    return ws
  }
}
