export const catalog = [
  { code: 'SEA', title: '海风来信', ink: '#39745f' },
  { code: 'INK', title: '旧城照相馆', ink: '#bb6548' },
  { code: 'HILL', title: '无声的山', ink: '#5a61a1' },
  { code: 'DAY', title: '一日三餐', ink: '#bd8a33' },
] as const
export const actions = {
  receive: '到货',
  hold: '预留',
  release: '解锁',
  collect: '取书',
  sell: '售出',
  refund: '退回',
  discard: '报损',
} as const
export type Code = (typeof catalog)[number]['code']
export type Kind = keyof typeof actions
export type Command = Readonly<{
  code: Code
  kind: Kind
  units: number
  actor: string
  note: string
  when: string
}>
export type Entry = Command & Readonly<{ id: string; version: number }>
export type Stock = Readonly<{ onHand: number; held: number; sold: number; lost: number }>
export type View = Readonly<Record<Code, Stock>>
export type Ref = Readonly<{ branch: string; version: number }>
export type StreamInfo = Readonly<{ id: string; name: string; base: Ref | null; head: number }>
type Checkpoint = Readonly<{ version: number; state: View }>
type Stream = { id: string; name: string; base: Ref | null; events: Entry[]; snapshots: Checkpoint[] }
export const TOTAL_LIMIT = 5000
const BRANCH_LIMIT = 24
const POINT_LIMIT = 200
const root = 'b0'
const zero: Stock = Object.freeze({ onHand: 0, held: 0, sold: 0, lost: 0 })
export const empty: View = Object.freeze({ SEA: zero, INK: zero, HILL: zero, DAY: zero })
export const available = (s: Stock) => s.onHand - s.held
export function total(view: View): Stock {
  return Object.values(view).reduce(
    (v, s) => ({
      onHand: v.onHand + s.onHand,
      held: v.held + s.held,
      sold: v.sold + s.sold,
      lost: v.lost + s.lost,
    }),
    zero,
  )
}
export const book = (code: Code) => catalog.find((c) => c.code === code)!
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message)
}
function version(v: number, head: number) {
  check(Number.isInteger(v) && v >= 0 && v <= head, '版本超出范围，请填写 0 至 ' + head + ' 的整数')
}
function short(t: unknown, max: number) {
  return typeof t === 'string' && t.length <= max && !/[\u0000-\u001f\u007f]/.test(t)
}
export function parseCommand(raw: unknown): Command {
  check(raw && typeof raw === 'object' && !Array.isArray(raw), '事件格式错误')
  const { code, kind, units, note, actor, when } = raw as Command
  check(
    catalog.some((c) => c.code === code),
    '书目编号不存在',
  )
  check(typeof kind === 'string' && Object.hasOwn(actions, kind), '未知事件类型')
  check(Number.isInteger(units) && units > 0 && units <= 100000, '数量应为 1 到 100000 的整数')
  check(short(actor, 28) && actor.trim(), '请填写操作人，最多 28 个字符')
  check(short(note, 100), '备注最多 100 个字符，不支持换行')
  check(
    typeof when === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(when) &&
      Number.isFinite(Date.parse(when)) &&
      new Date(when).toISOString() === when,
    '需要标准 UTC 时间',
  )
  return { code, kind, units, actor, note, when }
}
// The fold is deterministic. Wall time is metadata and never reorders committed entries.
function apply(state: View, e: Command): View {
  const row = { ...state[e.code] },
    n = e.units
  switch (e.kind) {
    case 'receive':
      row.onHand += n
      break
    case 'hold':
      row.held += n
      break
    case 'release':
      row.held -= n
      break
    case 'collect':
      row.held -= n
      row.onHand -= n
      row.sold += n
      break
    case 'sell':
      row.onHand -= n
      row.sold += n
      break
    case 'refund':
      row.sold -= n
      row.onHand += n
      break
    case 'discard':
      row.onHand -= n
      row.lost += n
      break
  }
  check(row.held >= 0, '预留不足，无法解锁或取书')
  check(row.sold >= 0, '退回数量超过已售数量')
  check(available(row) >= 0, '可售库存不足，已预留的书不能再次售出或报损')
  return Object.freeze({ ...state, [e.code]: Object.freeze(row) })
}
export const transition = (state: View, command: Command) => apply(state, parseCommand(command))
export class Conflict extends Error {
  readonly actual: number
  readonly expected: number
  constructor(expected: number, actual: number) {
    super('版本冲突。草稿基于 v' + expected + '，当前已到 v' + actual + '。本次提交未写入。')
    this.name = 'Conflict'
    this.actual = actual
    this.expected = expected
  }
}
export class Ledger {
  #streams = new Map<string, Stream>()
  #writes = 0
  #points = 0
  constructor() {
    this.#streams.set(root, { id: root, name: '主线', base: null, events: [], snapshots: [] })
  }
  #find(id: string) {
    const stream = this.#streams.get(id)
    check(stream, '找不到分支 ' + id)
    return stream
  }
  get count() {
    return this.#writes
  }
  info(id: string): StreamInfo {
    const { name, base, events } = this.#find(id)
    return { id, name, base, head: events.length }
  }
  all() {
    return [...this.#streams.keys()].map((id) => this.info(id))
  }
  history(id: string): readonly Entry[] {
    return this.#find(id).events.slice()
  }
  points(id: string): Checkpoint[] {
    return this.#find(id).snapshots.slice()
  }
  fork(at: Ref, name: string) {
    const parent = this.#find(at.branch)
    version(at.version, parent.events.length)
    check(this.#streams.size < BRANCH_LIMIT, '分支数量已达上限')
    check(short(name, 24) && name.trim(), '请输入 1 至 24 字符的分支名称')
    check(!this.all().some((s) => s.name === name.trim()), '已存在同名分支')
    const id = 'b' + this.#streams.size
    const base = Object.freeze({ branch: at.branch, version: at.version })
    this.#streams.set(id, {
      id,
      name: name.trim(),
      base,
      events: parent.events.slice(0, at.version),
      snapshots: [],
    })
    return id
  }
  #closest(id: string, v: number): Checkpoint {
    const stream = this.#find(id)
    // A child only inherits the exact prefix at the fork point.
    let best = stream.base
      ? this.#closest(stream.base.branch, Math.min(stream.base.version, v))
      : { version: 0, state: empty }
    for (const p of stream.snapshots) if (p.version <= v && p.version > best.version) best = p
    return best
  }
  replay(at: Ref, useSnapshots = true) {
    const s = this.#find(at.branch)
    version(at.version, s.events.length)
    const cp = useSnapshots ? this.#closest(at.branch, at.version) : { version: 0, state: empty }
    let state = cp.state
    for (let n = cp.version; n < at.version; n++) state = apply(state, s.events[n])
    return { state, checkpoint: cp.version, folded: at.version - cp.version }
  }
  append(at: Ref, input: Command): Entry {
    const s = this.#find(at.branch),
      expected = at.version
    if (s.events.length !== expected) throw new Conflict(expected, s.events.length)
    check(this.count < TOTAL_LIMIT, '事件总数已达上限')
    const command = parseCommand(input)
    const previous = s.events.at(-1)
    const prior = previous ? this.#states.get(previous)! : empty
    const state = apply(prior, command)
    const event = Object.freeze({ ...command, id: s.id + '/' + (expected + 1), version: expected + 1 })
    this.#states.set(event, state)
    s.events.push(event)
    this.#writes++
    return event
  }
  // Immutable projections back the chart and command checks. Replay ignores this cache.
  #states = new WeakMap<Entry, View>()
  trace(id: string) {
    return [empty, ...this.#find(id).events.map((e) => this.#states.get(e)!)]
  }
  checkpoint(at: Ref) {
    const s = this.#find(at.branch)
    version(at.version, s.events.length)
    check(at.version > 0, '初始状态无需创建快照')
    check(!s.snapshots.some((p) => p.version === at.version), '该版本已有快照')
    check(this.#points < POINT_LIMIT, '快照数量已达上限')
    const cp = Object.freeze({ version: at.version, state: this.replay(at, false).state })
    s.snapshots.push(cp)
    this.#points++
    return cp
  }
  compare(a: Ref, b: Ref) {
    const left = this.replay(a).state,
      right = this.replay(b).state
    const one = this.#find(a.branch).events,
      two = this.#find(b.branch).events
    let common = 0
    while (common < Math.min(a.version, b.version) && one[common].id === two[common].id) common++
    const changes = catalog.map(({ code }) => {
      const prev = left[code],
        next = right[code]
      return {
        code,
        prev,
        next,
        delta: {
          onHand: next.onHand - prev.onHand,
          held: next.held - prev.held,
          available: available(next) - available(prev),
          sold: next.sold - prev.sold,
          lost: next.lost - prev.lost,
        },
      }
    })
    return {
      a,
      b,
      common,
      changes,
      leftOnly: one.slice(common, a.version),
      rightOnly: two.slice(common, b.version),
    }
  }
  export() {
    return {
      format: 'eventloom/v1',
      streams: [...this.#streams.values()].map(({ id, name, base, events, snapshots }) => ({
        id,
        name,
        base,
        events: events.slice(base?.version ?? 0),
        snapshots: snapshots.slice(),
      })),
    }
  }
  static parse(text: string) {
    check(text.length <= 8000000, '文件太大')
    const raw = JSON.parse(text)
    check(
      raw?.format === 'eventloom/v1' &&
        Array.isArray(raw.streams) &&
        raw.streams.length >= 1 &&
        raw.streams.length <= BRANCH_LIMIT,
      '请选择 EventLoom v1 日志文件',
    )
    const ledger = new Ledger()
    for (const [i, s] of raw.streams.entries()) {
      check(
        s && s.id === 'b' + i && Array.isArray(s.events) && Array.isArray(s.snapshots),
        '分支结构或顺序不合法',
      )
      if (i === 0) check(s.base === null && s.name === '主线', '缺少主线')
      else {
        check(
          typeof s.base?.branch === 'string' && typeof s.name === 'string' && s.name.trim() === s.name,
          '缺少分支来源或名称无效',
        )
        ledger.fork(s.base, s.name)
      }
      for (const event of s.events) {
        const v = ledger.info(s.id).head
        const committed = ledger.append({ branch: s.id, version: v }, event)
        check(
          committed.version === event.version && committed.id === event.id,
          '事件编号不连续或分支前缀不一致',
        )
      }
      for (const snap of s.snapshots) {
        check(snap?.state && typeof snap.state === 'object', '缺少快照状态')
        const cp = ledger.checkpoint({ branch: s.id, version: snap.version })
        for (const { code } of catalog) {
          const stored = snap.state[code]
          check(
            stored && Object.entries(cp.state[code]).every(([key, val]) => stored[key] === val),
            '快照 v' + snap.version + ' 与完整回放不一致',
          )
        }
      }
    }
    return ledger
  }
}
