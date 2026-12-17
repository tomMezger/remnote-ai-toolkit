import { build } from 'esbuild';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';

await mkdir('dist/plugin', {recursive:true});
await mkdir('build', {recursive:true});
for (const name of ['index.html', 'manifest.json', 'README.md']) {
  await copyFile('plugin/' + name, 'dist/plugin/' + name);
}
const common = {
  bundle: true, target: 'es2022', metafile: true, legalComments: 'inline',
  define: {'process.env.NODE_ENV': '"production"',
    'process.env.WS_NO_BUFFER_UTIL':'"1"', 'process.env.WS_NO_UTF_8_VALIDATE':'"1"'},
};
const plugin = await build({
  ...common, entryPoints: ['src/plugin/index.ts'], format: 'esm', platform: 'browser',
  minify: true, outfile: 'dist/plugin/index-sandbox.js'
});
await copyFile('dist/plugin/index-sandbox.js', 'dist/plugin/index.js');
const app = await build({
  ...common, entryPoints: ['src/main.ts'], format: 'esm', platform: 'node',
  banner: {js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);"},
  outfile: 'dist/toolkit.mjs'
});
await writeFile('build/inputs.json', JSON.stringify([...new Set([
  ...Object.keys(plugin.metafile.inputs), ...Object.keys(app.metafile.inputs)
])], null, 2));
