import React, { useEffect, useState } from 'react';
import { Copy, Check, KeyRound } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { apiFetch } from '@/lib/api';
import { StatusBadge } from '@/components/StatusBadge';

export function AddFundsPage() {
  const { formatMoney } = useApp();
  const [methods, setMethods] = useState<Array<Record<string, unknown>>>([]);
  const [banks, setBanks] = useState<Array<Record<string, unknown>>>([]);
  const [methodId, setMethodId] = useState<number>(0);
  const [amount, setAmount] = useState('25');
  const [ref, setRef] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void apiFetch<{ methods: typeof methods; banks: typeof banks }>('/api/panel/funds/methods')
      .then((res) => {
        setMethods(res.methods);
        setBanks(res.banks);
        if (res.methods[0]) setMethodId(Number(res.methods[0].id));
      })
      .catch((err) => {
        setMsg({
          ok: false,
          text: err instanceof Error ? err.message : 'Unable to load payment methods.',
        });
      });
  }, []);

  const selected = methods.find((m) => Number(m.id) === methodId);

  async function submitDeposit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      const res = await apiFetch<{ paymentId: number; totalCredited: number }>(
        '/api/panel/funds/deposit',
        {
          method: 'POST',
          body: JSON.stringify({
            method_id: methodId,
            amount: Number(amount),
            transaction_ref: ref,
            proof_note: note,
          }),
        }
      );
      setMsg({
        ok: true,
        text: `Deposit request #${res.paymentId} submitted (${formatMoney(res.totalCredited)} upon approval).`,
      });
      setRef('');
      setNote('');
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Submission failed.' });
    }
  }

  return (
    <div className="grid lg:grid-cols-12 gap-6">
      <div className="lg:col-span-7 rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-4">
        <h1 className="text-2xl font-bold">Add Funds</h1>
        {msg && (
          <div
            className={`rounded-xl border p-3 text-xs ${
              msg.ok
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
            }`}
          >
            {msg.text}
          </div>
        )}
        <form onSubmit={submitDeposit} className="space-y-4">
          <div>
            <label className="block text-xs text-slate-300 mb-1.5">Payment Method</label>
            <select
              value={methodId}
              onChange={(e) => setMethodId(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm"
            >
              {methods.map((m) => (
                <option key={String(m.id)} value={Number(m.id)}>
                  {String(m.name)} (Min ${Number(m.min_amount)}
                  {Number(m.bonus_pct) > 0 ? ` • +${Number(m.bonus_pct)}% Bonus` : ''})
                </option>
              ))}
            </select>
          </div>
          {selected && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 text-xs text-slate-300">
              {String(selected.instructions)}
            </div>
          )}
          <div>
            <label className="block text-xs text-slate-300 mb-1.5">Amount (USD)</label>
            <input
              type="number"
              step="0.01"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1.5">Transaction Reference / ID</label>
            <input
              type="text"
              required
              value={ref}
              onChange={(e) => setRef(e.target.value)}
              placeholder="TXN-123456"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1.5">Notes (optional)</label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Sender name or timestamp"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm"
            />
          </div>
          <button type="submit" className="w-full rounded-xl brand-btn py-2.5 text-sm font-semibold text-white">
            Submit Deposit Request
          </button>
        </form>
      </div>

      <div className="lg:col-span-5 space-y-4">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
          <h2 className="font-bold text-base">Bank Accounts</h2>
          {banks.map((b) => (
            <div key={String(b.id)} className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 text-xs space-y-1">
              <div className="font-semibold text-cyan-300">{String(b.bank_name)}</div>
              <div>Holder: {String(b.account_holder)}</div>
              <div>Account: {String(b.account_number)}</div>
              {Boolean(b.iban) && <div>IBAN: {String(b.iban)}</div>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function TransactionsPage() {
  const { formatMoney } = useApp();
  const [payments, setPayments] = useState<Array<Record<string, unknown>>>([]);
  const [transfers, setTransfers] = useState<Array<Record<string, unknown>>>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    void apiFetch<{ payments: typeof payments; transfers: typeof transfers }>(
      '/api/panel/funds/transactions'
    )
      .then((res) => {
        setPayments(res.payments);
        setTransfers(res.transfers);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Unable to load transactions.');
      });
  }, []);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Transactions & Wallet History</h1>
      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
          {error}
        </div>
      )}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="p-3">ID</th>
              <th className="p-3">Method</th>
              <th className="p-3">Amount</th>
              <th className="p-3">Bonus</th>
              <th className="p-3">Credited</th>
              <th className="p-3">Reference</th>
              <th className="p-3">Status</th>
              <th className="p-3">Date</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {payments.map((p) => (
              <tr key={String(p.id)}>
                <td className="p-3 font-mono">#{String(p.id)}</td>
                <td className="p-3">{String(p.method_name)}</td>
                <td className="p-3">{formatMoney(Number(p.amount))}</td>
                <td className="p-3 text-emerald-300">+{formatMoney(Number(p.bonus_amount))}</td>
                <td className="p-3 font-semibold">{formatMoney(Number(p.total_credited))}</td>
                <td className="p-3 font-mono">{String(p.transaction_ref)}</td>
                <td className="p-3"><StatusBadge status={String(p.status)} /></td>
                <td className="p-3 text-slate-400">{String(p.created_at).slice(0, 16)}</td>
              </tr>
            ))}
            {payments.length === 0 && (
              <tr><td colSpan={8} className="p-6 text-center text-slate-400">No deposits yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {transfers.length > 0 && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-2">
          <h2 className="font-semibold text-sm">P2P Transfers</h2>
          {transfers.map((t) => (
            <div key={String(t.id)} className="text-xs flex justify-between border-t border-slate-800 pt-2">
              <span>{String(t.sender_username)} &rarr; {String(t.receiver_username)}</span>
              <span className="font-semibold">{formatMoney(Number(t.amount))}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function TransferFundsPage() {
  const { refreshAll } = useApp();
  const [recipient, setRecipient] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function handleTransfer(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await apiFetch('/api/panel/transfer-funds', {
        method: 'POST',
        body: JSON.stringify({ recipient, amount: Number(amount), note }),
      });
      setMsg({ ok: true, text: `Transferred $${amount} to ${recipient}.` });
      setRecipient('');
      setAmount('');
      setNote('');
      await refreshAll();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Transfer failed.' });
    }
  }

  return (
    <div className="max-w-lg rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-4">
      <h1 className="text-2xl font-bold">Transfer Funds</h1>
      <p className="text-xs text-slate-400">Send wallet balance instantly to another StarproSMM user.</p>
      {msg && (
        <div className={`rounded-xl border p-3 text-xs ${msg.ok ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' : 'border-rose-500/40 bg-rose-500/10 text-rose-300'}`}>
          {msg.text}
        </div>
      )}
      <form onSubmit={handleTransfer} className="space-y-4">
        <div>
          <label className="block text-xs text-slate-300 mb-1">Recipient Username or Email</label>
          <input type="text" required value={recipient} onChange={(e) => setRecipient(e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm" />
        </div>
        <div>
          <label className="block text-xs text-slate-300 mb-1">Amount (USD)</label>
          <input type="number" step="0.01" min={1} required value={amount} onChange={(e) => setAmount(e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm" />
        </div>
        <div>
          <label className="block text-xs text-slate-300 mb-1">Note</label>
          <input type="text" value={note} onChange={(e) => setNote(e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm" />
        </div>
        <button type="submit" className="w-full rounded-xl brand-btn py-2.5 text-sm font-semibold text-white">Send Funds</button>
      </form>
    </div>
  );
}

export function TicketsPage() {
  const [tickets, setTickets] = useState<Array<Record<string, unknown>>>([]);
  const [subjects, setSubjects] = useState<Array<{ id: number; subject: string }>>([]);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [activeTicket, setActiveTicket] = useState<Record<string, unknown> | null>(null);
  const [messages, setMessages] = useState<Array<Record<string, unknown>>>([]);
  const [reply, setReply] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function loadTickets() {
    try {
      const res = await apiFetch<{ tickets: typeof tickets; subjects: typeof subjects }>(
        '/api/panel/tickets'
      );
      setTickets(res.tickets);
      setSubjects(res.subjects);
      if (!subject && res.subjects[0]) setSubject(res.subjects[0].subject);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to load tickets.' });
    }
  }

  useEffect(() => {
    void loadTickets();
  }, []);

  async function openTicket(id: number) {
    setMsg(null);
    try {
      const res = await apiFetch<{ ticket: Record<string, unknown>; messages: typeof messages }>(
        `/api/panel/tickets/${id}`
      );
      setActiveTicket(res.ticket);
      setMessages(res.messages);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to load ticket.' });
    }
  }

  async function createTicket(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      const res = await apiFetch<{ ticketId: number }>('/api/panel/tickets', {
        method: 'POST',
        body: JSON.stringify({ subject: subject || 'General Inquiry', message }),
      });
      setMessage('');
      setMsg({ ok: true, text: `Ticket #${res.ticketId} submitted.` });
      await loadTickets();
      await openTicket(res.ticketId);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to submit ticket.' });
    }
  }

  async function sendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTicket) return;
    setMsg(null);
    try {
      await apiFetch(`/api/panel/tickets/${activeTicket.id}/reply`, {
        method: 'POST',
        body: JSON.stringify({ message: reply }),
      });
      setReply('');
      await openTicket(Number(activeTicket.id));
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to send reply.' });
    }
  }

  return (
    <div className="grid lg:grid-cols-12 gap-6">
      <div className="lg:col-span-5 space-y-4">
        {msg && (
          <div
            className={`rounded-xl border p-3 text-xs ${
              msg.ok
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
            }`}
          >
            {msg.text}
          </div>
        )}
        <form onSubmit={createTicket} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
          <h1 className="text-xl font-bold">Open Support Ticket</h1>
          <select
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
          >
            {subjects.map((s) => (
              <option key={s.id} value={s.subject}>{s.subject}</option>
            ))}
            <option value="General Inquiry">General Inquiry</option>
          </select>
          <textarea
            rows={4}
            required
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Describe your order ID or question..."
            className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-sm"
          />
          <button type="submit" className="w-full rounded-xl brand-btn py-2.5 text-sm font-semibold text-white">
            Submit Ticket
          </button>
        </form>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-2">
          <h2 className="font-semibold text-sm">Your Tickets</h2>
          {tickets.map((t) => (
            <button
              key={String(t.id)}
              type="button"
              onClick={() => openTicket(Number(t.id))}
              className="w-full text-left rounded-xl border border-slate-800 bg-slate-950/70 p-3 hover:border-cyan-500/40 flex items-center justify-between gap-2"
            >
              <div className="truncate">
                <div className="text-xs font-semibold truncate">#{String(t.id)} {String(t.subject)}</div>
                <div className="text-[11px] text-slate-500">{String(t.updated_at).slice(0, 16)}</div>
              </div>
              <StatusBadge status={String(t.status)} />
            </button>
          ))}
        </div>
      </div>

      <div className="lg:col-span-7 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 flex flex-col min-h-[420px]">
        {activeTicket ? (
          <>
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div>
                <h2 className="font-bold">#{String(activeTicket.id)} {String(activeTicket.subject)}</h2>
              </div>
              <StatusBadge status={String(activeTicket.status)} />
            </div>
            <div className="flex-1 py-4 space-y-3 overflow-y-auto">
              {messages.map((m) => (
                <div
                  key={String(m.id)}
                  className={`rounded-xl p-3 text-xs ${
                    m.is_staff ? 'bg-indigo-500/15 border border-indigo-500/30' : 'bg-slate-950 border border-slate-800'
                  }`}
                >
                  <div className="font-semibold mb-1 text-cyan-300">
                    {m.is_staff ? String(m.staff_name || 'Support') : 'You'} • {String(m.created_at).slice(0, 16)}
                  </div>
                  <div className="whitespace-pre-wrap text-slate-200">{String(m.message)}</div>
                </div>
              ))}
            </div>
            {activeTicket.status !== 'closed' && (
              <form onSubmit={sendReply} className="pt-3 border-t border-slate-800 flex gap-2">
                <input
                  type="text"
                  required
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  placeholder="Write a reply..."
                  className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
                />
                <button type="submit" className="rounded-xl brand-btn px-4 py-2 text-xs font-semibold text-white">
                  Send
                </button>
              </form>
            )}
          </>
        ) : (
          <div className="m-auto text-xs text-slate-400">Select a ticket to view conversation.</div>
        )}
      </div>
    </div>
  );
}

export function AffiliatesPage() {
  const { formatMoney } = useApp();
  const [data, setData] = useState<{
    referral_code: string;
    commission_pct: number;
    clicks: number;
    signups: number;
    total_earned: number;
    commissions: Array<Record<string, unknown>>;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    void apiFetch<typeof data>('/api/panel/affiliates')
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load affiliates.'));
  }, []);

  if (error) {
    return (
      <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-300">
        {error}
      </div>
    );
  }
  if (!data) return <div className="py-8 text-center text-slate-400">Loading...</div>;
  const refUrl = `${window.location.origin}/signup?ref=${data.referral_code}`;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Affiliate Program</h1>
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="text-xs text-slate-400">Your Referral Link ({data.commission_pct}% commission on deposits)</div>
          <div className="font-mono text-sm text-cyan-300 mt-1 break-all">{refUrl}</div>
        </div>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(refUrl);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="inline-flex items-center gap-1.5 rounded-xl brand-btn px-4 py-2 text-xs font-semibold text-white shrink-0"
        >
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          {copied ? 'Copied' : 'Copy Link'}
        </button>
      </div>

      <div className="grid grid-cols-3 gap-4">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs text-slate-400">Link Clicks</div>
          <div className="text-2xl font-bold mt-1">{data.clicks}</div>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs text-slate-400">Referred Signups</div>
          <div className="text-2xl font-bold mt-1">{data.signups}</div>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs text-slate-400">Total Earned</div>
          <div className="text-2xl font-bold text-emerald-300 mt-1">{formatMoney(data.total_earned)}</div>
        </div>
      </div>
    </div>
  );
}

export function ChildPanelsPage() {
  const { formatMoney, currencies, refreshAll } = useApp();
  const [panels, setPanels] = useState<Array<Record<string, unknown>>>([]);
  const [price, setPrice] = useState(25);
  const [domain, setDomain] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [adminUser, setAdminUser] = useState('admin');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function load() {
    try {
      const res = await apiFetch<{ panels: typeof panels; monthly_price: number }>(
        '/api/panel/child-panels'
      );
      setPanels(res.panels);
      setPrice(res.monthly_price);
    } catch (err) {
      setMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to load child panels.',
      });
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function orderPanel(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await apiFetch('/api/panel/child-panels', {
        method: 'POST',
        body: JSON.stringify({ domain, currency_code: currency, admin_username: adminUser }),
      });
      setDomain('');
      setMsg({ ok: true, text: 'Child panel ordered! Activation is pending.' });
      await Promise.all([load(), refreshAll()]);
    } catch (err) {
      setMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to order child panel.',
      });
    }
  }

  return (
    <div className="grid lg:grid-cols-12 gap-6">
      <form onSubmit={orderPanel} className="lg:col-span-5 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
        <h1 className="text-xl font-bold">Order Child Panel ({formatMoney(price)}/mo)</h1>
        {msg && (
          <div
            className={`rounded-xl border p-3 text-xs ${
              msg.ok
                ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
            }`}
          >
            {msg.text}
          </div>
        )}
        <div>
          <label className="block text-xs text-slate-300 mb-1">Domain</label>
          <input type="text" required value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="panel.yourdomain.com" className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="block text-xs text-slate-300 mb-1">Currency</label>
          <select value={currency} onChange={(e) => setCurrency(e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm">
            {currencies.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs text-slate-300 mb-1">Admin Username</label>
          <input type="text" required value={adminUser} onChange={(e) => setAdminUser(e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm" />
        </div>
        <button type="submit" className="w-full rounded-xl brand-btn py-2.5 text-sm font-semibold text-white">Order Child Panel</button>
      </form>
      <div className="lg:col-span-7 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
        <h2 className="font-bold">Your Child Panels</h2>
        {panels.map((p) => (
          <div key={String(p.id)} className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 flex items-center justify-between text-xs">
            <div>
              <div className="font-semibold text-cyan-300">{String(p.domain)}</div>
              <div className="text-slate-400">Admin: {String(p.admin_username)} • {String(p.currency_code)}</div>
            </div>
            <StatusBadge status={String(p.status)} />
          </div>
        ))}
        {panels.length === 0 && <div className="text-xs text-slate-400">No child panels ordered yet.</div>}
      </div>
    </div>
  );
}

export function AccountPage() {
  const { user, currencies, setActiveCurrencyCode, refreshAll } = useApp();
  const [firstName, setFirstName] = useState(user?.first_name || '');
  const [lastName, setLastName] = useState(user?.last_name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [currencyCode, setCurrencyCode] = useState(user?.currency_code || 'USD');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!user) return;
    setFirstName(user.first_name || '');
    setLastName(user.last_name || '');
    setPhone(user.phone || '');
    setCurrencyCode(user.currency_code || 'USD');
  }, [user]);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await apiFetch('/api/panel/account', {
        method: 'PUT',
        body: JSON.stringify({
          first_name: firstName,
          last_name: lastName,
          phone,
          currency_code: currencyCode,
          ...(newPassword ? { current_password: currentPassword, new_password: newPassword } : {}),
        }),
      });
      setActiveCurrencyCode(currencyCode);
      setCurrentPassword('');
      setNewPassword('');
      await refreshAll();
      setMsg({
        ok: true,
        text: newPassword
          ? 'Account settings saved and other active sessions signed out.'
          : 'Account settings saved.',
      });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Save failed.' });
    }
  }

  async function rotateKey() {
    setMsg(null);
    try {
      await apiFetch('/api/panel/account/rotate-key', { method: 'POST' });
      await refreshAll();
      setMsg({ ok: true, text: 'API v2 key rotated.' });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to rotate key.' });
    }
  }

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold">Account Settings</h1>
      {msg && (
        <div
          className={`rounded-xl border p-3 text-xs ${
            msg.ok
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
          }`}
        >
          {msg.text}
        </div>
      )}

      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs text-slate-400">API v2 Key</div>
            <div className="font-mono text-xs text-emerald-300 mt-1 break-all">{user?.api_key}</div>
          </div>
          <button
            type="button"
            onClick={rotateKey}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 px-3 py-2 text-xs hover:bg-slate-800 shrink-0"
          >
            <KeyRound className="h-3.5 w-3.5" /> Rotate Key
          </button>
        </div>
      </div>

      <form onSubmit={saveProfile} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-300 mb-1">First Name</label>
            <input type="text" value={firstName} onChange={(e) => setFirstName(e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Last Name</label>
            <input type="text" value={lastName} onChange={(e) => setLastName(e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-300 mb-1">Phone</label>
            <input type="text" value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Preferred Currency</label>
            <select
              value={currencyCode}
              onChange={(e) => setCurrencyCode(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            >
              {currencies.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} ({c.symbol})
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="pt-2 border-t border-slate-800 space-y-2">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">Current Password</label>
              <input type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">New Password (min 8 chars)</label>
              <input type="password" minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm" />
            </div>
          </div>
          <p className="text-[11px] text-slate-500">
            Changing your password automatically signs out your other active sessions.
          </p>
        </div>
        <button type="submit" className="rounded-xl brand-btn px-5 py-2.5 text-sm font-semibold text-white">Save Changes</button>
      </form>
    </div>
  );
}
