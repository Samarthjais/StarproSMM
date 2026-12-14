/**
 * Clean outbound client for standard SMM Panel API v2 providers.
 */
export interface ProviderServiceRaw {
  service: string | number;
  name: string;
  type?: string;
  category?: string;
  rate: string | number;
  min: string | number;
  max: string | number;
  dripfeed?: boolean;
  refill?: boolean;
  cancel?: boolean;
}

export async function callSmmProvider(
  apiUrl: string,
  apiKey: string,
  params: Record<string, string | number | undefined>
): Promise<Record<string, unknown>> {
  const url = new URL(apiUrl);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Invalid provider API URL protocol');
  }

  const body = new URLSearchParams();
  body.set('key', apiKey);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      body.set(k, String(v));
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: controller.signal,
    });
    const text = await res.text();
    const parsed = JSON.parse(text) as Record<string, unknown>;
    return parsed;
  } finally {
    clearTimeout(timeout);
  }
}
