import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, marks } from './fixture.mjs';
import { arrange, change, reverse } from '../build/modules/order.js';
import { actionInput } from '../build/modules/input.js';
const {preview, apply, verify, undo} = await import('../build/modules/plans.js');

const sort = {action:'sort', root:'doc'};

test('compact non-executable previews report the same moves and skips without a receipt',async () => {
  const c = fixture();
  const full = await preview(c,sort);
  const dry = await preview(c,{...sort,dryRun:true,compact:true});
  assert.equal(dry.plan,null);
  assert.deepEqual(dry.moves,full.moves);
  assert.deepEqual(dry.skipped,full.skipped);
  assert.equal(dry.before,undefined);
  assert.equal(dry.after,undefined);
  assert.equal(c.writes,0);
});

test('delayed card generation re-reads only the new ID and never creates twice',async () => {
  const c = fixture();
  const call = c.call;
  let delayed = false;
  c.call = async msg => {
    const response = await call(msg);
    if (!delayed && msg.kind === 'read' && msg.spec.id === 'added1') {
      delayed = true;
      response.rows[0].cards = [];
    }
    return response;
  };
  const p = await preview(c,{action:'insert',parent:'doc',position:'first',entry:{kind:'card',text:'Question',back:'Answer'}});
  const r = await apply(c,p.plan);
  assert.equal(r.intact,true);
  assert.equal(delayed,true);
  assert.equal(c.writes,1);
});

test('a preview writes nothing to the KB and separates ordered, ordinary and ambiguous questions',async () => {
  const c = fixture(), p = await preview(c,sort);
  assert.equal(p.checked,4);
  assert.equal(p.ordered,1);
  assert.equal(p.notApplicable,1);
  assert.equal(p.changedParents,1);
  assert.equal(p.skipped[0].id,'unclear');
  assert.equal(c.writes,0);
  assert.deepEqual(p.after[0].ids,['a','b','calc','fast','exception','other']);
  assert.ok(p.moves.every(s => c.tree.one(s.id).marks.extra));
  await assert.rejects(undo(c,p.plan),/Nothing/);
});

test('apply twice, sort twice, and restore twice preserve all data including review history',async () => {
  const c = fixture(), original = structuredClone(c.tree.walk('doc'));
  const p = await preview(c,sort);
  const result = await apply(c,p.plan);
  assert.equal(result.intact,true);
  assert.equal(result.state,'applied');
  assert.equal((await apply(c,p.plan)).alreadyApplied,true);
  assert.equal((await preview(c,sort)).plan,null);
  assert.equal(c.writes,p.writes);
  assert.equal((await verify(c,p.plan)).state,'applied');
  assert.equal((await undo(c,p.plan)).state,'original');
  assert.equal((await undo(c,p.plan)).alreadyRestored,true);
  assert.deepEqual(c.tree.walk('doc'),original);
  await assert.rejects(apply(c,p.plan),/Consumed/);
});

test('cross-document group moves preserve nested answers, IDs, LaTeX, tags and study history', async () => {
  const c = fixture();
  const original = structuredClone(c.tree.walk('doc'));
  const p = await preview(c,{action:'move',ids:['plain','q'],parent:'shelf',position:{before:'notes'}});
  await apply(c,p.plan);
  assert.deepEqual(c.tree.one('shelf').children,['plain','q','notes']);
  assert.equal(c.tree.one('child').parent,'a');
  assert.equal((await verify(c,p.plan)).intact,true);
  await undo(c,p.plan);
  assert.deepEqual(c.tree.walk('doc'),original);
  assert.deepEqual(c.tree.one('shelf').children,['notes']);
});

test('lost acknowledgement at every step is detected from actual order and reversible',async () => {
  const n = (await preview(fixture(),sort)).writes;
  assert.ok(n > 1);
  for (let fail=1; fail<=n; fail++) {
    const c = fixture(), p = await preview(c,sort);
    c.interrupt = fail;
    await assert.rejects(apply(c,p.plan),/Verify plan/);
    const check = await verify(c,p.plan);
    assert.equal(check.completed,fail);
    assert.equal(check.state,fail === n ? 'applied' : 'partial');
    await assert.rejects(apply(c,p.plan),/Consumed/);
    await undo(c,p.plan);
    assert.deepEqual(c.tree.one('q').children,p.before[0].ids);
  }
});

test('interruption while restoring can resume without repeating an observed step',async () => {
  const c = fixture(), p = await preview(c,sort);
  await apply(c,p.plan);
  c.interrupt = p.writes + 1;
  await assert.rejects(undo(c,p.plan),/Verify plan/);
  assert.equal((await verify(c,p.plan)).completed,p.writes-1);
  assert.equal((await undo(c,p.plan)).state,'original');
  assert.equal(c.writes,2*p.writes);
});

