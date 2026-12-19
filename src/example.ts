import { Ledger, type Code, type Kind } from './ledger.ts'
export function example() {
  const ledger = new Ledger()
  type Fixture = [Code, Kind, number, string, string]
  function add(branch: string, rows: Fixture[]) {
    for (const [code, kind, units, actor, note] of rows) {
      const version = ledger.info(branch).head
      const when = new Date(Date.UTC(2026, 5, 12, 1, version * 26)).toISOString()
      ledger.append({ branch, version }, { code, kind, units, actor, note, when })
    }
  }
  add('b0', [
    ['SEA', 'receive', 24, '林夏', '周末新书到货'],
    ['INK', 'receive', 18, '陈墨', '摄影区补货'],
    ['HILL', 'receive', 36, '林夏', '自然主题书架'],
    ['DAY', 'receive', 16, '陈墨', '生活方式专区'],
    ['SEA', 'hold', 7, '线上商店', '读书会预留'],
    ['INK', 'sell', 5, '收银台', '门店零售'],
    ['HILL', 'hold', 12, '线上商店', '团体订单'],
    ['DAY', 'sell', 8, '收银台', '周末市集'],
    ['SEA', 'collect', 5, '陈墨', '读书会取书'],
    ['HILL', 'release', 4, '线上商店', '部分订单取消'],
    ['INK', 'discard', 2, '林夏', '运输压损'],
    ['HILL', 'collect', 8, '陈墨', '团体取书'],
    ['DAY', 'receive', 18, '林夏', '市集后补货'],
    ['SEA', 'sell', 6, '收银台', '签售活动售出'],
  ])
  ledger.checkpoint({ branch: 'b0', version: 5 })
  ledger.checkpoint({ branch: 'b0', version: 10 })
  add(ledger.fork({ branch: 'b0', version: 8 }, '周末特展'), [
    ['INK', 'receive', 15, '林夏', '摄影师分享会补货'],
    ['INK', 'hold', 10, '线上商店', '预约签售'],
    ['HILL', 'collect', 12, '陈墨', '团体取书'],
    ['SEA', 'release', 7, '线上商店', '活动延期，取消预留'],
    ['INK', 'collect', 10, '陈墨', '线上取货'],
    ['INK', 'refund', 2, '收银台', '顾客退回'],
  ])
  return ledger
}
