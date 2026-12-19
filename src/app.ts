import {
  Ledger,
  Conflict,
  actions,
  available,
  catalog,
  transition,
  type Code,
  type Command,
  type Kind,
  type Ref,
} from './ledger.ts'
import { example } from './example.ts'
import { $, rows, paintChart, metricValues, stocks, detail, diff } from './visual.ts'
const select = (k: string) => $<HTMLSelectElement>(k)
const input = (k: string) => $<HTMLInputElement>(k)
const button = (k: string) => $<HTMLButtonElement>(k)
const dialog = (k: string) => $<HTMLDialogElement>(k)
let ledger = example(),
  branch = 'b0',
  cursor = ledger.info(branch).head
let dirty = false,
  comparing = false,
  clock = 0,
  toast = 0
const locationRef = (): Ref => ({ branch, version: cursor })
const head = () => ledger.info(branch).head
function notice(s: string) {
  $('toast').hidden = false
  $('toast').textContent = s
  clearTimeout(toast)
  toast = window.setTimeout(() => ($('toast').hidden = true), 4000)
}
function stop() {
  clearInterval(clock)
  clock = 0
  $('play').textContent = '▶'
  $('play').setAttribute('aria-label', '播放')
}
function redraw() {
  const { state, checkpoint, folded } = ledger.replay(locationRef())
  const trace = ledger.trace(branch),
    event = ledger.history(branch)[cursor - 1]
  const v = head()
  $('version').textContent = 'v' + cursor + ' / ' + v
  $('metrics').innerHTML = metricValues(state)
  $('caption').textContent = `${checkpoint ? '快照 v' + checkpoint : '初始状态'}　+　回放 ${folded} 条`
  button('checkpoint').disabled = !cursor || checkpoint === cursor
  $('checkpoint').textContent = checkpoint === cursor && cursor ? '✓ 已有快照' : '◇ 保存快照'
  paintChart(trace, cursor)
  $('stock').innerHTML = stocks(state)
  $('eventid').textContent = event?.id ?? 'v0'
  $('detail').innerHTML = detail(event, trace[Math.max(0, cursor - 1)], state)
  const range = input('range')
  range.max = String(v)
  range.value = String(cursor)
  button('prev').disabled = !cursor
  button('next').disabled = button('end').disabled = cursor === v
  button('play').disabled = !v
  $('add').textContent = cursor === v ? '＋ 追加事件' : '在最新版本追加'
  $('events').querySelector('[aria-current]')?.removeAttribute('aria-current')
  const selected = $('events').querySelector<HTMLElement>('[data-version="' + cursor + '"]')
  selected?.setAttribute('aria-current', 'step')
  if (selected) {
    const box = selected.getBoundingClientRect(),
      list = $('events'),
      bounds = list.getBoundingClientRect()
    if (box.top < bounds.top || box.bottom > bounds.bottom)
      list.scrollTop += box.top - bounds.top - (bounds.height - box.height) / 2
  }
}
function reList() {
  const info = ledger.info(branch)
  $('events').innerHTML = rows(ledger.history(branch), select('filter').value)
  $('count').textContent = String(info.head)
  $('origin').textContent = info.base
    ? '分支源于 ' + ledger.info(info.base.branch).name + ' v' + info.base.version
    : '主线　·　顺序按提交版本，时间统一显示为 UTC'
  redraw()
}
function jump(v: number) {
  stop()
  cursor = v
  redraw()
}
function switchTo(id: string, v = ledger.info(id).head) {
  stop()
  branch = id
  cursor = v
  select('branch').value = id
  select('filter').value = ''
  view(false)
  reList()
}
function refreshBranches() {
  for (const k of ['branch', 'a', 'b']) {
    const el = select(k)
    el.replaceChildren(...ledger.all().map((s) => new Option(s.name, s.id)))
  }
  select('branch').value = branch
}
for (const { code, title } of catalog)
  for (const id of ['filter', 'sku']) select(id).add(new Option(title, code))