test('stale preview rejects content, order, mark, ID and history changes before a write',async () => {
  for (const alter of [
    t=>t.one('child').signature='changed', t=>t.one('q').children.reverse(),
    t=>t.one('a').marks.item=false, t=>t.one('q').cards[0].id='other',
    t=>t.one('q').cards[0].history.push({score:0.5,date:1700500000000})
  ]) {
    const c = fixture(), p = await preview(c,sort);
    alter(c.tree);
    await assert.rejects(apply(c,p.plan),/Stale/);
    assert.equal(c.writes,0);
  }
});

test('foreign order and learning changes block automatic rollback',async () => {
  const c = fixture(), p = await preview(c,sort);
  await apply(c,p.plan);
  c.tree.one('q').cards[0].next += 500;
  assert.equal((await verify(c,p.plan)).problems[0].issue,'learning');
  await assert.rejects(undo(c,p.plan),/Unexpected/);
  c.tree.one('q').children.reverse();
  assert.equal((await verify(c,p.plan)).state,'diverged');
});

test('cycles, self anchors, mixed parents and unknown IDs are not planned',async () => {
  const c = fixture();
  for (const args of [
    {ids:['q'],parent:'child'}, {ids:['q'],parent:'doc',position:{after:'q'}},
    {ids:['a','one'],parent:'doc'}, {ids:['q','q'],parent:'shelf'},
    {ids:['q'],parent:'doc',position:{index:99}}
  ]) await assert.rejects(preview(c,{action:'move',position:'last', ...args}));
  await assert.rejects(preview(c,{...sort,ids:['missing']}));
  assert.equal(c.writes,0);
});

test('a same-name tag, ambiguous flag, list, nested card or auto-sort is reported',async () => {
  for (const alter of [
    t=>t.one('a').marks.tags.push({id:'obsolete',name:'Extra Card Detail',powerup:true}),
    t=>t.one('a').marks.extra=true, t=>t.one('a').marks=marks(),
    t=>t.one('q').marks.autoSort=true, t=>t.one('b').marks.list=true,
    t=>t.one('q').marks.multipleChoice=true, t=>t.one('a').cards=[{...t.one('plain').cards[0],remId:'a',id:'nested'}]
  ]) {
    const c = fixture();
    alter(c.tree);
    const p = await preview(c,{...sort,ids:['q']});
    assert.equal(p.writes,0);
    assert.equal(p.skipped.length,1);
  }
});

test('targeted insert, duplicate apply and non-deleting restore to a holding document',async () => {
  const c = fixture();
  const p = await preview(c,{action:'insert',parent:'doc',position:{after:'q'},entry:{kind:'card',text:'Sky',back:'Blue'}});
  const result = await apply(c,p.plan);
  assert.equal(c.tree.one('doc').children[1],result.created);
  assert.equal((await apply(c,p.plan)).alreadyApplied,true);
  await assert.rejects(undo(c,p.plan),/park/);
  await assert.rejects(undo(c,p.plan,'q'),/park/);
  await undo(c,p.plan,'shelf');
  assert.equal(c.tree.one('shelf').children.at(-1),result.created);
  assert.equal(c.tree.one(result.created).text,'Sky');
});

test('unknown outcome of creation never triggers duplicate insert',async () => {
  const c = fixture(), p = await preview(c,{action:'insert',parent:'q',position:'first',entry:{kind:'answer',text:'Begin'}});
  c.interrupt = 1;
  await assert.rejects(apply(c,p.plan));
  await assert.rejects(apply(c,p.plan),/Consumed/);
  assert.equal(c.writes,1);
  assert.equal((await verify(c,p.plan)).state,'diverged');
});

test('UUID and knowledge base checks keep receipts local to the same context', async () => {
  const c = fixture(), p = await preview(c,sort);
  c.kb = 'unrelated';
  await assert.rejects(apply(c,p.plan),/different/);
  await assert.rejects(verify(c,'../../file'));
  assert.throws(()=>actionInput.parse({action:'move',ids:['q'],position:{before:'a',after:'b'}}));
});

test('exhaustive small sibling selections and permutations round-trip at every position',() => {
  const ids = ['a','b','c','d','e'];
  function visit(block, rest) {
    for (let at=0; at<=rest.length; at++) {
      const groups = [{parent:'p',ids:ids.slice()}];
      const steps = arrange(groups,'p','p',block,at);
      assert.deepEqual(groups[0].ids,[...rest.slice(0,at),...block,...rest.slice(at)]);
      for (const step of steps.reverse()) change(groups,reverse(step));
      assert.deepEqual(groups[0].ids,ids);
    }
    for (const id of rest) visit(block.concat(id),rest.filter(other => other !== id));
  }
  visit([],ids);
});
