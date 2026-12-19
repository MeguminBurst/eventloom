// src/cli.ts
import { readFileSync } from "node:fs";

// src/ledger.ts
var catalog = [
  { code: "SEA", title: "海风来信", ink: "#39745f" },
  { code: "INK", title: "旧城照相馆", ink: "#bb6548" },
  { code: "HILL", title: "无声的山", ink: "#5a61a1" },
  { code: "DAY", title: "一日三餐", ink: "#bd8a33" }
];
var actions = {
  receive: "到货",
  hold: "预留",
  release: "解锁",
  collect: "取书",
  sell: "售出",
  refund: "退回",
  discard: "报损"
};
var TOTAL_LIMIT = 5e3;
var BRANCH_LIMIT = 24;
var POINT_LIMIT = 200;
var root = "b0";
var zero = Object.freeze({ onHand: 0, held: 0, sold: 0, lost: 0 });
var empty = Object.freeze({ SEA: zero, INK: zero, HILL: zero, DAY: zero });
var available = (s) => s.onHand - s.held;
function total(view) {
  return Object.values(view).reduce(
    (v, s) => ({
      onHand: v.onHand + s.onHand,
      held: v.held + s.held,
      sold: v.sold + s.sold,
      lost: v.lost + s.lost
    }),
    zero
  );
}
function check(ok, message) {
  if (!ok) throw Error(message);
}
function version(v, head) {
  check(Number.isInteger(v) && v >= 0 && v <= head, "版本超出范围，请填写 0 至 " + head + " 的整数");
}
function short(t, max) {
  return typeof t === "string" && t.length <= max && !/[\u0000-\u001f\u007f]/.test(t);
}
function parseCommand(raw) {
  check(raw && typeof raw === "object" && !Array.isArray(raw), "事件格式错误");
  const { code, kind, units, note, actor, when } = raw;
  check(
    catalog.some((c) => c.code === code),
    "书目编号不存在"
  );
  check(typeof kind === "string" && Object.hasOwn(actions, kind), "未知事件类型");
  check(Number.isInteger(units) && units > 0 && units <= 1e5, "数量应为 1 到 100000 的整数");
  check(short(actor, 28) && actor.trim(), "请填写操作人，最多 28 个字符");
  check(short(note, 100), "备注最多 100 个字符，不支持换行");
  check(
    typeof when === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(when) && Number.isFinite(Date.parse(when)) && new Date(when).toISOString() === when,
    "需要标准 UTC 时间"
  );
  return { code, kind, units, actor, note, when };
}
function apply(state, e) {
  const row = { ...state[e.code] }, n = e.units;
  switch (e.kind) {
    case "receive":
      row.onHand += n;
      break;
    case "hold":
      row.held += n;
      break;
    case "release":
      row.held -= n;
      break;
    case "collect":
      row.held -= n;
      row.onHand -= n;
      row.sold += n;
      break;
    case "sell":
      row.onHand -= n;
      row.sold += n;
      break;
    case "refund":
      row.sold -= n;
      row.onHand += n;
      break;
    case "discard":
      row.onHand -= n;
      row.lost += n;
      break;
  }
  check(row.held >= 0, "预留不足，无法解锁或取书");
  check(row.sold >= 0, "退回数量超过已售数量");
  check(available(row) >= 0, "可售库存不足，已预留的书不能再次售出或报损");
  return Object.freeze({ ...state, [e.code]: Object.freeze(row) });
}
var Conflict = class extends Error {
  actual;
  expected;
  constructor(expected, actual) {
    super("版本冲突。草稿基于 v" + expected + "，当前已到 v" + actual + "。本次提交未写入。");
    this.name = "Conflict";
    this.actual = actual;
    this.expected = expected;
  }
};
var Ledger = class _Ledger {
  #streams = /* @__PURE__ */ new Map();
  #writes = 0;
  #points = 0;
  constructor() {
    this.#streams.set(root, { id: root, name: "主线", base: null, events: [], snapshots: [] });
  }
  #find(id) {
    const stream = this.#streams.get(id);
    check(stream, "找不到分支 " + id);
    return stream;
  }
  get count() {
    return this.#writes;
  }
  info(id) {
    const { name, base, events } = this.#find(id);
    return { id, name, base, head: events.length };
  }
  all() {
    return [...this.#streams.keys()].map((id) => this.info(id));
  }
  history(id) {
    return this.#find(id).events.slice();
  }
  points(id) {
    return this.#find(id).snapshots.slice();
  }
  fork(at, name) {
    const parent = this.#find(at.branch);
    version(at.version, parent.events.length);
    check(this.#streams.size < BRANCH_LIMIT, "分支数量已达上限");
    check(short(name, 24) && name.trim(), "请输入 1 至 24 字符的分支名称");
    check(!this.all().some((s) => s.name === name.trim()), "已存在同名分支");
    const id = "b" + this.#streams.size;
    const base = Object.freeze({ branch: at.branch, version: at.version });
    this.#streams.set(id, {
      id,
      name: name.trim(),
      base,
      events: parent.events.slice(0, at.version),
      snapshots: []
    });
    return id;
  }
  #closest(id, v) {
    const stream = this.#find(id);
    let best = stream.base ? this.#closest(stream.base.branch, Math.min(stream.base.version, v)) : { version: 0, state: empty };
    for (const p of stream.snapshots) if (p.version <= v && p.version > best.version) best = p;
    return best;
  }
  replay(at, useSnapshots = true) {
    const s = this.#find(at.branch);
    version(at.version, s.events.length);
    const cp = useSnapshots ? this.#closest(at.branch, at.version) : { version: 0, state: empty };
    let state = cp.state;
    for (let n = cp.version; n < at.version; n++) state = apply(state, s.events[n]);
    return { state, checkpoint: cp.version, folded: at.version - cp.version };
  }
  append(at, input) {
    const s = this.#find(at.branch), expected = at.version;
    if (s.events.length !== expected) throw new Conflict(expected, s.events.length);
    check(this.count < TOTAL_LIMIT, "事件总数已达上限");
    const command = parseCommand(input);
    const previous = s.events.at(-1);
    const prior = previous ? this.#states.get(previous) : empty;
    const state = apply(prior, command);
    const event = Object.freeze({ ...command, id: s.id + "/" + (expected + 1), version: expected + 1 });
    this.#states.set(event, state);
    s.events.push(event);
    this.#writes++;
    return event;
  }
  // Immutable projections back the chart and command checks. Replay ignores this cache.
  #states = /* @__PURE__ */ new WeakMap();
  trace(id) {
    return [empty, ...this.#find(id).events.map((e) => this.#states.get(e))];
  }
  checkpoint(at) {
    const s = this.#find(at.branch);
    version(at.version, s.events.length);
    check(at.version > 0, "初始状态无需创建快照");
    check(!s.snapshots.some((p) => p.version === at.version), "该版本已有快照");
    check(this.#points < POINT_LIMIT, "快照数量已达上限");
    const cp = Object.freeze({ version: at.version, state: this.replay(at, false).state });
    s.snapshots.push(cp);
    this.#points++;
    return cp;
  }
  compare(a, b) {
    const left = this.replay(a).state, right = this.replay(b).state;
    const one = this.#find(a.branch).events, two = this.#find(b.branch).events;
    let common = 0;
    while (common < Math.min(a.version, b.version) && one[common].id === two[common].id) common++;
    const changes = catalog.map(({ code }) => {
      const prev = left[code], next = right[code];
      return {
        code,
        prev,
        next,
        delta: {
          onHand: next.onHand - prev.onHand,
          held: next.held - prev.held,
          available: available(next) - available(prev),
          sold: next.sold - prev.sold,
          lost: next.lost - prev.lost
        }
      };
    });
    return {
      a,
      b,
      common,
      changes,
      leftOnly: one.slice(common, a.version),
      rightOnly: two.slice(common, b.version)
    };
  }
  export() {
    return {
      format: "eventloom/v1",
      streams: [...this.#streams.values()].map(({ id, name, base, events, snapshots }) => ({
        id,
        name,
        base,
        events: events.slice(base?.version ?? 0),
        snapshots: snapshots.slice()
      }))
    };
  }
  static parse(text) {
    check(text.length <= 8e6, "文件太大");
    const raw = JSON.parse(text);
    check(
      raw?.format === "eventloom/v1" && Array.isArray(raw.streams) && raw.streams.length >= 1 && raw.streams.length <= BRANCH_LIMIT,
      "请选择 EventLoom v1 日志文件"
    );
    const ledger = new _Ledger();
    for (const [i, s] of raw.streams.entries()) {
      check(
        s && s.id === "b" + i && Array.isArray(s.events) && Array.isArray(s.snapshots),
        "分支结构或顺序不合法"
      );
      if (i === 0) check(s.base === null && s.name === "主线", "缺少主线");
      else {
        check(
          typeof s.base?.branch === "string" && typeof s.name === "string" && s.name.trim() === s.name,
          "缺少分支来源或名称无效"
        );
        ledger.fork(s.base, s.name);
      }
      for (const event of s.events) {
        const v = ledger.info(s.id).head;
        const committed = ledger.append({ branch: s.id, version: v }, event);
        check(
          committed.version === event.version && committed.id === event.id,
          "事件编号不连续或分支前缀不一致"
        );
      }
      for (const snap of s.snapshots) {
        check(snap?.state && typeof snap.state === "object", "缺少快照状态");
        const cp = ledger.checkpoint({ branch: s.id, version: snap.version });
        for (const { code } of catalog) {
          const stored = snap.state[code];
          check(
            stored && Object.entries(cp.state[code]).every(([key, val]) => stored[key] === val),
            "快照 v" + snap.version + " 与完整回放不一致"
          );
        }
      }
    }
    return ledger;
  }
};

// src/cli.ts
var [file, mode = "verify", ...args] = process.argv.slice(2);
var help = "node dist/eventloom.mjs LOG.json [verify | replay b0@10 | diff b0@14 b1@14]";
function point(s) {
  const m = /^(b\d+)@(\d+)$/.exec(s);
  if (!m) throw Error("请使用 b0@8 格式指定分支和版本");
  return { branch: m[1], version: Number(m[2]) };
}
function run() {
  const journal = Ledger.parse(readFileSync(file, "utf8"));
  if (mode === "verify" && !args.length)
    return { events: journal.count, streams: journal.all(), valid: true };
  if (mode === "replay" && args.length === 1) {
    const ref = point(args[0]), result = journal.replay(ref), sum = total(result.state);
    return { ref, ...result, total: { ...sum, available: available(sum) } };
  }
  if (mode === "diff" && args.length === 2) return journal.compare(point(args[0]), point(args[1]));
  throw Error(help);
}
if (file === "--help") console.log(help);
else
  try {
    if (!file) throw Error(help);
    console.log(JSON.stringify(run(), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
