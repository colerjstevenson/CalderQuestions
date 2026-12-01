import { useMemo, useRef, useState } from 'react'
import type { MouseEvent, PointerEvent } from 'react'
import type { CleanupEntry, CleanupTag } from './lib/api'
import { cooccurrence, questionLabel, questionMapData, questionMapLayout, selectedQuestions, selectionLabel,
  tagGroups, tagTimeline } from './lib/questionMap'
import type { MapSelection, MapState } from './lib/questionMap'
import { VisualExportMarker } from './VisualExportMarker'
import './QuestionMap.css'

export function QuestionMap({ entries, tags, state, onChange, questionHref, onOpenQuestion, exportSource = false }: {
  entries: CleanupEntry[]
  tags: CleanupTag[]
  state: MapState
  onChange: (state: MapState) => void
  questionHref: (id: string) => string
  onOpenQuestion?: (id: string) => void
  exportSource?: boolean
}) {
  const data = useMemo(() => questionMapData(entries, tags, state.search, state.tags),
    [entries, tags, state.search, state.tags])
  const layout = useMemo(() => questionMapLayout(data), [data])
  const [focused, setFocused] = useState('')
  const [limit, setLimit] = useState(50)
  const drag = useRef<{ id: number; x: number; y: number; origin: MapState['viewport'] } | null>(null)
  const selection = state.selection
  const listed = useMemo(() => selectedQuestions(data, selection), [data, selection])
  const selectedIds = new Set(selection ? listed.map(question => question.id) : [])
  const heat = useMemo(() => state.view === 'cooccurrence' ? cooccurrence(data) : null, [data, state.view])
  const timeline = useMemo(() => state.view === 'timeline' ? tagTimeline(data) : null, [data, state.view])
  const groups = useMemo(() => state.view === 'groups' ? tagGroups(data) : null, [data, state.view])
  const isSelected = (next: MapSelection) => JSON.stringify(next) === JSON.stringify(selection)
  const select = (next: MapSelection) => { setLimit(50); change({ selection: isSelected(next) ? null : next }) }
  const plural = (count: number) => `${count} question${count === 1 ? '' : 's'}`
  const shade = (value: number, max: number) => value && max ? { background: `rgba(23, 98, 216, ${.12 + .88 * Math.min(1, value / max)})`,
    color: value / max > .5 ? '#fff' : undefined } : undefined
  const focusedQuestion = data.questions.find(question => question.id === focused)
  const names = new Map(data.tags.map(tag => [tag.id, tag.name]))
  const groupLabel = (ids: string[]) => ids.length ? ids.map(id => names.get(id)).join(' + ') : 'Untagged'
  const change = (patch: Partial<MapState>) => onChange({ ...state, ...patch })
  const filter = (patch: Partial<MapState>) => {
    setLimit(50); setFocused('')
    change({ ...patch, selection: null, viewport: { x: 0, y: 0, zoom: 1 } })
  }
  const viewport = state.viewport
  function zoom(factor: number) {
    change({ viewport: { ...viewport, zoom: Math.min(6, Math.max(.5, viewport.zoom * factor)) } })
  }
  function open(event: MouseEvent, id: string) {
    if (onOpenQuestion && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      event.preventDefault()
      onOpenQuestion(id)
    }
  }
  function panStart(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0 || drag.current || (event.target instanceof Element && event.target.closest('a'))) return
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, origin: viewport }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function panMove(event: PointerEvent<SVGSVGElement>) {
    const start = drag.current
    if (!start || start.id !== event.pointerId) return
    const rect = event.currentTarget.getBoundingClientRect()
    const scale = Math.min(rect.width / layout.width, rect.height / layout.height)
    if (!scale) return
    change({ viewport: { ...start.origin,
      x: start.origin.x + (event.clientX - start.x) / scale,
      y: start.origin.y + (event.clientY - start.y) / scale } })
  }
  function panEnd(event: PointerEvent<SVGSVGElement>) {
    if (drag.current?.id === event.pointerId) drag.current = null
  }
  const color = (id: string) => `hsl(${data.tags.findIndex(tag => tag.id === id) * 137.508 % 360} 65% 48%)`
  const exportContext = `${data.questions.length} of ${data.eligible.length} eligible questions. Search: ${state.search.trim() || 'None'}. Tags (match all): ${data.activeTags.map(id => names.get(id)).join(', ') || 'All'}.${selection ? ` Selection: ${selectionLabel(data, selection)}.` : ''}`

  return <section className="question-map cleanup" aria-label="Question Map">
    <h2>Question Map</h2>
    <p className="muted">Explore questions and their shared tags. This page uses its own filters, not Collection or Favorites filters.</p>
    <div className="panel map-filters">
      <label>Search question text<input value={state.search} onChange={event => filter({ search: event.target.value })} /></label>
      <details>
        <summary>Filter map by tags (match all selected)</summary>
        {data.tags.length ? data.tags.map(tag => <label className="raw-check" key={tag.id}>
          <input type="checkbox" checked={data.activeTags.includes(tag.id)} onChange={event => filter({
            tags: event.target.checked ? [...data.activeTags, tag.id] : data.activeTags.filter(id => id !== tag.id),
          })} />{tag.name} ({tag.count}/{tag.total})
        </label>) : <p>No tagged questions available.</p>}
      </details>
      <button className="secondary" onClick={() => filter({ search: '', tags: [] })}>Clear map filters</button>
    </div>
    <p role="status">{data.questions.length} of {data.eligible.length} eligible questions</p>
    <div className="map-toolbar" aria-label="Visualization">
      {([['network', 'Network'], ['cooccurrence', 'Co-occurrence'], ['timeline', 'Tags over time'], ['groups', 'Groups']] as const)
        .map(([view, label]) => <button key={view} aria-pressed={state.view === view}
          className={state.view === view ? '' : 'secondary'} onClick={() => change({ view })}>{label}</button>)}
    </div>
    {!data.questions.length && !exportSource ? <p>{data.eligible.length ? 'No questions match these map filters.' : 'No eligible questions to map.'}</p>
      : state.view === 'network' ? <div className="panel" data-visual-region>
        <h3 data-visual-omit>Question/tag network</h3>
        {exportSource && <VisualExportMarker title="Question/tag network" kind="network"
          context={exportContext} filename="calder-question-network.png" />}
        <p className="small muted">Large circles are tag hubs; small dots are questions. Lines show membership, not distance or circle overlap.
          <span data-visual-omit>Focus or hover a question to highlight its links.</span>{' '}Dashed lines lead to the synthetic Untagged group.</p>
        <div className="map-toolbar" aria-label="Map viewport" data-visual-omit>
          <button className="secondary" disabled={viewport.zoom >= 6} onClick={() => zoom(1.4)}>Zoom in</button>
          <button className="secondary" disabled={viewport.zoom <= .5} onClick={() => zoom(1 / 1.4)}>Zoom out</button>
          <button className="secondary" onClick={() => change({ viewport: { x: 0, y: 0, zoom: 1 } })}>Fit / reset map</button>
          <span>{Math.round(viewport.zoom * 100)}%</span>
        </div>
        <p className="small muted" data-visual-omit>Drag the background to pan, or focus the map and use arrow keys. Use the question links below on small screens.</p>
        {!data.questions.length ? <p>No questions match the current map filters.</p> : <svg className="map-network" viewBox={`0 0 ${layout.width} ${layout.height}`} tabIndex={0}
          role="group" aria-label="Question network. Arrow keys pan; plus and minus zoom."
          onPointerDown={panStart} onPointerMove={panMove} onPointerUp={panEnd} onPointerCancel={panEnd}
          onLostPointerCapture={panEnd}
          onKeyDown={event => {
            if (event.target !== event.currentTarget) return
            const moves: Record<string, [number, number]> = {
              ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40],
            }
            const move = moves[event.key]
            if (move) { event.preventDefault(); change({ viewport: { ...viewport, x: viewport.x + move[0], y: viewport.y + move[1] } }) }
            if (event.key === '+' || event.key === '=') { event.preventDefault(); zoom(1.4) }
            if (event.key === '-') { event.preventDefault(); zoom(1 / 1.4) }
          }}>
          <title>Question/tag network</title>
          <g data-visual-viewport transform={`translate(${layout.width / 2 + viewport.x} ${layout.height / 2 + viewport.y}) scale(${viewport.zoom}) translate(${-layout.width / 2} ${-layout.height / 2})`}>
            {layout.links.map(link => <line key={`${link.source.id}/${link.target.id}`}
              x1={link.source.x} y1={link.source.y} x2={link.target.x} y2={link.target.y}
              className={`map-edge${link.synthetic ? ' synthetic' : ''}${focused === link.source.question?.id ? ' active' : ''}`}
              stroke={link.target.tagId ? color(link.target.tagId) : 'var(--muted)'} />)}
            {layout.nodes.filter(node => node.kind !== 'question').map(node => {
              const tag = data.tags.find(tag => tag.id === node.tagId)
              const count = tag?.count ?? data.questions.filter(question => !question.tags.length).length
              return <g key={node.id} className="map-hub" transform={`translate(${node.x} ${node.y})`}>
                <title>{node.label}: {count} questions{tag?.description ? ` - ${tag.description}` : ''}</title>
                <circle r="38" fill={node.tagId ? color(node.tagId) : 'var(--muted)'} />
                <text textAnchor="middle" y="5">{count}</text>
                <text textAnchor="middle" className="map-hub-label" data-visual-label={node.label} y="58">{node.label.length > 26 ? `${node.label.slice(0, 25)}...` : node.label}</text>
              </g>
            })}
            {layout.nodes.filter(node => node.question).map(node => {
              const question = node.question!
              const selected = selectedIds.has(question.id)
              return <a key={node.id} href={questionHref(question.id)} onClick={event => open(event, question.id)}
                aria-label={`${node.label} - ${question.day} - ${groupLabel(question.tags)}`}
                onMouseEnter={() => setFocused(question.id)} onMouseLeave={() => setFocused('')}
                onFocus={() => setFocused(question.id)} onBlur={() => setFocused('')}
                className={`map-question${selected ? ' selected' : ''}`}>
                <title>{node.label} - {question.day} - {groupLabel(question.tags)}</title>
                <circle className="map-hit-target" cx={node.x} cy={node.y} r="11" />
                <circle className="map-dot" cx={node.x} cy={node.y} r={focused === question.id ? 7 : 4.5} />
              </a>
            })}
          </g>
        </svg>}
        <div className="map-focus" aria-live="polite" data-visual-omit>
          {focusedQuestion ? <><strong>{questionLabel(focusedQuestion)}</strong>
            <p>{focusedQuestion.day} - {groupLabel(focusedQuestion.tags)}</p></> : 'Hover or focus a question dot for its text, date, and tags.'}
        </div>
      </div> : state.view === 'cooccurrence' && heat ? <div className="panel" data-visual-region>
        <h3 data-visual-omit>Tag co-occurrence</h3>
        {exportSource && <VisualExportMarker title="Tag co-occurrence" kind="matrix"
          context={exportContext} filename="calder-tag-cooccurrence.png" />}
        <p className="small muted">Each cell counts questions carrying both tags, including questions that also carry other tags.
          The diagonal is each tag's total. Darker cells share more questions.<span data-visual-omit> Select a cell to list its questions.</span></p>
        {heat.tags.length ? <div className="map-matrix map-heat" tabIndex={0} role="region" aria-label="Tag co-occurrence counts">
          <table>
            <thead><tr><td />{heat.tags.map(tag => <th scope="col" key={tag.id}><span>{tag.name}</span></th>)}</tr></thead>
            <tbody>{heat.tags.map((row, i) => <tr key={row.id}>
              <th scope="row">{row.name}</th>
              {heat.tags.map((column, j) => {
                if (j > i) return <td key={column.id} />
                const value = heat.cells[i]![j]!
                const [a, b] = [row, column].sort((x, y) => data.tags.indexOf(x) - data.tags.indexOf(y))
                const pair: MapSelection = { kind: 'pair', a: a!.id, b: b!.id }
                const label = i === j ? `${row.name}: ${plural(value)}` : `${a!.name} + ${b!.name}: ${plural(value)}`
                return <td key={column.id}>
                  {value ? <button className={`map-cell${i === j ? ' diagonal' : ''}`} aria-pressed={isSelected(pair)}
                    aria-label={label} title={label} style={i === j ? undefined : shade(value, heat.max)}
                    onClick={() => select(pair)}>{value}</button> : <span className="map-cell empty" title={label} />}
                </td>
              })}
            </tr>)}</tbody>
          </table>
        </div> : <p>No tagged questions in the current map.</p>}
      </div> : state.view === 'timeline' && timeline ? <div className="panel" data-visual-region>
        <h3 data-visual-omit>Tags over time</h3>
        {exportSource && <VisualExportMarker title="Tags over time" kind="matrix"
          context={exportContext} filename="calder-tags-over-time.png" />}
        <p className="small muted">Questions per tag for each month of the question's assigned date. A question with several tags counts in each of its rows.
          <span data-visual-omit>Select a cell to list its questions.</span></p>
        {!data.questions.length && <p>No questions match the current map filters.</p>}
        <div className="map-matrix map-heat" tabIndex={0} role="region" aria-label="Tag counts by month">
          <table>
            <thead><tr><td />{timeline.months.map(month => <th scope="col" key={month}><span>{month}</span></th>)}
              <th scope="col">Total</th></tr></thead>
            <tbody>
              <tr className="map-heat-total"><th scope="row">All questions</th>
                {timeline.totals.map((value, i) => <td key={timeline.months[i]}>{value || ''}</td>)}
                <td>{data.questions.length}</td></tr>
              {timeline.rows.map(row => <tr key={row.tag ?? 'untagged'}>
                <th scope="row">{row.name}</th>
                {row.cells.map((value, i) => {
                  const month = timeline.months[i]!
                  const cell: MapSelection = { kind: 'month', tag: row.tag, month }
                  const label = `${row.name} in ${month}: ${plural(value)}`
                  return <td key={month}>{value ? <button className="map-cell" aria-pressed={isSelected(cell)} aria-label={label}
                    title={label} style={shade(value, timeline.max)} onClick={() => select(cell)}>{value}</button>
                    : <span className="map-cell empty" title={label} />}</td>
                })}
                <td>{row.total}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </div> : groups ? <div className="panel" data-visual-region>
        <h3 data-visual-omit>Question groups</h3>
        {exportSource && <VisualExportMarker title="Question groups" kind="groups"
          context={exportContext} filename="calder-question-groups.png" />}
        <p className="small muted">Every question appears once, under its least common tag<span data-visual-omit>; its other tags are in its tooltip</span>.
          Purple squares carry more than one tag.<span data-visual-omit> Select a group name to list its questions, or a square to open a question.</span></p>
        {!groups.length && <p>No questions match the current map filters.</p>}
        <div className="map-groups">{groups.map(group => {
          const groupSelection: MapSelection = { kind: 'group', tag: group.tag }
          return <section key={group.tag ?? 'untagged'} className="map-group" style={{ flexGrow: group.questions.length }}
            aria-label={`${group.name} group`}>
            <button className="secondary" aria-pressed={isSelected(groupSelection)} onClick={() => select(groupSelection)}>
              {group.name} ({group.questions.length})</button>
            <div className="map-group-squares">{group.questions.map(question => {
              const label = `${questionLabel(question)} - ${question.day} - ${groupLabel(question.tags)}`
              return <a key={question.id} href={questionHref(question.id)} onClick={event => open(event, question.id)}
                className={`map-square${question.tags.length > 1 ? ' multi' : ''}`} aria-label={label} title={label} />
            })}</div>
          </section>
        })}</div>
      </div> : null}
    {data.questions.length > 0 && <section className="panel" aria-label="Map question links">
      <h3>{selection ? selectionLabel(data, selection) : 'Question links'}</h3>
      <p>{listed.length} questions{selection ? ' in this selection' : ' in the current map'}</p>
      {selection && <button className="secondary" onClick={() => change({ selection: null })}>Show all map questions</button>}
      <ul className="map-question-list">{listed.slice(0, limit).map(question => <li key={question.id}>
        <a href={questionHref(question.id)} onClick={event => open(event, question.id)}>{questionLabel(question)}</a>
        <span className="small muted"> {question.day} - {groupLabel(question.tags)}</span>
      </li>)}</ul>
      {listed.length > limit && <button className="secondary" onClick={() => setLimit(limit + 50)}>Show more map questions</button>}
    </section>}
  </section>
}
