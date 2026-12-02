import { useState } from 'react'
import { Link } from 'react-router-dom'
import { exportHandoff } from '../core/exports'
import { meta, rowTime } from '../core/workspace'
import type { OrderView } from '../core/state'
import { useWorkspace, workspace } from '../store'
import { Button, StatusPill } from '../library'
import ResultPanel from '../components/ResultPanel'
import SectionHead from '../components/SectionHead'

const labels = { pending: '待签发', invalid: '已失效', signed: '已签发' } as const
const tones = { pending: 'neutral', invalid: 'warn', signed: 'good' } as const

function OrderPanel({ view, onSelect }: { view: OrderView; onSelect: () => void }) {
  const { role } = useWorkspace()
  const [note, setNote] = useState(view.handoff.note)
  const [error, setError] = useState('')
  const { run, handoff, status } = view
  const signed = status === 'signed'
  // 已签样单固定签发时的结论；待签与失效样单展示按原选样对最新实测值的重算。
  const result = signed ? handoff.result ?? run.result : view.result
  const canSign = role === 'reviewer' && !signed && result.feasible
  return <section className="panel">
    <div className="actions"><h2>交接凭证</h2><StatusPill tone={tones[status]}>{labels[status]}</StatusPill></div>
    <p><strong>{run.scenario}</strong><br /><small>演算 {rowTime(run.at)} · 原选样 {run.inputs.length} 条记录</small></p>
    {status === 'invalid' && <p className="order-alert" role="status">
      原选样中的同批底纸或候选墨样已有变动，待签样单失效。下方按原选样重算，交接说明保留；有合格搭配时可确认签发。
    </p>}
    {signed
      ? <p className="signed-note">{handoff.note}<br /><small>{rowTime(handoff.signedAt ?? handoff.createdAt)}</small></p>
      : <label className="field"><span>交接说明</span>
          <textarea rows={3} disabled={role === 'reader'} value={note} onChange={event => setNote(event.target.value)} />
        </label>}
    <div className="actions action-row">
      {!signed && role === 'reviewer' && <Button primary disabled={!canSign} onClick={() => setError(workspace.sign(handoff.id, note))}>确认签发</Button>}
      {!signed && role === 'reviewer' && <Button onClick={() => { const message = workspace.discard(handoff.id); if (message) setError(message); else onSelect() }}>作废样单</Button>}
      {!signed && role !== 'reviewer' && <p>请切换到复核员签发。</p>}
      {signed && <Button onClick={() => exportHandoff(run, handoff)} disabled={role === 'reader'}>导出凭证</Button>}
    </div>
    {!signed && !result.feasible && <p className="feedback" role="status">原选样重算后没有合格搭配，请先在配对台调整后重新演算。</p>}
    {error && <p className="feedback" role="alert">{error}</p>}
  </section>
}

export default function Handoff() {
  useWorkspace()
  const [selected, setSelected] = useState('')
  const views = workspace.orderViews()
  const view = views.find(row => row.handoff.id === selected) ?? views[0]
  return <main>
    <SectionHead title={meta.modules[3]} hint="复核签发样单。修样后失效的待签样单会按原选样重算，签发后按签发时的墨号和色差导出。" />
    {view ? <div className="work-grid">
      <div className="result-stack">
        <section className="panel"><h2>样单</h2><div className="run-list">{views.map(row => <button key={row.handoff.id}
          className="run-choice" aria-pressed={view.handoff.id === row.handoff.id} onClick={() => setSelected(row.handoff.id)}>
          <strong>{row.run.scenario}</strong>
          <small>{labels[row.status]} · {rowTime(row.handoff.signedAt ?? row.handoff.createdAt)}</small>
        </button>)}</div></section>
        <OrderPanel key={view.handoff.id + ':' + (view.handoff.updatedAt ?? '')} view={view} onSelect={() => setSelected('')} />
      </div>
      <ResultPanel result={view.status === 'signed' ? view.handoff.result ?? view.run.result : view.result} />
    </div> : <section className="empty">暂无样单。<Link className="app-link" to="/workbench">前往{meta.modules[2]}保存试印样单</Link></section>}
  </main>
}
