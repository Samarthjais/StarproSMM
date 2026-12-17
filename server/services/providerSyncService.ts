import type { DbClient } from '../db/adapter.js';
import { nowSqlStr } from '../db/adapter.js';
import { decryptSecret } from '../utils/crypto.js';
import { callSmmProvider, fetchProviderServices } from './providerClient.js';
import { syncProviderOrders } from './orderService.js';

export interface ProviderRow {
  id: number;
  name: string;
  api_url: string;
  api_key_enc: string;
  balance: number;
  currency: string;
  status: string;
  auto_sync_enabled: number;
  sync_interval_minutes: number;
  auto_disable_missing: number;
  auto_import_new: number;
  default_markup_pct: number;
  last_sync_at: string | null;
  last_service_sync_at: string | null;
  last_order_sync_at: string | null;
  last_sync_error: string;
}

export interface SyncSingleProviderResult {
  providerId: number;
  providerName: string;
  skipped?: boolean;
  updated: number;
  imported: number;
  disabled: number;
  categoriesCreated: number;
  total: number;
  missing_remote: number;
  orders_checked: number;
  orders_updated: number;
  orders_refunded: number;
  balance: number;
  currency: string;
  errors: string[];
}

export interface AutoSyncBatchResult {
  checked_providers: number;
  due_providers: number;
  synced_providers: number;
  services_updated: number;
  services_imported: number;
  services_disabled: number;
  orders_updated: number;
  errors: string[];
}

const activeProviderLocks = new Set<number>();
let batchLock = false;

