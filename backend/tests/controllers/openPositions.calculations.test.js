jest.mock('../../src/config/database', () => ({ query: jest.fn() }));
jest.mock('../../src/utils/finnhub', () => ({ isConfigured: () => true, getBatchQuotes: jest.fn(async () => ({})) }));
jest.mock('../../src/utils/alpacaMarketData', () => ({
  isConfigured: () => true,
  getOptionSnapshots: async positions => ({ [positions[0]._positionKey]: { price: 1 } })
}));

const db = require('../../src/config/database');
const finnhub = require('../../src/utils/finnhub');
const yahoo = require('../../src/utils/yahooFinance');
const currencyConverter = require('../../src/utils/currencyConverter');
const Trade = require('../../src/models/Trade');
const User = require('../../src/models/User');
const TierService = require('../../src/services/tierService');
const controller = require('../../src/controllers/trade.controller');

afterEach(() => jest.restoreAllMocks());

test('open positions price stock, futures and short options in contract units', async () => {
  jest.spyOn(Trade, 'findOpenPositionsByUser').mockResolvedValue([
    { symbol: 'ABC', side: 'long', quantity: '2', entry_price: '10', instrument_type: 'stock' },
    { symbol: 'MESH26', side: 'long', quantity: '3', entry_price: '5000', instrument_type: 'future', point_value: '5' },
    { symbol: 'MRVL', underlying_symbol: 'MRVL', strike_price: 65, expiration_date: '2028-02-20',
      option_type: 'put', side: 'short', quantity: 2, entry_price: 1.5, contract_size: 100, instrument_type: 'option' }
  ].map(t => ({ ...t, original_currency: 'USD' })));
  jest.spyOn(User, 'getSettings').mockResolvedValue({ account_currency: 'USD' });
  jest.spyOn(TierService, 'isBillingEnabled').mockResolvedValue(true);
  db.query.mockResolvedValue({ rows: [{ symbol: 'ABC', current_price: '12', previous_price: '15', price_change: '-3' }, { symbol: 'MESH26', current_price: '4990' }] });
  const res = { json: jest.fn() };
  await controller.getOpenPositionsWithQuotes({ user: { id: 'me' }, headers: { host: 'localhost' }, query: {} }, res, err => { throw err; });
  const { positions } = res.json.mock.calls[0][0];
  expect(positions).toHaveLength(3);
  expect(positions[0]).toMatchObject({ currentValue: 74850, unrealizedPnL: -150, unrealizedPnLPercent: -0.2 });
  expect(positions[1]).toMatchObject({ currentValue: 200, unrealizedPnL: 100, fx_rate: 1 });
  expect(positions[1].unrealizedPnLPercent).toBeCloseTo(100 / 3);
  expect(positions[2]).toMatchObject({ currentValue: 24, unrealizedPnL: 4, unrealizedPnLPercent: 20 });
  expect(positions[2]).toMatchObject({ dailyPnL: null, quoteTime: null, previousClose: null, dayChange: null });
});

test('daily stock P&L uses dated quotes, session fills and native prices before display FX', async () => {
  const quoteTime = '2026-03-09T20:00:00.000Z';
  const t = Date.parse(quoteTime) / 1000;
  jest.spyOn(Trade, 'findOpenPositionsByUser').mockResolvedValue([
    { symbol: 'ABC', side: 'long', quantity: 7, entry_price: 17, original_currency: 'USD', executions: JSON.stringify([
      { action: 'buy', quantity: 5, price: 15, datetime: '2026-03-06T17:00:00Z' },
      { action: 'buy', quantity: 2, price: 22, datetime: '2026-03-09T17:00:00Z' }
    ]) },
    { symbol: 'DEF', side: 'long', quantity: 2, entry_price: 11, original_currency: 'USD', trade_date: '2026-03-06' },
    { symbol: '1234.HK', side: 'short', quantity: 4, entry_price: 15, instrument_type: 'etf',
      original_currency: 'HKD', entry_time: '2026-03-06T07:00:00Z' }
  ]);
  jest.spyOn(User, 'getSettings').mockResolvedValue({ display_currency: 'USD' });
  jest.spyOn(TierService, 'isBillingEnabled').mockResolvedValue(false);
  jest.spyOn(currencyConverter, 'getForexRate').mockResolvedValue(0.125);
  finnhub.getBatchQuotes.mockResolvedValueOnce({
    ABC: { c: 21, pc: 20, d: 1, t },
    DEF: { c: 12, pc: 11, d: 1, t, timestampIsReceipt: true }
  });
  jest.spyOn(yahoo, 'isEnabled').mockReturnValue(true);
  jest.spyOn(yahoo, 'getQuote').mockResolvedValue({
    c: 18, pc: 20, d: -2, currency: 'HKD', t: Date.parse('2026-03-09T08:00:00Z') / 1000, exchangeTimezoneName: 'Asia/Hong_Kong'
  });
  const res = { json: jest.fn() };
  await controller.getOpenPositionsWithQuotes({ user: { id: 'me' }, headers: { host: 'localhost' }, query: {} }, res, err => { throw err; });
  const { positions } = res.json.mock.calls[0][0];
  expect(positions).toContainEqual(expect.objectContaining({ symbol: 'ABC', dailyPnL: 3, quoteTime, unrealizedPnL: 28 }));
  expect(positions).toContainEqual(expect.objectContaining({ symbol: 'DEF', dailyPnL: null, quoteTime: null, unrealizedPnL: 2 }));
  expect(positions).toContainEqual(expect.objectContaining({ symbol: '1234.HK', dailyPnL: 8, fx_rate: 0.125, unrealizedPnL: -12 }));
});

test('a futures root is not priced from the stock that shares its ticker', async () => {
  jest.spyOn(Trade, 'findOpenPositionsByUser').mockResolvedValue([
    { symbol: 'ES', side: 'long', quantity: '1', entry_price: '5000', instrument_type: 'future', point_value: '50', original_currency: 'USD' }
  ]);
  jest.spyOn(User, 'getSettings').mockResolvedValue({ account_currency: 'USD' });
  jest.spyOn(TierService, 'isBillingEnabled').mockResolvedValue(true);
  db.query.mockResolvedValue({ rows: [{ symbol: 'ES', current_price: '68' }] });
  const res = { json: jest.fn() };
  await controller.getOpenPositionsWithQuotes({ user: { id: 'me' }, headers: { host: 'localhost' }, query: {} }, res, err => { throw err; });
  const [position] = res.json.mock.calls[0][0].positions;
  expect(position.currentPrice ?? null).toBeNull();
  expect(position.unrealizedPnL ?? null).toBeNull();
});
