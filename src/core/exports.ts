import type { Handoff, Snapshot } from './types'
import { meta } from './workspace'

/** 导出已签发样单：使用签发时冻结的墨号、输入与色差，不随后续修样变化。 */
export function exportHandoff(run: Snapshot, handoff: Handoff) {
  const payload = {
    workspace: meta.title,
    runId: run.id,
    scenario: run.scenario,
    signedAt: handoff.signedAt ?? handoff.createdAt,
    note: handoff.note,
    parameters: run.parameters,
    inputs: (handoff.items ?? run.items).map(item => ({ id: item.id, name: item.name, group: item.group, values: item.values })),
    result: handoff.result ?? run.result,
  }
  const text = JSON.stringify(payload, null, 2)
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }))
  const anchor = Object.assign(document.createElement('a'), {
    href: url,
    download: meta.slug + '-' + run.id.slice(0, 8) + '.json',
  })
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
