import { assessOrder } from '../domain/analysis'
import { fields, seedRecords } from '../domain/records'
import { controls } from '../domain/controls'
import { readHandoffs, readItems, readRole, readRuns, writeHandoffs, writeItems, writeRole, writeRuns } from './storage'
import { createSnapshot } from './snapshots'
import { validateFields } from './validation'
import type { Handoff, Item, Parameters, Role, Snapshot, State } from './types'

type OrderStatus = 'pending' | 'invalid' | 'signed'

export type OrderView = {
  run: Snapshot
  handoff: Handoff
  status: OrderStatus
  /** 待签失效样单按原选样重算后的结果；未失效时与签发前结果一致。 */
  result: Snapshot['result']
  /** 按原选样重算时的输入记录。 */
  inputs: Item[]
}

type Outcome<T> = T | string

function isMessage<T>(value: Outcome<T>): value is string {
  return typeof value === 'string'
}

function now() {
  return new Date().toISOString()
}

export function createWorkspace() {
  let items = readItems()
  let runs = readRuns(items)
  let handoffs = readHandoffs(runs)
  let role: Role = readRole()
  const observers = new Set<() => void>()

  function state(): State {
    return { items, runs, handoffs, role }
  }

  function notify() {
    for (const refresh of observers) refresh()
  }

  /**
   * 记录、演算和样单分属独立的存储键。每次修改都在同一同步调用中重新读取该键的最新值、
   * 就地应用改动后立即写回，因此另一个标签页刚保存的修样或签发不会被本页的旧快照覆盖。
   */
  function applyItems(update: (latest: Item[]) => Outcome<Item[]>): string {
    const latest = readItems()
    const outcome = update(latest)
    if (isMessage(outcome)) return outcome
    const error = writeItems(outcome)
    if (error) return error
    items = outcome
    runs = readRuns(items)
    handoffs = readHandoffs(runs)
    notify()
    return ''
  }

  function applyRuns(update: (latest: Snapshot[]) => Outcome<Snapshot[]>): string {
    const latestItems = readItems()
    const latest = readRuns(latestItems)
    const outcome = update(latest)
    if (isMessage(outcome)) return outcome
    const error = writeRuns(outcome)
    if (error) return error
    items = latestItems
    runs = outcome
    handoffs = readHandoffs(runs)
    notify()
    return ''
  }

  function applyHandoffs(update: (latest: Handoff[], latestItems: Item[], latestRuns: Snapshot[]) => Outcome<Handoff[]>): string {
    const latestItems = readItems()
    const latestRuns = readRuns(latestItems)
    const latest = readHandoffs(latestRuns)
    const outcome = update(latest, latestItems, latestRuns)
    if (isMessage(outcome)) return outcome
    const error = writeHandoffs(outcome)
    if (error) return error
    items = latestItems
    runs = latestRuns
    handoffs = outcome
    notify()
    return ''
  }

  function orderStatus(handoff: Handoff, run: Snapshot | undefined, latestItems: Item[]): OrderStatus {
    if (handoff.signedAt) return 'signed'
    return run && assessOrder(run, latestItems).status === 'invalid' ? 'invalid' : 'pending'
  }

  function orderViews(): OrderView[] {
    return handoffs.flatMap(handoff => {
      const run = runs.find(row => row.id === handoff.runId)
      if (!run) return []
      const assessment = assessOrder(run, items)
      return [{
        run,
        handoff,
        status: orderStatus(handoff, run, items),
        result: assessment.result,
        inputs: assessment.items,
      }]
    })
  }

  return {
    state,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    /** 另一个标签页写入了存储时调用：重读最新数据并通知页面。 */
    sync() {
      items = readItems()
      runs = readRuns(items)
      handoffs = readHandoffs(runs)
      notify()
    },
    orderViews,
    role(next: Role) {
      role = next
      writeRole(next)
      notify()
    },
    save(source: Item) {
      if (role !== 'operator') return '当前身份仅可查看原始记录。'
      const item = { ...source, name: source.name.trim(), group: source.group.trim(), values: { ...source.values } }
      if (!item.name || !item.group) return '请填写记录名称和分组。'
      const error = validateFields(fields, item.values)
      if (error) return error
      return applyItems(latest => {
        if (!item.id) return [...latest, { ...item, id: crypto.randomUUID() }]
        if (!latest.some(existing => existing.id === item.id)) return '这条记录已被删除，请关闭编辑后重试。'
        return latest.map(existing => existing.id === item.id ? item : existing)
      })
    },
    remove(id: string) {
      if (role !== 'operator') return '当前身份仅可查看原始记录。'
      return applyItems(latest => latest.some(item => item.id === id)
        ? latest.filter(item => item.id !== id)
        : '这条记录已被删除。')
    },
    run(parameters: Parameters, scenario: string, selected: string[]) {
      if (role === 'reader') return '访客仅可查看已有结论。'
      const error = validateFields(controls, parameters)
      if (error) return error
      // 演算读取存储中最新的记录，避免另一标签页刚修正的测样未纳入快照。
      const chosen = readItems().filter(item => selected.includes(item.id))
      if (!chosen.length) return '请至少选择一条记录。'
      return applyRuns(latest => {
        try {
          return [createSnapshot(chosen, parameters, scenario), ...latest]
        } catch {
          return '演算未完成，请检查当前输入和参数。'
        }
      })
    },
    /**
     * 保存待签样单。录入员可发起，复核员也可代为保存；同一份演算只保留一张未签样单。
     * 已签发样单不被后续保存覆盖。
     */
    prepare(runId: string, note: string) {
      if (role === 'reader') return '访客仅可查看已有结论。'
      if (!note.trim()) return '请填写交接说明。'
      return applyHandoffs((latest, latestItems, latestRuns) => {
        const run = latestRuns.find(row => row.id === runId)
        if (!run) return '这份演算记录已经不存在。'
        // 与签发一致：按原选样对最新实测值重算后再决定能否生成样单。
        if (!assessOrder(run, latestItems).result.feasible) return '原选样没有合格搭配，请先在配对台调整后重新演算。'
        if (latest.some(handoff => handoff.runId === runId && handoff.signedAt)) return '这份记录已签发。'
        const pending = latest.find(handoff => handoff.runId === runId && !handoff.signedAt)
        const timestamp = now()
        if (pending) {
          return latest.map(handoff => handoff.id === pending.id
            ? { ...handoff, note: note.trim(), updatedAt: timestamp }
            : handoff)
        }
        return [{ id: crypto.randomUUID(), runId, createdAt: timestamp, updatedAt: timestamp, note: note.trim() }, ...latest]
      })
    },
    /**
     * 签发。以最新记录按原选样重算：重算无合格搭配则拒绝签发；能签的样单冻结签发时的
     * 墨号、输入与色差，供导出使用。待签失效样单在重算合格后可直接确认签发。
     */
    sign(orderId: string, note: string) {
      if (role !== 'reviewer') return '请切换到复核员后签发。'
      if (!note.trim()) return '请填写交接说明。'
      return applyHandoffs((latest, latestItems, latestRuns) => {
        const order = latest.find(handoff => handoff.id === orderId)
        if (!order) return '这张样单已经不存在，请刷新后重试。'
        if (order.signedAt) return '这张样单已签发。'
        const run = latestRuns.find(row => row.id === order.runId)
        if (!run) return '这份演算记录已经不存在。'
        const assessment = assessOrder(run, latestItems)
        if (!assessment.result.feasible) return '原选样重算后没有合格搭配，请先在配对台调整后重新演算。'
        const signed: Handoff = {
          ...order,
          note: note.trim(),
          signedAt: now(),
          result: assessment.result,
          items: structuredClone(assessment.items),
        }
        return latest.map(handoff => handoff.id === order.id ? signed : handoff)
      })
    },
    /** 复核员作废待签样单。 */
    discard(orderId: string) {
      if (role !== 'reviewer') return '请切换到复核员后操作。'
      return applyHandoffs(latest => {
        const order = latest.find(handoff => handoff.id === orderId)
        if (!order) return '这张样单已经不存在。'
        if (order.signedAt) return '已签发的样单不能作废。'
        return latest.filter(handoff => handoff.id !== orderId)
      })
    },
  }
}

export const workspace = createWorkspace()
