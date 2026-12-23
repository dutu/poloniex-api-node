import { createHmac, createPrivateKey, KeyObject, sign } from 'node:crypto'
import axios from 'axios'
import { ForeverWebSocket } from 'forever-websocket'

export function signHmac(secret, payload) {
  return createHmac('sha256', secret).update(payload).digest('base64')
}

export function parseEd25519PrivateKey(input) {
  const message = 'ed25519PrivateKey must be an Ed25519 private key'
  let key
  try {
    key = input instanceof KeyObject ? input : createPrivateKey(input)
  } catch {
    throw new TypeError(message)
  }
  if (key.type !== 'private' || key.asymmetricKeyType !== 'ed25519') {
    throw new TypeError(message)
  }
  return key
}

export function signEd25519(key, payload) {
  return sign(null, Buffer.from(payload), key).toString('base64')
}

export async function sendRequest(config, path, credentials, getResponseMessage) {
  try {
    return await axios({ ...config, maxRedirects: 0 })
  } catch (error) {
    throw createRequestError(error, config.method, path, credentials, getResponseMessage)
  }
}

export function createRequestError(err, method, path, credentials, getResponseMessage = data => data?.message) {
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
  const responseMessage = authenticationFailure ? undefined : getResponseMessage(response?.data)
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

/* Keep the endpoint fixed and give each connection its own Poloniex heartbeat. */
export function createPoloniexWebSocket(url, options, debug) {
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
