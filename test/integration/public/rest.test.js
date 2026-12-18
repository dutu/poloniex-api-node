import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import Poloniex from 'poloniex-api-node'

describe('Public REST', function () {
  const polo = new Poloniex()

  describe('getSymbols()', function () {
    it('should return an array of symbols', async function () {
      const result = await polo.getSymbols()
      assert.ok(Array.isArray(result))
      assert.ok(result.some((obj) => obj.symbol === 'BTC_USDT'))
    })

    it('should return one symbol', async function () {
      const result = await polo.getSymbols({ symbol: 'XMR_BTC' })
      assert.ok(Array.isArray(result))
      assert.equal(result.length, 1)
      assert.equal(result[0].symbol, 'XMR_BTC')
    })
  })

  describe('getCurrencies()', function () {
    it('should return an array of currencies', async function () {
      const result = await polo.getCurrencies()
      assert.ok(Array.isArray(result))
      assert.ok(result.some((obj) => obj.BTC))
    })

    it('should return one currency', async function () {
      const result = await polo.getCurrencies({ currency: 'BTC' })
      assert.ok(Object.hasOwn(result, 'BTC'))
    })
  })

  describe('getTimestamp()', function () {
    it('should return the serverTime', async function () {
      const result = await polo.getTimestamp()
      assert.ok(Object.hasOwn(result, 'serverTime'))
    })
  })

  describe('getPrices()', function () {
    it('should return an array of prices', async function () {
      const result = await polo.getPrices()
      assert.ok(Array.isArray(result))
      assert.ok(result.some((obj) => obj.symbol === 'BTC_USDT' && Object.hasOwn(obj, 'price')))
    })

    it('should return one symbol', async function () {
      const result = await polo.getPrices({ symbol: 'BTC_USDT' })
      assert.equal(result.symbol, 'BTC_USDT')
      assert.ok(Object.hasOwn(result, 'price'))
    })
  })

  describe('getMarkPrice()', function () {
    it('should return an array of prices', async function () {
      const result = await polo.getMarkPrice()
      assert.ok(Array.isArray(result))
      assert.ok(result.some((obj) => obj.symbol === 'BTC_USDT' && Object.hasOwn(obj, 'markPrice')))
    })

    it('should return one symbol', async function () {
      const result = await polo.getMarkPrice({ symbol: 'BTC_USDT' })
      assert.equal(result.symbol, 'BTC_USDT')
      assert.ok(Object.hasOwn(result, 'markPrice'))
    })
  })

  describe('getMarkPriceComponents()', function () {
    it('should return one symbol', async function () {
      const result = await polo.getMarkPriceComponents({ symbol: 'BTC_USDT' })
      assert.equal(result.symbol, 'BTC_USDT')
      assert.ok(Object.hasOwn(result, 'components'))
    })
  })

  describe('getOrderBook()', function () {
    it('should return one symbol', async function () {
      const result = await polo.getOrderBook({ symbol: 'BTC_USDT' })
      assert.ok(Object.hasOwn(result, 'asks'))
    })

    it('should take optional parameters', async function () {
      const result = await polo.getOrderBook({ symbol: 'BTC_USDT', limit: 100, scale: '1' })
      assert.equal(result.asks.length, 200)
      assert.equal(result.scale, '1')
    })
  })

  describe('getCandles()', function () {
    it('should return one symbol', async function () {
      const result = await polo.getCandles({ symbol: 'BTC_USDT', interval: 'HOUR_1' })
      assert.ok(Array.isArray(result))
      result.forEach(function (subArray) {
        assert.ok(Array.isArray(subArray))
      })
    })

    it('should take optional parameters', async function () {
      const result = await polo.getCandles({ symbol: 'BTC_USDT', interval: 'HOUR_1', limit: 21 })
      assert.ok(Array.isArray(result))
      assert.equal(result.length, 21)
    })
  })

  describe('getTrades()', function () {
    it('should return one symbol', async function () {
      const result = await polo.getTrades({ symbol: 'BTC_USDT' })
      assert.ok(Array.isArray(result))
      result.forEach(function (object) {
        assert.ok(Object.hasOwn(object, 'takerSide'))
      })
    })

    it('should take optional parameters', async function () {
      const result = await polo.getTrades({ symbol: 'BTC_USDT', limit: 21 })
      assert.ok(Array.isArray(result))
      assert.equal(result.length, 21)
    })
  })

  describe('getTicker()', function () {
    it('should return an array for all symbols', async function () {
      const result = await polo.getTicker()
      assert.ok(Array.isArray(result))
      result.forEach(function (subArray) {
        assert.ok(Object.hasOwn(subArray, 'dailyChange'))
      })
    })

    it('should take optional parameters', async function () {
      const result = await polo.getTicker({ symbol: 'BTC_USDT' })
      assert.equal(result.symbol, 'BTC_USDT')
      assert.ok(Object.hasOwn(result, 'dailyChange'))
    })
  })

  describe('getCollateralInfo()', function () {
    it('should return an array for all symbols', async function () {
      const result = await polo.getCollateralInfo()
      assert.ok(Array.isArray(result))
      result.forEach(function (object) {
        assert.ok(Object.hasOwn(object, 'collateralRate'))
      })
    })

    it('should take optional parameters', async function () {
      const result = await polo.getCollateralInfo({ currency: 'BTC' })
      assert.equal(result.currency, 'BTC')
      assert.ok(Object.hasOwn(result, 'collateralRate'))
    })
  })

  describe('getBorrowRatesInfo()', function () {
    it('should return for all tiers', async function () {
      const result = await polo.getBorrowRatesInfo()
      assert.ok(Array.isArray(result))
      result.forEach(function (object) {
        assert.ok(Object.hasOwn(object, 'tier'))
      })
    })
  })
})
