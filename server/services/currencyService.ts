import type { DbClient } from '../db/adapter.js';
import { nowSqlStr } from '../db/adapter.js';
import { decryptSecret } from '../utils/crypto.js';
import { getSettingsMap, setSetting } from './settings.js';

export interface CurrencyPreset {
  code: string;
  name: string;
  symbol: string;
  decimal_places: number;
  symbol_position: 'prefix' | 'suffix';
  min_deposit: number;
  max_deposit: number;
  initial_rate_to_usd: number;
}

export const CURRENCY_PRESETS: CurrencyPreset[] = [
  { code: 'INR', name: 'Indian Rupee', symbol: '₹', decimal_places: 2, symbol_position: 'prefix', min_deposit: 50, max_deposit: 500000, initial_rate_to_usd: 84.5 },
  { code: 'USD', name: 'US Dollar', symbol: '$', decimal_places: 2, symbol_position: 'prefix', min_deposit: 5, max_deposit: 10000, initial_rate_to_usd: 1 },
  { code: 'EUR', name: 'Euro', symbol: '€', decimal_places: 2, symbol_position: 'prefix', min_deposit: 5, max_deposit: 10000, initial_rate_to_usd: 0.92 },
  { code: 'GBP', name: 'British Pound', symbol: '£', decimal_places: 2, symbol_position: 'prefix', min_deposit: 5, max_deposit: 10000, initial_rate_to_usd: 0.79 },
  { code: 'AED', name: 'UAE Dirham', symbol: 'د.إ', decimal_places: 2, symbol_position: 'prefix', min_deposit: 20, max_deposit: 40000, initial_rate_to_usd: 3.6725 },
  { code: 'BDT', name: 'Bangladeshi Taka', symbol: '৳', decimal_places: 2, symbol_position: 'prefix', min_deposit: 200, max_deposit: 500000, initial_rate_to_usd: 119.5 },
  { code: 'PKR', name: 'Pakistani Rupee', symbol: '₨', decimal_places: 2, symbol_position: 'prefix', min_deposit: 500, max_deposit: 1000000, initial_rate_to_usd: 278.5 },
  { code: 'NPR', name: 'Nepalese Rupee', symbol: 'रु', decimal_places: 2, symbol_position: 'prefix', min_deposit: 200, max_deposit: 500000, initial_rate_to_usd: 135.2 },
  { code: 'CAD', name: 'Canadian Dollar', symbol: 'C$', decimal_places: 2, symbol_position: 'prefix', min_deposit: 5, max_deposit: 15000, initial_rate_to_usd: 1.38 },
  { code: 'AUD', name: 'Australian Dollar', symbol: 'A$', decimal_places: 2, symbol_position: 'prefix', min_deposit: 5, max_deposit: 15000, initial_rate_to_usd: 1.52 },
  { code: 'SGD', name: 'Singapore Dollar', symbol: 'S$', decimal_places: 2, symbol_position: 'prefix', min_deposit: 5, max_deposit: 15000, initial_rate_to_usd: 1.34 },
  { code: 'SAR', name: 'Saudi Riyal', symbol: '﷼', decimal_places: 2, symbol_position: 'prefix', min_deposit: 20, max_deposit: 40000, initial_rate_to_usd: 3.75 },
  { code: 'TRY', name: 'Turkish Lira', symbol: '₺', decimal_places: 2, symbol_position: 'prefix', min_deposit: 100, max_deposit: 300000, initial_rate_to_usd: 34.5 },
  { code: 'JPY', name: 'Japanese Yen', symbol: '¥', decimal_places: 0, symbol_position: 'prefix', min_deposit: 500, max_deposit: 1500000, initial_rate_to_usd: 152.0 },
  { code: 'MYR', name: 'Malaysian Ringgit', symbol: 'RM', decimal_places: 2, symbol_position: 'prefix', min_deposit: 20, max_deposit: 50000, initial_rate_to_usd: 4.45 },
  { code: 'IDR', name: 'Indonesian Rupiah', symbol: 'Rp', decimal_places: 0, symbol_position: 'prefix', min_deposit: 50000, max_deposit: 150000000, initial_rate_to_usd: 15800 },
  { code: 'BRL', name: 'Brazilian Real', symbol: 'R$', decimal_places: 2, symbol_position: 'prefix', min_deposit: 25, max_deposit: 50000, initial_rate_to_usd: 5.75 },
];

export interface DbCurrencyRow {
  id: number;
  code: string;
  name: string;
  symbol: string;
  decimal_places: number;
  symbol_position: 'prefix' | 'suffix';
  rate_to_usd: number;
  rate_mode: 'auto' | 'manual';
  auto_rate: number;
  manual_rate: number;
  margin_pct: number;
  min_deposit: number;
  max_deposit: number;
  deposit_enabled: number;
  is_default: number;
  is_active: number;
  rate_updated_at: string | null;
}

const ZERO_DECIMAL_CURRENCIES = new Set([
  'BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW',
  'MGA', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF',
]);

export function toMinorUnits(amount: number, currencyCode: string): number {
  const code = String(currencyCode || 'USD').toUpperCase();
  if (ZERO_DECIMAL_CURRENCIES.has(code)) {
    return Math.max(1, Math.round(amount));
  }
  return Math.max(1, Math.round(amount * 100));
}

export function computeEffectiveRate(
  baseRate: number,
  marginPct: number,
  code?: string
): number {
  if (String(code || '').toUpperCase() === 'USD') {
    return 1;
  }
  const safeBase = Math.max(0.000001, Number(baseRate || 1));
  const safeMargin = Number.isFinite(Number(marginPct)) ? Number(marginPct) : 0;
  return Number((safeBase * (1 + safeMargin / 100)).toFixed(6));
}

