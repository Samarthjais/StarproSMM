import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Search, ShoppingCart, Code2, Copy, Check, RefreshCw } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { apiFetch } from '@/lib/api';
import { sanitizeHtml } from '@/utils/sanitizeHtml';

interface ServiceItem {
  id: number;
  category_id: number;
  category_name: string;
  name: string;
  description: string;
  package_type: string;
  rate_per_1000: number;
  min_qty: number;
  max_qty: number;
  dripfeed_enabled: number;
  refill_enabled: number;
  cancel_enabled: number;
  speed_badge: string;
}

interface CategoryItem {
  id: number;
  name: string;
}

export function ServicesPage() {
  const { user, formatMoney } = useApp();
  const navigate = useNavigate();
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [selectedCat, setSelectedCat] = useState<number>(0);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadServices = useCallback(async () => {
    const endpoint = user ? '/api/panel/services' : '/api/public/services';
    setError('');
    setLoading(true);
    try {
      const data = await apiFetch<{ categories: CategoryItem[]; services: ServiceItem[] }>(endpoint);
      setCategories(data.categories);
      setServices(data.services);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load services.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadServices();
  }, [loadServices]);

  const filtered = services.filter((s) => {
    if (selectedCat > 0 && s.category_id !== selectedCat) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        String(s.id) === q.trim()
      );
    }
    return true;
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Services Catalog</h1>
          <p className="text-xs text-slate-400">Live rates per 1,000 units automatically updated from connected providers.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID or service..."
              className="rounded-xl border border-slate-700 bg-slate-900 pl-9 pr-3 py-2 text-xs focus:border-cyan-400 focus:outline-none"
            />
          </div>
          <select
            value={selectedCat}
            onChange={(e) => setSelectedCat(Number(e.target.value))}
            className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs"
          >
            <option value={0}>All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadServices()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
          {error}
        </div>
      )}

      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 overflow-x-auto">
        <table className="w-full text-left text-xs sm:text-sm">
          <thead className="border-b border-slate-800 text-slate-400 text-xs">
            <tr>
              <th className="p-3.5">ID</th>
              <th className="p-3.5">Service</th>
              <th className="p-3.5 text-right">Rate / 1K</th>
              <th className="p-3.5 text-right">Min - Max</th>
              <th className="p-3.5">Features</th>
              <th className="p-3.5 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {filtered.map((s) => (
              <tr key={s.id} className="hover:bg-slate-800/30">
                <td className="p-3.5 font-mono tabular-nums text-xs text-slate-400">#{s.id}</td>
                <td className="p-3.5">
                  <div className="font-semibold">{s.name}</div>
                  <div className="text-xs text-slate-400">{s.category_name}</div>
                  {s.description && <p className="text-xs text-slate-500 mt-1">{s.description}</p>}
                </td>
                <td className="p-3.5 text-right font-mono tabular-nums font-semibold text-cyan-300">
                  {formatMoney(s.rate_per_1000, 2)}
                </td>
                <td className="p-3.5 text-right font-mono tabular-nums text-xs text-slate-300">
                  {s.min_qty.toLocaleString()} – {s.max_qty.toLocaleString()}
                </td>
                <td className="p-3.5">
                  <div className="flex flex-wrap gap-1">
                    <span className="rounded-md bg-indigo-500/15 text-indigo-300 px-2 py-0.5 text-[11px]">
                      {s.speed_badge}
                    </span>
                    {s.refill_enabled === 1 && (
                      <span className="rounded-md bg-emerald-500/15 text-emerald-300 px-2 py-0.5 text-[11px]">
                        Refill
                      </span>
                    )}
                    {s.dripfeed_enabled === 1 && (
                      <span className="rounded-md bg-amber-500/15 text-amber-300 px-2 py-0.5 text-[11px]">
                        Drip-feed
                      </span>
                    )}
                  </div>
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
            ))}
            {!loading && filtered.length === 0 && (
              <tr>
                <td colSpan={6} className="p-8 text-center text-slate-400">
                  No matching services found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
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
      <div className="max-w-3xl mx-auto rounded-2xl border border-rose-500/40 bg-rose-500/10 p-6 text-sm text-rose-300">
        {error}
      </div>
    );
  }
  if (!page) return <div className="py-12 text-center text-slate-400">Loading...</div>;

  return (
    <div className="max-w-3xl mx-auto rounded-2xl border border-slate-800 bg-slate-900/70 p-6 sm:p-8 space-y-4">
      <h1 className="text-2xl font-bold">{page.title}</h1>
      <div
        className="prose prose-invert max-w-none text-sm text-slate-300 space-y-3 [&_h3]:text-base [&_h3]:font-semibold [&_h3]:text-white [&_h3]:pt-3 [&_code]:bg-slate-800 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded"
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
      <h1 className="text-2xl font-bold">Blog & Platform Updates</h1>
      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
          {error}
        </div>
      )}
      <div className="grid sm:grid-cols-2 gap-4">
        {posts.map((p) => (
          <Link
            key={p.id}
            to={`/blog/${p.slug}`}
            className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 hover:border-cyan-500/50 transition space-y-2"
          >
            <div className="text-xs text-slate-500">{p.created_at.slice(0, 10)}</div>
            <h2 className="text-lg font-bold">{p.title}</h2>
            <p className="text-xs text-slate-400">{p.excerpt}</p>
          </Link>
        ))}
        {!error && posts.length === 0 && (
          <div className="text-xs text-slate-400">No published articles yet.</div>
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
      <div className="max-w-3xl mx-auto rounded-2xl border border-rose-500/40 bg-rose-500/10 p-6 space-y-3 text-sm text-rose-300">
        <div>{error}</div>
        <Link to="/blog" className="inline-block text-xs text-cyan-400 hover:underline">
          &larr; Back to Blog
        </Link>
      </div>
    );
  }
  if (!post) return <div className="py-12 text-center text-slate-400">Loading...</div>;

  return (
    <div className="max-w-3xl mx-auto rounded-2xl border border-slate-800 bg-slate-900/70 p-6 sm:p-8 space-y-4">
      <Link to="/blog" className="text-xs text-cyan-400 hover:underline">
        &larr; Back to Blog
      </Link>
      <h1 className="text-2xl font-bold">{post.title}</h1>
      <div className="text-xs text-slate-500">{post.created_at.slice(0, 10)}</div>
      <div
        className="text-sm text-slate-300 space-y-3"
        dangerouslySetInnerHTML={{ __html: sanitizeHtml(post.content) }}
      />
    </div>
  );
}

