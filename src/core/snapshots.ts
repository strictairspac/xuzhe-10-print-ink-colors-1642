import { evaluate } from '../domain/analysis'
import type { Item, Parameters, Snapshot } from './types'

export function createSnapshot(items: Item[], values: Parameters, scenario: string): Snapshot {
  const inputs = items.map(item => item.name + ' · ' + item.id)
  const parameters = { ...values }
  const snapshotItems = structuredClone(items)
  return {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    scenario, parameters, inputs,
    items: snapshotItems,
    result: evaluate(snapshotItems, parameters)
  }
}
