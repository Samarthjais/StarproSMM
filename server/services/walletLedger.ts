import type { DbClient } from '../db/adapter.js';

export type WalletTxType =
  | 'order_debit'
  | 'order_refund'
  | 'deposit'
  | 'transfer_in'
  | 'transfer_out'
  | 'admin_credit'
  | 'admin_debit'
  | 'referral_commission'
  | 'child_panel';

export async function recordWalletTransaction(
  db: DbClient,
  params: {
    userId: number;
    type: WalletTxType;
    amount: number;
    balanceBefore: number;
    balanceAfter: number;
    referenceType?: string;
    referenceId?: number | null;
    note?: string;
    originalAmount?: number | null;
    originalCurrency?: string;
    exchangeRate?: number;
    settlementCurrency?: string;
  }
): Promise<void> {
  const cleanAmount = Number(Number(params.amount).toFixed(4));
  const origAmount =
    params.originalAmount !== undefined && params.originalAmount !== null
      ? Number(Number(params.originalAmount).toFixed(4))
      : cleanAmount;
  const origCur = String(params.originalCurrency || 'USD').toUpperCase().slice(0, 8);
  const exRate =
    params.exchangeRate && Number.isFinite(params.exchangeRate) && params.exchangeRate > 0
      ? Number(params.exchangeRate)
      : 1;
  const settleCur = String(params.settlementCurrency || 'USD').toUpperCase().slice(0, 8);

  await db.execute(
    `INSERT INTO wallet_transactions (
      user_id, type, amount, balance_before, balance_after, reference_type, reference_id, note,
      original_amount, original_currency, exchange_rate, settlement_currency
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      params.userId,
      params.type,
      cleanAmount,
      Number(Number(params.balanceBefore).toFixed(4)),
      Number(Number(params.balanceAfter).toFixed(4)),
      (params.referenceType || '').slice(0, 40),
      params.referenceId ?? null,
      (params.note || '').slice(0, 300),
      origAmount,
      origCur,
      exRate,
      settleCur,
    ]
  );
}