export function ApiDocsPage() {
  const { user, site } = useApp();
  const [copied, setCopied] = useState(false);
  const endpoint = `${window.location.origin}/api/v2`;

  function copyKey() {
    if (!user?.api_key) return;
    void navigator.clipboard.writeText(user.api_key);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex items-center gap-3">
        <div className="h-10 w-10 rounded-xl brand-btn flex items-center justify-center">
          <Code2 className="h-5 w-5 text-white" />
        </div>
        <div>
          <h1 className="text-2xl font-bold">{site?.site_name || 'StarproSMM'} API v2</h1>
          <p className="text-xs text-slate-400">Standard JSON SMM Reseller API</p>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3 text-xs sm:text-sm">
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <div className="text-slate-400 text-xs">API URL</div>
            <div className="font-mono text-cyan-300 mt-1">{endpoint}</div>
          </div>
          <div>
            <div className="text-slate-400 text-xs">HTTP Method / Format</div>
            <div className="font-mono mt-1">POST only • application/json or form-urlencoded</div>
          </div>
        </div>
        {user && (
          <div className="pt-2 border-t border-slate-800 flex items-center justify-between gap-2">
            <div className="truncate">
              <span className="text-slate-400 text-xs">Your API Key: </span>
              <code className="font-mono text-emerald-300">{user.api_key}</code>
            </div>
            <button
              type="button"
              onClick={copyKey}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1 text-xs hover:bg-slate-800"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        )}
      </div>

      <div className="grid sm:grid-cols-2 gap-4 text-xs">
        {[
          {
            title: 'Service List',
            body: `{\n  "key": "YOUR_API_KEY",\n  "action": "services"\n}`,
          },
          {
            title: 'Place Order',
            body: `{\n  "key": "YOUR_API_KEY",\n  "action": "add",\n  "service": 1,\n  "link": "https://instagram.com/handle",\n  "quantity": 1000\n}`,
          },
          {
            title: 'Order Status',
            body: `{\n  "key": "YOUR_API_KEY",\n  "action": "status",\n  "order": 101\n}`,
          },
          {
            title: 'Account Balance',
            body: `{\n  "key": "YOUR_API_KEY",\n  "action": "balance"\n}`,
          },
        ].map((ex) => (
          <div key={ex.title} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-2">
            <div className="font-semibold text-sm">{ex.title}</div>
            <pre className="rounded-xl bg-slate-950 p-3 text-cyan-300 overflow-x-auto">{ex.body}</pre>
          </div>
        ))}
      </div>
    </div>
  );
}
