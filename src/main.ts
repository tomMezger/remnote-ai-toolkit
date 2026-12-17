import { start } from './server.js';
import { settings, url } from './local.js';
import { connectMcp } from './mcp.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { example } from './example.js';
import { request as post } from 'node:http';
import { VERSION } from './model.js';
import { launch, setup, type Response } from './setup.js';

async function request(method: string, args: unknown) {
  const token = settings().token;
  return new Promise<Response>((resolve,reject) => {
    const lost = () => reject(new Error('Bridge unreachable. Start it and verify any pending plan before retrying.'));
    const req = post(url + '/rpc', {
      method:'POST', agent:false, headers:{'Content-Type':'application/json', Authorization:'Bearer ' + token}
    }, res => {
      const chunks:Buffer[] = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error',lost);
      res.on('end',() => {
        try {
          const response = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (res.statusCode === 200) resolve(response);
          else reject(new Error(response.error || 'Local request failed.'));
        } catch { lost(); }
      });
    });
    req.setTimeout(method === 'info' ? 2000 : 600_000, () => req.destroy());
    req.on('error',lost);
    req.end(JSON.stringify({method,args}));
  });
}

const [method = 'status', value] = process.argv.slice(2);
try {
  if (method === 'serve') start();
  else if (method === 'start') console.log(JSON.stringify(await launch(request)));
  else if (method === 'setup') await setup(request);
  else if (method === 'mcp') await connectMcp(request,process.argv.includes('--read-only'));
  else if (method === '--version') console.log(VERSION);
  else if (method === '--help' || method === 'help') console.log(
    'RemNote AI Toolkit ' + VERSION + '\n' +
    '  setup | start | stop | serve | status | pair CODE | reload | mcp [--read-only]\n' +
    '  query JSON [--all] | preview JSON | apply PLAN | verify PLAN | undo PLAN\n' +
    '  report ROOT_ID|--example NEW_FILE.html\n' +
    '  Pass JSON as a single argument, - for stdin, or @filename.\n' +
    '  For an insertion, use undo with JSON containing plan and park.'
  );
  else if (method === 'report') {
    const file = process.argv[4];
    if (!value || !file?.toLowerCase().endsWith('.html')) throw new Error('Use report ROOT_ID or --example followed by a new .html filename.');
    const html = value === '--example' ? example() : (await request(method,{root:value})).html;
    if (!html) throw new Error('Report unavailable.');
    writeFileSync(file,html,{mode:0o600,flag:'wx'});
    console.log('Saved a read-only order preview to ' + file);
  }
  else {
    const raw = value === '-' ? readFileSync(0,'utf8') :
      value?.startsWith('@') ? readFileSync(value.slice(1),'utf8') : value;
    const args = method === 'pair' ? {code:raw?.trim()} :
      ['apply','verify','undo'].includes(method) && /^[a-f0-9-]{36}$/i.test(raw || '') ? {plan:raw} :
      JSON.parse((raw || '{}').replace(/^\uFEFF/,''));
    const result = await request(method, args);
    if (method === 'query' && process.argv.includes('--all')) {
      while (result.cursor) {
        const next = await request('query',{cursor:result.cursor, limit:args.limit});
        if (next.offset !== result.offset! + result.rows!.length || next.total !== result.total || !next.rows?.length) {
          throw new Error('Inconsistent query pages. Repeat the initial query.');
        }
        result.rows!.push(...next.rows!);
        result.cursor = next.cursor;
      }
      if (result.offset! + result.rows!.length !== result.total) throw new Error('Incomplete query result.');
    }
    console.log(JSON.stringify(result));
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Command failed.');
  process.exitCode = 1;
}
