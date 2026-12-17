import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { Tree } from '../build/modules/domain.js';

const temp = mkdtempSync(join(tmpdir(), 'toolkit-test-'));
process.env.RN_TOOLKIT_HOME = temp;
after(() => rmSync(temp,{recursive:true,force:true}));

export function marks(extra = {}) {
  return {item:false, extra:false, disabled:false, autoSort:false, multipleChoice:false, typeAnswer:false, list:false, tags:[], ...extra};
}
export function flashcard(id, history = []) {
  return {id:'card-' + id, remId:id, type:'forward', createdAt:1700000000000, history};
}
export function row(id,parent,children = [],attrs = {}) {
  return {id,parent,children, text:id, signature:'sig-' + id, cards:[], type:0, marks:marks(), ...attrs};
}

export function fixture() {
  const events = [{score:0, date:1700100000000},{score:1, date:1700200000000}];
  const rows = [
    row('doc',null,['q','two','unclear','plain'],{document:true}),
    row('shelf',null,['notes'],{document:true}), row('notes','shelf'),
    row('q','doc',['calc','other','a','fast','b','exception'],{
      cards:[{...flashcard('q',events),next:1710000000000}],
      marks:marks({tags:[{name:'study',id:'tag',powerup:false}]})
    }),
    row('calc','q',[],{text:'🧮 Count',marks:marks({extra:true})}),
    row('other','q',[],{text:'Extra notes',marks:marks({extra:true})}),
    row('a','q',['child'],{text:'$x^2$ 🧮',marks:marks({item:true})}),
    row('child','a',[],{text:'$x^4$'}),
    row('fast','q',[],{text:'⏱️ Shortcut',marks:marks({extra:true})}),
    row('b','q',[],{marks:marks({item:true})}),
    row('exception','q',[],{text:'⏱ Special case: only once',marks:marks({extra:true})}),
    row('two','doc',['one','detail'],{cards:[flashcard('two')]}),
    row('one','two',[],{marks:marks({item:true})}), row('detail','two',[],{marks:marks({extra:true})}),
    row('unclear','doc',['flag','answer'],{cards:[flashcard('unclear')]}),
    row('flag','unclear',[],{text:'🧮 ambiguous',marks:marks({item:true})}),
    row('answer','unclear',[],{marks:marks({item:true})}),
    row('plain','doc',[],{back:'one',cards:[flashcard('plain')]}),
  ];
  const tree = new Tree(rows);
  const channel = {
    kb:'synthetic', writes:0, interrupt:0, tree,
    async call(msg) {
      if (msg.kind === 'read') {
        const {id,scope} = msg.spec;
        const rem = tree.one(id);
        const data = scope === 'tree' ? tree.walk(id) : scope === 'children' ? [rem,...tree.children(id)] : [rem];
        return {rows:structuredClone(data)};
      }
      if (msg.kind === 'move') {
        const {id, from, to, old, index} = msg.step;
        for (const g of msg.expected) assert.deepEqual(g.ids,tree.one(g.parent).children);
        assert.equal(tree.one(id).parent,from);
        assert.equal(tree.one(from).children.splice(old,1)[0],id);
        tree.one(to).children.splice(index,0,id);
        tree.one(id).parent = to;
        channel.writes++;
        if (channel.interrupt === channel.writes) throw new Error('Dropped acknowledgement');
        return {moved:id};
      }
      if (msg.kind === 'insert') {
        const {expected,entry,index} = msg;
        const parent = tree.one(expected.parent);
        assert.deepEqual(parent.children,expected.ids);
        const created = 'added' + (++channel.writes);
        tree.byId.set(created,row(created,parent.id,[],{text:entry.text,back:entry.back,
          cards:entry.kind === 'card' ? [flashcard(created)] : [],
          marks:marks({item:entry.kind === 'answer',extra:entry.kind === 'detail'})
        }));
        parent.children.splice(index,0,created);
        if (channel.interrupt === channel.writes) throw new Error('Disconnected');
        return {created};
      }
      throw new Error('Unexpected request');
    }
  };
  return channel;
}
