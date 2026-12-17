import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { PORT, VERSION } from './model.js';

export type Response = {
  rows?:unknown[]; cursor?:string|null; total?:number; offset?:number; html?:string;
  version?:string; connected?:boolean; busy?:boolean; pending?:number;
  versionMismatch?:boolean; plugin?:{environment:string;version:string};
};
type Request = (method:string,args:unknown) => Promise<Response>;
const file = fileURLToPath(import.meta.url);

// A detached process keeps serving after the short-lived launcher exits.
export async function launch(request:Request) {
  const running = async () => {
    const info = await request('info',{}).catch(() => undefined);
    if (info && info.version !== VERSION) throw new Error('Another version is running. Stop it before upgrading.');
    return info;
  };
  const existing = await running();
  if (existing) return existing;
  const child = spawn(process.execPath,[file,'serve'],{
    windowsHide:true, detached:true, stdio:'ignore'
  });
  let failed = false;
  child.once('error',() => { failed = true; });
  child.unref();
  for (let i=0; i<80; i++) {
    await wait(125);
    const info = await running();
    if (info) return info;
    if (failed || child.exitCode !== null) break;
  }
  throw new Error('Could not start the local bridge. Run serve to check port ' + PORT + ' and file permissions.');
}

export async function setup(request:Request) {
  console.log('\nRemNote AI Toolkit ' + VERSION + '  |  Unofficial local companion\n');
  await launch(request);
  const input = createInterface({input:process.stdin,output:process.stdout});
  try {
    for (;;) {
      const state = await request('info',{});
      if (state.busy) console.log('The bridge is working. Wait for it to finish.');
      else if (state.connected) {
        const status = await request('status',{});
        if (status.plugin) console.log('Connected to RemNote ' + status.plugin.environment + ' with plugin ' + status.plugin.version + '.');
      } else if (state.versionMismatch) {
        console.log('Reload RemNote to finish the update.');
      } else {
        console.log([
          'Local bridge ready. Waiting for RemNote.',
          '1. In RemNote, open Settings > Plugins > Build > Develop from localhost.',
          '2. Enter http://localhost:' + PORT + '/ and select Develop.',
          '3. Check the permissions. Enter the eight characters shown in RemNote below.',
          '   Already installed? Search for RemNote AI Toolkit: Connection in RemNote.',
          state.pending ? 'A plugin is waiting for approval.' : 'Keep RemNote open while using the toolkit.'
        ].join('\n'));
      }
      const answer = (await input.question('\nPairing code, [R]efresh, [C]onfig, [S]top bridge or [Enter] leave running > ')).trim().toUpperCase();
      if (!answer) return;
      if (answer === 'S') {
        await request('stop',{});
        console.log('Bridge stopped.');
        return;
      }
      if (answer === 'C') {
        console.log('\nMCP configuration for this folder (merge with your existing servers)');
        console.log(JSON.stringify({mcpServers:{'remnote-toolkit':{command:process.execPath,args:[file,'mcp']}}},null,2));
        console.log('Add --read-only as the last argument to leave out apply and undo.\n');
      } else if (/^[A-F0-9]{8}$/.test(answer)) {
        try {
          await request('pair',{code:answer});
          for (let i=0;i<20;i++) {
            await wait(150);
            if ((await request('info',{})).connected) break;
          }
        } catch { console.log('No match. Show the current code in RemNote and try again.'); }
      } else if (answer !== 'R') console.log('Choose a listed option or enter a pairing code.');
    }
  } finally { input.close(); }
}
