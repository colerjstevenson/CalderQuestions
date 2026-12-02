import { useMemo, useState } from 'react'
import type { CleanupEntry, CleanupTag } from './lib/api'
import { calendarDate, collectionStats, monthDays, monthlyStats, statsYears, unansweredByMonth } from './lib/stats'
import { VisualExportMarker } from './VisualExportMarker'
import './Stats.css'

const number = new Intl.NumberFormat('en', { maximumFractionDigits: 1 })
const format = (value: number | null) => value === null ? 'No data' : number.format(value)
const monthFormat = new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' })
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function Stats({ entries, tags, timezone, questionHref, onOpenQuestion, exportSource = false, selectedYear, onYearChange, hidden }: {
  entries: CleanupEntry[]; tags: CleanupTag[]; timezone: string
  questionHref: (id: string) => string
  onOpenQuestion?: (id: string) => void
  exportSource?: boolean
  selectedYear?: number | null
  onYearChange?: (year: number) => void
  /** Question ids counted in totals but not linked or measured (static-site Private stubs). */
  hidden?: Set<string>
}) {
  const stats = useMemo(() => collectionStats(entries, tags, hidden), [entries, tags, hidden])
  const unansweredMonths = useMemo(() => unansweredByMonth(stats), [stats])
  const unansweredPeak = unansweredMonths.reduce((max, month) => Math.max(max, month.count), 1)
  const monthSlot = 560 / Math.max(1, unansweredMonths.length)
  const monthLabelStep = Math.ceil(unansweredMonths.length / 6)
  const years = statsYears(stats, timezone)
  const [chosenYear, setYear] = useState<number | null>(null)
  const requestedYear = selectedYear === undefined ? chosenYear : selectedYear
  const year = requestedYear !== null && years.includes(requestedYear) ? requestedYear : years[years.length - 1]!
  const [selectedDay, setSelectedDay] = useState('')
  const selected = selectedDay.startsWith(`${year}-`) ? selectedDay : ''
  const months = monthlyStats(stats, year)
  const day = stats.days.get(selected)
  const exportContext = `All-time saved Collection. Excluded questions/answers and unmatched answers are not counted. Timezone: ${timezone}.`

  function questionLink(question: CleanupEntry, label: string) {
    if (hidden?.has(question.kind === 'answer' ? question.parent : question.id)) return <span>Private question</span>
    return <a href={questionHref(question.kind === 'answer' ? question.parent : question.id)}
      onClick={event => {
        if (onOpenQuestion && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
          event.preventDefault()
          onOpenQuestion(question.kind === 'answer' ? question.parent : question.id)
        }
      }}>{label}</a>
  }

  function lengthPanel(label: string, values: typeof stats.questionWords) {
    const peak = values.histogram.reduce((max, bin) => Math.max(max, bin.count), 1)
    const chartWidth = 600
    const slot = (chartWidth - 40) / Math.max(1, values.histogram.length)
    const labelStep = Math.ceil(values.histogram.length / 7)
    const binLabel = (bin: typeof values.histogram[number]) =>
      bin.min === bin.max ? String(bin.min) : `${bin.min}-${bin.max}`
    return <section className="panel" data-visual-region>
      <h3 data-visual-omit>{label} word counts</h3>
      {exportSource && <VisualExportMarker title={`${label} word counts`} kind="chart"
        context={`${exportContext} Words are whitespace-separated tokens containing a letter or number; attachment-only entries count as zero words.`}
        filename={`calder-${label.toLowerCase()}-length.png`} />}
      <p>Total: {format(values.total)} words · Average: {format(values.average)} words</p>
      <figure className="stats-histogram">
        <figcaption>{label} length distribution</figcaption>
        {values.histogram.length ? <>
          <p className="small muted">Word count on the horizontal axis; number of {label.toLowerCase()}s on the vertical axis.
            Each bucket spans five words. Dense charts show fewer labels<span data-visual-omit>; exact counts are available below</span>.</p>
          <svg viewBox={`0 0 ${chartWidth} 240`}
            role="img" aria-label={`${label} length histogram`}>
            <title>{label} length histogram</title>
            <desc>{values.histogram.map(bin => `${binLabel(bin)} words: ${bin.count} ${label.toLowerCase()}s`).join('; ')}</desc>
            <line x1="35" y1="20" x2="35" y2="200" className="stats-axis" />
            <line x1="35" y1="200" x2={chartWidth - 5} y2="200" className="stats-axis" />
            <text x="28" y="25" textAnchor="end">{peak}</text>
            <text x="28" y="204" textAnchor="end">0</text>
            {values.histogram.map((bin, index) => {
              const height = bin.count / peak * 160
              const x = 35 + index * slot
              const gap = Math.min(1, slot * .1)
              return <g key={bin.min}>
                <rect x={x + gap} y={200 - height} width={slot - gap * 2} height={height} className="stats-bar">
                  <title>{binLabel(bin)} words: {bin.count} {label.toLowerCase()}s</title>
                </rect>
                {slot >= 32 && <text x={x + slot / 2} y={192 - height} textAnchor="middle">{bin.count}</text>}
                {index % labelStep === 0 && <text x={x + slot / 2} y="222" textAnchor="middle">{binLabel(bin)}</text>}
              </g>
            })}
          </svg>
          <details data-visual-omit><summary>View exact histogram counts</summary>
            <div className="stats-table"><table>
              <thead><tr><th scope="col">Words</th><th scope="col">{label}s</th></tr></thead>
              <tbody>{values.histogram.map(bin => <tr key={bin.min}>
                <th scope="row">{binLabel(bin)}</th><td>{bin.count}</td>
              </tr>)}</tbody>
            </table></div>
          </details>
        </> : <p>No data for a histogram.</p>}
      </figure>
      {(['shortest', 'longest'] as const).map(kind => {
        const item = values[kind]
        return <div key={kind} className="stats-extreme" data-visual-omit>
          <h4>{kind === 'shortest' ? 'Shortest' : 'Longest'} {label.toLowerCase()}</h4>
          {item ? <>
            <p>{format(item.words)} words · {item.entry.day}
              {item.ties > 1 && ` · ${item.ties} tied entries (showing earliest)`}</p>
            {questionLink(item.entry, item.entry.text ? item.entry.text.slice(0, 180) + (item.entry.text.length > 180 ? '...' : '')
              : `Attachment-only ${label.toLowerCase()}`)}
          </> : <p>No data</p>}
        </div>
      })}
    </section>
  }

  const cards = [
    ['Questions', format(stats.questions.length)], ['Answers', format(stats.answers.length)],
    ['Answered questions', format(stats.answered)], ['Unanswered questions', format(stats.unanswered)],
    ['Answered rate', stats.answerRate === null ? 'No data' : `${format(stats.answerRate)}%`],
    ['Average answers per question', format(stats.averageAnswers)],
  ]

  return <section className="stats" aria-labelledby="stats-heading">
    <h2 id="stats-heading">Collection stats</h2>
    <p className="muted">All-time saved Collection, independent of list filters. Excluded questions/answers and unmatched answers are not counted.</p>
    <section data-visual-region>
    {exportSource && <VisualExportMarker title="Collection summary" kind="cards"
      context={exportContext} filename="calder-collection-summary.png" />}
    <dl className="stats-cards">{cards.map(([label, value]) => <div className="panel" key={label}>
      <dt>{label}</dt><dd>{value}</dd>
    </div>)}</dl>
    </section>
    <section className="panel" data-visual-region>
      <h3 data-visual-omit>Unanswered questions by month</h3>
      {exportSource && <VisualExportMarker title="Unanswered questions by month" kind="chart"
        context={exportContext} filename="calder-unanswered-by-month.png" />}
      <p className="small muted">Currently unanswered questions grouped by their assigned month, across the full Collection.
        This is not the historical unanswered backlog. Months with no unanswered questions are included.</p>
      <figure className="stats-histogram">
        <figcaption>All-time monthly unanswered questions</figcaption>
        {unansweredMonths.length ? <>
          <p className="small muted">Question month on the horizontal axis; unanswered question count on the vertical axis.
            Dense charts show fewer labels<span data-visual-omit>; exact counts are available below</span>.</p>
          <svg viewBox="0 0 600 240" role="img" aria-label="Unanswered questions by month histogram">
            <title>Unanswered questions by month histogram</title>
            <desc>{unansweredMonths.map(bin => `${bin.month}: ${bin.count} unanswered questions`).join('; ')}</desc>
            <line x1="35" y1="20" x2="35" y2="200" className="stats-axis" />
            <line x1="35" y1="200" x2="595" y2="200" className="stats-axis" />
            <text x="28" y="25" textAnchor="end">{unansweredPeak}</text>
            <text x="28" y="204" textAnchor="end">0</text>
            {unansweredMonths.map((bin, index) => {
              const height = bin.count / unansweredPeak * 160
              const x = 35 + index * monthSlot
              const gap = Math.min(1, monthSlot * .1)
              return <g key={bin.month}>
                <rect x={x + gap} y={200 - height} width={monthSlot - gap * 2} height={height} className="stats-bar">
                  <title>{bin.month}: {bin.count} unanswered questions</title>
                </rect>
                {monthSlot >= 32 && <text x={x + monthSlot / 2} y={192 - height} textAnchor="middle">{bin.count}</text>}
                {index % monthLabelStep === 0 && <text x={x + monthSlot / 2} y="222" textAnchor="middle">{bin.month}</text>}
              </g>
            })}
          </svg>
          <details data-visual-omit><summary>View exact monthly unanswered counts</summary>
            <div className="stats-table"><table>
              <thead><tr><th scope="col">Month</th><th scope="col">Unanswered questions</th></tr></thead>
              <tbody>{unansweredMonths.map(bin => <tr key={bin.month}>
                <th scope="row">{bin.month}</th><td>{format(bin.count)}</td>
              </tr>)}</tbody>
            </table></div>
          </details>
        </> : <p>No data for a histogram.</p>}
      </figure>
    </section>
    <div className="stats-columns">{lengthPanel('Question', stats.questionWords)}{lengthPanel('Answer', stats.answerWords)}</div>
    <p className="small muted">Words are whitespace-separated tokens containing a letter or number. Punctuation-only and emoji-only tokens do not count.
      Attachment-only entries count as zero words, including in averages and histograms.
      Shortest answer excludes zero-word answers.</p>
    <section className="panel" data-visual-region>
      <h3 data-visual-omit>All-time counts by tag</h3>
      {exportSource && <VisualExportMarker title="All-time counts by tag" kind="table"
        context={exportContext} filename="calder-counts-by-tag.png" />}
      <p className="small muted">Answers inherit their question's tags. Multi-tag rows overlap; do not sum them.</p>
      <div className="stats-table"><table><thead><tr><th scope="col">Tag</th><th scope="col">Questions</th><th scope="col">Answers</th></tr></thead>
        <tbody>{stats.tags.map(tag => <tr key={tag.id}><th scope="row">{tag.name}</th>
          <td>{format(tag.questions)}</td><td>{format(tag.answers)}</td></tr>)}</tbody></table></div>
    </section>
    <section aria-labelledby="calendar-heading" data-visual-region>
      <div className="stats-year" data-visual-omit>
        <h3 id="calendar-heading">Year calendar</h3>
        <label>Year <select value={year} onChange={event => {
          const next = Number(event.target.value)
          setYear(next); onYearChange?.(next); setSelectedDay('')
        }}>
          {years.map(value => <option key={value} value={value}>{value}</option>)}
        </select></label>
      </div>
      {exportSource && <VisualExportMarker title={`Year calendar ${year}`} kind="calendar"
        context={`Saved Collection for ${year}. ${exportContext}`} filename={`calder-calendar-${year}.png`} />}
      <p className="small muted">Dates follow the question's assigned day ({timezone}). Answers appear on their question's day, not the day they were sent.</p>
      <ul className="stats-legend" aria-label="Calendar legend">
        <li><span className="stats-dot empty" />No question</li>
        <li><span className="stats-dot question" />Question only</li>
        <li><span className="stats-dot answered" />Question with answers</li>
      </ul>
      <p className="small muted"><span data-visual-omit>Select a day for details. </span>Green can include both answered and unanswered questions.</p>
      <div className="stats-calendar">
        {months.map((_, month) => {
          const name = monthFormat.format(calendarDate(year, month, 1))
          const layout = monthDays(year, month)
          return <section className="panel stats-month" key={month} aria-label={`${name} ${year}`}>
            <h4>{name}</h4>
            <div className="stats-days">
              {weekdays.map(name => <span className="stats-weekday" key={name}>{name}</span>)}
              {Array.from({ length: layout.offset }, (_, index) => <span key={`blank-${index}`} />)}
              {Array.from({ length: layout.count }, (_, index) => {
                const date = `${year}-${String(month + 1).padStart(2, '0')}-${String(index + 1).padStart(2, '0')}`
                const counts = stats.days.get(date)
                const status = !counts ? 'No question' : counts.answers ? 'Question with answers' : 'Question only'
                return <button key={date} className="stats-day secondary" aria-pressed={selected === date}
                  aria-label={`${date}: ${status}; ${counts?.questions.length || 0} questions, ${counts?.answers || 0} answers, ${counts?.unanswered || 0} unanswered`}
                  onClick={() => setSelectedDay(date)}>
                  <span>{index + 1}</span><span aria-hidden="true"
                    className={`stats-dot ${!counts ? 'empty' : counts.answers ? 'answered' : 'question'}`} />
                </button>
              })}
            </div>
          </section>
        })}
      </div>
      {selected && <section className="panel stats-selected" aria-live="polite" data-visual-omit>
        <h4>{selected}</h4>
        {day ? <>
          <p>{day.questions.length} questions · {day.answers} answers · {day.unanswered} unanswered</p>
          <ul>{day.questions.map(question => <li key={question.id}>
            {questionLink(question, question.text || 'Attachment-only question')}
            <span> · {stats.answersByQuestion.get(question.id)?.length || 0} answers</span>
          </li>)}</ul>
        </> : <p>No questions on this day.</p>}
      </section>}
    </section>
    <section className="panel" data-visual-region>
      <h3 data-visual-omit>Monthly totals for {year}</h3>
      {exportSource && <VisualExportMarker title={`Monthly totals for ${year}`} kind="table"
        context={`Saved Collection for ${year}. Dates follow the question's assigned day; answers count on their question's day. Timezone: ${timezone}.`}
        filename={`calder-monthly-totals-${year}.png`} />}
      <div className="stats-table"><table><thead><tr><th scope="col">Month</th><th scope="col">Questions</th>
        <th scope="col">Answers</th><th scope="col">Unanswered questions</th></tr></thead>
        <tbody>{months.map((month, index) => <tr key={index}>
          <th scope="row">{monthFormat.format(calendarDate(year, index, 1))}</th>
          <td>{format(month.questions)}</td><td>{format(month.answers)}</td><td>{format(month.unanswered)}</td>
        </tr>)}</tbody></table></div>
    </section>
  </section>
}
