import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { read } from '../build/modules/plugin/read.js';
import { insert, move } from '../build/modules/plugin/write.js';

// Keep the lazy children field empty, even when getChildrenRem has real rows.
function notebook() {
  const rows = new Map(), moves = [];
  function add(id, parent = null, label = id) {
    const row = {
      _id:id, parent, type:0, text:[label], children:[], direct:[], tags:[], powers:new Set(),
      async getChildrenRem() { return this.direct.map(child => rows.get(child)); },
      async getDescendants() {
        const children = await this.getChildrenRem();
        return children.concat((await Promise.all(children.map(r => r.getDescendants()))).flat());
      },
      async getCards() { return this.cards ?? []; },
      async isDocument() { return !this.parent; },
      async getPracticeDirection() { return this.direction ?? 'none'; },
      async isCardItem() { return !!this.item; },
      async isListItem() { return false; },
      async isPowerup() { return false; },
      async hasPowerup(code) { return this.powers.has(code); },
      async getTagRems() { return this.tags.map(tag => rows.get(tag)); },
      async setParent(to,index) {
        moves.push([id,to,index]);
        const from = rows.get(this.parent).direct;
        const dest = rows.get(to).direct;
        const old = from.indexOf(id);
        from.splice(old,1);
        dest.splice(index - Number(from === dest && old < index),0,id);
        this.parent = to;
      },
      async setText(value) { this.text = value; },
      async setBackText(value) { this.backText = value; },
      async setIsCardItem(value) { this.item = value; },
      async setPracticeDirection(value) { this.direction = value; },
      async addPowerup(code) { this.powers.add(code); },
      async addTag(tag) { this.tags.push(tag); }
    };
    rows.set(id,row);
    if (parent) rows.get(parent).direct.push(id);
    return row;
  }
  const rem = {
    findOne:async id => rows.get(id),
    createSingleRemWithMarkdown:async (label,parent) => add('new-' + rows.size,parent,label)
  };
  const richText = {
    toString:async value => value.join(''),
    equals:async (a,b) => isDeepStrictEqual(a,b),
    text(initial) {
      const parts = initial ? [initial] : [];
      return {
        text(s) { parts.push(s); return this; },
        latex(s) { parts.push({i:'x',text:s,block:false}); return this; },
        value:async () => parts
      };
    }
  };
  const doc = add('doc'), q = add('q','doc');
  add('note','doc');
  return {plugin:{rem,richText}, doc,q,add,rows,moves};
}

const spec = {id:'doc', scope:'tree', marks:true, cards:true, full:true};
const ready = () => {};
const packet = entry => ({entry, expected:{parent:'doc',ids:['q','note']}, index:1, operation:'example'});

test('lazy children, same-name tags and active details stay distinct',async () => {
  const {plugin,add} = notebook();
  add('old',null,'Extra Card Detail');
  add('answer','q').tags.push('old');
  add('detail','q').powers.add('x');
  for (const scope of ['self','children','tree']) {
    const {rows} = await read(plugin,{...spec,scope,id:scope === 'self' ? 'q' : 'doc'});
    assert.deepEqual(rows.find(r => r.id === 'q').children,['answer','detail']);
    if (scope !== 'tree') continue;
    const answer = rows.find(r => r.id === 'answer');
    assert.equal(answer.marks.extra,false);
    assert.equal(answer.marks.tags[0].name,'Extra Card Detail');
    assert.equal(rows.find(r => r.id === 'detail').marks.extra,true);
  }
});

test('a lazily populated type is resolved before deciding if a Rem is a portal',async () => {
  const {plugin,q} = notebook();
  q.type = undefined;
  q.getType = async () => 6;
  const [row] = (await read(plugin,{...spec,id:'q',scope:'self'})).rows;
  assert.equal(row.type,6);
});

test('display text includes math without leaking media URLs and flags unsupported content',async () => {
  const {plugin,q} = notebook();
  q.text = [{i:'m',text:'Area '},{i:'x',text:'s^2'},{i:'i',url:'https://example.invalid'}];
  const first = (await read(plugin,{...spec,id:'q',scope:'self'})).rows[0];
  assert.equal(first.text,'Area $s^2$[Image]');
  assert.equal(first.partialText,undefined);
  q.text.push({i:'unknown'});
  plugin.richText.toMarkdown = async () => {throw new Error('Rejected');};
  const second = (await read(plugin,{...spec,id:'q',scope:'self'})).rows[0];
  assert.equal(second.partialText,true);
  assert.notEqual(first.signature,second.signature);
});

