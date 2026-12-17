import { required, same } from './domain.js';

export type Group = {parent: string; ids: string[]};
export type Step = {id:string; from:string; to:string; old:number; index:number};

export function group(groups: Group[], id: string) {
  return required(groups.find(g => g.parent === id), 'Missing parent in plan.').ids;
}

export function change(groups: Group[], step: Step) {
  const from = group(groups,step.from);
  const to = group(groups,step.to);
  if (from[step.old] !== step.id || (from !== to && to.includes(step.id))) throw new Error('Source position changed.');
  if (step.index < 0 || step.index > to.length - Number(from === to)) throw new Error('Invalid target index.');
  from.splice(step.old, 1);
  to.splice(step.index, 0, step.id);
}

export const reverse = (step: Step): Step => ({
  id:step.id, from:step.to, to:step.from, index:step.old, old:step.index
});

// Work backwards from the right-hand anchor. Only the requested Rems move,
// never the intervening answers. Indices always refer to the post-removal list.
export function arrange(groups: Group[], from: string, to: string, ids: string[], at: number) {
  const target = group(groups,to).filter(id => !ids.includes(id));
  if (at < 0 || at > target.length) throw new Error('Destination out of range.');
  let anchor: string | undefined = target[at];
  target.splice(at,0,...ids);
  const steps: Step[] = [];
  for (const id of [...ids].reverse()) {
    const old = group(groups, from).indexOf(id);
    const rest = group(groups, to).filter(other => other !== id);
    const index = anchor ? rest.indexOf(anchor) : rest.length;
    if (old < 0 || index < 0) throw new Error('Moving IDs must share a parent.');
    if (from !== to || index !== old) {
      const step = {id, from, to, old, index};
      change(groups,step);
      steps.push(step);
    }
    anchor = id;
  }
  if (!same(group(groups,to),target)) throw new Error('Could not construct a stable move.');
  return steps;
}
