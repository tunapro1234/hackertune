export function fmtDur(s?: number | null): string {
  if (s == null || !isFinite(s)) return '';
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const x = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(x)}` : `${m}:${p(x)}`;
}

export function fmtViews(n?: number | null): string {
  if (n == null) return '';
  const f = (x: number) => (x < 10 ? x.toFixed(1).replace(/\.0$/, '') : String(Math.round(x)));
  if (n >= 1e9) return `${f(n / 1e9)}B views`;
  if (n >= 1e6) return `${f(n / 1e6)}M views`;
  if (n >= 1e3) return `${f(n / 1e3)}K views`;
  return `${n} view${n === 1 ? '' : 's'}`;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function ago(ts?: number | null): string {
  if (!ts) return '';
  const s = Date.now() / 1000 - ts;
  if (s < 60) return 'just now';
  if (s < 3600) return `${plural(Math.floor(s / 60), 'minute')} ago`;
  if (s < 86400) return `${plural(Math.floor(s / 3600), 'hour')} ago`;
  if (s < 30 * 86400) return `${plural(Math.floor(s / 86400), 'day')} ago`;
  if (s < 365 * 86400) return `${plural(Math.floor(s / (30 * 86400)), 'month')} ago`;
  return `${plural(Math.floor(s / (365 * 86400)), 'year')} ago`;
}

/** upload_date is YYYYMMDD */
export function dateAgo(d?: string | null): string {
  if (!d || d.length < 8) return '';
  return ago(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)) / 1000);
}

export function fmtBytes(n?: number | null): string {
  if (!n || n < 0) return '0 MB';
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(n / 1024 ** 2))} MB`;
}

export function joinDot(...parts: (string | null | undefined | false)[]): string {
  return parts.filter(Boolean).join(' · ');
}
