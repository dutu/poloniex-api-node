import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { before, describe, it } from 'node:test'
import Debug from 'debug'
import Poloniex from 'poloniex-api-node'
import { checkWebSocket, scenarioTimeout, socketOptions } from '../../../helpers/websocket.js'

const { POLONIEX_ED25519_API_KEY: apiKey, POLONIEX_ED25519_KEY_FILE: keyFile } = process.env

describe('Ed25519 Spot authentication', {
  skip: !apiKey && !keyFile && 'Set POLONIEX_ED25519_API_KEY and POLONIEX_ED25519_KEY_FILE to opt in'
}, function () {
  let polo

  before(function () {
    assert.ok(apiKey?.trim() && keyFile?.trim(),
      'Ed25519 integration requires both POLONIEX_ED25519_API_KEY and POLONIEX_ED25519_KEY_FILE')

    let ed25519PrivateKey
    try {
      ed25519PrivateKey = readFileSync(keyFile)
    } catch {
      assert.fail('Could not read the private key file specified by POLONIEX_ED25519_KEY_FILE')
    }

    Debug.disable()
    polo = new Poloniex({ apiKey, ed25519PrivateKey, restTimeout: 30_000 })
  })

  it('REST getAccountsInfo() returns account IDs', async function () {
    // Keep exchange error text and account data out of test reports.
    const accounts = await polo.getAccountsInfo().catch(error => {
      const status = Number.isInteger(error.status) ? ` (HTTP ${error.status})` : ''
      assert.fail(`Ed25519 GET /accounts failed${status}`)
    })
    assert.ok(Array.isArray(accounts) && accounts.length > 0, 'Expected a non-empty account list')
    assert.ok(accounts.every(account => typeof account?.accountId === 'string' && account.accountId.length > 0),
      'Expected an account ID for each account')
  })

  it('WebSocket authenticates, subscribes to balances, receives a pong and closes',
    { timeout: scenarioTimeout }, async function (t) {
      const ws = polo.newAuthenticatedWebSocket(socketOptions)
      await checkWebSocket(ws, t.signal, { channel: 'balances', authenticate: true })
    })
})
