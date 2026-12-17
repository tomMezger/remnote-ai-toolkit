import { z } from 'zod';

const id = z.string().regex(/^[A-Za-z0-9_-]+$/, 'Pass a single raw Rem ID, without a URL.');
const field = z.enum(['id','parent','children','text','back','path','document','direction',
  'type','tags','marks','study','cards','history','order','signature','basis']);
const groups = z.array(z.array(z.string().trim().min(1)).min(1)).optional()
  .describe('Priority groups of literal detail prefixes. Longest match wins. Unmatched details come last.');
const page = z.number().int().positive().max(500).optional();
const place = z.union([
  z.strictObject({before:id}), z.strictObject({after:id}),
  z.strictObject({index:z.number().int().nonnegative()}), z.enum(['first','last'])
]).describe('Zero-based index after removal, first, last, or a sibling anchor.');
const line = z.string().trim().min(1).refine(s => !/[\r\n]/.test(s), 'Use a single line.');
const entry = z.strictObject({
  text:line.describe('Literal text. Use $...$ for inline math.'),
  kind:z.enum(['line','answer','detail','card','both','multiline']),
  back:line.optional(), tags:z.array(id).optional(),
  answers:z.array(z.strictObject({text:line, detail:z.boolean().optional()})).min(1).optional()
});
export type Entry = z.infer<typeof entry>;
export type Position = z.infer<typeof place>;
export const queryInput = z.strictObject({
  root:id.optional(), scope:z.enum(['self','children','tree']).optional(),
  view:z.enum(['questions','prompts','rows','issues']).optional(),
  study:z.enum(['reviewed','new','mixed','unknown']).optional(),
  tag:z.string().min(1).optional().describe('Direct tag name or ID.'),
  mark:z.enum(['extra','legacy','answer','list','disabled','multipleChoice','typeAnswer','autoSort']).optional(),
  contains:z.string().min(1).optional(), fields:z.array(field).min(1).optional(), groups,
  limit:page, cursor:z.string().uuid().optional().describe('For the next page, send only cursor and optionally limit.')
});
export type Query = z.infer<typeof queryInput>;
export const actionInput = z.strictObject({
  action:z.enum(['sort','move','insert']),
  root:id.optional().describe('Document, section or individual question to sort.'),
  ids:z.array(id).min(1).optional().describe('Siblings to move in the specified order, or questions to include when sorting.'),
  parent:id.optional(), position:place.optional(), entry:entry.optional(), groups,
  dryRun:z.boolean().optional().describe('Return a non-executable preview with no local receipt.'),
  compact:z.boolean().optional().describe('Return moves and skips without repeating full sibling lists.')
});
export type Action = z.infer<typeof actionInput>;
export const receiptInput = z.strictObject({plan:z.string().uuid()});
export const undoInput = receiptInput.extend({
  park:id.optional().describe('For insertion only. Move the newly created Rem into this holding document.')
});
export const verifyInput = receiptInput.extend({verbose:z.boolean().optional()});

export function validateAction(args: Action) {
  const {root, parent, position, entry, ids, groups} = args;
  if (ids && new Set(ids).size !== ids.length) throw new Error('Duplicate Rem ID.');
  if (args.action === 'sort') {
    if (!root || parent || position || entry) throw new Error('Sort needs root, optionally ids and groups.');
  } else {
    if (root || groups || !parent || !position) throw new Error('Specify parent and position for a move or insertion.');
    if (args.action === 'move' && (!ids || entry)) throw new Error('Move needs ids and no entry.');
    if (args.action === 'insert') {
      if (!entry || ids) throw new Error('Insert needs one entry and no ids.');
      if (['both','card'].includes(entry.kind) !== !!entry.back) throw new Error('Only card and both require back.');
      if ((entry.kind === 'multiline') !== !!entry.answers || entry.answers?.every(a => a.detail)) {
        throw new Error('Only multiline needs answers, including at least one regular answer.');
      }
      if (entry.answers?.some((a,i,all) => !a.detail && all.slice(0,i).some(b => b.detail))) {
        throw new Error('Place all regular answers before details.');
      }
    }
  }
  return args;
}
