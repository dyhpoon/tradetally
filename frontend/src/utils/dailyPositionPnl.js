export function daily_position_pnl(position) {
  if (position.requires_manual_price || position.quotePending || position.currentPrice === null) return null
  // The server accounts for intraday fills. An explicit null means it couldn't price the session.
  if (Object.hasOwn(position, 'dailyPnL')) {
    return position.quoteTime !== null && Number.isFinite(position.dailyPnL) ? position.dailyPnL : null
  }

  // Legacy responses and derivatives supply only the quote's change.
  const change = position.day_change ?? position.dayChange
  const quantity = position.total_quantity ?? position.totalQuantity
  const instrument = position.instrument_type ?? position.instrumentType
  const multiplier = instrument === 'future'
    ? (position.point_value ?? position.pointValue)
    : instrument === 'option' ? (position.contract_size ?? position.contractSize ?? 100) : 1
  if ([change, quantity, multiplier].some(value => value === null || value === undefined || value === '' || !Number.isFinite(Number(value)))) return null
  if (Number(multiplier) <= 0) return null
  return Number(change) * Number(quantity) * Number(multiplier) * (position.side === 'short' ? -1 : 1)
}
