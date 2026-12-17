import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Action, Entry } from './input.js';
import { validateAction, receiptInput } from './input.js';
import { home, saveLocal } from './local.js';
import type { Channel, Row } from './model.js';
import { Tree, audit, offset, required, same } from './domain.js';
import { arrange, change, group, reverse, type Group, type Step } from './order.js';
import { inspect } from './query.js';

type Phase = 'preview' | 'writing' | 'applied' | 'restoring' | 'restored';
type Stamp = {id:string; content:string; marks:string; learning:string};
type Journal = {
  plan:string; kb:string; created:string; phase:Phase;
  before:Group[]; after:Group[]; steps:Step[]; stamps:Stamp[];
  confirmed:number;
  insert?:{entry?:Entry; index:number; id?:string; added?:Stamp[]; parkingPlan?:string};
};

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
function byId(a:{id:string},b:{id:string}) { return a.id.localeCompare(b.id); }

// Parent/order may change only for objects named in the plan. Everything else,
// including the complete subtrees and all review histories, is an invariant.
function stamps(tree: Tree, parents: string[], steps: Step[], mutable = parents) {
  const moved = new Set(steps.map(s => s.id));
  const result = new Map<string,Stamp>();
  for (const root of parents) for (const row of tree.walk(root)) {
    const {id, signature, marks, document, direction} = row;
    result.set(id, {
      id,
      content:digest([signature,document,direction,moved.has(id) ? null : row.parent,
        mutable.includes(id) ? null : row.children]),
      marks:digest({...marks, tags:[...marks!.tags].sort(byId)}),
      learning:digest([...row.cards!].sort(byId))
    });
  }
  return [...result.values()].sort(byId);
}

function differences(before: Stamp[], current: Stamp[]) {
  const now = new Map(current.map(s => [s.id,s]));
  const errors: {id:string; issue:string}[] = [];
  for (const stamp of before) {
    const other = now.get(stamp.id);
    if (!other) errors.push({id:stamp.id, issue:'missing'});
    else for (const field of ['content','marks','learning'] as const) {
      if (other[field] !== stamp[field]) errors.push({id:stamp.id, issue:field});
    }
    now.delete(stamp.id);
  }
  for (const id of now.keys()) errors.push({id,issue:'unexpected'});
  return errors;
}

async function capture(channel: Channel, parents: string[]) {
  const rows = new Map<string,Row>();
  for (const root of parents) {
    if (rows.has(root)) continue;
    const tree = await inspect(channel,root);
    for (const [id,row] of tree.byId) {
      if (rows.has(id) && !same(rows.get(id),row)) throw new Error('Overlapping snapshots disagree.');
      rows.set(id,row);
    }
  }
  return new Tree([...rows.values()]);
}
function positions(tree: Tree, parents:string[]): Group[] {
  return parents.map(parent => ({parent, ids:[...tree.one(parent).children]}));
}
const directory = join(home,'journal');
function persist(j: Journal) {
  mkdirSync(directory,{recursive:true, mode:0o700});
  saveLocal(join(directory,j.plan + '.json'),j);
}
function load(channel:Channel, plan:string): Journal {
  receiptInput.parse({plan});
  let j: Journal;
  try { j = JSON.parse(readFileSync(join(directory,plan + '.json'),'utf8')); }
  catch { throw new Error('Receipt is missing or unreadable. Check the plan UUID.'); }
  if (j.plan !== plan || j.kb !== channel.kb) throw new Error('Receipt is for a different knowledge base.');
  return j;
}

function movable(row:Row) {
  if (row.type === 6 || row.marks!.autoSort) throw new Error('Portal or auto-sorted parent. Choose a regular outline.');
}

