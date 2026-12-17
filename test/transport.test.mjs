import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { request } from 'node:http';
import { randomBytes, createHmac, createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import WebSocket from 'ws';
import './fixture.mjs';
import { VERSION, PORT } from '../build/modules/model.js';

// Import after the test profile exists. Never open the user's bridge or RemNote.
const { start } = await import('../build/modules/server.js');
const { settings } = await import('../build/modules/local.js');
const host = 'localhost:' + PORT;
const random = () => randomBytes(32).toString('hex');

test('packaged stdio discovers real MCP schemas and enforces the read-only tool set', async () => {
  for (const readOnly of [false,true]) {
    const client = new Client({name:'toolkit-test',version:'1'});
    const transport = new StdioClientTransport({
      command:process.execPath, args:['dist/toolkit.mjs','mcp',...(readOnly ? ['--read-only'] : [])],
      env:{RN_TOOLKIT_HOME:process.env.RN_TOOLKIT_HOME + '/empty'}
    });
    try {
      await client.connect(transport);
      const {tools} = await client.listTools();
      assert.deepEqual(tools.map(t => t.name).sort(), (readOnly ?
        ['rn_preview','rn_query','rn_status','rn_verify'] :
        ['rn_apply','rn_preview','rn_query','rn_status','rn_undo','rn_verify']));
      for (const tool of tools) {
        assert.equal(tool.annotations.readOnlyHint,!['rn_apply','rn_undo'].includes(tool.name));
        assert.equal(tool.inputSchema.type,'object');
      }
      assert.ok(tools.find(t => t.name === 'rn_preview').inputSchema.properties.entry);
      const result = await client.callTool({name:'rn_status',arguments:{}});
      assert.equal(result.isError,true);
      assert.match(result.content[0].text,/Start the local bridge/);
    } finally { await client.close(); }
  }
});

async function isolated(t) {
  const {servers,sockets} = start(0);
  t.after(() => {
    sockets.clients.forEach(ws => ws.terminate());
    sockets.close();
    servers.forEach(server => { server.closeAllConnections(); server.close(); });
  });
  const server = servers[0];
  if (!server.listening) await once(server,'listening');
  const port = server.address().port;
  const rpc = (method, args={}, extra={}) => new Promise((resolve,reject) => {
    const req = request({hostname:'127.0.0.1',port,agent:false,path:'/rpc',method:'POST',
      headers:{host, authorization:'Bearer ' + settings().token, 'content-type':'application/json',...extra}
    }, res => {
      let body = '';
      res.on('data',chunk => {body += chunk;});
      res.on('end',() => resolve({status:res.statusCode,body:res.headers['content-type'] ? JSON.parse(body) : body}));
    });
    req.on('error',reject);
    req.end(JSON.stringify({method,args}));
  });
  const open = (origin='http://' + host) => new WebSocket('ws://127.0.0.1:' + port + '/plugin',{headers:{host},origin});
  return {rpc, open};
}

test('loopback rejects foreign hosts, web requests, unknown origins and missing credentials', async t => {
  const {rpc,open} = await isolated(t);
  for (const headers of [{host:'example.invalid'}, {origin:'null'}, {authorization:''}, {'content-type':'text/plain'}]) {
    assert.equal((await rpc('status',{},headers)).status,403);
  }
  assert.equal((await rpc('status')).body.connected,false);
  assert.equal((await rpc('query',{root:'doc'})).status,400);
  const hostile = open('https://example.invalid');
  await assert.rejects(once(hostile,'open'));
  assert.equal((await rpc('status')).body.requests.rejectedSocket,1);
});

const next = async ws => JSON.parse((await once(ws,'message'))[0]);
const send = (ws,data) => ws.send(JSON.stringify(data));
async function hello(open, secret, type) {
  const ws = open();
  const {challenge} = await next(ws);
  const nonce = random();
  const proof = role => createHmac('sha256',secret).update(role + ':' + challenge + ':' + nonce).digest('hex');
  send(ws,type === 'offer' ? {type,nonce,secret} : {type,nonce,proof:proof('plugin')});
  return {ws, proof};
}
async function ready(ws, proof, version = VERSION) {
  assert.deepEqual(await next(ws),{type:'accept',proof:proof('host')});
  send(ws,{type:'ready',kb:'a'.repeat(64),version});
}
async function waitForOffer(rpc) {
  for (let i=0;i<20;i++) if ((await rpc('status')).body.pending === 1) return;
  assert.fail('No pairing offer');
}

test('the bridge pins a compatible peer only after approval and reconnects with mutual proof', {timeout:10000}, async t => {
  const {rpc,open} = await isolated(t);
  const secret = random();
  const code = createHash('sha256').update('pair:' + secret).digest('hex').slice(0,8);
  for (const version of ['old',VERSION]) {
    const {ws,proof} = await hello(open,secret,'offer');
    await waitForOffer(rpc);
    assert.equal((await rpc('pair',{code:'nope'})).status,400);
    const ack = ready(ws,proof,version);
    assert.equal((await rpc('pair',{code})).status,200);
    await ack;
    if (version === 'old') {
      await once(ws,'close');
      assert.equal(settings().peer,undefined);
      continue;
    }
    assert.equal((await next(ws)).type,'connected');
    assert.equal(settings().peer,secret);
    const status = rpc('status');
    const call = await next(ws);
    assert.equal(call.packet.kind,'ping');
    assert.equal((await rpc('status')).body.busy,true);
    assert.match((await rpc('preview',{action:'sort',root:'doc'})).body.error,/in progress/);
    send(ws,{type:'result',id:call.id,value:{version,environment:'test'}});
    assert.equal((await status).body.plugin.environment,'test');
    ws.close();
    await once(ws,'close');
  }
  const stranger = await hello(open,random(),'auth');
  assert.equal((await next(stranger.ws)).type,'unknown');
  stranger.ws.close();
  const {ws,proof} = await hello(open,secret,'auth');
  await ready(ws,proof);
  assert.equal((await next(ws)).type,'connected');
  for (const count of [2,3]) {
    const request = rpc('query',{root:'doc',view:'rows',fields:['id']});
    const {id} = await next(ws);
    send(ws,{type:'rows',id,offset:0,rows:[{id:'doc',children:['line']}]});
    send(ws,{type:'rows',id,offset:1,rows:[{id:'line',parent:'doc',children:[]}]});
    send(ws,{type:'result',id,count});
    const response = await request;
    if (count === 2) assert.deepEqual(response.body.rows,[{id:'doc'},{id:'line'}]);
    else assert.match(response.body.error,/Incomplete read/);
  }
  const pending = rpc('query',{root:'doc'});
  const call = await next(ws);
  assert.equal(call.packet.kind,'read');
  send(ws,{type:'rows',id:call.id,offset:1,rows:[{id:'missing'}]});
  assert.match((await pending).body.error,/disconnected/);
});
