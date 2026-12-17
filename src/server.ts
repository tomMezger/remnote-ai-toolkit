import { createServer, type IncomingMessage } from 'node:http';
import { readFile } from 'node:fs/promises';
import { WebSocketServer } from 'ws';
import { Link } from './link.js';
import { PORT, VERSION } from './model.js';
import { equal, settings } from './local.js';
import { Queries, inspect } from './query.js';
import { report } from './report.js';
import { example } from './example.js';
import { preview, apply, undo, verify } from './plans.js';
import { actionInput, queryInput, receiptInput, verifyInput, undoInput } from './input.js';

const hosts = new Set(['localhost:' + PORT, '127.0.0.1:' + PORT, '[::1]:' + PORT]);
const sources = new Set([...Array.from(hosts, h => 'http://' + h), 'null']);
const assets = new Map([
  ['/index.html','text/html'], ['/index.js','text/javascript'], ['/index-sandbox.js','text/javascript'],
  ['/manifest.json','application/json'], ['/README.md','text/plain']
]);

async function body(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8 * 1024 * 1024) throw new Error('Request too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export function start(port = PORT) {
  const auth = 'Bearer ' + settings(true).token;
  const link = new Link();
  const queries = new Queries();
  let busy = false;
  let stopping = false;
  const requests = {assets:0, options:0, manifest:0, script:0, socket:0, rejectedSocket:0};
  const sockets = new WebSocketServer({noServer:true, maxPayload:64 * 1024 * 1024, perMessageDeflate:false});
  const servers = ['127.0.0.1','::1'].map(ip => {
    const server = createServer(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      // Some builds add a separator even when the development URL ends in a slash.
      const path = (req.url?.split('?')[0] ?? '').replace(/^\/{2,}/, '/');
      if (req.method === 'OPTIONS') requests.options++;
      if (req.method === 'GET' || req.method === 'HEAD') requests.assets++;
      function end(status: number, msg: string) { res.statusCode = status; res.end(msg); }
      if (!hosts.has(req.headers.host || '')) return end(403, 'Invalid host');
      const type = assets.get(path);
      if (type && (req.method === 'GET' || req.method === 'OPTIONS' || req.method === 'HEAD')) {
        // Only the public, immutable plugin assets have cross-origin access.
        res.setHeader('Access-Control-Allow-Origin','*');
        res.setHeader('Access-Control-Allow-Headers','baggage, sentry-trace, content-type');
        res.setHeader('Access-Control-Allow-Private-Network','true');
        res.setHeader('Access-Control-Allow-Methods','GET, HEAD, OPTIONS');
        if (req.method === 'OPTIONS') return end(204, '');
        if (path === '/manifest.json') requests.manifest++;
        if (path.endsWith('.js')) requests.script++;
        res.setHeader('Content-Type', type + '; charset=utf-8');
        try { res.end(await readFile(new URL('./plugin' + path, import.meta.url))); }
        catch { end(404,'Plugin file not found.'); }
        return;
      }
      if (path === '/' && req.method === 'GET') return end(200,'RemNote AI Toolkit · ' + VERSION);
      if (path === '/example' && req.method === 'GET') {
        res.setHeader('Content-Type','text/html; charset=utf-8');
        return end(200,example());
      }
      if (req.method !== 'POST' || path !== '/rpc' || req.headers.origin !== undefined ||
          !equal(req.headers.authorization, auth) || req.headers['content-type'] !== 'application/json') {
        return end(403, 'Use the local CLI or MCP client.');
      }
      res.setHeader('Content-Type','application/json');
      let locked = false;
      try {
        const {method, args} = await body(req);
        if (stopping) throw new Error('Bridge is shutting down.');
        if (method === 'info') return end(200, JSON.stringify({version:VERSION, busy, ...link.status()}));
        if (method === 'status') {
          const state = link.status();
          const wasBusy = busy;
          if (state.connected && !wasBusy) busy = locked = true;
          return end(200, JSON.stringify({version:VERSION, ...state, busy:wasBusy, requests,
            plugin:locked ? await link.channel().call({kind:'ping'}) : undefined}));
        }
        if (method === 'pair' && typeof args?.code === 'string') return end(200, JSON.stringify(link.pair(args.code)));
        if (busy) throw new Error('Another operation is in progress. Try again after checking status.');
        if (method === 'stop') {
          stopping = true;
          servers.forEach(server => server.close());
          sockets.clients.forEach(ws => ws.terminate());
          sockets.close();
          return end(200, JSON.stringify({stopping:true}));
        }
        busy = locked = true;
        const channel = link.channel();
        let data;
        switch (method) {
          case 'reload': data = await channel.call({kind:'reload'}); break;
          case 'query': data = await queries.run(channel,queryInput.parse(args)); break;
          case 'report': {
            const {root} = queryInput.pick({root:true}).required().parse(args);
            data = {html:report(await inspect(channel,root),root)};
            break;
          }
          case 'preview': data = await preview(channel,actionInput.parse(args)); break;
          case 'apply': data = await apply(channel,receiptInput.parse(args).plan); break;
          case 'verify': {
            const {plan,verbose} = verifyInput.parse(args);
            data = await verify(channel,plan,verbose); break;
          }
          case 'undo': {
            const {plan,park} = undoInput.parse(args);
            data = await undo(channel,plan,park); break;
          }
          default: throw new Error('Unknown command.');
        }
        end(200, JSON.stringify(data));
      } catch (e) {
        end(400, JSON.stringify({error:e instanceof Error ? e.message : 'Toolkit request failed.'}));
      } finally { if (locked) busy = false; }
    });
    server.on('upgrade', (req, socket, head) => {
      requests.socket++;
      if (!hosts.has(req.headers.host ?? '') || !sources.has(req.headers.origin ?? '') || req.url !== '/plugin') {
        requests.rejectedSocket++;
        return socket.destroy();
      }
      sockets.handleUpgrade(req, socket, head, ws => link.attach(ws));
    });
    server.on('error', (e: NodeJS.ErrnoException) => {
      if (ip === '::1' && (e.code === 'EADDRNOTAVAIL' || e.code === 'EAFNOSUPPORT')) return;
      console.error('Cannot open loopback port ' + PORT + ': ' + e.code);
      process.exit(1);
    });
    server.listen(port, ip, () => {
      if (port && ip === '127.0.0.1') console.error('RemNote AI Toolkit · http://localhost:' + port + '/');
    });
    return server;
  });
  return {servers, sockets};
}
