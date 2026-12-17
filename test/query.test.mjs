import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, flashcard, marks, row } from './fixture.mjs';
import { Queries, inspect } from '../build/modules/query.js';
import { progress, study } from '../build/modules/domain.js';
import { actionInput, queryInput, validateAction } from '../build/modules/input.js';

test('outline prompts can have answer items without a generated card',async () => {
  const c = fixture(), q = new Queries();
  c.tree.one('two').cards = [];
  const args = {root:'doc',scope:'children',fields:['id','basis','study']};
  const prompts = await q.run(c,{...args,view:'prompts'});
  assert.deepEqual(prompts.rows[1],{id:'two',basis:'answer-lines-only',study:'unknown'});
  assert.equal((await q.run(c,args)).total,3);
  assert.equal(prompts.total,4);
});

test('a missing history only suggests new when due time matches creation', () => {
  const card = {...flashcard('q'),history:undefined};
  assert.equal(study([card]),'unknown');
  const initial = {...card,next:card.createdAt};
  assert.equal(study([initial]),'new');
  assert.equal(progress(initial).inferredFromInitialSchedule,true);
  assert.equal(progress(initial).repetitions,null);
  assert.equal(study([initial,flashcard('reviewed',[{score:1,date:1700000000000}])]),'mixed');
  assert.equal(study([{...initial,wrong:1}]),'unknown');
});

test('only requested fields are returned, in outline order, for each scope and filter', async () => {
  const c = fixture(), q = new Queries();
  const ids = async args => (await q.run(c,{root:'doc',fields:['id'],...args})).rows.map(x => x.id);
  assert.deepEqual(await ids({}),['q','two','unclear','plain']);
  assert.deepEqual(await ids({study:'reviewed'}),['q']);
  assert.deepEqual(await ids({study:'new'}),['two','unclear','plain']);
  assert.deepEqual(await ids({view:'issues'}),['q','unclear']);
  assert.deepEqual(await ids({tag:'STUDY'}),['q']);
  assert.deepEqual(await ids({tag:'tag'}),['q']);
  assert.deepEqual(await ids({root:'q',scope:'children',view:'rows',mark:'extra'}),['calc','other','fast','exception']);
  assert.deepEqual(await ids({view:'rows',mark:'answer',contains:'x^2'}),['a']);
  assert.deepEqual((await q.run(c,{root:'q',view:'rows',contains:'x^4',fields:['path']})).rows,[{path:['q','$x^2$ 🧮']}]);
  c.tree.one('calc').marks = marks({tags:[{name:'Extra Card Detail',id:'legacy',powerup:false}]});
  assert.deepEqual(await ids({view:'rows',mark:'legacy'}),['calc']);
  const only = await q.run(c,{root:'q',scope:'self',fields:['id','order']});
  assert.equal(only.rows[0].order.state,'skipped');
  assert.equal(c.writes,0);
});

test('scores, resets and missing data stay distinct from a graded repetition', () => {
  const events = [0,0.5,1,1.5,0.01,2,3,4,5].map((score,i) => ({score,date:1700000000000 + i*1000}));
  const card = flashcard('q',events);
  const info = progress(card,true);
  assert.equal(info.repetitions,4);
  assert.equal(info.lastReviewed,new Date(events[3].date).toISOString());
  assert.equal(info.lastReset,new Date(events[6].date).toISOString());
  assert.equal(info.due,null);
  assert.equal(info.history.length,9);
  assert.equal(info.history.filter(h => h.rated).length,4);
  assert.equal(study([card,flashcard('q2')]),'mixed');
  assert.equal(study([flashcard('q',[{score:99,date:0}])]),'unknown');
  assert.equal(study([{...card,history:undefined}]),'unknown');
  assert.equal(progress({...card,history:undefined}).repetitions,null);
  assert.equal(study([flashcard('q',events.slice(4))]),'new');
});

test('a large immutable result survives paging, a repeated cursor and live edits', async () => {
  const c = fixture(), q = new Queries(), root = c.tree.one('doc');
  root.children = Array.from({length:2603},(_,i) => 'q' + i);
  for (const id of root.children) c.tree.byId.set(id,row(id,'doc',[],{
    text:'🧮'.repeat(100), cards:[flashcard(id)]
  }));
  let page = await q.run(c,{root:'doc',limit:500});
  assert.equal(page.total,2603);
  assert.equal(page.scanned,2604);
  assert.ok(page.rows.length < 500);
  c.tree.one('q100').text = 'changed during pagination';
  const cursor = page.cursor;
  const second = await q.run(c,{cursor});
  assert.deepEqual(second.rows,(await q.run(c,{cursor})).rows);
  await assert.rejects(q.run({...c,kb:'other'},{cursor}),/unknown cursor/);
  await assert.rejects(q.run(c,{cursor,root:'doc'}),/Only cursor/);
  const rows = [...page.rows];
  while (page.cursor) {
    page = await q.run(c,{cursor:page.cursor,limit:500});
    assert.equal(page.offset,rows.length);
    rows.push(...page.rows);
  }
  assert.deepEqual(rows.map(x => x.id),root.children);
  assert.equal(rows[100].text,'🧮'.repeat(100));
});

test('a missing child, disconnected data or duplicate card ownership fails closed',async () => {
  for (const corrupt of [
    rows => rows.pop(),
    rows => rows.push(row('orphan','doc')),
    rows => { rows[1].cards[0].remId = 'other'; },
    rows => { rows[1].cards.push({...rows[1].cards[0]}); },
    rows => { rows[1].marks = undefined; }
  ]) {
    const c = fixture();
    const rows = structuredClone(c.tree.walk('doc'));
    corrupt(rows);
    await assert.rejects(inspect({kb:c.kb,call:async () => ({rows})},'doc'));
  }
});

test('invalid inputs never silently downgrade to a broader operation', () => {
  for (const bad of [{root:'https://invalid.example'}, {limit:0}, {limit:501}, {fields:[]}, {extra:true}]) {
    assert.throws(() => queryInput.parse(bad));
  }
  for (const entry of [
    {kind:'card',text:'Question'}, {kind:'line',text:'a\nb'},
    {kind:'detail',text:'Extra',back:'not a card'},
    {kind:'multiline',text:'Q',answers:[{text:'D',detail:true},{text:'A'}]}
  ]) {
    assert.throws(() => validateAction(actionInput.parse({action:'insert',parent:'q',position:'last',entry})));
  }
});
