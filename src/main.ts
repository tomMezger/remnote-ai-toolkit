import { start } from './server.js';
import { settings, url } from './local.js';
import { connectMcp } from './mcp.js';
import { readFileSync } from 'node:fs';
import { request as post } from 'node:http';
import { VERSION } from './model.js';

async function request(method: string, args: unknown) {
  const token = settings().token;
  return new Promise<{rows?:unknown[]; cursor?:string|null; total?:number}>((resolve,reject) => {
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
    req.setTimeout(600_000, () => req.destroy());
    req.on('error',lost);
    req.end(JSON.stringify({method,args}));
  });
}

const [method = 'status', value] = process.argv.slice(2);
try {
  if (method === 'serve') start();
  else if (method === 'mcp') await connectMcp(request,process.argv.includes('--read-only'));
  else if (method === '--version') console.log(VERSION);
  else if (method === '--help' || method === 'help') console.log(
    'RemNote AI Toolkit ' + VERSION + '\n' +
    '  serve | status | pair CODE | mcp [--read-only]\n' +
    '  query JSON [--all] | preview JSON | apply PLAN | verify PLAN | undo PLAN\n' +
    '  Pass JSON as a single argument, - for stdin, or @filename.\n' +
    '  For an insertion, use undo with JSON containing plan and park.'
  );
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
        result.rows!.push(...next.rows!);
        result.cursor = next.cursor;
      }
    }
    console.log(JSON.stringify(result));
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Command failed.');
  process.exitCode = 1;
}