export async function preview(channel: Channel, input: Action) {
  const {action, root, parent, ids, position, groups, entry} = validateAction(input);
  let tree: Tree;
  let before: Group[], after: Group[];
  const steps: Step[] = [];
  const skipped: {id:string; reasons:unknown}[] = [];
  let insert: Journal['insert'];
  let checked = 0, ordered = 0, notApplicable = 0;
  if (action === 'sort') {
    tree = await inspect(channel,root!);
    const targets = new Map<string,string[]>();
    const selected = ids && new Set(ids);
    for (const row of tree.walk(root!)) {
      if (!row.cards!.length || (selected && !selected.has(row.id))) continue;
      selected?.delete(row.id);
      checked++;
      const review = audit(tree,row,groups);
      switch (review.state) {
        case 'change': targets.set(row.id,review.details); break;
        case 'skipped': skipped.push({id:row.id, reasons:review.reasons}); break;
        case 'ordered': ordered++; break;
        default: notApplicable++;
      }
    }
    if (selected?.size) throw new Error('Selection includes unknown questions or IDs outside the root.');
    before = positions(tree,[...targets.keys()]);
    after = structuredClone(before);
    for (const [id,details] of targets) {
      steps.push(...arrange(after,id,id,details,tree.one(id).children.length-details.length));
    }
  } else {
    const target = parent!;
    const source = action === 'move'
      ? required((await inspect(channel,ids![0],'self')).one(ids![0]).parent, 'Top-level Rems need a source parent.')
      : target;
    const parents = [...new Set([source,target])];
    tree = await capture(channel,parents);
    for (const id of parents) movable(tree.one(id));
    before = positions(tree,parents);
    after = structuredClone(before);
    if (action === 'move') {
      for (const id of ids!) {
        if (tree.one(id).parent !== source) throw new Error('Choose siblings from the same parent.');
        if (tree.walk(id).some(r => r.id === target)) throw new Error('Cannot move a parent inside its own subtree.');
      }
      const at = offset(group(before,target).filter(id => !ids!.includes(id)), position!);
      steps.push(...arrange(after,source,target,ids!,at));
    } else {
      const row = tree.one(target);
      if (['answer','detail'].includes(entry!.kind) && !row.cards?.length) throw new Error('Choose a question for an answer or detail.');
      insert = {entry, index:offset(row.children,position!)};
    }
  }
  const parents = before.map(b => b.parent);
  const j: Journal = {
    plan:randomUUID(), kb:channel.kb, phase:'preview', created:new Date().toISOString(),
    before, after, steps, confirmed:0, stamps:stamps(tree,parents,steps), insert
  };
  const writes = steps.length + Number(!!insert);
  const executable = writes > 0 && !input.dryRun;
  if (executable) persist(j);
  return {plan:executable ? j.plan : null, action, writes, checked, ordered, notApplicable,
    changedParents: writes ? parents.length : 0, skipped,
    before:input.compact ? undefined : before, after:insert || input.compact ? undefined : after,
    insert: insert ? {parent,index:insert.index,entry} : undefined,
    moves:steps.map(s => ({id:s.id, parent:s.to, index:s.index}))};
}

function matchPosition(j: Journal, actual: Group[]): number | null {
  const groups = structuredClone(j.before);
  if (same(groups,actual)) return 0;
  if (j.insert) return j.insert.id && same(actual,j.after) ? 1 : null;
  for (let i=0; i<j.steps.length; i++) {
    change(groups,j.steps[i]);
    if (same(groups,actual)) return i+1;
  }
  return null;
}

async function check(channel: Channel, j: Journal) {
  const parents = j.before.map(g => g.parent);
  const tree = await capture(channel,parents);
  const actual = positions(tree,parents);
  const completed = matchPosition(j,actual);
  const expected = [...j.stamps];
  if (j.insert?.added && completed !== 0) expected.push(...j.insert.added);
  const problems = differences(expected,stamps(tree,parents,j.steps));
  if (j.insert?.entry && j.insert.id && completed !== 0) {
    problems.push({id:j.insert.id, issue:'insertion not validated'});
  }
  const total = j.insert ? 1 : j.steps.length;
  const state = completed === null ? 'diverged' : completed === 0 ? 'original' :
    completed === total ? 'applied' : 'partial';
  return {plan:j.plan, phase:j.phase, state, completed, total, problems, actual, created:j.insert?.id,
    intact:problems.length === 0, tracked:expected.length};
}

export async function verify(channel:Channel, plan:string, verbose=false) {
  const {actual,...result} = await check(channel,load(channel,plan));
  return verbose ? {...result,actual} : result;
}

function checkInserted(tree: Tree, id:string, entry:Entry) {
  const row = tree.one(id);
  const expectedCards = entry.kind === 'both' ? 2 : ['card','multiline'].includes(entry.kind) ? 1 : 0;
  if (row.cards!.length !== expectedCards) throw new Error('Unexpected number of generated cards.');
  if (expectedCards && (!row.cards!.some(c => c.type === 'forward') ||
      (expectedCards === 2 && !row.cards!.some(c => c.type === 'backward')))) {
    throw new Error('Unexpected card directions.');
  }
  if (entry.kind === 'answer' && (!row.marks!.item || row.marks!.extra) ||
      entry.kind === 'detail' && (!row.marks!.extra || row.marks!.item)) {
    throw new Error('Inserted line lacks the requested marking.');
  }
  if (entry.tags?.some(tag => !row.marks!.tags.some(t => t.id === tag))) throw new Error('Missing tag.');
  if (entry.answers) {
    if (entry.answers.length !== row.children.length) throw new Error('Unexpected answer count.');
    for (const [i,answer] of entry.answers.entries()) {
      checkInserted(tree,row.children[i],{kind:answer.detail ? 'detail' : 'answer', text:answer.text});
    }
  }
}

