import { dirname, joinPath, naturalCompare } from './util.js';

const SYMBOL_TAGS = {
  function: 'fn',
  method: 'fn',
  subroutine: 'sub',
  procedure: 'proc',
  class: 'class',
  struct: 'struct',
  object: 'obj',
  interface: 'iface',
  enum: 'enum',
  trait: 'trait',
  module: 'mod',
  decl: 'decl',
  label: 'label',
  table: 'tbl',
  view: 'view',
  index: 'idx',
  trigger: 'trg',
  selector: 'css',
  title: 'title',
  heading: 'h',
  line: '',
};

const MAX_ARCS = 80;
const GIT_STATE_CLASS = {
  ahead: 'git-ahead',
  behind: 'git-behind',
  diverged: 'git-diverged',
};

export function symbolTag(kind) {
  const key = String(kind || '');
  const tag = SYMBOL_TAGS[key];
  return tag === undefined ? key.slice(0, 4) : tag;
}

export function displaySymbols(summary, max = 5) {
  if (!summary || !Array.isArray(summary.symbols)) return [];
  return summary.symbols
    .slice(0, max)
    .map((symbol) => ({ tag: symbolTag(symbol.kind), name: String(symbol.name || '') }));
}

export function codeMeta(summary) {
  if (!summary) return '';
  const parts = [];
  if (summary.language) parts.push(summary.language);
  if (summary.lines) parts.push(`${summary.lines}${summary.truncated ? '+' : ''} lines`);
  const count = Array.isArray(summary.includes) ? summary.includes.length : 0;
  if (count) parts.push(`${count} ${count === 1 ? 'include' : 'includes'}`);
  return parts.join(' · ');
}

export function codeTitle(summary) {
  if (!summary) return 'Source contents unavailable';
  const names = displaySymbols(summary, 8).map((symbol) => symbol.name).filter(Boolean);
  const head = codeMeta(summary);
  return names.length ? `${head} · ${names.join(', ')}` : head || 'Source file';
}

export function gitStateClass(entry) {
  const state = entry && entry.git && entry.git.state;
  return GIT_STATE_CLASS[state] || '';
}

export function gitStatsText(git) {
  if (!git || (!git.added && !git.removed)) return '';
  return `+${git.added} −${git.removed}`;
}

export function gitTitle(entry, base) {
  const git = entry && entry.git;
  const parts = [];
  if (entry && entry.untracked) {
    parts.push(entry.isDir ? 'contains untracked files' : 'untracked');
  }
  if (git) {
    const ref = base || 'main';
    if (git.state === 'ahead') parts.push(`ahead of ${ref}`);
    else if (git.state === 'behind') parts.push(`behind ${ref}`);
    else if (git.state === 'diverged') parts.push(`diverged from ${ref}`);
    if (git.added || git.removed) {
      const commits = Number(git.commits) || 0;
      parts.push(`recent ${commits} commit${commits === 1 ? '' : 's'}: +${git.added} −${git.removed}`);
    }
  }
  return parts.join(' · ');
}

