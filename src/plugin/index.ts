import { declareIndexPlugin, type RNPlugin } from '@remnote/plugin-sdk';
import { PORT, VERSION, type Packet, type Reply } from '../model.js';
import { read } from './read.js';
import { move, insert } from './write.js';

const storageKey = 'local-bridge-v1';
const encode = (s: string) => new TextEncoder().encode(s);
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), v => v.toString(16).padStart(2, '0')).join('');
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
const hash = async (text: string) => hex(await crypto.subtle.digest('SHA-256', encode(text)));

async function proof(secret: string, text: string) {
  const key = await crypto.subtle.importKey('raw', encode(secret),
    {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, encode(text)));
}

async function execute(plugin: RNPlugin, packet: Packet, guard: () => void): Promise<Reply> {
  switch (packet.kind) {
    case 'read': return read(plugin, packet.spec);
    case 'move': return move(plugin, packet, guard);
    case 'insert': return insert(plugin, packet, guard);
    case 'ping': return {version: VERSION, environment: /Electron/i.test(navigator.userAgent) ? 'desktop' : 'web'};
    case 'reload':
      if (window.self === window.top || location.origin !== 'http://localhost:' + PORT) {
        throw new Error('Toggle the plugin off and on in RemNote instead.');
      }
      guard();
      setTimeout(() => location.reload(),120);
      return {reloading:true};
    default: throw new Error('Unsupported request. Check the bridge version.');
  }
}

let end: (() => void) | undefined;

// The built-in Document power-up is a stable Rem in this knowledge base.
// Its ID identifies receipts without requiring the separate KnowledgeBaseInfo scope.
async function identity(plugin: RNPlugin) {
  const document = await plugin.powerup.getPowerupByCode('o');
  if (!document?._id) throw new Error('Document power-up unavailable. Open your knowledge base and reload.');
  return document._id;
}

async function activate(plugin: RNPlugin) {
  end?.();
  let stopped = false;
  let delay = 1000;
  let socket: WebSocket | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let state = 'Waiting for the local bridge';
  let active = false;
  let lastCode = '';
  let key = await plugin.storage.getLocal<string>(storageKey);
  const kb = await identity(plugin);
  const notify = () => plugin.app.toast('RemNote AI Toolkit · ' + state);

  end = () => { stopped = true; clearTimeout(timer); socket?.close(); };
  await plugin.app.registerCommand({id:'toolkit-connection', name:'RemNote AI Toolkit: Connection', action:notify});
  await plugin.app.registerCommand({
    id:'toolkit-repair', name:'RemNote AI Toolkit: Show new pairing code',
    action: async () => {
      key = undefined;
      lastCode = '';
      if (socket && socket.readyState < 2) socket.close();
      else { clearTimeout(timer); connect(); }
    }
  });

  function connect() {
    if (stopped) return;
    if (active) { timer = setTimeout(connect,1000); return; }
    const ws = new WebSocket('ws://localhost:' + PORT + '/plugin');
    socket = ws;
    const send = (data: unknown) => ws.send(JSON.stringify(data));
    const nonce = random();
    const secret = key ?? random();
    let verified = false;
    let challenge = '';
    let accepted = false;
    const guard = () => {
      if (stopped || ws !== socket || ws.readyState !== WebSocket.OPEN) throw new Error('Connection closed.');
    };
    ws.onclose = () => {
      if (stopped || ws !== socket) return;
      state = 'Disconnected. Start the bridge and check the connection.';
      timer = setTimeout(connect, delay);
      delay = Math.min(delay * 2, 15000);
    };
    ws.onmessage = async event => {
      if (stopped || ws !== socket) return;
      try {
        const msg = JSON.parse(event.data);
        if (!challenge && msg.type === 'hello' && /^[a-f0-9]{64}$/.test(msg.challenge)) {
          challenge = msg.challenge + ':' + nonce;
          if (!key) {
            const code = (await hash('pair:' + secret)).slice(0, 8).toUpperCase();
            state = 'Pairing code ' + code;
            send({type:'offer', secret, nonce});
            if (lastCode !== code) { lastCode = code; await notify(); }
          } else {
            send({type:'auth', nonce, proof:await proof(secret, 'plugin:' + challenge)});
          }
          return;
        }
        if (!verified && msg.type === 'unknown') {
          state = 'Pairing not recognized. Run “Show new pairing code” in RemNote.';
          return;
        }
        if (!accepted && msg.type === 'accept' && challenge &&
            msg.proof === await proof(secret, 'host:' + challenge)) {
          accepted = true;
          send({type:'ready', kb:await hash(kb), version:VERSION});
          return;
        }
        if (!verified && accepted && msg.type === 'connected') {
          verified = true;
          delay = 1000;
          state = 'Connected · ' + VERSION;
          if (!key) {
            await plugin.storage.setLocal(storageKey, secret);
            key = secret;
          }
          if (lastCode) { lastCode = ''; await notify(); }
          return;
        }
        if (!verified || msg.type !== 'call' || active) return ws.close();
        active = true;
        try {
          if (await identity(plugin) !== kb) throw new Error('Knowledge base changed.');
          guard();
          const value = await execute(plugin, msg.packet, guard);
          // Avoid a single huge WebSocket frame on long outlines. The host
          // checks offsets and the final count before exposing any rows.
          if ('rows' in value && value.rows.length > 128) {
            for (let offset=0;offset<value.rows.length;offset+=128) {
              while (ws.bufferedAmount > 2 * 1024 * 1024) {
                guard();
                await new Promise(resolve => setTimeout(resolve,10));
              }
              guard();
              send({type:'rows',id:msg.id,offset,rows:value.rows.slice(offset,offset+128)});
            }
            send({type:'result',id:msg.id,count:value.rows.length});
          } else send({type:'result', id:msg.id, value});
        } catch (error) {
          send({type:'result', id:msg.id, error:error instanceof Error ? error.message : 'RemNote call failed.'});
        } finally { active = false; }
      } catch { ws.close(); }
    };
  }
  connect();
}

declareIndexPlugin(activate, async () => end?.());
