import type { Ledger } from './money.ts'

export const example: Ledger = {
  version: 2, splits: [],
  payday: { day: 25, lastWorking: false, earlier: true },
  accounts: [
    { id: 'bca', name: 'BCA', kind: 'bank', balance: 5_120_000n, included: true },
    { id: 'jago', name: 'Bank Jago', kind: 'bank', balance: 1_650_000n, included: true },
    { id: 'gopay', name: 'GoPay', kind: 'wallet', balance: 460_000n, included: true },
    { id: 'cash', name: 'Cash', kind: 'cash', balance: 250_000n, included: true },
  ],
  bills: [
    { id: 'internet', name: 'IndiHome', day: 12, first: '2026-12-12', amount: 385_000n, count: null },
    { id: 'paylater', name: 'Shopee PayLater', day: 15, first: '2026-12-15', amount: 386_000n, count: null },
    { id: 'phone', name: 'Cicilan iPhone', day: 18, first: '2026-12-18', amount: 1_249_000n, count: 7 },
    { id: 'rent', name: 'Kos rent', day: 20, first: '2026-12-20', amount: 1_800_000n, count: null },
  ],
  goals: [{ name: 'Emergency fund', amount: 1_350_000n }],
  buffer: 0n,
  entries: [
    { id: 'ride', accountId: 'gopay', name: 'Grab', amount: 32_000n, at: '2026-12-07T12:00:00.000Z' },
    { id: 'market', accountId: 'bca', name: 'Indomaret', amount: 72_500n, at: '2026-12-06T09:00:00.000Z' },
    { id: 'coffee', accountId: 'gopay', name: 'Kopi Kenangan', amount: 38_000n, at: '2026-12-05T03:00:00.000Z' },
  ],
}
