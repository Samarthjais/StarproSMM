import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Search, ShoppingCart, Code2, Copy, Check, RefreshCw } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { apiFetch } from '@/lib/api';
import {
  fetchAndCacheCatalog,
  getCatalogCacheScope,
  readCatalogCache,
  type CachedCategory,
  type CachedService,
} from '@/lib/catalogCache';
import { sanitizeHtml } from '@/utils/sanitizeHtml';

export function ServicesPage() {
  const { user, formatMoney } = useApp();
  const navigate = useNavigate();
  const cacheScope = getCatalogCacheScope(user?.id);
  const initialSnap = useMemo(() => readCatalogCache(cacheScope), [cacheScope]);

  const [categories, setCategories] = useState<CachedCategory[]>(() => initialSnap?.categories || []);
  const [services, setServices] = useState<CachedService[]>(() => initialSnap?.services || []);
  const [selectedCat, setSelectedCat] = useState<number>(0);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 100;
  const [loading, setLoading] = useState(() => !initialSnap);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const loadServices = useCallback(async (background = false) => {
    setError('');
    if (background) {
      setRefreshing(true);
    } else {
      setLoading((prev) => (services.length === 0 ? true : prev));
      setRefreshing(true);
    }
    try {
      const snap = await fetchAndCacheCatalog(user?.id);
      setCategories(snap.categories);
      setServices(snap.services);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load services.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user?.id, services.length]);

  useEffect(() => {
    const snap = readCatalogCache(cacheScope);
    if (snap) {
      setCategories(snap.categories);
      setServices(snap.services);
      setLoading(false);
      void loadServices(true);
    } else {
      void loadServices(false);
    }
  }, [cacheScope]); // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return services.filter((s) => {
      if (selectedCat > 0 && s.category_id !== selectedCat) return false;
      if (q) {
        return (
          s.name.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q) ||
          s.category_name.toLowerCase().includes(q) ||
          String(s.id) === q
        );
      }
      return true;
    });
  }, [services, selectedCat, search]);

  useEffect(() => {
    setPage(1);
  }, [selectedCat, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pagedServices = useMemo(
    () => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [filtered, page]
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Services Catalog</h1>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {filtered.length.toLocaleString()} active services across {categories.length.toLocaleString()} categories · live rates per 1,000 units.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-500 dark:text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID or service..."
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-white focus:border-cyan-500 dark:focus:border-cyan-400 focus:outline-none"
            />
          </div>
          <select
            value={selectedCat}
            onChange={(e) => setSelectedCat(Number(e.target.value))}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white max-w-xs"
          >
            <option value={0}>All Categories ({categories.length})</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadServices(false)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-x-auto shadow-sm dark:shadow-none">
        <table className="w-full text-left text-xs sm:text-sm">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 text-xs">
            <tr>
              <th className="p-3.5">ID</th>
              <th className="p-3.5">Service</th>
              <th className="p-3.5 text-right">Rate / 1K</th>
              <th className="p-3.5 text-right">Min - Max</th>
              <th className="p-3.5">Features</th>
              <th className="p-3.5 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
            {loading && pagedServices.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-8 text-center text-slate-500 dark:text-slate-400">
                  Loading active service catalog...
                </td>
              </tr>
            ) : (
              pagedServices.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                  <td className="p-3.5 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">#{s.id}</td>
                  <td className="p-3.5">
                    <div className="font-semibold text-slate-900 dark:text-white">{s.name}</div>
                    <div className="text-xs text-slate-600 dark:text-slate-400">{s.category_name}</div>
                    {s.description && <p className="text-xs text-slate-500 mt-1">{s.description}</p>}
                  </td>
                  <td className="p-3.5 text-right font-mono tabular-nums font-semibold text-cyan-700 dark:text-cyan-300">
                    {formatMoney(s.rate_per_1000, 2)}
                  </td>
                  <td className="p-3.5 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                    {s.min_qty.toLocaleString()} – {s.max_qty.toLocaleString()}
                  </td>
                  <td className="p-3.5 text-xs text-slate-600 dark:text-slate-400">
                    <span>{s.speed_badge}</span>
                    {s.refill_enabled === 1 && <span> · Refill</span>}
                    {s.dripfeed_enabled === 1 && <span> · Drip-feed</span>}
                  </td>
                  <td className="p-3.5 text-right">
                    <button
                      type="button"
                      onClick={() => navigate(user ? `/new-order?service=${s.id}` : '/login')}
                      className="inline-flex items-center gap-1 rounded-lg brand-btn px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0"
                    >
                      <ShoppingCart className="h-3.5 w-3.5" /> Order
                    </button>
                  </td>
                </tr>
              ))
            )}
            {!loading && filtered.length === 0 && (
              <tr>
                <td colSpan={6} className="p-8 text-center text-slate-500 dark:text-slate-400">
                  No matching services found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
          <span className="tabular-nums">
            Showing {((page - 1) * PAGE_SIZE + 1).toLocaleString()}–{Math.min(page * PAGE_SIZE, filtered.length).toLocaleString()} of {filtered.length.toLocaleString()} services
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
            >
              Previous
            </button>
            <span className="font-mono tabular-nums">Page {page} / {totalPages}</span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function CmsPage({ slug }: { slug: 'faq' | 'terms' }) {
  const [page, setPage] = useState<{ title: string; content: string } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setPage(null);
    setError('');
    void apiFetch<{ page: { title: string; content: string } }>(`/api/public/pages/${slug}`)
      .then((res) => setPage(res.page))
      .catch((err) => setError(err instanceof Error ? err.message : 'Page not found.'));
  }, [slug]);

  if (error) {
    return (
      <div className="max-w-3xl mx-auto rounded-2xl border border-rose-500/40 bg-rose-500/10 p-6 text-sm text-rose-700 dark:text-rose-300">
        {error}
      </div>
    );
  }
  if (!page) return <div className="py-12 text-center text-slate-500 dark:text-slate-400">Loading...</div>;

  return (
    <div className="max-w-3xl mx-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 sm:p-8 space-y-4 shadow-sm dark:shadow-none">
      <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{page.title}</h1>
      <div
        className="prose dark:prose-invert max-w-none text-sm text-slate-700 dark:text-slate-300 space-y-3 [&_h3]:text-base [&_h3]:font-semibold [&_h3]:text-slate-900 dark:[&_h3]:text-white [&_h3]:pt-3 [&_code]:bg-slate-100 dark:[&_code]:bg-slate-800 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded"
        dangerouslySetInnerHTML={{ __html: sanitizeHtml(page.content) }}
      />
    </div>
  );
}

