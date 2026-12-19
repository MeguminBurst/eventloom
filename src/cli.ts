import { readFileSync } from 'node:fs'
import { Ledger, total, available, type Ref } from './ledger.ts'
const [file, mode = 'verify', ...args] = process.argv.slice(2)
const help = 'node dist/eventloom.mjs LOG.json [verify | replay b0@10 | diff b0@14 b1@14]'
function point(s: string): Ref {
  const m = /^(b\d+)@(\d+)$/.exec(s)
  if (!m) throw Error('请使用 b0@8 格式指定分支和版本')
  return { branch: m[1], version: Number(m[2]) }
}
function run() {
  const journal = Ledger.parse(readFileSync(file, 'utf8'))
  if (mode === 'verify' && !args.length)
    return { events: journal.count, streams: journal.all(), valid: true }
  if (mode === 'replay' && args.length === 1) {
    const ref = point(args[0]),
      result = journal.replay(ref),
      sum = total(result.state)
    return { ref, ...result, total: { ...sum, available: available(sum) } }
  }
  if (mode === 'diff' && args.length === 2) return journal.compare(point(args[0]), point(args[1]))
  throw Error(help)
}
if (file === '--help') console.log(help)
else
  try {
    if (!file) throw Error(help)
    console.log(JSON.stringify(run(), null, 2))
  } catch (error) {
    console.error((error as Error).message)
    process.exitCode = 1
  }
