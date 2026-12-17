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
  }
): Promise<void> {
  await db.execute(
    `INSERT INTO wallet_transactions (
      user_id, type, amount, balance_before, balance_after, reference_type, reference_id, note
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      params.userId,
      params.type,
      Number(Number(params.amount).toFixed(4)),
      Number(Number(params.balanceBefore).toFixed(4)),
      Number(Number(params.balanceAfter).toFixed(4)),
      (params.referenceType || '').slice(0, 40),
      params.referenceId ?? null,
      (params.note || '').slice(0, 300),
    ]
  );
}
