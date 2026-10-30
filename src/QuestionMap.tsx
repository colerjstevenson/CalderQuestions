import { useMemo, useRef, useState } from 'react'
import type { MouseEvent, PointerEvent } from 'react'
import type { CleanupEntry, CleanupTag } from './lib/api'
import { combinationKey, questionLabel, questionMapData, questionMapLayout } from './lib/questionMap'
import type { MapState } from './lib/questionMap'
import './QuestionMap.css'

export function QuestionMap({ entries, tags, state, onChange, questionHref, onOpenQuestion }: {
  entries: CleanupEntry[]
  tags: CleanupTag[]
  state: MapState
  onChange: (state: MapState) => void
  questionHref: (id: string) => string
  onOpenQuestion?: (id: string) => void
}) {
  const data = useMemo(() => questionMapData(entries, tags, state.search, state.tags),
    [entries, tags, state.search, state.tags])
  const layout = useMemo(() => questionMapLayout(data), [data])
  const [focused, setFocused] = useState('')
  const [limit, setLimit] = useState(50)
  const [rowLimit, setRowLimit] = useState(30)
  const drag = useRef<{ id: number; x: number; y: number; origin: MapState['viewport'] } | null>(null)
  const activeGroup = data.intersections.find(group => group.key === state.intersection)
  const listed = activeGroup?.questions || data.questions
  const focusedQuestion = data.questions.find(question => question.id === focused)
  const names = new Map(data.tags.map(tag => [tag.id, tag.name]))
  const groupLabel = (ids: string[]) => ids.length ? ids.map(id => names.get(id)).join(' + ') : 'Untagged'
  const change = (patch: Partial<MapState>) => onChange({ ...state, ...patch })
  const filter = (patch: Partial<MapState>) => {
    setLimit(50); setRowLimit(30); setFocused('')
    change({ ...patch, intersection: null, viewport: { x: 0, y: 0, zoom: 1 } })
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
      <button aria-pressed={state.view === 'network'} className={state.view === 'network' ? '' : 'secondary'}
        onClick={() => change({ view: 'network' })}>Network</button>
      <button aria-pressed={state.view === 'intersections'} className={state.view === 'intersections' ? '' : 'secondary'}
        onClick={() => change({ view: 'intersections' })}>Tag intersections</button>
    </div>
    {!data.questions.length ? <p>{data.eligible.length ? 'No questions match these map filters.' : 'No eligible questions to map.'}</p>
      : state.view === 'network' ? <div className="panel">
        <h3>Question/tag network</h3>
        <p className="small muted">Large circles are tag hubs; small dots are questions. Lines show membership, not distance or circle overlap.
          Focus or hover a question to highlight its links. Dashed lines lead to the synthetic Untagged group.</p>
        <div className="map-toolbar" aria-label="Map viewport">
          <button className="secondary" disabled={viewport.zoom >= 6} onClick={() => zoom(1.4)}>Zoom in</button>
          <button className="secondary" disabled={viewport.zoom <= .5} onClick={() => zoom(1 / 1.4)}>Zoom out</button>
          <button className="secondary" onClick={() => change({ viewport: { x: 0, y: 0, zoom: 1 } })}>Fit / reset map</button>
          <span>{Math.round(viewport.zoom * 100)}%</span>
        </div>
        <p className="small muted">Drag the background to pan, or focus the map and use arrow keys. Use the question links below on small screens.</p>
        <svg className="map-network" viewBox={`0 0 ${layout.width} ${layout.height}`} tabIndex={0}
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
          <g transform={`translate(${layout.width / 2 + viewport.x} ${layout.height / 2 + viewport.y}) scale(${viewport.zoom}) translate(${-layout.width / 2} ${-layout.height / 2})`}>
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
                <text textAnchor="middle" className="map-hub-label" y="58">{node.label.length > 26 ? `${node.label.slice(0, 25)}...` : node.label}</text>
              </g>
            })}
            {layout.nodes.filter(node => node.question).map(node => {
              const question = node.question!
              const selected = activeGroup && combinationKey(question.tags) === activeGroup.key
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
        </svg>
        <div className="map-focus" aria-live="polite">
          {focusedQuestion ? <><strong>{questionLabel(focusedQuestion)}</strong>
            <p>{focusedQuestion.day} - {groupLabel(focusedQuestion.tags)}</p></> : 'Hover or focus a question dot for its text, date, and tags.'}
        </div>
      </div> : <div className="panel">
        <h3>Exact tag intersections</h3>
        <p className="small muted">Each row is an exact combination: A + B excludes questions also tagged C.
          Filled dots show membership. Counts include every matching question, even when rows are collapsed.</p>
        <div className="map-matrix" tabIndex={0} role="region" aria-label="Exact tag combination counts">
          <table>
            <thead><tr><th scope="col">Exact combination</th>
              {data.tags.filter(tag => tag.count).map(tag => <th scope="col" key={tag.id}>{tag.name}</th>)}
              <th scope="col">Questions</th></tr></thead>
            <tbody>{data.intersections.slice(0, rowLimit).map(group => <tr key={group.key}
              className={activeGroup?.key === group.key ? 'map-selected-row' : ''}>
              <th scope="row"><button className="secondary" aria-pressed={activeGroup?.key === group.key}
                onClick={() => { setLimit(50); change({ intersection: activeGroup?.key === group.key ? null : group.key }) }}>
                {groupLabel(group.tags)}</button></th>
              {data.tags.filter(tag => tag.count).map(tag => <td key={tag.id}>
                <span className={`map-membership${group.tags.includes(tag.id) ? ' included' : ''}`}
                  role="img"
                  aria-label={group.tags.includes(tag.id) ? 'Included' : 'Not included'} />
              </td>)}
              <td><span className="map-count">{group.questions.length}
                <span className="map-bar" style={{ width: `${group.questions.length / data.intersections[0]!.questions.length * 100}%` }} /></span></td>
            </tr>)}</tbody>
          </table>
        </div>
        {data.intersections.length > rowLimit && <button className="secondary" onClick={() => setRowLimit(rowLimit + 30)}>Show more intersections</button>}
      </div>}
    {data.questions.length > 0 && <section className="panel" aria-label="Map question links">
      <h3>{activeGroup ? `Questions tagged exactly: ${groupLabel(activeGroup.tags)}` : 'Question links'}</h3>
      <p>{listed.length} questions{activeGroup ? ' in this exact intersection' : ' in the current map'}</p>
      {activeGroup && <button className="secondary" onClick={() => change({ intersection: null })}>Show all map questions</button>}
      <ul className="map-question-list">{listed.slice(0, limit).map(question => <li key={question.id}>
        <a href={questionHref(question.id)} onClick={event => open(event, question.id)}>{questionLabel(question)}</a>
        <span className="small muted"> {question.day} - {groupLabel(question.tags)}</span>
      </li>)}</ul>
      {listed.length > limit && <button className="secondary" onClick={() => setLimit(limit + 50)}>Show more map questions</button>}
    </section>}
  </section>
}
