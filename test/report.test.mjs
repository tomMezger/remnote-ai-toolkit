import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixture.mjs';
import { report } from '../build/modules/report.js';
import { example } from '../build/modules/example.js';

test('a report shows only proposals and skips and cannot embed markup from notes', () => {
  const c = fixture();
  c.tree.one('doc').text = '<script>alert(1)</script>';
  c.tree.one('a').text = '<img src="https://invalid.example">';
  const html = report(c.tree,'doc');
  assert.match(html,/&lt;script&gt;/);
  assert.match(html,/&lt;img/);
  assert.doesNotMatch(html,/<script|<img|<iframe|<link /);
  assert.match(html,/default-src 'none'/);
  assert.equal((html.match(/<article>/g) ?? []).length,2);
  assert.equal(c.writes,0);
  assert.match(example(),/Sample data/);
});