export function BlogPage() {
  const [posts, setPosts] = useState<
    Array<{ id: number; slug: string; title: string; excerpt: string; created_at: string }>
  >([]);
  const [error, setError] = useState('');

  useEffect(() => {
    void apiFetch<{
      posts: Array<{ id: number; slug: string; title: string; excerpt: string; created_at: string }>;
    }>('/api/public/blog')
      .then((r) => setPosts(r.posts))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load blog posts.'));
  }, []);

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Blog & Platform Updates</h1>
      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}
      <div className="grid sm:grid-cols-2 gap-4">
        {posts.map((p) => (
          <Link
            key={p.id}
            to={`/blog/${p.slug}`}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 hover:border-cyan-500/50 transition space-y-2 shadow-sm dark:shadow-none"
          >
            <div className="text-xs text-slate-500">{p.created_at.slice(0, 10)}</div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">{p.title}</h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">{p.excerpt}</p>
          </Link>
        ))}
        {!error && posts.length === 0 && (
          <div className="text-xs text-slate-500 dark:text-slate-400">No published articles yet.</div>
        )}
      </div>
    </div>
  );
}

export function BlogPostPage() {
  const { slug } = useParams();
  const [post, setPost] = useState<{ title: string; content: string; created_at: string } | null>(
    null
  );
  const [error, setError] = useState('');

  useEffect(() => {
    if (!slug) return;
    setPost(null);
    setError('');
    void apiFetch<{ post: { title: string; content: string; created_at: string } }>(
      `/api/public/blog/${encodeURIComponent(slug)}`
    )
      .then((r) => setPost(r.post))
      .catch((err) => setError(err instanceof Error ? err.message : 'Article not found.'));
  }, [slug]);

  if (error) {
    return (
      <div className="max-w-3xl mx-auto rounded-2xl border border-rose-500/40 bg-rose-500/10 p-6 space-y-3 text-sm text-rose-700 dark:text-rose-300">
        <div>{error}</div>
        <Link to="/blog" className="inline-block text-xs text-cyan-700 dark:text-cyan-400 hover:underline">
          &larr; Back to Blog
        </Link>
      </div>
    );
  }
  if (!post) return <div className="py-12 text-center text-slate-500 dark:text-slate-400">Loading...</div>;

  return (
    <div className="max-w-3xl mx-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 sm:p-8 space-y-4 shadow-sm dark:shadow-none">
      <Link to="/blog" className="text-xs text-cyan-700 dark:text-cyan-400 hover:underline">
        &larr; Back to Blog
      </Link>
      <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{post.title}</h1>
      <div className="text-xs text-slate-500">{post.created_at.slice(0, 10)}</div>
      <div
        className="text-sm text-slate-700 dark:text-slate-300 space-y-3"
        dangerouslySetInnerHTML={{ __html: sanitizeHtml(post.content) }}
      />
    </div>
  );
}