export function formatAmountWithCurrency(
  amount: number,
  currency: Pick<DbCurrencyRow, 'symbol' | 'decimal_places' | 'symbol_position'>
): string {
  const decimals = Math.min(4, Math.max(0, Number(currency.decimal_places ?? 2)));
  const formatted = Number(amount || 0).toFixed(decimals);
  return currency.symbol_position === 'suffix'
    ? `${formatted} ${currency.symbol}`
    : `${currency.symbol}${formatted}`;
}

export function convertToUsdSettlement(
  originalAmount: number,
  currency: Pick<DbCurrencyRow, 'code' | 'rate_to_usd' | 'decimal_places'>
): {
  originalAmount: number;
  originalCurrency: string;
  exchangeRate: number;
  convertedAmountUsd: number;
  settlementCurrency: 'USD';
} {
  const code = String(currency.code || 'USD').toUpperCase();
  const decimals = Math.min(4, Math.max(0, Number(currency.decimal_places ?? 2)));
  const cleanOriginal = Number(Number(originalAmount).toFixed(decimals));
  const rate = code === 'USD' ? 1 : Math.max(0.000001, Number(currency.rate_to_usd || 1));
  const convertedAmountUsd =
    code === 'USD' ? Number(cleanOriginal.toFixed(4)) : Number((cleanOriginal / rate).toFixed(4));
  return {
    originalAmount: cleanOriginal,
    originalCurrency: code,
    exchangeRate: rate,
    convertedAmountUsd,
    settlementCurrency: 'USD',
  };
}

export interface FxSyncResult {
  ok: boolean;
  provider: 'open_er_api' | 'exchangerate_api_pro';
  base_currency: 'USD';
  updated_count: number;
  rates_timestamp: string;
  rates: Record<string, number>;
}

export async function syncLiveExchangeRates(
  db: DbClient,
  options?: { forceAutoOnProvider?: boolean }
): Promise<FxSyncResult> {
  const settings = await getSettingsMap(db);
  const configuredProvider = settings.exchange_rate_provider || 'open_er_api';
  const apiKey =
    decryptSecret(settings.exchangerate_api_key_enc || '') ||
    (process.env.EXCHANGERATE_API_KEY || '').trim();

  if (configuredProvider === 'manual' && !options?.forceAutoOnProvider) {
    throw new Error('Exchange rate provider is set to Manual. Switch FX Provider to ExchangeRate-API to sync live rates.');
  }

  const usePro = Boolean(apiKey) && (configuredProvider === 'exchangerate_api_pro' || configuredProvider === 'open_er_api');
  const endpoint = usePro
    ? `https://v6.exchangerate-api.com/v6/${encodeURIComponent(apiKey)}/latest/USD`
    : 'https://open.er-api.com/v6/latest/USD';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  let json: Record<string, unknown> = {};
  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`FX feed HTTP ${res.status}`);
    }
    json = (await res.json()) as Record<string, unknown>;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to reach exchange-rate feed.';
    await setSetting(db, 'fx_last_sync_error', msg.slice(0, 300));
    throw new Error(`Exchange-rate sync failed: ${msg}`);
  } finally {
    clearTimeout(timer);
  }

  const rawRates = (json.conversion_rates || json.rates) as Record<string, unknown> | undefined;
  if (json.result !== 'success' || !rawRates || typeof rawRates !== 'object') {
    const errMsg = String(json['error-type'] || 'Unexpected FX API response');
    await setSetting(db, 'fx_last_sync_error', errMsg.slice(0, 300));
    throw new Error(`Exchange-rate API rejected request: ${errMsg}`);
  }

  const rows = await db.query<DbCurrencyRow>('SELECT * FROM currencies ORDER BY id ASC');
  const now = nowSqlStr();
  let updatedCount = 0;
  const appliedRates: Record<string, number> = {};

  await db.transaction(async (tx) => {
    for (const row of rows) {
      const code = String(row.code).toUpperCase();
      if (code === 'USD') {
        await tx.execute(
          `UPDATE currencies
           SET auto_rate = 1, manual_rate = 1, rate_to_usd = 1, rate_updated_at = ?
           WHERE id = ?`,
          [now, row.id]
        );
        appliedRates.USD = 1;
        updatedCount++;
        continue;
      }

      const live = Number(rawRates[code]);
      if (!Number.isFinite(live) || live <= 0) continue;

      const marginPct = Number(row.margin_pct || 0);
      const isAuto = (row.rate_mode || 'auto') === 'auto';
      const nextRateToUsd = isAuto
        ? computeEffectiveRate(live, marginPct, code)
        : computeEffectiveRate(Number(row.manual_rate || row.rate_to_usd), marginPct, code);

      await tx.execute(
        `UPDATE currencies
         SET auto_rate = ?,
             rate_to_usd = ?,
             rate_updated_at = ?
         WHERE id = ?`,
        [Number(live.toFixed(6)), nextRateToUsd, now, row.id]
      );
      appliedRates[code] = nextRateToUsd;
      updatedCount++;
    }
    await setSetting(tx, 'fx_last_synced_at', now);
    await setSetting(tx, 'fx_last_sync_error', '');
  });

  return {
    ok: true,
    provider: usePro ? 'exchangerate_api_pro' : 'open_er_api',
    base_currency: 'USD',
    updated_count: updatedCount,
    rates_timestamp: now,
    rates: appliedRates,
  };
}
