import { expect, it } from 'vitest'
import contracts from '../../../tests/fixtures/trading-calculation-contracts.json'
import { daily_position_pnl } from './dailyPositionPnl'

it.each(contracts.daily_position_pnl_cases)('$id daily position P&L', ({ position, expected }) => {
  const actual = daily_position_pnl(position)
  if (expected === null) expect(actual).toBeNull()
  else expect(actual).toBeCloseTo(expected, 8)
})

it.each([12.5, -7, 0, null])('uses the signed session P&L %s even when the price change differs', dailyPnL => {
  expect(daily_position_pnl({ dailyPnL, side: 'short', dayChange: 2, totalQuantity: 10 })).toBe(dailyPnL)
})

it.each([{ quotePending: true }, { currentPrice: null }, { quoteTime: null }, { dailyPnL: NaN }])('ignores unavailable quotes %j', overrides => {
  expect(daily_position_pnl({ dailyPnL: 5, dayChange: 2, totalQuantity: 10, ...overrides })).toBeNull()
})
