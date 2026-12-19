import { build } from 'esbuild'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { example } from '../src/example.ts'
import { Ledger } from '../src/ledger.ts'
for (const p of ['dist', 'examples']) mkdirSync(p, { recursive: true })
const js = (
  await build({
    entryPoints: ['src/app.ts'],
    write: false,
    format: 'iife',
    bundle: true,
    minify: true,
    charset: 'utf8',
    target: 'es2022',
  })
).outputFiles[0].text
const page = readFileSync('src/index.html', 'utf8')
  .replace('<!--css-->', () => '<style>' + readFileSync('src/styles.css', 'utf8') + '</style>')
  .replace('<!--app-->', () => '<script>' + js.replace(/<\/script/gi, '<\\/script') + '</script>')
writeFileSync('dist/EventLoom.html', page)
writeFileSync('examples/bookstore.json', JSON.stringify(example().export(), null, 2) + '\n')
writeFileSync('examples/empty.json', JSON.stringify(new Ledger().export(), null, 2) + '\n')
await build({
  entryPoints: ['src/cli.ts'],
  outfile: 'dist/eventloom.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  charset: 'utf8',
})
