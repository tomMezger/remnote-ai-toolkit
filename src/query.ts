import { randomUUID } from 'node:crypto';
import { Tree, audit, legacy, progress, required, study } from './domain.js';
import type { Query } from './input.js';
import type { Channel, ReadSpec, Row } from './model.js';

export async function inspect(channel: Channel, id: string, scope: ReadSpec['scope'] = 'tree',
                              flags = {cards:true, marks:true, full:true}): Promise<Tree> {
  const reply = await channel.call({kind:'read', spec:{id, scope, ...flags}});
  if (!('rows' in reply) || reply.rows[0]?.id !== id) throw new Error('Unexpected root in SDK response.');
  const tree = new Tree(reply.rows);
  if (scope === 'tree' && tree.walk(id).length !== reply.rows.length) throw new Error('Disconnected branch.');
  const cards = new Set<string>();
  for (const row of reply.rows) {
    if ((flags.cards && !Array.isArray(row.cards)) ||
        (flags.marks && (!row.marks || typeof row.marks.extra !== 'boolean' || typeof row.marks.item !== 'boolean')) ||
        (flags.full && !row.signature)) throw new Error('Incomplete data for ' + row.id);
    for (const card of row.cards ?? []) {
      if (!card.id || card.remId !== row.id || cards.has(card.id)) throw new Error('Uncertain card identity under ' + row.id);
      cards.add(card.id);
    }
  }
  return tree;
}

type Page = {kb:string; rows:Record<string,unknown>[]; scan:number; at:number; expires:number};

// Paging uses an immutable snapshot. Repeating a cursor returns the same slice.
export class Queries {
  private pages = new Map<string,Page>();
  constructor() {
    const clock = setInterval(() => this.expire(),60_000);
    clock.unref();
  }

  private expire() {
    for (const [id,page] of this.pages) if (page.expires <= Date.now()) this.pages.delete(id);
  }

  private page(snapshot: Page, limit: number) {
    const {at, rows, scan} = snapshot;
    let end = at, bytes = 0;
    while (end < rows.length && end < at + limit) {
      bytes += Buffer.byteLength(JSON.stringify(rows[end]));
      if (end > at && bytes > 28_000) break;
      end++;
    }
    const cursor = end < rows.length ? randomUUID() : null;
    if (cursor) this.pages.set(cursor, {...snapshot, at:end});
    return {scanned:scan, total:rows.length, offset:at, rows:rows.slice(at,end), cursor};
  }

  async run(channel: Channel, args: Query) {
    this.expire();
    const limit = args.limit ?? 50;
    if (args.cursor) {
      if (Object.keys(args).some(key => !['cursor','limit'].includes(key))) throw new Error('Only cursor and limit may be combined.');
      const snapshot = this.pages.get(args.cursor);
      if (!snapshot || snapshot.kb !== channel.kb) throw new Error('Expired or unknown cursor. Re-run the initial query.');
      return this.page(snapshot, limit);
    }
    const root = required(args.root, 'Supply root or a cursor.');
    const {scope = 'tree', view = 'questions'} = args;
    const fields = args.fields ?? (view === 'issues' ? ['id','text','order'] : ['id','text']);
    const check = view === 'issues' || fields.includes('order');
    const prompts = view === 'prompts' || fields.includes('basis');
    const flags = {
      marks:check || prompts || !!args.tag || !!args.mark || fields.some(f => f === 'tags' || f === 'marks'),
      cards:check || prompts || !!args.study || view !== 'rows' || fields.some(f => ['study','cards','history'].includes(f)),
      full:check || fields.some(f => ['document','direction','signature'].includes(f))
    };
    const tree = await inspect(channel, root, check || prompts ? 'tree' : scope, flags);
    const candidates = scope === 'self' ? [tree.one(root)] :
      scope === 'children' ? tree.children(root) : tree.walk(root);
    const output: Record<string,unknown>[] = [];
    for (const row of candidates) {
      const basis = row.cards?.length ? 'card' : prompts && tree.children(row.id).some(c => c.marks?.item)
        ? 'answer-lines-only' : null;
      if (view !== 'rows' && !row.cards?.length && !(view === 'prompts' && basis)) continue;
      if (args.contains && !row.text.toLowerCase().includes(args.contains.toLowerCase())) continue;
      if (args.tag && !row.marks?.tags.some(t => t.id === args.tag || t.name.toLowerCase() === args.tag!.toLowerCase())) continue;
      const mark = args.mark;
      if (mark && !(mark === 'legacy' ? legacy(row) : mark === 'answer' ? row.marks?.item : row.marks?.[mark])) continue;
      if (args.study && study(row.cards!) !== args.study) continue;
      const order = check ? audit(tree,row,args.groups) : undefined;
      if (view === 'issues' && !['change','skipped'].includes(order!.state)) continue;
      const values: Record<string,unknown> = {};
      if (row.partialText && fields.some(f => f === 'text' || f === 'back' || f === 'tags')) values.partialText = true;
      for (const field of fields) {
        switch (field) {
          case 'cards': case 'history':
            values[field] = row.cards!.map(c => progress(c,field === 'history')); break;
          case 'study': values.study = study(row.cards!); break;
          case 'basis': values.basis = basis; break;
          case 'path': values.path = tree.path(row); break;
          case 'marks': values.marks = {...row.marks, legacy:legacy(row)}; break;
          case 'tags': values.tags = row.marks!.tags; break;
          case 'order': values.order = order; break;
          default: values[field] = row[field as keyof Row] ?? null;
        }
      }
      output.push(values);
    }
    return this.page({kb:channel.kb, rows:output, scan:candidates.length, at:0, expires:Date.now()+900_000}, limit);
  }
}
