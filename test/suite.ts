import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  Conflict,
  Ledger,
  available,
  empty,
  total,
  transition,
  catalog,
  actions,
  type Command,
  type Kind,
} from '../src/ledger.ts'
import { example } from '../src/example.ts'

const ref = (version: number, branch = 'b0') => ({ version, branch })
const command = (kind: Kind = 'receive', units = 10): Command => ({
  kind,
  units,
  code: 'SEA',
  actor: 'A',
  note: 'Test',
  when: '2026-09-05T10:00:00.000Z',
})
const data = (l: Ledger) => JSON.stringify(l.export())
test('replay v0 is empty and v14 reconstructs all counters', () => {
  const l = example()
  assert.deepEqual(l.replay(ref(0)).state, empty)
  const end = total(l.replay(ref(14)).state)
  assert.deepEqual(end, { onHand: 78, held: 2, sold: 32, lost: 2 })
  assert.equal(available(end), 76)
  assert.equal(l.count, 20)
})
test('reservation, pickup, release and refund semantics', () => {
  let s = transition(empty, command())
  s = transition(s, command('hold', 7))
  assert.equal(available(s.SEA), 3)
  s = transition(s, command('collect', 5))
  assert.equal(available(s.SEA), 3)
  s = transition(s, command('release', 1))
  s = transition(s, command('refund', 2))
  s = transition(s, command('discard', 1))
  assert.deepEqual(s.SEA, { onHand: 6, held: 1, sold: 3, lost: 1 })
})
test('sale cannot consume held stock and failed events are atomic', () => {
  const l = new Ledger()
  l.append(ref(0), command())
  l.append(ref(1), command('hold', 8))
  const before = data(l)
  for (const k of ['sell', 'discard', 'hold', 'refund'] as const)
    assert.throws(() => l.append(ref(2), command(k, 3)))
  for (const k of ['collect', 'release'] as const) assert.throws(() => l.append(ref(2), command(k, 9)))
  assert.equal(data(l), before)
})
test('stale submit returns explicit expected and actual versions, then retries once', () => {
  const l = new Ledger()
  l.append(ref(0), command())
  assert.throws(
    () => l.append(ref(0), command()),
    (e: unknown) => e instanceof Conflict && e.expected === 0 && e.actual === 1,
  )
  assert.equal(l.count, 1)
  l.append(ref(1), command())
  assert.equal(l.count, 2)
})
test('older recorded times never reorder an append', () => {
  const l = new Ledger()
  l.append(ref(0), command())
  l.append(ref(1), { ...command('sell', 3), when: '2020-01-01T00:00:00.000Z' })
  assert.equal(l.replay(ref(2)).state.SEA.onHand, 7)
})
test('invalid commands do not mutate an empty stream', () => {
  const l = new Ledger()
  for (const patch of [
    { units: 0 },
    { units: 1.5 },
    { units: 100001 },
    { actor: ' ' },
    { note: 'x'.repeat(101) },
    { when: '2026-02-29T04:01:00.000Z' },
    { code: 'abc' },
    { kind: 'constructor' },
  ]) {
    assert.throws(() => l.append(ref(0), { ...command(), ...patch } as Command))
  }
  assert.equal(l.count, 0)
})
test('saved snapshots reduce the fold and cannot cross the branch point', () => {
  const l = example()
  assert.equal(l.replay(ref(14)).folded, 4)
  assert.equal(l.replay(ref(14, 'b1')).folded, 9)
  l.checkpoint(ref(13))
  assert.equal(l.replay(ref(14)).folded, 1)
  assert.equal(l.replay(ref(14, 'b1')).checkpoint, 5)
  assert.throws(() => l.checkpoint(ref(13)))
  assert.throws(() => l.checkpoint(ref(0)))
})
test('branch prefixes stay isolated after divergent writes', () => {
  const l = example()
  const other = l.fork(ref(3, 'b1'), 'child')
  l.append(ref(3, other), command('sell', 2))
  assert.equal(l.history(other)[2].id, 'b0/3')
  assert.equal(l.history(other)[3].id, 'b2/4')
  assert.equal(l.replay(ref(3, 'b1')).state.SEA.onHand, 24)
  assert.equal(l.replay(ref(4, other)).state.SEA.onHand, 22)
  assert.equal(l.compare(ref(4, other), ref(7)).common, 3)
  assert.equal(Ledger.parse(data(l)).count, 21)
})
test('compare includes deltas, shared prefix, and both unique paths', () => {
  const diff = example().compare(ref(14), ref(14, 'b1'))
  assert.equal(diff.common, 8)
  assert.equal(diff.leftOnly.length, 6)
  assert.equal(diff.rightOnly.length, 6)
  assert.deepEqual(diff.changes[0].delta, { onHand: 11, held: -2, available: 13, sold: -11, lost: 0 })
})
test('identical event payloads on separate branches remain distinct writes', () => {
  const l = new Ledger(),
    id = l.fork(ref(0), 'Test')
  l.append(ref(0), command())
  l.append(ref(0, id), command())
  const diff = l.compare(ref(1), ref(1, id))
  assert.equal(diff.common, 0)
  assert.equal(diff.changes[0].delta.available, 0)
})
test('history objects and materialized states cannot be edited', () => {
  const l = example()
  assert.throws(() => Object.assign(l.history('b0')[0], { actor: 'Z' }))
  assert.throws(() => Object.assign(l.replay(ref(5)).state.SEA, { held: 1000 }))
  assert.throws(() => Object.assign(l.info('b1').base!, { version: 0 }))
})
test('bad versions and duplicate branch names are rejected', () => {
  const l = example()
  for (const n of [-1, 1.5, 15]) assert.throws(() => l.replay(ref(n)))
  assert.throws(() => l.fork(ref(2), '主线'))
  assert.throws(() => l.fork(ref(16), 'invalid'))
})
test('export contains suffixes only and reload reproduces every version', () => {
  const l = example(),
    copy = Ledger.parse(data(l))
  assert.equal(copy.export().streams[1].events.length, 6)
  assert.equal(data(copy), data(l))
  for (const s of l.all())
    for (let i = 0; i <= s.head; i++) {
      const p = ref(i, s.id)
      assert.deepEqual(copy.replay(p).state, l.replay(p, false).state)
    }
})
test('tampered projection, non-contiguous event, and invalid branch parent are refused', () => {
  const raw = data(example())
  const a = JSON.parse(raw)
  a.streams[0].snapshots[0].state.SEA.onHand++
  assert.throws(() => Ledger.parse(JSON.stringify(a)), /快照/)
  const b = JSON.parse(raw)
  b.streams[0].events[0].version = 2
  assert.throws(() => Ledger.parse(JSON.stringify(b)), /编号/)
  const c = JSON.parse(raw)
  c.streams[1].base.branch = 'b1'
  assert.throws(() => Ledger.parse(JSON.stringify(c)))
})
test('seeded property test across 60 independent logs and random forks', () => {
  let seed = 202617
  const rand = (n: number) => (seed = (seed * 16807) % 2147483647) % n
  for (let run = 0; run < 60; run++) {
    const l = new Ledger()
    for (let n = 0; n < 70; n++) {
      const info = l.all()[rand(l.all().length)]
      const point = ref(info.head, info.id)
      if (n % 19 === 0) l.fork(ref(rand(info.head + 1), info.id), 'Fork ' + n)
      const code = catalog[rand(catalog.length)].code
      const kind = (Object.keys(actions) as Kind[])[rand(7)]
      const units = 1 + rand(5)
      const stock = l.replay(point).state[code]
      const allowed =
        kind === 'receive' ||
        (kind === 'refund'
          ? stock.sold
          : kind === 'release' || kind === 'collect'
            ? stock.held
            : available(stock)) >= units
      const e = { ...command(kind, units), code }
      if (allowed) l.append(point, e)
      else {
        assert.throws(() => l.append(point, e))
        l.append(point, { ...e, kind: 'receive' })
      }
      if (n % 14 === 0) l.checkpoint(ref(info.head + 1, info.id))
    }
    const copy = Ledger.parse(data(l))
    for (const s of l.all())
      for (const [v, state] of l.trace(s.id).entries()) {
        const at = ref(v, s.id)
        assert.deepEqual(state, l.replay(at, false).state)
        assert.deepEqual(state, copy.replay(at).state)
        const inbound = l
          .history(s.id)
          .slice(0, v)
          .filter((e) => e.kind === 'receive')
          .reduce((n, e) => n + e.units, 0)
        const t = total(state)
        assert.equal(t.onHand + t.sold + t.lost, inbound)
        assert.ok(available(t) >= 0)
      }
  }
})
test('CLI verifies, reconstructs, compares and fails invalid inputs', () => {
  const cli = (...args: string[]) =>
    spawnSync(process.execPath, ['dist/eventloom.mjs', 'examples/bookstore.json', ...args], {
      encoding: 'utf8',
    })
  assert.equal(JSON.parse(cli('verify').stdout).events, 20)
  assert.equal(JSON.parse(cli('replay', 'b0@14').stdout).total.available, 76)
  assert.equal(JSON.parse(cli('diff', 'b0@14', 'b1@14').stdout).common, 8)
  assert.equal(cli('replay', 'b1@100').status, 1)
})
