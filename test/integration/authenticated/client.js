import Debug from 'debug'
import Poloniex from 'poloniex-api-node'

const { apiKey, apiSecret } = process.env
if (!apiKey?.trim() || !apiSecret?.trim()) {
  throw new Error('Authenticated integration tests require both apiKey and apiSecret environment variables.')
}

// The WebSocket debug logger includes the signed authentication message.
Debug.disable()
export const polo = new Poloniex({ apiKey, apiSecret })