function parseSqlUtcMs(ts: string | null | undefined): number | null {
  if (!ts) return null;
  const iso = ts.includes('T') ? ts : `${ts.replace(' ', 'T')}Z`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

export async function syncSingleProvider(
  db: DbClient,
  providerId: number,
  options: {
    overrideMarkup?: number | null;
    importNew?: boolean;
    syncDetails?: boolean;
    syncOrders?: boolean;
  } = {}
): Promise<SyncSingleProviderResult> {
  if (activeProviderLocks.has(providerId)) {
    return {
      providerId,
      providerName: `Provider #${providerId}`,
      skipped: true,
      updated: 0,
      imported: 0,
      disabled: 0,
      categoriesCreated: 0,
      total: 0,
      missing_remote: 0,
      orders_checked: 0,
      orders_updated: 0,
      orders_refunded: 0,
      balance: 0,
      currency: 'USD',
      errors: [],
    };
  }

  activeProviderLocks.add(providerId);
  try {
    const p = await db.queryOne<ProviderRow>('SELECT * FROM providers WHERE id = ?', [providerId]);
    if (!p) {
      throw new Error('Provider not found.');
    }

    const apiKey = decryptSecret(p.api_key_enc);
    if (!apiKey) {
      const msg = 'Provider API key could not be decrypted. Re-save the API key.';
      await db.execute('UPDATE providers SET last_sync_error = ? WHERE id = ?', [msg, providerId]);
      throw new Error(msg);
    }

    let nextBalance = Number(p.balance || 0);
    let nextCurrency = p.currency || 'USD';
    try {
      const balResp = await callSmmProvider(p.api_url, apiKey, { action: 'balance' });
      if (balResp.balance !== undefined && Number.isFinite(Number(balResp.balance))) {
        nextBalance = Number(balResp.balance);
        nextCurrency = String(balResp.currency || nextCurrency || 'USD').slice(0, 12);
      }
    } catch {
      // Balance endpoint failure shouldn't block catalog sync if services endpoint succeeds
    }

    const remoteList = await fetchProviderServices(p.api_url, apiKey);
    const remoteMap = new Map(remoteList.map((s) => [s.service, s]));
    const overrideMarkup =
      options.overrideMarkup !== undefined ? options.overrideMarkup : null;
    const importNew =
      options.importNew !== undefined ? options.importNew : Number(p.auto_import_new) === 1;
    const syncDetails = options.syncDetails !== false;
    const autoDisableMissing = Number(p.auto_disable_missing) === 1;
    const defaultMarkup = Number(p.default_markup_pct ?? 25);

    const txSummary = await db.transaction(async (tx) => {
      const localServices = await tx.query<{
        id: number;
        provider_service_id: string;
        name: string;
        description: string;
        sync_price: number;
        markup_pct: number;
        rate_per_1000: number;
        is_active: number;
      }>(
        'SELECT id, provider_service_id, name, description, sync_price, markup_pct, rate_per_1000, is_active FROM services WHERE provider_id = ? AND provider_service_id IS NOT NULL',
        [providerId]
      );

      let updated = 0;
      let missingRemote = 0;
      let disabled = 0;
      let imported = 0;
      let categoriesCreated = 0;
      const existingRemoteIds = new Set<string>();

      for (const local of localServices) {
        const remoteId = String(local.provider_service_id);
        existingRemoteIds.add(remoteId);
        const remote = remoteMap.get(remoteId);

        if (!remote) {
          missingRemote++;
          if (autoDisableMissing && Number(local.is_active) === 1) {
            await tx.execute('UPDATE services SET is_active = 0 WHERE id = ?', [local.id]);
            disabled++;
          }
          continue;
        }

        const effectiveMarkup =
          overrideMarkup !== null ? overrideMarkup : Number(local.markup_pct ?? defaultMarkup);
        const nextRetailRate =
          Number(local.sync_price) === 1 || overrideMarkup !== null
            ? Number((remote.rate * (1 + effectiveMarkup / 100)).toFixed(4))
            : Number(local.rate_per_1000);

        const nextName = syncDetails ? remote.name : local.name;
        const nextDesc =
          syncDetails && remote.description ? remote.description : local.description;

        await tx.execute(
          `UPDATE services SET
             name = ?,
             description = ?,
             package_type = ?,
             provider_rate = ?,
             rate_per_1000 = ?,
             min_qty = ?,
             max_qty = ?,
             dripfeed_enabled = ?,
             refill_enabled = ?,
             cancel_enabled = ?,
             markup_pct = ?,
             is_active = 1
           WHERE id = ?`,
          [
            nextName,
            nextDesc,
            remote.type,
            remote.rate,
            nextRetailRate,
            remote.min,
            remote.max,
            remote.dripfeed ? 1 : 0,
            remote.refill ? 1 : 0,
            remote.cancel ? 1 : 0,
            effectiveMarkup,
            local.id,
          ]
        );
        updated++;
      }

      if (importNew && remoteList.length > 0) {
        const existingCats = await tx.query<{ id: number; name: string }>(
          'SELECT id, name FROM categories'
        );
        const catByLowerName = new Map<string, number>();
        for (const c of existingCats) {
          catByLowerName.set(c.name.trim().toLowerCase(), Number(c.id));
        }

        for (const remote of remoteList) {
          if (existingRemoteIds.has(remote.service)) continue;

          const catName =
            (remote.category || 'Uncategorized').trim().slice(0, 120) || 'Uncategorized';
          const key = catName.toLowerCase();
          let categoryId = catByLowerName.get(key);
          if (!categoryId) {
            const insCat = await tx.execute(
              'INSERT INTO categories (name, icon, sort_order, is_active, is_secret) VALUES (?, ?, ?, 1, 0)',
              [catName, 'sparkles', catByLowerName.size + 1]
            );
            categoryId = insCat.lastInsertRowid;
            catByLowerName.set(key, categoryId);
            categoriesCreated++;
          }

          const providerRate = Number(Number(remote.rate).toFixed(4));
          const retailRate = Number((providerRate * (1 + defaultMarkup / 100)).toFixed(4));

          await tx.execute(
            `INSERT INTO services (
              category_id, provider_id, provider_service_id, name, description, package_type,
              rate_per_1000, provider_rate, min_qty, max_qty, dripfeed_enabled, refill_enabled,
              cancel_enabled, speed_badge, is_featured, sort_order, is_active, sync_price, markup_pct
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Fast', 0, 0, 1, 1, ?)`,
            [
              categoryId,
              providerId,
              remote.service,
              remote.name,
              remote.description || '',
              remote.type,
              retailRate,
              providerRate,
              remote.min,
              remote.max,
              remote.dripfeed ? 1 : 0,
              remote.refill ? 1 : 0,
              remote.cancel ? 1 : 0,
              defaultMarkup,
            ]
          );
          existingRemoteIds.add(remote.service);
          imported++;
        }
      }

      const now = nowSqlStr();
      await tx.execute(
        `UPDATE providers SET
           balance = ?,
           currency = ?,
           last_sync_at = ?,
           last_service_sync_at = ?,
           last_sync_error = ''
         WHERE id = ?`,
        [nextBalance, nextCurrency, now, now, providerId]
      );

      return {
        updated,
        imported,
        disabled,
        categoriesCreated,
        total: localServices.length,
        missingRemote,
      };
    });

    let ordersChecked = 0;
    let ordersUpdated = 0;
    let ordersRefunded = 0;
    const orderErrors: string[] = [];

    if (options.syncOrders !== false) {
      const ordSummary = await syncProviderOrders(db, { providerId });
      ordersChecked = ordSummary.checked;
      ordersUpdated = ordSummary.updated;
      ordersRefunded = ordSummary.refunded;
      orderErrors.push(...ordSummary.errors);
      await db.execute('UPDATE providers SET last_order_sync_at = ? WHERE id = ?', [
        nowSqlStr(),
        providerId,
      ]);
    }

    return {
      providerId,
      providerName: p.name,
      updated: txSummary.updated,
      imported: txSummary.imported,
      disabled: txSummary.disabled,
      categoriesCreated: txSummary.categoriesCreated,
      total: txSummary.total,
      missing_remote: txSummary.missingRemote,
      orders_checked: ordersChecked,
      orders_updated: ordersUpdated,
      orders_refunded: ordersRefunded,
      balance: nextBalance,
      currency: nextCurrency,
      errors: orderErrors,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Service sync failed.';
    await db
      .execute('UPDATE providers SET last_sync_error = ? WHERE id = ?', [
        errMsg.slice(0, 400),
        providerId,
      ])
      .catch(() => {});
    throw err;
  } finally {
    activeProviderLocks.delete(providerId);
  }
}

export async function runDueProviderAutoSyncs(
  db: DbClient,
  options: { forceAll?: boolean } = {}
): Promise<AutoSyncBatchResult> {
  if (batchLock) {
    return {
      checked_providers: 0,
      due_providers: 0,
      synced_providers: 0,
      services_updated: 0,
      services_imported: 0,
      services_disabled: 0,
      orders_updated: 0,
      errors: [],
    };
  }

  batchLock = true;
  try {
    const sql = options.forceAll
      ? "SELECT * FROM providers WHERE status = 'active' ORDER BY id ASC"
      : "SELECT * FROM providers WHERE status = 'active' AND auto_sync_enabled = 1 ORDER BY id ASC";
    const providers = await db.query<ProviderRow>(sql);
    const nowMs = Date.now();

    let dueCount = 0;
    let syncedCount = 0;
    let servicesUpdated = 0;
    let servicesImported = 0;
    let servicesDisabled = 0;
    let ordersUpdated = 0;
    const errors: string[] = [];

    for (const p of providers) {
      const intervalMin = Math.max(1, Number(p.sync_interval_minutes || 15));
      const lastMs = parseSqlUtcMs(p.last_service_sync_at || p.last_sync_at);
      const isDue =
        Boolean(options.forceAll) ||
        lastMs === null ||
        nowMs - lastMs >= intervalMin * 60_000;

      if (!isDue) continue;
      dueCount++;

      try {
        const res = await syncSingleProvider(db, Number(p.id), {
          importNew: Number(p.auto_import_new) === 1,
          syncOrders: true,
        });
        if (!res.skipped) {
          syncedCount++;
          servicesUpdated += res.updated;
          servicesImported += res.imported;
          servicesDisabled += res.disabled;
          ordersUpdated += res.orders_updated;
          errors.push(...res.errors);
        }
      } catch (err) {
        errors.push(
          `${p.name}: ${err instanceof Error ? err.message : 'Auto-sync failed'}`
        );
      }
    }

    return {
      checked_providers: providers.length,
      due_providers: dueCount,
      synced_providers: syncedCount,
      services_updated: servicesUpdated,
      services_imported: servicesImported,
      services_disabled: servicesDisabled,
      orders_updated: ordersUpdated,
      errors,
    };
  } finally {
    batchLock = false;
  }
}
