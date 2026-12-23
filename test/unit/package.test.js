import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import Poloniex, { PoloniexSpot, PoloniexFutures } from 'poloniex-api-node'
import SourcePoloniex from '../../src/poloniex.js'

describe('Package export', function () {
  it('exports the Poloniex constructor by default', function () {
    assert.equal(Poloniex, SourcePoloniex)
    assert.ok(new Poloniex() instanceof Poloniex)
    assert.throws(() => Poloniex(), TypeError)
  })

  it('exports the same Spot class by name and a separate Futures class', function () {
    assert.equal(PoloniexSpot, Poloniex)
    assert.notEqual(PoloniexFutures, PoloniexSpot)
    assert.equal(typeof new PoloniexFutures().getFundingRate, 'function')
  })
})
