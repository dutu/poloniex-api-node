import { expect } from 'chai'
import Poloniex from 'poloniex-api-node'
import SourcePoloniex from '../src/poloniex.js'

describe('Package export', function () {
  it('exports the Poloniex constructor by default', function () {
    expect(Poloniex).to.equal(SourcePoloniex)
    expect(new Poloniex()).to.be.an.instanceOf(Poloniex)
  })
})