test('hidden history changes affect verification without revealing plugin data',async () => {
  const {plugin,q} = notebook();
  const rep = {date:1700000000000,score:1,pluginData:{sequence:1}};
  q.cards = [{_id:'front',remId:'q',type:'forward',repetitionHistory:[rep]}];
  const card = async () => (await read(plugin,{...spec,id:'q',scope:'self'})).rows[0].cards[0];
  const first = await card();
  rep.pluginData.sequence++;
  const second = await card();
  assert.notEqual(first.historyHash,second.historyHash);
  assert.deepEqual(first.history,second.history);
  assert.equal('pluginData' in first.history[0],false);
});

test('missing descendants, duplicate children and failed SDK reads never produce a partial tree',async () => {
  const {plugin,doc,q} = notebook();
  doc.getDescendants = async () => [q];
  await assert.rejects(read(plugin,spec),/Incomplete/);
  doc.direct.push('q');
  await assert.rejects(read(plugin,spec),/Inconsistent/);
  q.hasPowerup = async () => { throw new Error('SDK offline'); };
  await assert.rejects(read(plugin,{...spec,scope:'self',id:'q'}),/SDK offline/);
});

test('downward moves target the pre-removal gap, including after the last sibling',async () => {
  const {plugin,add,moves,q} = notebook();
  for (const id of ['one','two','three']) add(id,'q');
  await move(plugin,{step:{id:'one',from:'q',to:'q',old:0,index:2},
    expected:[{parent:'q',ids:['one','two','three']}]},ready);
  assert.deepEqual(moves,[['one','q',3]]);
  assert.deepEqual(q.direct,['two','three','one']);
});

test('moving an existing branch checks current order and the guard before setParent',async () => {
  const {plugin,add,moves,q} = notebook();
  add('page');
  add('first','page');
  add('nested','q');
  const plan = () => ({step:{id:'q',from:'doc',to:'page',old:0,index:1},
    expected:[{parent:'doc',ids:['q','note']},{parent:'page',ids:['first']}]});
  const stale = plan();
  stale.expected[1].ids = [];
  await assert.rejects(move(plugin,stale,ready),/Stale/);
  await assert.rejects(move(plugin,plan(),() => { throw new Error('Disconnected'); }),/Disconnected/);
  assert.deepEqual(moves,[]);
  assert.deepEqual(await move(plugin,plan(),ready),{moved:'q'});
  assert.deepEqual(moves,[['q','page',1]]);
  assert.equal(await plugin.rem.findOne('q'),q);
  assert.deepEqual(q.direct,['nested']);
});

test('a targeted multiline insertion stores math, tags and distinct answer/detail flags',async () => {
  const {plugin,add,doc,rows} = notebook();
  add('science');
  const {created} = await insert(plugin,packet({kind:'multiline',text:'Energy?',tags:['science'],
    answers:[{text:'Use $E=mc^2$ here'},{text:'Context',detail:true}]}),ready);
  assert.deepEqual(doc.direct,['q',created,'note']);
  const question = rows.get(created);
  assert.equal(question.direction,'forward');
  assert.deepEqual(question.tags,['science']);
  const [answer,detail] = await question.getChildrenRem();
  assert.deepEqual(answer.text,['Use ',{i:'x',text:'E=mc^2',block:false},' here']);
  assert.equal(await answer.isCardItem(),true);
  assert.equal(await answer.hasPowerup('x'),false);
  assert.equal(await detail.isCardItem(),false);
  assert.equal(await detail.hasPowerup('x'),true);
});

test('disconnecting after draft creation leaves only an identifiable draft',async () => {
  const {plugin,doc,rows,moves} = notebook();
  const request = packet({kind:'card',text:'Sky',back:'Blue'});
  const guard = () => { if (doc.direct.length > 2) throw new Error('Disconnected'); };
  await assert.rejects(insert(plugin,request,guard),/Disconnected/);
  assert.deepEqual(moves,[]);
  assert.equal(doc.direct.length,3);
  assert.deepEqual(rows.get(doc.direct[2]).text,['Toolkit draft example']);
});

test('a reused draft ID or corrupted rich text aborts insertion before enabling practice',async () => {
  const {plugin,q,add,moves} = notebook();
  const card = () => packet({kind:'card',text:'Sky',back:'Blue'});
  plugin.rem.createSingleRemWithMarkdown = async label => ({...q,text:[label]});
  await assert.rejects(insert(plugin,card(),ready),/confirm a new draft/);
  assert.deepEqual(moves,[]);
  plugin.rem.createSingleRemWithMarkdown = async label => Object.assign(add('draft','doc',label),{
    async setBackText() { this.backText = ['Changed']; }
  });
  await assert.rejects(insert(plugin,card(),ready),/rich text differs/);
  assert.equal((await plugin.rem.findOne('draft')).direction,undefined);
});
