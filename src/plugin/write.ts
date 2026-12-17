import type { RNPlugin, PluginRem } from '@remnote/plugin-sdk';
import { same } from '../domain.js';
import { change, type Group } from '../order.js';
import type { InsertPacket, MovePacket } from '../model.js';
import { one, children } from './read.js';

async function list(plugin: RNPlugin, parent: string) {
  return (await children(await one(plugin,parent))).map(r => r._id);
}
async function matches(plugin: RNPlugin, groups: Group[]) {
  for (const {parent,ids} of groups) if (!same(ids, await list(plugin,parent))) return false;
  return true;
}
async function settle(plugin: RNPlugin, groups: Group[]) {
  for (const ms of [0,60,150,300,600,1200]) {
    if (ms) await new Promise(resolve => setTimeout(resolve,ms));
    if (await matches(plugin,groups)) return;
  }
  throw new Error('SDK returned a different order. Check the receipt before doing anything else.');
}

// setParent addresses a gap in the current siblings, before removal. Our plans
// address the final index. A downward move within one parent skips its own slot.
const gap = (old:number, index:number) => index + Number(old >= 0 && old < index);

export async function move(plugin: RNPlugin, {step, expected}: MovePacket, guard: () => void) {
  const rem = await one(plugin, step.id);
  if (rem.parent !== step.from || !await matches(plugin,expected)) throw new Error('Stale move. Read the current order.');
  change(expected, step);
  guard();
  await rem.setParent(step.to, gap(step.from === step.to ? step.old : -1, step.index));
  await settle(plugin,expected);
  return {moved:step.id};
}

async function rich(plugin: RNPlugin, text: string) {
  const builder = plugin.richText.text('');
  let start = 0;
  for (const match of text.matchAll(/\$([^$]+)\$/g)) {
    if (match.index! > start) builder.text(text.slice(start,match.index));
    builder.latex(match[1]);
    start = match.index! + match[0].length;
  }
  if (start < text.length) builder.text(text.slice(start));
  return builder.value();
}

// Only brand-new Rems returned by the SDK are populated. Markers in plain text
// are literal. A failed operation leaves an identifiable draft, never a deletion.
async function draft(plugin: RNPlugin, parent: string, operation: string, existing: string[]) {
  const label = 'Toolkit draft ' + operation;
  const rem = await plugin.rem.createSingleRemWithMarkdown(label,parent);
  if (!rem || existing.includes(rem._id) || rem.parent !== parent ||
      await plugin.richText.toString(rem.text ?? []) !== label) {
    throw new Error('Could not confirm a new draft. Check the target document.');
  }
  return rem;
}

async function writeText(plugin: RNPlugin, rem: PluginRem, text: string, guard: () => void, back = false) {
  const expected = await rich(plugin,text);
  guard();
  if (back) await rem.setBackText(expected);
  else await rem.setText(expected);
  const stored = await one(plugin,rem._id);
  if (!await plugin.richText.equals(expected, (back ? stored.backText : stored.text) ?? [])) {
    throw new Error('The saved rich text differs. Check the inserted Rem.');
  }
}

async function fillLine(plugin: RNPlugin, rem: PluginRem, text: string, detail: boolean, guard: () => void) {
  await writeText(plugin,rem,text,guard);
  guard();
  if (detail) await rem.addPowerup('x');
  else await rem.setIsCardItem(true);
}

export async function insert(plugin: RNPlugin, {entry, expected, index, operation}: InsertPacket, guard: () => void) {
  if (index < 0 || index > expected.ids.length) throw new Error('Invalid insertion index.');
  for (const tag of entry.tags ?? []) {
    const t = await one(plugin, tag);
    if (await t.isPowerup()) throw new Error('Use regular tags only.');
  }
  if (!await matches(plugin,[expected])) throw new Error('Stale insertion. Refresh the preview.');
  guard();
  const rem = await draft(plugin,expected.parent,operation,expected.ids);
  const added = await list(plugin, expected.parent);
  if (!added.includes(rem._id) || !same(added.filter(id => id !== rem._id), expected.ids)) {
    throw new Error('Concurrent edit during insertion. Inspect the draft.');
  }
  guard();
  if (added[index] !== rem._id) await rem.setParent(expected.parent, gap(added.indexOf(rem._id),index));
  expected.ids.splice(index,0,rem._id);
  await settle(plugin,[expected]);
  if (entry.kind === 'answer' || entry.kind === 'detail') {
    await fillLine(plugin,rem,entry.text,entry.kind === 'detail',guard);
  } else {
    await writeText(plugin,rem,entry.text,guard);
    if (entry.back) await writeText(plugin,rem,entry.back,guard,true);
    if (entry.answers) {
      const ids: string[] = [];
      for (const answer of entry.answers) {
        guard();
        const child = await draft(plugin, rem._id, operation, ids);
        guard();
        const order = await list(plugin,rem._id);
        if (!order.includes(child._id) || !same(order.filter(id => id !== child._id),ids)) {
          throw new Error('Concurrent edit during answer insertion.');
        }
        guard();
        if (order[ids.length] !== child._id) await child.setParent(rem._id,order.length);
        ids.push(child._id);
        await settle(plugin,[{parent:rem._id,ids}]);
        await fillLine(plugin,child,answer.text,!!answer.detail,guard);
      }
    }
    guard();
    if (entry.kind !== 'line') await rem.setPracticeDirection(entry.kind === 'both' ? 'both' : 'forward');
  }
  for (const tag of entry.tags ?? []) { guard(); await rem.addTag(tag); }
  return {created:rem._id};
}
