import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { before, it } from 'node:test'
import Debug from 'debug'
import { PoloniexFutures } from 'poloniex-api-node'
import { checkWebSocket, scenarioTimeout, socketOptions } from '../../../test/helpers/websocket.js'

const { POLONIEX_ED25519_API_KEY: apiKey, POLONIEX_ED25519_KEY_FILE: keyFile } = process.env
let futures

before(function () {
  assert.ok(apiKey?.trim() && keyFile?.trim(),
    'Futures Ed25519 integration requires both POLONIEX_ED25519_API_KEY and POLONIEX_ED25519_KEY_FILE')

  let ed25519PrivateKey
  try {
    ed25519PrivateKey = readFileSync(keyFile)
  } catch {
    assert.fail('Could not read the private key file specified by POLONIEX_ED25519_KEY_FILE')
  }

  Debug.disable()
  futures = new PoloniexFutures({ apiKey, ed25519PrivateKey, restTimeout: 10000 })
})

for (const [method, params] of [['getAccountBalance'], ['getAccountBills', { limit: 1 }]]) {
  it(`Futures Ed25519 REST ${method} returns authenticated data`, async function () {
    const response = await futures[method](params).catch(error => {
      const status = Number.isInteger(error.status) ? error.status : 'unavailable'
      const code = /^\d{1,10}$/.test(error.code) ? error.code : 'unavailable'
      assert.fail(`Futures Ed25519 ${method} failed (HTTP status ${status}, exchange code ${code})`)
    })
    assert.ok(response?.code === 200 || response?.code === '200', 'Expected a successful Futures envelope')
    assert.ok(Object.hasOwn(response, 'data'), 'Expected an authenticated response with a data field')
  })
}

it('Futures Ed25519 WebSocket authenticates, subscribes to account data, receives a pong and closes',
  { timeout: scenarioTimeout }, async function (t) {
    const ws = futures.newAuthenticatedWebSocket(socketOptions)
    await checkWebSocket(ws, t.signal, { channel: 'account', authenticate: true })
  })