for (const [code, name] of Object.entries(actions)) select('action').add(new Option(name, code))
select('branch').onchange = () => switchTo(select('branch').value)
select('filter').onchange = reList
$('events').onclick = (ev) => {
  const entry = (ev.target as Element).closest<HTMLElement>('[data-version]')
  if (entry) jump(Number(entry.dataset.version))
}
$('next').onclick = () => jump(Math.min(head(), cursor + 1))
$('prev').onclick = () => jump(Math.max(0, cursor - 1))
$('end').onclick = () => jump(head())
input('range').oninput = () => jump(input('range').valueAsNumber)
$('plot').onclick = (ev) => {
  const bounds = $('plot').getBoundingClientRect()
  jump(Math.min(head(), Math.max(0, Math.round((head() * (ev.clientX - bounds.left)) / bounds.width))))
}
$('play').onclick = () => {
  if (clock) {
    stop()
    return
  }
  if (cursor === head()) jump(0)
  clock = window.setInterval(() => {
    cursor++
    redraw()
    if (cursor >= head()) stop()
  }, 720)
  $('play').textContent = 'Ⅱ'
  $('play').setAttribute('aria-label', '暂停')
}
document.onkeydown = (ev) => {
  if (
    comparing ||
    document.querySelector('dialog[open]') ||
    (ev.target as HTMLElement).matches('input,select') ||
    ev.altKey ||
    ev.ctrlKey ||
    ev.metaKey
  )
    return
  if (ev.key === 'ArrowRight') $('next').click()
  if (ev.key === 'ArrowLeft') $('prev').click()
}
$('checkpoint').onclick = () => {
  stop()
  try {
    ledger.checkpoint(locationRef())
    dirty = true
    redraw()
    notice('已保存 v' + cursor + ' 快照，回放将从最近的可用快照开始。')
  } catch (err) {
    notice((err as Error).message)
  }
}
$('fork').onclick = () => {
  stop()
  $('forkHint').textContent =
    `取自「${ledger.info(branch).name}」v${cursor}。新分支只继承这一版及更早的事件。`
  input('branchName').value = ''
  $('forkError').textContent = ''
  dialog('forkDlg').showModal()
  input('branchName').focus()
}
$('make').onclick = () => {
  try {
    const id = ledger.fork(locationRef(), input('branchName').value)
    dirty = true
    refreshBranches()
    dialog('forkDlg').close()
    switchTo(id)
    notice('已切换到新分支。主线保持原样。')
  } catch (err) {
    $('forkError').textContent = (err as Error).message
  }
}
function readRef(side: string): Ref {
  const id = select(side).value,
    max = ledger.info(id).head
  const v = input(side + 'v')
  v.max = String(max)
  const num = Math.max(0, Math.min(max, Math.trunc(v.valueAsNumber || 0)))
  v.value = String(num)
  return { branch: id, version: num }
}
function updateCompare() {
  diff(ledger, readRef('a'), readRef('b'))
}
function setCompare(left: Ref, right: Ref) {
  select('a').value = left.branch
  select('b').value = right.branch
  input('av').value = String(left.version)
  input('bv').value = String(right.version)
  updateCompare()
}
function view(dual: boolean) {
  comparing = dual
  stop()
  $('workspace').hidden = dual
  $('comparison').hidden = !dual
  $('live').setAttribute('aria-pressed', String(!dual))
  $('compare').setAttribute('aria-pressed', String(dual))
  for (const k of ['fork', 'add', 'inspect']) $(k).hidden = dual
  document.querySelector<HTMLElement>('.branch')!.hidden = dual
  if (dual) {
    const other = ledger.all().find((s) => s.id !== branch)
    setCompare(locationRef(), other ? { branch: other.id, version: other.head } : { branch, version: 0 })
  }
}
$('live').onclick = () => view(false)
$('compare').onclick = () => view(true)
$('swap').onclick = () => setCompare(readRef('b'), readRef('a'))
for (const k of ['a', 'b']) {
  select(k).onchange = () => {
    input(k + 'v').value = String(ledger.info(select(k).value).head)
    updateCompare()
  }
  input(k + 'v').onchange = updateCompare
}
$('diffEvents').onclick = (ev) => {
  const el = (ev.target as HTMLElement).closest<HTMLElement>('[data-branch]')
  if (el) {
    switchTo(el.dataset.branch!, Number(el.dataset.v))
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
}
let draft = locationRef()
function command(): Command {
  return {
    code: select('sku').value as Code,
    kind: select('action').value as Kind,
    units: input('qty').valueAsNumber,
    actor: input('actor').value.trim(),
    note: input('note').value.trim(),
    when: new Date().toISOString(),
  }
}
function preview() {
  try {
    const c = command(),
      base = ledger.replay(draft).state
    const next = transition(base, c)
    $('preview').textContent =
      `草稿预览　·　可售 ${available(base[c.code])} → ${available(next[c.code])} 本`
  } catch (err) {
    $('preview').textContent = (err as Error).message
  }
}
function readLatest() {
  draft = { branch, version: head() }
  $('baseText').textContent =
    `向「${ledger.info(branch).name}」最新版本 v${draft.version} 提交。${cursor === head() ? '' : '要修改历史，请先从之前版本创建分支。'}`
  $('conflict').textContent = ''
  $('refresh').hidden = true
  button('race').disabled = false
  preview()
}
$('add').onclick = () => {
  stop()
  select('action').value = 'sell'
  input('qty').value = '1'
  input('note').value = ''
  select('sku').value = ledger.history(branch)[cursor - 1]?.code ?? 'SEA'
  readLatest()
  dialog('addDlg').showModal()
}
for (const k of ['sku', 'action', 'qty', 'actor', 'note']) $(k).oninput = preview
$('race').onclick = () => {
  try {
    ledger.append(
      { branch, version: head() },
      { ...command(), kind: 'receive', actor: '店员 B', units: 1, note: '模拟并发补货' },
    )
    dirty = true
    button('race').disabled = true
    cursor = head()
    reList()
    $('conflict').textContent = `店员 B 已提交 v${cursor}。试着提交仍基于 v${draft.version} 的草稿。`
  } catch (err) {
    $('conflict').textContent = (err as Error).message
  }
}
$('commit').onclick = () => {
  try {
    ledger.append(draft, command())
    dirty = true
    dialog('addDlg').close()
    switchTo(branch)
    notice('已追加事件 v' + cursor)
  } catch (err) {
    $('conflict').textContent = (err as Error).message
    if (err instanceof Conflict) $('refresh').hidden = false
  }
}
$('refresh').onclick = readLatest
const data = () =>
  JSON.stringify(
    {
      point: locationRef(),
      event: ledger.history(branch)[cursor - 1] ?? null,
      ...ledger.replay(locationRef()),
    },
    null,
    2,
  )
$('inspect').onclick = () => {
  stop()
  $('json').textContent = data()
  dialog('inspectDlg').showModal()
}
function download(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 3000)
}
$('viewExport').onclick = () => download('state-' + branch + '-v' + cursor + '.json', data())
function save() {
  download('eventloom-' + ledger.count + '.json', JSON.stringify(ledger.export(), null, 2))
  dirty = false
}
$('export').onclick = $('backup').onclick = save
function confirmReplace(next: Ledger, title: string) {
  stop()
  $('confirmTitle').textContent = title
  $('confirmText').textContent =
    `即将载入 ${next.count} 条事件、${next.all().length} 个分支。当前页面的日志会被替换。${dirty ? '请先导出尚未保存的更改。' : ''}`
  $('replace').onclick = () => {
    ledger = next
    dirty = false
    branch = 'b0'
    refreshBranches()
    switchTo(branch)
    dialog('confirmDlg').close()
    notice('已载入并验证全部事件和快照。')
  }
  dialog('confirmDlg').showModal()
}
$('reset').onclick = () => confirmReplace(example(), '恢复书店示例')
$('load').onclick = () => {
  stop()
  input('file').click()
}
input('file').onchange = async () => {
  const file = input('file').files?.[0]
  input('file').value = ''
  if (!file) return
  try {
    if (file.size > 8000000) throw Error('仅支持 8 MB 以内的日志')
    const next = Ledger.parse(await file.text())
    confirmReplace(next, '导入 ' + file.name)
  } catch (err) {
    notice('导入失败，已保留原日志。' + (err as Error).message)
  }
}
document
  .querySelectorAll<HTMLButtonElement>('.close')
  .forEach((b) => (b.onclick = () => b.closest('dialog')!.close()))
window.addEventListener('beforeunload', (ev) => {
  if (dirty) {
    ev.preventDefault()
    ev.returnValue = true
  }
})
refreshBranches()
switchTo('b0')