export function resolveInclude(raw, entries) {
  if (!raw || !Array.isArray(entries)) return null;
  let include = String(raw).replace(/\\/g, '/').trim();
  if (!include || include.startsWith('/') || /^[A-Za-z]:\//.test(include) || include.startsWith('..')) {
    return null;
  }
  include = include.replace(/^\.\//, '');
  const parts = include.split('/').filter((part) => part && part !== '.');
  if (!parts.length) return null;
  const lowered = parts.map((part) => part.toLowerCase());
  const first = entries.find((entry) => String(entry.name || '').toLowerCase() === lowered[0]);
  if (first) {
    if (lowered.length === 1) return first;
    return first.isDir ? first : null;
  }
  const base = lowered[lowered.length - 1];
  return (
    entries.find((entry) => !entry.isDir && String(entry.name || '').toLowerCase() === base) || null
  );
}

export function includeLabel(raw) {
  const value = String(raw || '').replace(/\\/g, '/').trim();
  return value.replace(/^\.\//, '') || value;
}

export function includeTargetPath(sourcePath, raw) {
  const include = String(raw || '').replace(/\\/g, '/').trim();
  if (!include || include.startsWith('/') || /^[A-Za-z]:\//.test(include) || include.split('/').includes('..')) {
    return null;
  }
  const clean = include.replace(/^\.\//, '');
  const source = String(sourcePath || '');
  if (!clean || !source) return null;
  const sep = source.includes('\\') ? '\\' : '/';
  return joinPath(dirname(source), clean.split('/').join(sep));
}

export function relatedIncludes(sourcePath, summary, entries) {
  const includes = [];
  if (!summary || !Array.isArray(entries)) return includes;
  const seen = new Set();
  for (const raw of summary.includes || []) {
    const target = resolveInclude(raw, entries);
    if (!target) continue;
    const path = includeTargetPath(sourcePath, raw) || target.path;
    const key = path.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    includes.push({
      path,
      label: includeLabel(raw),
      isDir: path.toLowerCase() === target.path.toLowerCase() ? Boolean(target.isDir) : false,
    });
  }
  return includes;
}

export function relatedSources(entryPath, entries, summaries) {
  const sources = [];
  const self = String(entryPath || '').toLowerCase();
  if (!self || !Array.isArray(entries) || !summaries) return sources;
  for (const other of entries) {
    if (other.isDir || String(other.path).toLowerCase() === self) continue;
    const summary = typeof summaries.get === 'function' ? summaries.get(other.path) : summaries[other.path];
    if (!summary) continue;
    const hit = (summary.includes || []).some((raw) => {
      const computed = includeTargetPath(other.path, raw);
      if (computed && computed.toLowerCase() === self) return true;
      const resolved = resolveInclude(raw, entries);
      return Boolean(resolved && resolved.path.toLowerCase() === self);
    });
    if (hit) sources.push(other);
  }
  sources.sort((a, b) => naturalCompare(a.name, b.name));
  return sources;
}

export function includePairs(entries, summaries) {
  if (!Array.isArray(entries) || !summaries) return [];
  const pairs = [];
  const seen = new Set();
  for (const source of entries) {
    const summary = summaries.get(source.path);
    if (!summary || !Array.isArray(summary.includes)) continue;
    for (const raw of summary.includes) {
      const target = resolveInclude(raw, entries);
      if (!target || target.path === source.path) continue;
      const key = `${source.path}\u0000${target.path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push({
        from: source.path,
        to: target.path,
        include: String(raw),
        sourceName: source.name,
        targetName: target.name,
        targetIsDir: Boolean(target.isDir),
      });
      if (pairs.length >= MAX_ARCS) return pairs;
    }
  }
  return pairs;
}

function edgePoint(rect, toward) {
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const dx = toward.x - cx;
  const dy = toward.y - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const pad = 2;
  const tx = dx ? (rect.width / 2 + pad) / Math.abs(dx) : Infinity;
  const ty = dy ? (rect.height / 2 + pad) / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty);
  return { x: cx + dx * t, y: cy + dy * t };
}

export function arcOpacity(percent) {
  const value = Number(percent);
  const clamped = Number.isFinite(value) ? Math.min(50, Math.max(1, Math.round(value))) : 10;
  return clamped / 100;
}

export function arcGeometry(from, to, variant = 0) {
  const fromCenter = { x: from.left + from.width / 2, y: from.top + from.height / 2 };
  const toCenter = { x: to.left + to.width / 2, y: to.top + to.height / 2 };
  const start = edgePoint(from, toCenter);
  const end = edgePoint(to, fromCenter);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dist = Math.hypot(dx, dy) || 1;
  const bow = Math.min(64, 18 + dist * 0.1) * (variant % 2 ? 1 : -1);
  const control = {
    x: (start.x + end.x) / 2 - (dy / dist) * bow,
    y: (start.y + end.y) / 2 + (dx / dist) * bow,
  };
  const round = (value) => Math.round(value * 10) / 10;
  return {
    d: `M${round(start.x)} ${round(start.y)} Q${round(control.x)} ${round(control.y)} ${round(end.x)} ${round(end.y)}`,
    start,
    end,
    control,
  };
}
