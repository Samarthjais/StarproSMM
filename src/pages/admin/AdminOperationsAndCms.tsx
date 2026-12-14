import React, { useEffect, useState } from 'react';
import { Check, X, Upload, Download, Database, Trash2 } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { StatusBadge } from '@/components/StatusBadge';
import { useApp } from '@/context/AppContext';

export function AdminPaymentsTab() {
  const [payments, setPayments] = useState<Array<Record<string, unknown>>>([]);
  const [methods, setMethods] = useState<Array<Record<string, unknown>>>([]);
  const [banks, setBanks] = useState<Array<Record<string, unknown>>>([]);
  const [bankForm, setBankForm] = useState({ bank_name: '', account_holder: '', account_number: '', iban: '' });

  async function load() {
    const [p, m, b] = await Promise.all([
      apiFetch<{ payments: typeof payments }>('/api/admin/payments'),
      apiFetch<{ methods: typeof methods }>('/api/admin/payment-methods'),
      apiFetch<{ banks: typeof banks }>('/api/admin/bank-accounts'),
    ]);
    setPayments(p.payments);
    setMethods(m.methods);
    setBanks(b.banks);
  }

  useEffect(() => {
    void load();
  }, []);

  async function actPayment(id: number, action: 'approve' | 'reject') {
    await apiFetch(`/api/admin/payments/${id}/${action}`, { method: 'POST' });
    await load();
  }

  async function toggleMethod(id: number, active: boolean) {
    await apiFetch(`/api/admin/payment-methods/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ is_active: !active }),
    });
    await load();
  }

  async function addBank(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch('/api/admin/bank-accounts', { method: 'POST', body: JSON.stringify(bankForm) });
    setBankForm({ bank_name: '', account_holder: '', account_number: '', iban: '' });
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr><th className="p-3">ID</th><th className="p-3">User</th><th className="p-3">Method</th><th className="p-3">Amount</th><th className="p-3">Credited</th><th className="p-3">Ref</th><th className="p-3">Status</th><th className="p-3">Action</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {payments.map((p) => (
              <tr key={String(p.id)}>
                <td className="p-3 font-mono">#{String(p.id)}</td>
                <td className="p-3">{String(p.username)}</td>
                <td className="p-3">{String(p.method_name)}</td>
                <td className="p-3">${Number(p.amount).toFixed(2)}</td>
                <td className="p-3 text-emerald-300 font-semibold">${Number(p.total_credited).toFixed(2)}</td>
                <td className="p-3 font-mono">{String(p.transaction_ref)}</td>
                <td className="p-3"><StatusBadge status={String(p.status)} /></td>
                <td className="p-3">
                  {p.status === 'pending' && (
                    <div className="flex gap-1.5">
                      <button type="button" onClick={() => void actPayment(Number(p.id), 'approve')} className="rounded-lg bg-emerald-500/20 text-emerald-300 px-2 py-1 inline-flex items-center gap-1"><Check className="h-3 w-3" /> Approve</button>
                      <button type="button" onClick={() => void actPayment(Number(p.id), 'reject')} className="rounded-lg bg-rose-500/20 text-rose-300 px-2 py-1 inline-flex items-center gap-1"><X className="h-3 w-3" /> Reject</button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-2 text-xs">
          <div className="font-semibold text-sm">Payment Gateways</div>
          {methods.map((m) => (
            <div key={String(m.id)} className="flex items-center justify-between border-t border-slate-800 pt-2">
              <div>
                <div className="font-semibold">{String(m.name)}</div>
                <div className="text-slate-400">Bonus: {String(m.bonus_pct)}% • Fee: {String(m.fee_pct)}%</div>
              </div>
              <button type="button" onClick={() => void toggleMethod(Number(m.id), Boolean(m.is_active))} className={`rounded-full px-3 py-1 ${m.is_active ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-700 text-slate-300'}`}>
                {m.is_active ? 'Enabled' : 'Disabled'}
              </button>
            </div>
          ))}
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3 text-xs">
          <div className="font-semibold text-sm">Bank Accounts</div>
          <form onSubmit={addBank} className="grid grid-cols-2 gap-2">
            <input required placeholder="Bank Name" value={bankForm.bank_name} onChange={(e) => setBankForm({ ...bankForm, bank_name: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
            <input required placeholder="Account Holder" value={bankForm.account_holder} onChange={(e) => setBankForm({ ...bankForm, account_holder: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
            <input required placeholder="Account Number" value={bankForm.account_number} onChange={(e) => setBankForm({ ...bankForm, account_number: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
            <input placeholder="IBAN / Routing" value={bankForm.iban} onChange={(e) => setBankForm({ ...bankForm, iban: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
            <button type="submit" className="col-span-2 rounded-xl brand-btn py-2 font-semibold text-white">Add Bank Account</button>
          </form>
          {banks.map((b) => (
            <div key={String(b.id)} className="flex justify-between items-center border-t border-slate-800 pt-2">
              <span>{String(b.bank_name)} — {String(b.account_number)}</span>
              <button type="button" onClick={async () => { await apiFetch(`/api/admin/bank-accounts/${b.id}`, { method: 'DELETE' }); await load(); }} className="text-rose-400"><Trash2 className="h-4 w-4" /></button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function AdminTicketsTab() {
  const [tickets, setTickets] = useState<Array<Record<string, unknown>>>([]);
  const [selected, setSelected] = useState<Record<string, unknown> | null>(null);
  const [messages, setMessages] = useState<Array<Record<string, unknown>>>([]);
  const [reply, setReply] = useState('');

  async function load() {
    const res = await apiFetch<{ tickets: typeof tickets }>('/api/admin/tickets');
    setTickets(res.tickets);
  }

  useEffect(() => {
    void load();
  }, []);

  async function open(id: number) {
    const res = await apiFetch<{ ticket: Record<string, unknown>; messages: typeof messages }>(`/api/admin/tickets/${id}`);
    setSelected(res.ticket);
    setMessages(res.messages);
  }

  async function sendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    await apiFetch(`/api/admin/tickets/${selected.id}/reply`, {
      method: 'POST',
      body: JSON.stringify({ message: reply }),
    });
    setReply('');
    await open(Number(selected.id));
    await load();
  }

  async function closeTicket() {
    if (!selected) return;
    await apiFetch(`/api/admin/tickets/${selected.id}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status: 'closed' }),
    });
    await open(Number(selected.id));
    await load();
  }

  return (
    <div className="grid lg:grid-cols-12 gap-4">
      <div className="lg:col-span-5 space-y-2">
        {tickets.map((t) => (
          <button key={String(t.id)} type="button" onClick={() => void open(Number(t.id))} className="w-full text-left rounded-xl border border-slate-800 bg-slate-900/70 p-3 flex justify-between items-center text-xs">
            <div className="truncate">
              <div className="font-semibold truncate">#{String(t.id)} {String(t.subject)}</div>
              <div className="text-slate-400">{String(t.username)}</div>
            </div>
            <StatusBadge status={String(t.status)} />
          </button>
        ))}
        {tickets.length === 0 && <div className="text-xs text-slate-400">No support tickets.</div>}
      </div>
      <div className="lg:col-span-7 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 flex flex-col min-h-[360px]">
        {selected ? (
          <>
            <div className="flex justify-between items-center pb-3 border-b border-slate-800">
              <div className="font-bold text-sm">#{String(selected.id)} {String(selected.subject)}</div>
              <button type="button" onClick={() => void closeTicket()} className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs">Close Ticket</button>
            </div>
            <div className="flex-1 py-3 space-y-2 overflow-y-auto text-xs">
              {messages.map((m) => (
                <div key={String(m.id)} className={`rounded-xl p-3 ${m.is_staff ? 'bg-indigo-500/15 border border-indigo-500/30' : 'bg-slate-950 border border-slate-800'}`}>
                  <div className="font-semibold text-cyan-300 mb-1">{m.is_staff ? String(m.staff_name) : String(selected.username)}</div>
                  <div>{String(m.message)}</div>
                </div>
              ))}
            </div>
            <form onSubmit={sendReply} className="pt-3 border-t border-slate-800 flex gap-2">
              <input required value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Staff reply..." className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs" />
              <button type="submit" className="rounded-xl brand-btn px-4 py-2 text-xs font-semibold text-white">Send</button>
            </form>
          </>
        ) : (
          <div className="m-auto text-xs text-slate-400">Select a ticket to reply.</div>
        )}
      </div>
    </div>
  );
}

export function AdminAppearanceTab() {
  const { refreshAll } = useApp();
  const [pages, setPages] = useState<Array<{ slug: string; title: string; content: string }>>([]);
  const [posts, setPosts] = useState<Array<Record<string, unknown>>>([]);
  const [news, setNews] = useState<Array<Record<string, unknown>>>([]);
  const [brand, setBrand] = useState<Record<string, string>>({});
  const [newsForm, setNewsForm] = useState({ badge: 'Update', title: '', content: '' });
  const [blogForm, setBlogForm] = useState({ title: '', excerpt: '', content: '' });
  const [msg, setMsg] = useState('');

  async function load() {
    const [cms, st] = await Promise.all([
      apiFetch<{ pages: typeof pages; posts: typeof posts; news: typeof news }>('/api/admin/cms'),
      apiFetch<{ settings: Record<string, string> }>('/api/admin/settings'),
    ]);
    setPages(cms.pages);
    setPosts(cms.posts);
    setNews(cms.news);
    setBrand(st.settings);
  }

  useEffect(() => {
    void load();
  }, []);

  async function saveBranding(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch('/api/admin/settings', { method: 'PUT', body: JSON.stringify(brand) });
    await refreshAll();
    setMsg('Branding & appearance saved.');
  }

  async function uploadAsset(target: 'logo_url' | 'favicon_url', file: File) {
    const fd = new FormData();
    fd.append('target', target);
    fd.append('file', file);
    const res = await apiFetch<{ url: string }>('/api/admin/settings/upload', {
      method: 'POST',
      body: fd,
    });
    setBrand((prev) => ({ ...prev, [target]: res.url }));
    await refreshAll();
    setMsg(`Uploaded ${target}.`);
  }

  return (
    <div className="space-y-6">
      {msg && <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3 text-xs text-cyan-300">{msg}</div>}

      <form onSubmit={saveBranding} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4 text-xs">
        <div className="font-bold text-sm">Brand Identity & Theme</div>
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-slate-400 mb-1">Website Name</label>
            <input value={brand.site_name || ''} onChange={(e) => setBrand({ ...brand, site_name: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">SEO Page Title</label>
            <input value={brand.site_title || ''} onChange={(e) => setBrand({ ...brand, site_title: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Tagline</label>
            <input value={brand.tagline || ''} onChange={(e) => setBrand({ ...brand, tagline: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Footer Text</label>
            <input value={brand.footer_text || ''} onChange={(e) => setBrand({ ...brand, footer_text: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Primary Color</label>
            <input type="color" value={brand.primary_color || '#6366f1'} onChange={(e) => setBrand({ ...brand, primary_color: e.target.value })} className="h-9 w-full rounded-xl border border-slate-700 bg-slate-950 p-1" />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Accent Color</label>
            <input type="color" value={brand.accent_color || '#06b6d4'} onChange={(e) => setBrand({ ...brand, accent_color: e.target.value })} className="h-9 w-full rounded-xl border border-slate-700 bg-slate-950 p-1" />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Upload Logo (PNG/WEBP/JPG)</label>
            <label className="inline-flex items-center gap-2 rounded-xl border border-slate-700 px-3 py-2 cursor-pointer hover:bg-slate-800">
              <Upload className="h-3.5 w-3.5" /> Choose Logo
              <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && void uploadAsset('logo_url', e.target.files[0])} />
            </label>
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Upload Favicon</label>
            <label className="inline-flex items-center gap-2 rounded-xl border border-slate-700 px-3 py-2 cursor-pointer hover:bg-slate-800">
              <Upload className="h-3.5 w-3.5" /> Choose Favicon
              <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && void uploadAsset('favicon_url', e.target.files[0])} />
            </label>
          </div>
        </div>
        <button type="submit" className="rounded-xl brand-btn px-5 py-2 font-semibold text-white">Save Branding</button>
      </form>

      {/* CMS Pages */}
      <div className="grid lg:grid-cols-2 gap-4">
        {pages.map((p) => (
          <div key={p.slug} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-2 text-xs">
            <div className="font-bold">Page: /{p.slug}</div>
            <input
              value={p.title}
              onChange={(e) => setPages((prev) => prev.map((x) => (x.slug === p.slug ? { ...x, title: e.target.value } : x)))}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
            />
            <textarea
              rows={5}
              value={p.content}
              onChange={(e) => setPages((prev) => prev.map((x) => (x.slug === p.slug ? { ...x, content: e.target.value } : x)))}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 font-mono"
            />
            <button
              type="button"
              onClick={async () => {
                await apiFetch(`/api/admin/pages/${p.slug}`, { method: 'PUT', body: JSON.stringify(p) });
                setMsg(`Saved /${p.slug}.`);
              }}
              className="rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-4 py-1.5 text-cyan-300"
            >
              Save /{p.slug}
            </button>
          </div>
        ))}
      </div>

      {/* Announcements & Blog */}
      <div className="grid lg:grid-cols-2 gap-4 text-xs">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
          <div className="font-bold text-sm">Publish Announcement</div>
          <input placeholder="Badge (e.g. Update)" value={newsForm.badge} onChange={(e) => setNewsForm({ ...newsForm, badge: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
          <input placeholder="Title" value={newsForm.title} onChange={(e) => setNewsForm({ ...newsForm, title: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
          <textarea rows={2} placeholder="Message" value={newsForm.content} onChange={(e) => setNewsForm({ ...newsForm, content: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-950 p-2" />
          <button type="button" onClick={async () => { await apiFetch('/api/admin/news', { method: 'POST', body: JSON.stringify(newsForm) }); setNewsForm({ badge: 'Update', title: '', content: '' }); await load(); }} className="rounded-xl brand-btn px-4 py-2 font-semibold text-white">Post Announcement</button>
          {news.map((n) => (
            <div key={String(n.id)} className="flex justify-between items-center border-t border-slate-800 pt-2">
              <span>{String(n.title)}</span>
              <button type="button" onClick={async () => { await apiFetch(`/api/admin/news/${n.id}`, { method: 'DELETE' }); await load(); }} className="text-rose-400"><Trash2 className="h-3.5 w-3.5" /></button>
            </div>
          ))}
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
          <div className="font-bold text-sm">Publish Blog Post</div>
          <input placeholder="Post Title" value={blogForm.title} onChange={(e) => setBlogForm({ ...blogForm, title: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
          <input placeholder="Short Excerpt" value={blogForm.excerpt} onChange={(e) => setBlogForm({ ...blogForm, excerpt: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
          <textarea rows={2} placeholder="HTML / Content" value={blogForm.content} onChange={(e) => setBlogForm({ ...blogForm, content: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-950 p-2" />
          <button type="button" onClick={async () => { await apiFetch('/api/admin/blog', { method: 'POST', body: JSON.stringify(blogForm) }); setBlogForm({ title: '', excerpt: '', content: '' }); await load(); }} className="rounded-xl brand-btn px-4 py-2 font-semibold text-white">Publish Post</button>
          {posts.map((p) => (
            <div key={String(p.id)} className="flex justify-between items-center border-t border-slate-800 pt-2">
              <span>{String(p.title)}</span>
              <button type="button" onClick={async () => { await apiFetch(`/api/admin/blog/${p.id}`, { method: 'DELETE' }); await load(); }} className="text-rose-400"><Trash2 className="h-3.5 w-3.5" /></button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function AdminSettingsTab() {
  const { refreshAll } = useApp();
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [modules, setModules] = useState<Array<{ key: string; name: string; description: string; enabled: number }>>([]);
  const [msg, setMsg] = useState('');

  async function load() {
    const res = await apiFetch<{ settings: Record<string, string>; modules: typeof modules }>('/api/admin/settings');
    setSettings(res.settings);
    setModules(res.modules);
  }

  useEffect(() => {
    void load();
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch('/api/admin/settings', { method: 'PUT', body: JSON.stringify(settings) });
    await refreshAll();
    setMsg('Settings updated.');
  }

  async function toggleModule(key: string, enabled: boolean) {
    await apiFetch(`/api/admin/modules/${key}`, {
      method: 'PUT',
      body: JSON.stringify({ enabled: !enabled }),
    });
    await Promise.all([load(), refreshAll()]);
  }

  return (
    <div className="space-y-6">
      {msg && <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3 text-xs text-cyan-300">{msg}</div>}
      <form onSubmit={save} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4 text-xs">
        <div className="font-bold text-sm">General, Contact, Social & SMTP Settings</div>
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-slate-400 mb-1">Contact Email</label>
            <input value={settings.contact_email || ''} onChange={(e) => setSettings({ ...settings, contact_email: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Support Phone</label>
            <input value={settings.support_phone || ''} onChange={(e) => setSettings({ ...settings, support_phone: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Telegram URL</label>
            <input value={settings.telegram_url || ''} onChange={(e) => setSettings({ ...settings, telegram_url: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">WhatsApp URL</label>
            <input value={settings.whatsapp_url || ''} onChange={(e) => setSettings({ ...settings, whatsapp_url: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Referral Commission (%)</label>
            <input type="number" value={settings.referral_commission_pct || '5'} onChange={(e) => setSettings({ ...settings, referral_commission_pct: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Child Panel Price ($/mo)</label>
            <input type="number" value={settings.child_panel_price || '25'} onChange={(e) => setSettings({ ...settings, child_panel_price: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">SMTP Host</label>
            <input value={settings.smtp_host || ''} onChange={(e) => setSettings({ ...settings, smtp_host: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">SMTP User</label>
            <input value={settings.smtp_user || ''} onChange={(e) => setSettings({ ...settings, smtp_user: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
          </div>
        </div>
        <div className="flex flex-wrap gap-4 pt-1">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={settings.registration_enabled !== '0'} onChange={(e) => setSettings({ ...settings, registration_enabled: e.target.checked ? '1' : '0' })} />
            <span>Allow New Registrations</span>
          </label>
          <label className="flex items-center gap-2 text-amber-300">
            <input type="checkbox" checked={settings.maintenance_mode === '1'} onChange={(e) => setSettings({ ...settings, maintenance_mode: e.target.checked ? '1' : '0' })} />
            <span>Maintenance Mode</span>
          </label>
        </div>
        <button type="submit" className="rounded-xl brand-btn px-5 py-2 font-semibold text-white">Save Settings</button>
      </form>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3 text-xs">
        <div className="font-bold text-sm">Platform Modules</div>
        <div className="grid sm:grid-cols-2 gap-3">
          {modules.map((m) => (
            <div key={m.key} className="rounded-xl border border-slate-800 bg-slate-950 p-3 flex items-center justify-between gap-3">
              <div>
                <div className="font-semibold">{m.name}</div>
                <div className="text-slate-400">{m.description}</div>
              </div>
              <button type="button" onClick={() => void toggleModule(m.key, m.enabled === 1)} className={`rounded-full px-3 py-1 shrink-0 ${m.enabled === 1 ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-700 text-slate-300'}`}>
                {m.enabled === 1 ? 'ON' : 'OFF'}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function AdminLogsTab() {
  const [activity, setActivity] = useState<Array<Record<string, unknown>>>([]);
  const [guard, setGuard] = useState<Array<Record<string, unknown>>>([]);
  const [backups, setBackups] = useState<Array<{ filename: string; size: number; created_at: string }>>([]);

  async function load() {
    const [logs, bks] = await Promise.all([
      apiFetch<{ activity: typeof activity; guard: typeof guard }>('/api/admin/logs'),
      apiFetch<{ backups: typeof backups }>('/api/admin/backups'),
    ]);
    setActivity(logs.activity);
    setGuard(logs.guard);
    setBackups(bks.backups);
  }

  useEffect(() => {
    void load();
  }, []);

  async function createBackup() {
    await apiFetch('/api/admin/backups', { method: 'POST' });
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3 text-xs">
        <div className="flex items-center justify-between">
          <div className="font-bold text-sm flex items-center gap-2"><Database className="h-4 w-4 text-cyan-400" /> Database Backups</div>
          <button type="button" onClick={() => void createBackup()} className="rounded-xl brand-btn px-3.5 py-2 font-semibold text-white">Create SQLite Snapshot</button>
        </div>
        {backups.map((b) => (
          <div key={b.filename} className="flex items-center justify-between border-t border-slate-800 pt-2">
            <span>{b.filename} ({(b.size / 1024).toFixed(1)} KB)</span>
            <a href={`/api/admin/backups/${b.filename}`} className="inline-flex items-center gap-1 text-cyan-400 hover:underline">
              <Download className="h-3.5 w-3.5" /> Download
            </a>
          </div>
        ))}
        {backups.length === 0 && <div className="text-slate-400">No backups created yet.</div>}
      </div>

      <div className="grid lg:grid-cols-2 gap-4 text-xs">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-2 max-h-96 overflow-y-auto">
          <div className="font-bold text-sm">Security Guard Logs</div>
          {guard.map((g) => (
            <div key={String(g.id)} className="border-t border-slate-800 pt-2">
              <div className="flex justify-between">
                <span className="font-semibold text-amber-300">{String(g.event_type)}</span>
                <span className="text-slate-500">{String(g.created_at).slice(0, 16)}</span>
              </div>
              <div className="text-slate-400">{String(g.details)} ({String(g.ip_address)})</div>
            </div>
          ))}
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-2 max-h-96 overflow-y-auto">
          <div className="font-bold text-sm">Activity Logs</div>
          {activity.map((a) => (
            <div key={String(a.id)} className="border-t border-slate-800 pt-2">
              <div className="flex justify-between">
                <span className="font-semibold text-cyan-300">{String(a.action)}</span>
                <span className="text-slate-500">{String(a.created_at).slice(0, 16)}</span>
              </div>
              <div className="text-slate-400">{String(a.username || 'system')}: {String(a.details)}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