export function ApiDocsPage() {
  const { user, site } = useApp();
  const [lang, setLang] = useState<'curl' | 'php' | 'python'>('curl');
  const [copiedId, setCopiedId] = useState('');
  const endpoint = `${window.location.origin}/api/v2`;

  function copySnippet(id: string, text: string) {
    void navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(''), 1500);
  }

  const actions = [
    {
      name: 'services',
      title: '1. Service List',
      desc: 'Returns all active services with effective user rates, min/max quantities, and feature flags.',
      params: [
        { k: 'key', v: 'Your API v2 key' },
        { k: 'action', v: 'services' },
      ],
      req: `{\n  "key": "YOUR_API_KEY",\n  "action": "services"\n}`,
      res: `[\n  {\n    "service": 1,\n    "name": "Instagram Followers [High Quality]",\n    "type": "Default",\n    "category": "Instagram",\n    "rate": "1.8500",\n    "min": "50",\n    "max": "50000",\n    "description": "Fast start, refill enabled",\n    "dripfeed": true,\n    "refill": true,\n    "cancel": true\n  }\n]`,
    },
    {
      name: 'add',
      title: '2. Add Order (Idempotent)',
      desc: 'Validates quantity and balance atomically, submits to linked providers, and supports Idempotency-Key retries.',
      params: [
        { k: 'key', v: 'Your API v2 key' },
        { k: 'action', v: 'add' },
        { k: 'service', v: 'Service ID (integer)' },
        { k: 'link', v: 'Target URL or username' },
        { k: 'quantity', v: 'Order quantity (within min/max)' },
        { k: 'idempotency_key', v: 'Optional UUID or Idempotency-Key header (prevents duplicate charges)' },
        { k: 'runs / interval', v: 'Optional drip-feed runs and interval minutes' },
        { k: 'comments', v: 'Optional newline-separated comments (Custom Comments services)' },
      ],
      req: `{\n  "key": "YOUR_API_KEY",\n  "action": "add",\n  "service": 1,\n  "link": "https://instagram.com/handle",\n  "quantity": 1000,\n  "idempotency_key": "ord-9f41e8c2"\n}`,
      res: `{\n  "order": 2419\n}`,
    },
    {
      name: 'status',
      title: '3. Order Status (Single)',
      desc: 'Returns current status, charge, start_count, and remains for a single order owned by your account.',
      params: [
        { k: 'key', v: 'Your API v2 key' },
        { k: 'action', v: 'status' },
        { k: 'order', v: 'Order ID (integer)' },
      ],
      req: `{\n  "key": "YOUR_API_KEY",\n  "action": "status",\n  "order": 2419\n}`,
      res: `{\n  "charge": "1.8500",\n  "start_count": "1240",\n  "status": "in_progress",\n  "remains": "420",\n  "currency": "USD"\n}`,
    },
    {
      name: 'orders',
      title: '4. Multiple Orders Status',
      desc: 'Fetch up to 100 order statuses in a single request using comma-separated IDs.',
      params: [
        { k: 'key', v: 'Your API v2 key' },
        { k: 'action', v: 'status' },
        { k: 'orders', v: 'Comma-separated order IDs (max 100)' },
      ],
      req: `{\n  "key": "YOUR_API_KEY",\n  "action": "status",\n  "orders": "2419,2420,9999"\n}`,
      res: `{\n  "2419": { "charge": "1.8500", "start_count": "1240", "status": "completed", "remains": "0", "currency": "USD" },\n  "2420": { "charge": "0.9500", "start_count": "0", "status": "pending", "remains": "500", "currency": "USD" },\n  "9999": { "error": "Incorrect order ID" }\n}`,
    },
    {
      name: 'balance',
      title: '5. Account Balance',
      desc: 'Returns your current available wallet balance and currency code.',
      params: [
        { k: 'key', v: 'Your API v2 key' },
        { k: 'action', v: 'balance' },
      ],
      req: `{\n  "key": "YOUR_API_KEY",\n  "action": "balance"\n}`,
      res: `{\n  "balance": "142.7500",\n  "currency": "USD"\n}`,
    },
    {
      name: 'refill',
      title: '6. Create Refill',
      desc: 'Requests a refill on completed, refill-enabled orders and forwards to the upstream provider.',
      params: [
        { k: 'key', v: 'Your API v2 key' },
        { k: 'action', v: 'refill' },
        { k: 'order', v: 'Completed order ID' },
      ],
      req: `{\n  "key": "YOUR_API_KEY",\n  "action": "refill",\n  "order": 2419\n}`,
      res: `{\n  "refill": 88\n}`,
    },
    {
      name: 'refill_status',
      title: '7. Refill Status',
      desc: 'Checks live refill status by single refill ID or comma-separated refills array.',
      params: [
        { k: 'key', v: 'Your API v2 key' },
        { k: 'action', v: 'refill_status' },
        { k: 'refill / refills', v: 'Single refill ID or comma-separated refill IDs' },
      ],
      req: `{\n  "key": "YOUR_API_KEY",\n  "action": "refill_status",\n  "refill": 88\n}`,
      res: `{\n  "status": "Completed"\n}`,
    },
    {
      name: 'cancel',
      title: '8. Cancel Order',
      desc: 'Submits a cancellation request for active orders on cancel-enabled services.',
      params: [
        { k: 'key', v: 'Your API v2 key' },
        { k: 'action', v: 'cancel' },
        { k: 'order', v: 'Active order ID' },
      ],
      req: `{\n  "key": "YOUR_API_KEY",\n  "action": "cancel",\n  "order": 2420\n}`,
      res: `{\n  "cancel": 14\n}`,
    },
  ];

  const clientSnippets: Record<'curl' | 'php' | 'python', string> = {
    curl: `curl -X POST "${endpoint}" \\\n  -H "Content-Type: application/json" \\\n  -H "Idempotency-Key: ord-$(date +%s)" \\\n  -d '{"key":"YOUR_API_KEY","action":"add","service":1,"link":"https://instagram.com/handle","quantity":1000}'`,
    php: `<?php\nclass StarProSmmApi {\n  private string $url = '${endpoint}';\n  private string $key;\n  public function __construct(string $key) { $this->key = $key; }\n\n  public function request(array $params, ?string $idempotencyKey = null): array {\n    $ch = curl_init($this->url);\n    $headers = ['Content-Type: application/json'];\n    if ($idempotencyKey) $headers[] = 'Idempotency-Key: ' . $idempotencyKey;\n    curl_setopt_array($ch, [\n      CURLOPT_RETURNTRANSFER => true,\n      CURLOPT_POST => true,\n      CURLOPT_HTTPHEADER => $headers,\n      CURLOPT_POSTFIELDS => json_encode(array_merge(['key' => $this->key], $params)),\n    ]);\n    $raw = curl_exec($ch);\n    curl_close($ch);\n    return json_decode($raw ?: '{}', true) ?: [];\n  }\n}\n\n$api = new StarProSmmApi('YOUR_API_KEY');\n$order = $api->request(['action' => 'add', 'service' => 1, 'link' => 'https://instagram.com/handle', 'quantity' => 1000], uniqid('ord_', true));`,
    python: `import uuid\nimport requests\n\nAPI_URL = "${endpoint}"\nAPI_KEY = "YOUR_API_KEY"\n\nresp = requests.post(\n    API_URL,\n    headers={"Idempotency-Key": str(uuid.uuid4())},\n    json={\n        "key": API_KEY,\n        "action": "add",\n        "service": 1,\n        "link": "https://instagram.com/handle",\n        "quantity": 1000,\n    },\n    timeout=20,\n)\nprint(resp.status_code, resp.json())`,
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl brand-btn flex items-center justify-center shrink-0">
            <Code2 className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{site?.site_name || 'StarproSMM'} API v2 Documentation</h1>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Production SMM Panel Reseller API • Standard POST JSON &amp; Form-Urlencoded
            </p>
          </div>
        </div>
        {user ? (
          <Link
            to="/account"
            className="rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3.5 py-2 text-xs font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20 whitespace-nowrap shrink-0"
          >
            Manage API Keys &amp; Logs &rarr;
          </Link>
        ) : (
          <Link
            to="/login"
            className="rounded-xl brand-btn px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0"
          >
            Sign In for API Key
          </Link>
        )}
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-3 text-xs sm:text-sm shadow-sm dark:shadow-none">
        <div className="grid sm:grid-cols-3 gap-4">
          <div>
            <div className="text-slate-600 dark:text-slate-400 text-xs">API Endpoint</div>
            <div className="flex items-center gap-2 mt-1">
              <code className="font-mono text-cyan-700 dark:text-cyan-300 truncate">{endpoint}</code>
              <button
                type="button"
                onClick={() => copySnippet('endpoint', endpoint)}
                className="text-slate-500 dark:text-slate-400 hover:text-cyan-600 dark:hover:text-cyan-300 shrink-0"
              >
                {copiedId === 'endpoint' ? <Check className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>
          <div>
            <div className="text-slate-600 dark:text-slate-400 text-xs">HTTP Method &amp; Encoding</div>
            <div className="font-mono text-xs mt-1 text-slate-800 dark:text-slate-200">
              POST only • JSON or x-www-form-urlencoded
            </div>
          </div>
          <div>
            <div className="text-slate-600 dark:text-slate-400 text-xs">Rate Limit &amp; Security</div>
            <div className="font-mono text-xs mt-1 text-slate-800 dark:text-slate-200">
              120 req/min per key • SHA-256 hashed
            </div>
          </div>
        </div>
        {user && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <span className="text-slate-600 dark:text-slate-400">Active Key Prefix: </span>
              <code className="font-mono text-emerald-700 dark:text-emerald-300">
                {user.api_key_prefix || 'Not generated'}
              </code>
              <span className="ml-2 text-slate-500">
                ({user.api_key_status === 'active' ? 'Active' : 'Generate or rotate in Account Console'})
              </span>
            </div>
            <Link to="/account" className="text-cyan-700 dark:text-cyan-300 hover:underline">
              Open Key Console
            </Link>
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-3 shadow-sm dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-sm text-slate-900 dark:text-white">Client Integration Examples</h2>
          <div className="flex items-center gap-1.5 text-xs">
            {(['curl', 'php', 'python'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setLang(tab)}
                className={`rounded-lg px-3 py-1 font-mono uppercase ${
                  lang === tab
                    ? 'bg-cyan-500/20 text-cyan-700 dark:text-cyan-300 border border-cyan-500/40'
                    : 'border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab}
              </button>
            ))}
            <button
              type="button"
              onClick={() => copySnippet(`code-${lang}`, clientSnippets[lang])}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {copiedId === `code-${lang}` ? <Check className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              Copy
            </button>
          </div>
        </div>
        <pre className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-900 dark:bg-slate-950 p-4 text-xs font-mono text-cyan-300 overflow-x-auto">
          {clientSnippets[lang]}
        </pre>
      </div>

      <div className="space-y-4">
        <h2 className="font-bold text-base text-slate-900 dark:text-white">Supported API Actions</h2>
        <div className="grid gap-4">
          {actions.map((act) => (
            <div key={act.name} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-3 text-xs shadow-sm dark:shadow-none">
              <div>
                <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">{act.title}</h3>
                <p className="text-slate-600 dark:text-slate-400 mt-0.5">{act.desc}</p>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 divide-y divide-slate-200 dark:divide-slate-800/70">
                {act.params.map((p) => (
                  <div key={p.k} className="px-3 py-2 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                    <code className="font-mono text-cyan-700 dark:text-cyan-300 sm:w-44 shrink-0">{p.k}</code>
                    <span className="text-slate-700 dark:text-slate-300">{p.v}</span>
                  </div>
                ))}
              </div>
              <div className="grid md:grid-cols-2 gap-3">
                <div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400 mb-1">Request Payload</div>
                  <pre className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-900 dark:bg-slate-950 p-3 font-mono text-cyan-300 overflow-x-auto">
                    {act.req}
                  </pre>
                </div>
                <div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400 mb-1">Example JSON Response</div>
                  <pre className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-900 dark:bg-slate-950 p-3 font-mono text-emerald-300 overflow-x-auto">
                    {act.res}
                  </pre>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-2 text-xs shadow-sm dark:shadow-none">
        <h2 className="font-bold text-sm text-slate-900 dark:text-white">HTTP Status &amp; Error Responses</h2>
        <div className="grid sm:grid-cols-2 gap-2 pt-1 font-mono text-slate-700 dark:text-slate-300">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5">
            <span className="text-amber-600 dark:text-amber-300">400</span> — Invalid parameters, quantity limits, or ineligible refill/cancel
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5">
            <span className="text-rose-600 dark:text-rose-300">401</span> — Invalid or revoked API key
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5">
            <span className="text-rose-600 dark:text-rose-300">402</span> — Insufficient wallet balance
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5">
            <span className="text-rose-600 dark:text-rose-300">403</span> — Account suspended or API v2 module disabled
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5">
            <span className="text-rose-600 dark:text-rose-300">404</span> — Order or refill ID not found on your account
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5">
            <span className="text-amber-600 dark:text-amber-300">409 / 429</span> — Idempotency conflict or rate limit exceeded (120/min)
          </div>
        </div>
      </div>
    </div>
  );
}
