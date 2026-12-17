const STATUS_STYLES: Record<string, string> = {
  completed: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  connected: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  active: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  approved: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  credited: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  answered: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
  processing: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
  in_progress: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30',
  pending: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  untested: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  partial: 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30',
  canceled: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  refunded: 'bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/30',
  rejected: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  failed: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  error: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  suspended: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  inactive: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
  disconnected: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
  closed: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const cls =
    STATUS_STYLES[status.toLowerCase()] ||
    'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30';
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium capitalize ${cls}`}
    >
      {label || status.replace(/_/g, ' ')}
    </span>
  );
}
