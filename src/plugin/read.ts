import type { RNPlugin, PluginRem, Card, RichTextInterface } from '@remnote/plugin-sdk';
import type { Flashcard, Markers, ReadSpec, Row } from '../model.js';

export async function one(plugin: RNPlugin, id: string) {
  const rem = await plugin.rem.findOne(id);
  if (!rem || rem._id !== id) throw new Error('Rem unavailable. Check its ID and knowledge base.');
  return rem;
}

export async function children(rem: PluginRem): Promise<PluginRem[]> {
  const rows = await rem.getChildrenRem();
  if (new Set(rows.map(r => r._id)).size !== rows.length || rows.some(r => r.parent !== rem._id)) {
    throw new Error('Inconsistent child list. Wait for sync and try reading again.');
  }
  return rows;
}

async function cardData(card: Card, full:boolean): Promise<Flashcard> {
  return {
    id: card._id, remId: card.remId, type: card.type, createdAt: card.createdAt,
    next: card.nextRepetitionTime, last: card.lastRepetitionTime, wrong: card.timesWrongInRow,
    historyHash: full ? await hash([card.repetitionHistory]) : undefined,
    history: card.repetitionHistory?.map(({date, score, responseTime, scheduled, isCram}) =>
      ({date, score, responseTime, scheduled, isCram}))
  };
}

async function hash(data: unknown) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(data)));
  return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('');
}

async function mapLimited<T, R>(items: T[], width: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  let index = 0;
  const out: R[] = [];
  await Promise.all(Array.from({length: Math.min(width, items.length)}, async () => {
    while (index < items.length) {
      const i = index++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

export async function read(plugin: RNPlugin, spec: ReadSpec): Promise<{rows: Row[]}> {
  const root = await one(plugin, spec.id);
  const items = [root];
  if (spec.scope === 'tree') items.push(...await root.getDescendants());
  if (spec.scope === 'children') items.push(...await children(root));
  const byId = new Map(items.map(r => [r._id, r]));
  if (byId.size !== items.length) throw new Error('Duplicate Rem in the SDK response.');
  const groups = new Map<string, Set<string>>();
  for (const rem of items.slice(1)) {
    if (!rem.parent || !byId.has(rem.parent)) throw new Error('Missing ancestor in the SDK response.');
    if (!groups.has(rem.parent)) groups.set(rem.parent, new Set());
    groups.get(rem.parent)!.add(rem._id);
  }

  const partial = new Set<string>();
  const render = async (id:string, value?: RichTextInterface) => {
    if (!value?.length) return '';
    // Text, styling and LaTeX can be read locally. In particular older styling
    // attributes may fail validation if passed back through toMarkdown.
    const simple = value.map(v => {
      if (typeof v === 'string') return v;
      if (v?.i === 'm' && typeof v.text === 'string') return v.text;
      if (v?.i === 'i') return '[Image]';
      if (v?.i === 'a') return '[Audio]';
      if (v?.i === 'x' && typeof v.text === 'string') {
        const delimiter = v.block ? '$$' : '$';
        return delimiter + v.text + delimiter;
      }
      return null;
    });
    if (!simple.includes(null)) return simple.join('');
    try { return await plugin.richText.toMarkdown(value); }
    catch {
      partial.add(id);
      return simple.map(s => s ?? '[unsupported rich text]').join('');
    }
  };
  const tags = new Map<string, Promise<Markers['tags'][number]>>();
  async function markers(rem: PluginRem): Promise<Markers> {
    const [item, extra, list, disabled, autoSort, multipleChoice, typeAnswer, tagRems] =
      await Promise.all([rem.isCardItem(), rem.hasPowerup('x'), rem.isListItem(),
        rem.hasPowerup('u'), rem.hasPowerup('a'), rem.hasPowerup('mc'),
        rem.hasPowerup('ty'), rem.getTagRems()]);
    return {item, extra, list, disabled, autoSort, multipleChoice, typeAnswer,
      tags: await Promise.all(tagRems.map(tag => {
        if (!tags.has(tag._id)) tags.set(tag._id, (async () => ({
          id: tag._id, name: await render(tag._id,tag.text), powerup: await tag.isPowerup()
        }))());
        return tags.get(tag._id)!;
      }))
    };
  }
  const rows = await mapLimited(items, 10, async (rem): Promise<Row> => {
    const check = spec.scope === 'tree' || (spec.scope === 'children' && rem === root);
    const [text, back, marks, cards, childIds, document, direction, type] = await Promise.all([
      render(rem._id,rem.text), rem.backText ? render(rem._id,rem.backText) : undefined,
      spec.marks ? markers(rem) : undefined,
      spec.cards ? rem.getCards().then(cards => Promise.all(cards.map(c => cardData(c,spec.full)))) : undefined,
      children(rem).then(rs => rs.map(r => r._id)),
      spec.full ? rem.isDocument() : undefined,
      spec.full ? rem.getPracticeDirection() : undefined,
      rem.type ?? rem.getType()
    ]);
    const signature = spec.full ? await hash([type,rem.text,rem.backText]) : undefined;
    if (check) {
      const set = groups.get(rem._id) ?? new Set();
      if (set.size !== childIds.length || childIds.some(id => !set.has(id))) {
        throw new Error('Incomplete or changing hierarchy. Wait for sync and read again.');
      }
    }
    return {id: rem._id, parent: rem.parent, type, text, back, marks, cards,
      partialText:partial.has(rem._id) || marks?.tags.some(t => partial.has(t.id)) || undefined,
      children: childIds, document, direction, signature};
  });
  return {rows};
}
