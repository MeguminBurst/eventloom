import {
  actions,
  available,
  book,
  catalog,
  total,
  type Entry,
  type View,
  type Stock,
  type Ledger,
  type Ref,
} from './ledger.ts'
export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
export const esc = (s: unknown) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
const signed = (n: number) => (n > 0 ? '+' + n : n < 0 ? '−' + Math.abs(n) : '0')
const color = (n: number) => (n > 0 ? 'green' : n < 0 ? 'orange' : 'same')
const when = (e: Entry) => e.when.slice(11, 16)
function delta(e: Entry) {
  const d =
    { hold: -1, release: 1, sell: -1, collect: -1, refund: 1, discard: -1, receive: 1 }[e.kind] * e.units
  return `<span class="qty ${color(d)}">${e.kind === 'hold' || e.kind === 'release' ? '锁定 ' + (e.kind === 'hold' ? '+' : '−') + e.units : signed(d)}</span>`
}
export function eventRow(e: Entry) {
  return `<code>v${e.version}</code><span class="mark ${e.kind}"></span><div><b>${actions[e.kind]} <span>${book(e.code).title}</span></b><small>${when(e)} UTC　·　${esc(e.actor)}</small></div>${delta(e)}`
}
export function rows(entries: readonly Entry[], filter: string) {
  return (
    entries
      .filter((e) => !filter || e.code === filter)
      .toReversed()
      .map((e) => `<button data-version="${e.version}" class="event">${eventRow(e)}</button>`)
      .join('') || '<p class="empty">当前没有匹配的事件。</p>'
  )
}
export function paintChart(trace: View[], version: number) {
  const width = 780
  const points = trace.map(total)
  const top = Math.max(1, ...points.map((p) => p.onHand))
  const end = trace.length - 1
  const x = (i: number) => (width * i) / (end || 1),
    y = (n: number) => 114 - (100 * n) / top
  const path = (value: (v: Stock) => number) =>
    points.map((p, i) => `${i ? 'H' + x(i) + 'V' : 'M0 '}${y(value(p))}`).join(' ')
  const onHand = path((s) => s.onHand),
    av = path(available)
  const circles = points
    .map((p, i) => {
      if (i !== version && i % Math.ceil(points.length / 28) !== 0) return ''
      return `<circle cx="${x(i)}" cy="${y(available(p))}" r="${i === version ? 5 : 2.7}" fill="#d8f5a0" stroke="#242441" stroke-width="1.5"/>`
    })
    .join('')
  $('plot').innerHTML =
    `<defs><linearGradient id="wash" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#9687ea" stop-opacity=".26"/><stop offset="100%" stop-color="#8777de" stop-opacity=".02"/></linearGradient></defs>
 <path d="M0 14H780 M0 64H780 M0 114H780" stroke="#5e5b75" stroke-dasharray="3 6" fill="none"/>
 <path d="${onHand} V114H0Z" fill="url(#wash)"/><path d="${onHand}" stroke="#bcafff" stroke-width="2.2" fill="none"/>
 <path d="${av}" stroke="#d8f5a0" stroke-width="2.4" fill="none"/>
 <path d="M${x(version)} 0V118" stroke="#fff" stroke-dasharray="4 4"/>${circles}
 <rect x="${x(version) + 2}" y="0" width="${Math.max(0, width - x(version) - 2)}" height="118" fill="#222237" opacity=".6"/>`
}
export function metricValues(view: View) {
  const v = total(view)
  return [
    ['在库', v.onHand],
    ['预留', v.held],
    ['可售', available(v)],
    ['已售', v.sold],
    ['报损', v.lost],
  ]
    .map(([t, value]) => `<div><span>${t}</span><strong>${value}</strong></div>`)
    .join('')
}
function nameTag(code: (typeof catalog)[number]) {
  return `<span class="book" style="--book:${code.ink}"></span>${code.title}`
}
export function stocks(view: View) {
  return `<table><thead><tr><th>书名</th><th>在库</th><th>预留</th><th>可售</th></tr></thead><tbody>${catalog
    .map((code) => {
      const s = view[code.code]
      return `<tr><td>${nameTag(code)}</td><td>${s.onHand}</td><td>${s.held}</td><td><b>${available(s)}</b></td></tr>`
    })
    .join('')}</tbody></table>`
}
export function detail(entry: Entry | undefined, prev: View, current: View) {
  if (!entry) return '<p class="empty">v0 是空库存状态。选择下一条事件即可查看变化。</p>'
  const a = prev[entry.code],
    b = current[entry.code]
  return `<div class="line"><b>${actions[entry.kind]} · ${book(entry.code).title}</b><div class="push"></div>${delta(entry)}</div>
 <p>${esc(entry.note || '无备注')}</p>
 <small>${esc(entry.actor)}　·　${entry.when.slice(0, 10)}　${when(entry)} UTC</small>
 <div class="changes">${[
   ['在库', a.onHand, b.onHand],
   ['预留', a.held, b.held],
   ['可售', available(a), available(b)],
   ['已售', a.sold, b.sold],
   ['报损', a.lost, b.lost],
 ]
   .filter(([, left, right]) => left !== right)
   .map(([k, l, r]) => `<div><span>${k}</span><code>${l} → <b>${r}</b></code></div>`)
   .join('')}</div>`
}
export function diff(ledger: Ledger, a: Ref, b: Ref) {
  const value = ledger.compare(a, b)
  $('diffSummary').textContent =
    `共享至 v${value.common}　·　A 独有 ${value.leftOnly.length} 条，B 独有 ${value.rightOnly.length} 条。下表按 B 减 A 计算。`
  $('diffTable').innerHTML =
    `<table><thead><tr><th>书名</th><th>在库</th><th>预留</th><th>可售</th><th>已售</th><th>报损</th></tr></thead><tbody>${value.changes.map(({ code, delta: d }) => `<tr><td>${nameTag(book(code))}</td>${[d.onHand, d.held, d.available, d.sold, d.lost].map((v) => `<td class="${color(v)}">${signed(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  $('diffEvents').innerHTML = [value.leftOnly, value.rightOnly]
    .map((exclusive, i) => {
      const branch = ledger.info(i ? b.branch : a.branch)
      return `<section class="panel"><h2>${i ? 'B' : 'A'}　${esc(branch.name)}　·　独有事件</h2><div class="exclusive">${exclusive.map((e) => `<button class="event" data-v="${e.version}" data-branch="${branch.id}">${eventRow(e)}</button>`).join('') || '<p class="empty">没有独有事件。</p>'}</div></section>`
    })
    .join('')
}
