import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { polo } from './client.js'

// Keep exchange error text and account data out of test reports.
async function read(request) {
  try {
    return await request
  } catch {
    assert.fail('Authenticated REST request failed')
  }
}

function checkBalances(result) {
  assert.ok(Array.isArray(result))
  for (const account of result) {
    assert.ok(Object.hasOwn(account, 'accountId'))
    assert.ok(Array.isArray(account.balances))
  }
}

describe('Authenticated REST', function () {
  it('getAccountsInfo() returns account IDs', async function () {
    const accounts = await read(polo.getAccountsInfo())
    assert.ok(Array.isArray(accounts) && accounts.length > 0)
    for (const account of accounts) {
      assert.ok(Object.hasOwn(account, 'accountId'))
    }
  })

  it('getAccountsBalances() returns all balances', async function () {
    checkBalances(await read(polo.getAccountsBalances()))
  })

  it('getAccountsBalances() returns balances for one account', async function () {
    const accounts = await read(polo.getAccountsInfo())
    const id = accounts[0]?.accountId
    assert.ok(id)
    const result = await read(polo.getAccountsBalances({ id }))
    checkBalances(result)
    assert.ok(result.some(account => account.accountId === id))
  })

  it('getAccountsActivity() returns an array', async function () {
    assert.ok(Array.isArray(await read(polo.getAccountsActivity())))
  })

  it('getAccountsTransferRecords() returns an array', async function () {
    assert.ok(Array.isArray(await read(polo.getAccountsTransferRecords())))
  })

  it('getFeeInfo() returns the maker rate', async function () {
    assert.ok(Object.hasOwn(await read(polo.getFeeInfo()), 'makerRate'))
  })

  it('getDepositAddresses() includes BTC', async function () {
    assert.ok(Object.hasOwn(await read(polo.getDepositAddresses()), 'BTC'))
  })

  it('getMarginAccountInfo() returns total margin', async function () {
    assert.ok(Object.hasOwn(await read(polo.getMarginAccountInfo()), 'totalMargin'))
  })

  it('getMarginBorrowStatus() returns an array', async function () {
    assert.ok(Array.isArray(await read(polo.getMarginBorrowStatus())))
  })

  it('getMarginMaxSize() returns the requested symbol', async function () {
    const result = await read(polo.getMarginMaxSize({ symbol: 'BTC_USDT' }))
    assert.ok(result.symbol === 'BTC_USDT')
  })
})
