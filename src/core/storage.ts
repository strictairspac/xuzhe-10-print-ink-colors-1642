import { evaluate } from '../domain/analysis'
import { seedRecords } from '../domain/records'
import { meta } from './workspace'
import type { Handoff, Item, Result, Role, Snapshot } from './types'

/** 记录、演算和样单各自独立存储，跨标签页的修样与签发不会互相覆盖。 */
export const storagePrefix = meta.slug + ':'
export const keys = {
  items: meta.slug + ':items:v2',
  runs: meta.slug + ':runs:v2',
  handoffs: meta.slug + ':handoffs:v2',
  legacy: meta.slug + ':workspace:v1',
  role: meta.slug + ':role',
}
const roleValues: Role[] = ['operator', 'reviewer', 'reader']

export function readRole(): Role {
  try {
    const value = sessionStorage.getItem(keys.role)
    return roleValues.includes(value as Role) ? value as Role : 'operator'
  } catch {
    return 'operator'
  }
}

export function writeRole(role: Role) {
  try {
    sessionStorage.setItem(keys.role, role)
  } catch {
    // 会话存储不可用时仍保留当前标签页内的身份。
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function cloneItem(value: unknown): Item | undefined {
  if (!isRecord(value) || typeof value.id !== 'string') return
  return {
    id: value.id,
    name: typeof value.name === 'string' ? value.name : value.id,
    group: typeof value.group === 'string' ? value.group : '',
    values: isRecord(value.values) ? { ...value.values } as Item['values'] : {},
    note: typeof value.note === 'string' ? value.note : '',
  }
}

function cloneItems(value: unknown): Item[] {
  return Array.isArray(value) ? value.map(cloneItem).filter((item): item is Item => Boolean(item)) : []
}

function readJSON(key: string): unknown {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? undefined : JSON.parse(raw)
  } catch {
    return undefined
  }
}

function legacy(): Record<string, unknown> | undefined {
  const data = readJSON(keys.legacy)
  return isRecord(data) && Array.isArray(data.items) && Array.isArray(data.runs) && Array.isArray(data.handoffs) ? data : undefined
}

function parseInputId(input: unknown): string | undefined {
  if (typeof input !== 'string') return
  const at = input.lastIndexOf(' · ')
  return at >= 0 ? input.slice(at + 3) : input
}

function withFeasible(result: Result, items: Item[], parameters: Snapshot['parameters']): Result {
  if (typeof result.feasible === 'boolean') return result
  return { ...result, feasible: evaluate(items, parameters).feasible }
}

function normalizeRun(raw: unknown, items: Item[]): Snapshot | undefined {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !isRecord(raw.result)) return
  const inputs = Array.isArray(raw.inputs) ? raw.inputs.filter((input): input is string => typeof input === 'string') : []
  const saved = cloneItems(raw.items)
  const inputIds = inputs.map(parseInputId).filter((id): id is string => Boolean(id))
  const snapshotItems = saved.length ? saved : items.filter(item => inputIds.includes(item.id))
  const parameters = isRecord(raw.parameters) ? { ...raw.parameters } as Snapshot['parameters'] : {}
  return {
    id: raw.id,
    at: typeof raw.at === 'string' ? raw.at : new Date(0).toISOString(),
    scenario: typeof raw.scenario === 'string' ? raw.scenario : '',
    parameters,
    inputs,
    items: snapshotItems,
    result: withFeasible(raw.result as unknown as Result, snapshotItems, parameters),
  }
}

function normalizeHandoff(raw: unknown, runs: Snapshot[]): Handoff | undefined {
  if (!isRecord(raw) || typeof raw.runId !== 'string') return
  const run = runs.find(row => row.id === raw.runId)
  const createdAt = typeof raw.createdAt === 'string'
    ? raw.createdAt
    : typeof raw.at === 'string' ? raw.at : new Date(0).toISOString()
  const signedAt = typeof raw.signedAt === 'string' ? raw.signedAt : typeof raw.at === 'string' ? raw.at : undefined
  const items = Array.isArray(raw.items) ? cloneItems(raw.items) : run?.items
  const result = isRecord(raw.result)
    ? withFeasible(raw.result as unknown as Result, items ?? [], run?.parameters ?? {})
    : run?.result
  return {
    id: typeof raw.id === 'string' ? raw.id : raw.runId + ':' + (signedAt ?? createdAt),
    runId: raw.runId,
    createdAt,
    note: typeof raw.note === 'string' ? raw.note : '',
    signedAt,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
    result,
    items,
  }
}

export function readItems(): Item[] {
  const data = readJSON(keys.items)
  if (Array.isArray(data)) return cloneItems(data)
  const old = legacy()
  if (old) return cloneItems(old.items)
  return structuredClone(seedRecords)
}

export function readRuns(items: Item[]): Snapshot[] {
  const data = readJSON(keys.runs)
  const source = Array.isArray(data) ? data : legacy()?.runs
  if (!Array.isArray(source)) return []
  return source.map(run => normalizeRun(run, items)).filter((run): run is Snapshot => Boolean(run))
}

export function readHandoffs(runs: Snapshot[]): Handoff[] {
  const data = readJSON(keys.handoffs)
  const source = Array.isArray(data) ? data : legacy()?.handoffs
  if (!Array.isArray(source)) return []
  return source.map(handoff => normalizeHandoff(handoff, runs)).filter((handoff): handoff is Handoff => Boolean(handoff))
}

function persist(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return ''
  } catch {
    return '浏览器无法保存本次更改，请释放存储空间后重试，或先导出交接凭证。'
  }
}

export function writeItems(items: Item[]) {
  return persist(keys.items, items)
}

export function writeRuns(runs: Snapshot[]) {
  return persist(keys.runs, runs)
}

export function writeHandoffs(handoffs: Handoff[]) {
  return persist(keys.handoffs, handoffs)
}
