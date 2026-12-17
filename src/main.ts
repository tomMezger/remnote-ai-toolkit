import { start } from './server.js';
import { settings, url } from './local.js';

async function request(method: string, args: unknown) {
  const response = await fetch(url + '/rpc', {
    method:'POST', redirect:'error',
    headers:{'Content-Type':'application/json', Authorization:'Bearer ' + settings().token},
    body:JSON.stringify({method,args})
  });
  const result = await response.json() as {error?: string};
  if (!response.ok) throw new Error(result.error || 'Local request failed.');
  return result;
}

const [method = 'status', value] = process.argv.slice(2);
try {
  if (method === 'serve') start();
  else {
    const args = method === 'pair' ? {code:value} : JSON.parse(value || '{}');
    console.log(JSON.stringify(await request(method, args)));
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Command failed.');
  process.exitCode = 1;
}
