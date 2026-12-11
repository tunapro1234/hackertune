export type Cue = { start: number; end: number; text: string };

function ts(s: string): number {
  const p = s.trim().split(':').map(Number);
  if (p.some((x) => isNaN(x))) return NaN;
  return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p.length === 2 ? p[0] * 60 + p[1] : p[0];
}

const ENT: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };

export function parseVtt(src: string): Cue[] {
  const out: Cue[] = [];
  for (const block of src.replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->');
    const start = ts(a);
    const end = ts(b.trim().split(/\s+/)[0]);
    const text = lines
      .slice(i + 1)
      .join('\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&[a-z#0-9]+;/gi, (e) => ENT[e] ?? e)
      .trim();
    if (!isNaN(start) && !isNaN(end) && text) out.push({ start, end, text });
  }
  return out.sort((x, y) => x.start - y.start);
}

/** Text of the cue(s) showing at t (auto captions overlap; the latest one wins). */
export function cueAt(cues: Cue[], t: number): string {
  let lo = 0;
  let hi = cues.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= t) {
      idx = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  for (let k = idx; k >= 0 && k > idx - 4; k--) {
    if (cues[k].end > t) return cues[k].text;
  }
  return '';
}
