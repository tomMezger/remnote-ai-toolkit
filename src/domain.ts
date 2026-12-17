import type { Flashcard, Row } from './model.js';
import type { Position } from './input.js';

export function required<T>(value: T | undefined | null, message = 'Incomplete SDK response.'): T {
  if (value === undefined || value === null) throw new Error(message);
  return value;
}

export function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export class Tree {
  readonly byId = new Map<string, Row>();
  constructor(rows: Row[]) {
    for (const row of rows) {
      if (this.byId.has(row.id)) throw new Error('Duplicate Rem ID in snapshot.');
      this.byId.set(row.id, row);
    }
  }
  one = (id: string) => required(this.byId.get(id), 'Missing Rem in snapshot: ' + id);
  children = (id: string) => this.one(id).children.map(this.one);
  walk(root: string) {
    const stack = [root];
    const seen = new Set<string>();
    const rows: Row[] = [];
    while (stack.length) {
      const row = this.one(stack.pop()!);
      if (seen.has(row.id)) throw new Error('Duplicate or cyclic child list.');
      seen.add(row.id);
      rows.push(row);
      for (let i = row.children.length - 1; i >= 0; i--) {
        const child = this.one(row.children[i]);
        if (child.parent !== row.id) throw new Error('A Rem changed parent while reading.');
        stack.push(child.id);
      }
    }
    return rows;
  }
  path(row: Row) {
    const path: string[] = [];
    const visited = new Set<string>();
    while (row.parent && this.byId.has(row.parent)) {
      if (visited.has(row.parent)) throw new Error('Cycle in Rem hierarchy.');
      visited.add(row.parent);
      row = this.one(row.parent);
      path.unshift(row.text);
    }
    return path;
  }
}

function time(n: number | undefined): string | null {
  if (!n || !Number.isFinite(n)) return null;
  const date = new Date(n < 1e11 ? n * 1000 : n);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function progress(card: Flashcard, history = false) {
  const events = card.history;
  const rated = (score: number) => [0, 0.5, 1, 1.5].includes(score);
  const known = (score: number) => rated(score) || [0.01,2,3,4,5].includes(score);
  const reviews = events?.filter(x => rated(x.score));
  const last = reviews?.reduce((max, x) => Math.max(max, x.date || 0), 0);
  const reset = events?.reduce((max, x) => x.score === 3 ? Math.max(max, x.date) : max, 0);
  const unknown = events === undefined || events.some(e => !known(e.score));
  // Untouched cards can omit the history property entirely. Keep this
  // scheduling inference visible and do not invent zero events for them.
  const inferredNew = !events && !!card.createdAt && card.createdAt === card.next && !card.last && !card.wrong;
  const reviewed = reviews?.length ? true : inferredNew ? false : unknown || card.last ? null : false;
  return {
    id:card.id, remId:card.remId, type:card.type, created:time(card.createdAt),
    reviewed, repetitions:reviews?.length ?? null, lastReviewed:time(last),
    lastShown:time(card.last), due:time(card.next), lastReset:time(reset),
    events:events?.length ?? null, incomplete:unknown,
    ...(inferredNew ? {inferredFromInitialSchedule:true} : {}),
    ...(history ? {history:events?.map(e => ({...e, at:time(e.date), rated:rated(e.score)})) ?? null} : {})
  };
}

export function study(cards: Flashcard[]) {
  const rated = cards.map(c => progress(c).reviewed);
  if (!rated.length || rated.includes(null)) return 'unknown';
  return rated.every(Boolean) ? 'reviewed' : rated.some(Boolean) ? 'mixed' : 'new';
}

export function legacy(row: Row) {
  return !!row.marks?.tags.some(t => t.name.trim().toLowerCase() === 'extra card detail');
}
const clean = (s: string) => s.normalize('NFKC').replace(/[\uFE0E\uFE0F]/g,'').trim().toLowerCase();
export const defaults = [
  ['🧮'], ['⏱','⏲'], ['⏱ Spezialtrick', '⏱ Notfallweg', 'Spezialtrick', 'Notfallweg',
    '⏱ Special case', '⏱ Fallback', 'Special case:', 'Fallback:']
];

export function classify(row: Row, groups = defaults) {
  const m = required(row.marks);
  const text = clean(row.text);
  const matches = groups.flatMap((prefixes, rank) =>
    prefixes.map(clean).filter(p => p && text.startsWith(p)).map(p => ({rank:rank+1, length:p.length}))
  ).sort((a,b) => b.length - a.length);
  const reason = (() => {
    if (row.partialText) return 'incomplete rich text';
    if (legacy(row)) return 'same-name tag or legacy power-up';
    if (row.type === 6 || row.document || row.cards?.length) return 'nested question, document or portal';
    if (m.list || m.multipleChoice) return 'ordered or choice-based answer';
    if (m.item && m.extra) return 'conflicting answer and detail flags';
    if (!m.extra && !m.item) return 'unclassified child';
    if (!m.extra && matches.length) return 'hint prefix without verified detail';
    if (matches[1] && matches[0].length === matches[1].length && matches[0].rank !== matches[1].rank) {
      return 'ambiguous prefix groups';
    }
    if (!text && !row.children.length) return 'empty child';
  })();
  return {id:row.id, rank:m.extra ? matches[0]?.rank ?? groups.length+1 : 0, reason};
}

export function audit(tree: Tree, row: Row, groups?: string[][]) {
  const children = tree.children(row.id);
  if (!children.length || !children.some(c => c.marks?.extra || c.marks?.item || legacy(c))) {
    return {state:'not-applicable' as const};
  }
  const lines = children.map(c => classify(c,groups));
  const reasons = lines.filter(l => l.reason).map(l => ({id:l.id, reason:l.reason!}));
  if (row.partialText) reasons.push({id:row.id, reason:'incomplete question text'});
  if (row.marks?.autoSort || row.marks?.list || row.marks?.multipleChoice || row.type === 6) {
    reasons.push({id:row.id, reason:'ordered, automatic, choice-based or portal parent'});
  }
  if (!lines.some(l => l.rank === 0)) reasons.push({id:row.id, reason:'no identified answer'});
  if (reasons.length) return {state:'skipped' as const, reasons};
  const sorted = [...lines].sort((a,b) => a.rank-b.rank);
  const target = sorted.map(l => l.id);
  const state = same(row.children, target) ? 'ordered' as const : 'change' as const;
  return {state, target, ranks:lines.map(l => l.rank), details:sorted.filter(l => l.rank > 0).map(l => l.id)};
}

export function offset(ids: string[], position: Position) {
  if (position === 'first') return 0;
  if (position === 'last') return ids.length;
  if ('index' in position) {
    if (position.index > ids.length) throw new Error('Position outside the destination.');
    return position.index;
  }
  const i = ids.indexOf('before' in position ? position.before : position.after);
  if (i < 0) throw new Error('Anchor must be a non-moving child of the destination.');
  return 'before' in position ? i : i+1;
}
