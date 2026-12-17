import { createHash, createHmac, randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import { equal, pin, random, settings } from './local.js';
import { VERSION, type Channel, type Packet, type Reply, type Row } from './model.js';

type Pending = {ws: WebSocket; accept: () => void};
type Request = {id: string; rows?: Row[]; resolve: (value: Reply) => void; reject: (error: Error) => void};
const valid = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);

// One active session prevents a second tab or knowledge base from stealing a write.
export class Link {
  private offers = new Map<string, Pending>();
  private reserved?: WebSocket;
  private live?: {ws: WebSocket; channel: Channel; request?: Request};
  private versionMismatch = false;

  channel() {
    if (!this.live) throw new Error(this.versionMismatch
      ? 'Plugin version mismatch. Reload RemNote to use the current build.'
      : 'No paired plugin connected. Open RemNote and check the toolkit connection.');
    return this.live.channel;
  }

  status() {
    return {connected: !!this.live, pending: this.offers.size, versionMismatch: this.versionMismatch};
  }

  pair(code: string) {
    const offer = this.offers.get(code.toUpperCase());
    if (!offer || this.live || this.reserved) throw new Error('Open the plugin and use its current pairing code with no other active session.');
    offer.accept();
    return {accepted:true};
  }

  attach(ws: WebSocket) {
    const challenge = random();
    const send = (data: unknown) => ws.send(JSON.stringify(data));
    const close = () => ws.terminate();
    const timeout = setTimeout(close, 300_000);
    let code: string | undefined;
    let newPeer: string | undefined;
    let phase = 'start';
    let alive = true;
    const heartbeat = setInterval(() => {
      if (!alive) return close();
      alive = false;
      ws.ping();
    }, 20_000);
    ws.on('pong', () => {alive = true;});
    ws.on('error', close);
    ws.on('close', () => {
      clearTimeout(timeout);
      clearInterval(heartbeat);
      if (this.reserved === ws) this.reserved = undefined;
      if (code && this.offers.get(code)?.ws === ws) this.offers.delete(code);
      if (this.live?.ws === ws) {
        this.live.request?.reject(new Error('Plugin disconnected. Check the journal before retrying a change.'));
        this.live = undefined;
      }
    });
    ws.on('message', raw => {
      try {
        const m = JSON.parse(raw.toString());
        if (phase === 'start' && valid(m.nonce)) {
          const proof = (key: string, role: string) =>
            createHmac('sha256', key).update(role + ':' + challenge + ':' + m.nonce).digest('hex');
          const approve = (key: string) => {
            if (this.live || this.reserved) return close();
            this.reserved = ws;
            phase = 'accepted';
            if (code) this.offers.delete(code);
            send({type:'accept', proof:proof(key,'host')});
          };
          if (m.type === 'offer' && valid(m.secret)) {
            phase = 'pending';
            code = createHash('sha256').update('pair:' + m.secret).digest('hex').slice(0,8).toUpperCase();
            if (this.offers.has(code)) return close();
            this.offers.set(code, {ws, accept:() => { newPeer = m.secret; approve(m.secret); }});
            return;
          }
          if (m.type === 'auth') {
            phase = 'unknown';
            const key = settings().peer;
            if (key && equal(m.proof, proof(key, 'plugin'))) return approve(key);
            return send({type:'unknown'});
          }
        }
        if (phase === 'accepted' && m.type === 'ready' && valid(m.kb)) {
          if (this.live || this.reserved !== ws) return close();
          this.versionMismatch = m.version !== VERSION;
          if (this.versionMismatch) return close();
          if (newPeer) pin(newPeer);
          this.reserved = undefined;
          clearTimeout(timeout);
          phase = 'ready';
          this.live = {ws, channel:{kb:m.kb, call: packet => this.call(ws, packet)}};
          send({type:'connected'});
          return;
        }
        if (phase === 'ready' && this.live?.ws === ws) {
          const req = this.live.request;
          if (!req || req.id !== m.id) return close();
          if (m.type === 'rows') {
            if (!req.rows || m.offset !== req.rows.length || !Array.isArray(m.rows) || !m.rows.length) return close();
            for (const row of m.rows) req.rows.push(row);
            return;
          }
          if (m.type !== 'result') return close();
          this.live.request = undefined;
          if (m.error) req.reject(new Error(String(m.error).slice(0,500)));
          else if (req.rows?.length || m.count !== undefined) {
            if (!req.rows || m.count !== req.rows.length) req.reject(new Error('Incomplete read. Retry the query.'));
            else req.resolve({rows:req.rows});
          } else req.resolve(m.value);
          return;
        }
        close();
      } catch { close(); }
    });
    send({type:'hello', challenge});
  }

  private call(ws: WebSocket, packet: Packet): Promise<Reply> {
    return new Promise((resolve, reject) => {
      const session = this.live;
      if (!session || session.ws !== ws || session.request || ws.readyState !== 1) {
        return reject(new Error('Connection changed or busy. Check status and the journal.'));
      }
      const id = randomUUID();
      const timer = setTimeout(() => ws.terminate(), 180_000);
      session.request = {
        rows:packet.kind === 'read' ? [] : undefined,
        id, resolve: value => {clearTimeout(timer); resolve(value);},
        reject: error => {clearTimeout(timer); reject(error);}
      };
      ws.send(JSON.stringify({type:'call', id, packet}));
    });
  }
}