async function doInsert(channel:Channel, j:Journal) {
  const item = j.insert!;
  const entry = item.entry!;
  const response = await channel.call({kind:'insert', entry, expected:structuredClone(j.before[0]),
    index:item.index, operation:j.plan});
  if (!('created' in response) || !response.created || j.stamps.some(s => s.id === response.created)) {
    throw new Error('Missing or reused insertion ID.');
  }
  item.id = response.created;
  j.after[0].ids.splice(item.index,0,response.created);
  j.confirmed = 1;
  persist(j);
  let newTree = await inspect(channel,item.id);
  // Card generation can finish after the SDK acknowledges the new Rem.
  // Re-read that same ID only. Never replay a creation or a mutation.
  const wanted = entry.kind === 'both' ? 2 : ['card','multiline'].includes(entry.kind) ? 1 : 0;
  for (const delay of [100,250,500,1000,2000]) {
    if (newTree.one(item.id).cards!.length >= wanted) break;
    await new Promise(resolve => setTimeout(resolve,delay));
    newTree = await inspect(channel,item.id);
  }
  item.added = stamps(newTree,[item.id],[],[]);
  persist(j);
  checkInserted(newTree,item.id,entry);
  delete item.entry;
  persist(j);
}

async function perform(channel:Channel, j:Journal, groups:Group[], steps:Step[], direction:1|-1) {
  for (const step of steps) {
    const expected = groups.filter(g => g.parent === step.from || g.parent === step.to);
    const response = await channel.call({kind:'move', step, expected:structuredClone(expected)});
    if (!('moved' in response) || response.moved !== step.id) throw new Error('Unexpected move response.');
    change(groups,step);
    j.confirmed += direction;
    persist(j);
  }
}

function stopped(plan:string, error:unknown) {
  const reason = error instanceof Error ? error.message : 'Unknown result.';
  return new Error('Stopped. Verify plan ' + plan + ' before any further changes. ' + reason);
}

export async function apply(channel: Channel, plan: string) {
  const j = load(channel,plan);
  if (j.phase === 'applied') {
    const result = await verify(channel,plan);
    if (result.state !== 'applied' || !result.intact) throw new Error('An applied plan has since changed.');
    return {...result, alreadyApplied:true};
  }
  if (j.phase !== 'preview') throw new Error('Consumed plan. Verify or restore it. Do not retry the change.');
  const current = await check(channel,j);
  if (current.state !== 'original' || !current.intact) throw new Error('Stale preview. Nothing written. Preview again.');
  j.phase = 'writing';
  persist(j);
  try {
    if (j.insert) await doInsert(channel,j);
    else await perform(channel,j,current.actual,j.steps,1);
    const result = await verify(channel,plan);
    if (result.state !== 'applied' || !result.intact) throw new Error('Post-write comparison failed.');
    j.phase = 'applied';
    persist(j);
    return {...result, phase:j.phase};
  } catch (e) { throw stopped(plan,e); }
}

export async function undo(channel:Channel, plan:string, park?:string) {
  const j = load(channel,plan);
  if (j.phase === 'preview') throw new Error('Nothing has been applied.');
  const current = await check(channel,j);
  if (!current.intact || current.completed === null) throw new Error('Unexpected changes. No automatic restore. Inspect the receipt.');
  if (current.completed === 0) {
    j.phase = 'restored';
    persist(j);
    return {...await verify(channel,plan), alreadyRestored:true};
  }
  if (j.phase === 'restored') throw new Error('Order changed after a completed restore.');
  const gap = current.completed - j.confirmed;
  if (gap !== 0 && !(j.phase === 'writing' && gap === 1) && !(j.phase === 'restoring' && gap === -1)) {
    throw new Error('Manual change since the last confirmed step. No automatic restore.');
  }
  if (j.insert) {
    if (!park || park === j.before[0].parent || j.stamps.some(s => s.id === park)) {
      throw new Error('Use a holding document outside the original parent as park. Nothing will be deleted.');
    }
    if (!(await inspect(channel,park,'self')).one(park).document) throw new Error('Choose a document as park.');
  }
  j.phase = 'restoring';
  persist(j);
  try {
    if (j.insert) {
      const p = await preview(channel,{action:'move',ids:[j.insert.id!],parent:park,position:'last'});
      j.insert.parkingPlan = required(p.plan);
      persist(j);
      await apply(channel,j.insert.parkingPlan);
    } else {
      j.confirmed = current.completed;
      await perform(channel,j,current.actual,j.steps.slice(0,current.completed).reverse().map(reverse),-1);
    }
    const result = await verify(channel,plan);
    if (result.state !== 'original' || !result.intact) throw new Error('Restore comparison failed.');
    j.phase = 'restored';
    persist(j);
    return {...result, phase:j.phase, parkingPlan:j.insert?.parkingPlan};
  } catch (e) { throw stopped(plan,e); }
}
