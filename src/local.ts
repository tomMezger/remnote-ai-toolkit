import { randomBytes, timingSafeEqual } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { PORT } from './model.js';

export const home = process.env.RN_TOOLKIT_HOME || join(homedir(), '.remnote-ai-toolkit');
export const url = 'http://127.0.0.1:' + PORT;
export const random = () => randomBytes(32).toString('hex');
export function equal(a: unknown, b: string): boolean {
  return typeof a === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) &&
    timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export function saveLocal(file: string, value: unknown) {
  const temp = file + '.' + random() + '.tmp';
  writeFileSync(temp, JSON.stringify(value), {mode:0o600, flag:'wx', flush:true});
  renameSync(temp, file);
}

export function settings(create = false): {token: string; peer?: string} {
  const file = join(home, 'client.json');
  if (create && !existsSync(file)) {
    mkdirSync(home, {recursive:true, mode:0o700});
    writeFileSync(file, JSON.stringify({token:random()}), {mode:0o600, flag:'wx', flush:true});
  }
  if (!existsSync(file)) throw new Error('Start the local bridge first.');
  const value = JSON.parse(readFileSync(file, 'utf8'));
  if (!/^[a-f0-9]{64}$/.test(value.token)) throw new Error('Invalid local configuration.');
  return value;
}

export function pin(peer: string) {
  saveLocal(join(home, 'client.json'), {...settings(), peer});
}
