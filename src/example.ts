import { Tree } from './domain.js';
import type { Row } from './model.js';
import { report } from './report.js';

// Public sample. No plugin, local profile or saved queries are involved.
export function example() {
  const rows:Row[] = [];
  function add(id:string, text:string, parent?:Row, role?:'answer'|'detail'|'question') {
    const row:Row = {
      id, text, parent:parent?.id ?? null, children:[], type:0,
      marks:{item:role === 'answer', extra:role === 'detail', list:false, disabled:false, autoSort:false,
        multipleChoice:false, typeAnswer:false, tags:[]},
      cards:role === 'question' ? [{
        id:'card-' + id, remId:id, type:'forward', createdAt:Date.UTC(2025,2,8),
        next:Date.UTC(2025,2,27,9),
        history:[9,12,18].map(day => ({date:Date.UTC(2025,2,day,9,15),score:1}))
      }] : []
    };
    rows.push(row);
    parent?.children.push(id);
    return row;
  }
  const root = add('lab','Physics lab · Wheels and motion');
  const section = add('distance','Distance',root);
  const turn = add('wheel','How far does a wheel travel in one turn?',section,'question');
  add('calc','🧮 Calculate 12 × π.',turn,'detail');
  add('diameter','Use the diameter d = 12 cm.',turn,'answer');
  add('estimate','⏱ Estimate with π ≈ 3.',turn,'detail');
  add('result','Multiply by π to get 37.7 cm.',turn,'answer');
  add('note','Assume the wheel does not slip.',turn,'detail');
  const ambiguity = add('speed','What is the speed over 60 m in 5 s?',root,'question');
  add('divide','🧮 Divide distance by time.',ambiguity,'answer');
  add('speed-result','60 m ÷ 5 s = 12 m/s.',ambiguity,'answer');
  const ok = add('unit','Which unit measures speed?',root,'question');
  add('meters','Metres per second.',ok,'answer');
  add('unit-note','The SI symbol is m/s.',ok,'detail');
  add('force','Which unit measures force?',root,'question').back = 'Newton';
  return report(new Tree(rows),root.id,true);
}
