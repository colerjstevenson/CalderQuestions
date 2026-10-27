import { useMemo, useState } from 'react'
import type { CleanupEntry, CleanupWorkspace } from './lib/api'
import { AttachmentList } from './CleanupAttachments'

export function MatchingBoard({ workspace, disabled, onChoose, onExclude, onPair }: {
  workspace: CleanupWorkspace; disabled: boolean
  onChoose: (entry: CleanupEntry) => boolean
  onExclude: (entry: CleanupEntry) => void
  onPair: (answer: string, question: string) => void
}) {
  const [questionId, setQuestionId] = useState('')
  const [answerId, setAnswerId] = useState('')
  const [questionSearch, setQuestionSearch] = useState('')
  const [answerSearch, setAnswerSearch] = useState('')
  const [questionFilter, setQuestionFilter] = useState('active')
  const [answerFilter, setAnswerFilter] = useState('all')
  const [questionLimit, setQuestionLimit] = useState(50)
  const [answerLimit, setAnswerLimit] = useState(50)
  const entries = useMemo(() => new Map(workspace.entries.map(entry => [entry.id, entry])), [workspace.entries])
  const attachmentMap = useMemo(() => {
    const map = new Map<string, typeof workspace.attachments>()
    for (const item of workspace.attachments) {
      const group = map.get(item.entry) || []
      group.push(item)
      map.set(item.entry, group)
    }
    return map
  }, [workspace.attachments])
  const activeAnswers = workspace.entries.filter(entry => entry.kind === 'answer' && !entry.excluded)
  const selectedAnswer = entries.get(answerId)
  const selectedQuestion = entries.get(questionId)
  const unmatched = activeAnswers.filter(answer => !answer.parent)
  const answersForQuestion = activeAnswers.filter(answer => answer.parent === questionId)
  const answersByQuestion = new Map<string, number>()
  for (const answer of activeAnswers) answersByQuestion.set(answer.parent, (answersByQuestion.get(answer.parent) || 0) + 1)
  const questions = workspace.entries.filter(entry => entry.kind === 'question'
    && (questionFilter === 'excluded' ? entry.excluded : !entry.excluded)
    && (questionFilter !== 'unanswered' || !answersByQuestion.get(entry.id))
    && (questionFilter !== 'multiple' || !!workspace.multipleDays[entry.day])
    && `${entry.day} ${entry.text}`.toLowerCase().includes(questionSearch.toLowerCase()))
  const answers = workspace.entries.filter(entry => entry.kind === 'answer'
    && (answerFilter === 'excluded' ? entry.excluded : !entry.excluded)
    && (answerFilter !== 'unmatched' || !entry.parent)
    && (answerFilter !== 'current' || (!!questionId && entry.parent === questionId))
    && `${entry.day} ${entry.text}`.toLowerCase().includes(answerSearch.toLowerCase()))
    .sort((a, b) => new Date(a.sentAt).getTime() - new Date(b.sentAt).getTime()
      || a.id.localeCompare(b.id))
  const attachments = (id: string) => attachmentMap.get(id) || []
  function detail(entry: CleanupEntry) {
    return onChoose(entry)
  }
  return <section className="matching-board" aria-label="Question and answer matching">
    <div className="matching-instructions panel">
      <h2>Match questions and answers</h2>
      <p>Select an answer on the right, then choose <strong>Match here</strong> on its question.
        Use <strong>Unpair</strong> to send an answer back to the unmatched queue. Exclude or restore
        questions and answers directly from their lists.</p>
      <p className="matching-counts"><strong>{unmatched.length} unmatched answers</strong>
        <span>{workspace.entries.filter(entry => entry.kind === 'question' && !entry.excluded
          && !answersByQuestion.get(entry.id)).length} unanswered questions</span></p>
      <p className="small muted">{workspace.attachments.filter(item => !item.entry).length} unattached files.
        Use Edit / Attach files on any entry to assign them.</p>
      <div className="matching-selection" aria-live="polite">
        {selectedAnswer && !selectedAnswer.excluded
          ? <><strong>Selected answer:</strong> {selectedAnswer.text || 'Attachment-only answer'}
            <p className="small">Currently: {selectedAnswer.parent
              ? entries.get(selectedAnswer.parent)?.text || 'Attachment-only question' : 'Unmatched'}</p>
            <button className="secondary" onClick={() => setAnswerId('')}>Clear answer selection</button></>
          : 'No answer selected. Pick an answer below to match it.'}
      </div>
      {disabled && <p className="small">Finish saving or cancel text edits before changing matches.</p>}
    </div>
    <div className="matching-columns">
      <section className="panel matching-column" aria-label="Questions to match">
        <div className="section-title"><h2>Questions</h2><span>{questions.length} shown</span></div>
        <label>Search questions<input value={questionSearch}
          onChange={event => { setQuestionSearch(event.target.value); setQuestionLimit(50) }} placeholder="Text or date" /></label>
        <label>Show<select value={questionFilter} onChange={event => {
          setQuestionFilter(event.target.value); setQuestionLimit(50)
        }}>
          <option value="active">Active questions</option><option value="unanswered">Unanswered</option>
          <option value="multiple">Multiple on one day</option><option value="excluded">Excluded questions</option>
        </select></label>
        <div className="matching-cards">
          {questions.slice(0, questionLimit).map(question => <article key={question.id}
            className={`match-card ${question.id === questionId ? 'chosen' : ''} ${question.excluded ? 'excluded' : ''}`}>
            <button className="question-item" aria-pressed={questionId === question.id}
              onClick={() => { if (detail(question)) setQuestionId(question.id) }}>
              <span className="small">{question.day}</span>
              <span>{question.text || 'Attachment-only question'}</span>
              <span className="small">{answersByQuestion.get(question.id) || 0} answers</span>
            </button>
            <AttachmentList items={attachments(question.id)} compact />
            <div className="match-actions">
              <button disabled={disabled || question.excluded || !selectedAnswer || selectedAnswer.excluded
                || selectedAnswer.parent === question.id}
                aria-label={`Match selected answer to ${question.text || 'attachment-only question'}`}
                onClick={() => onPair(answerId, question.id)}>Match here</button>
              <button className="secondary" disabled={disabled}
                aria-label={`${question.excluded ? 'Restore' : 'Exclude'} question: ${question.text || 'Attachment-only question'}`}
                onClick={() => onExclude(question)}>{question.excluded ? 'Restore question' : 'Exclude question'}</button>
              <a href="#entry-details" onClick={event => {
                if (!detail(question)) event.preventDefault()
              }}>Edit / Attach files</a>
            </div>
          </article>)}
          {!questions.length && <p>No questions match this view.</p>}
          {questions.length > questionLimit && <button className="secondary"
            onClick={() => setQuestionLimit(limit => limit + 50)}>Show more questions to match</button>}
        </div>
      </section>
      <section className="panel matching-column" aria-label="Answers to match">
        <div className="section-title"><h2>Answers</h2><span>{answers.length} shown</span></div>
        <label>Search answers<input value={answerSearch}
          onChange={event => { setAnswerSearch(event.target.value); setAnswerLimit(50) }} placeholder="Text or date" /></label>
        <label>Show answers<select value={answerFilter} onChange={event => {
          setAnswerFilter(event.target.value); setAnswerLimit(50)
        }}>
          <option value="all">All active answers</option><option value="unmatched">Unmatched answers</option>
          <option value="current">Selected question's answers</option><option value="excluded">Excluded answers</option>
        </select></label>
        <div className="matching-cards">
          {answers.slice(0, answerLimit).map(answer => <article key={answer.id}
            className={`match-card ${answer.id === answerId ? 'chosen' : ''} ${!answer.parent ? 'unmatched' : ''} ${answer.excluded ? 'excluded' : ''}`}>
            <button className="answer-select" disabled={disabled || answer.excluded}
              aria-pressed={answerId === answer.id} aria-label={`Select answer: ${answer.text || 'Attachment-only answer'}`}
              onClick={() => setAnswerId(answer.id)}>
              <span className="small">{new Date(answer.sentAt).toLocaleString()}</span>
              <span className="message-text">{answer.text || 'Attachment-only answer'}</span>
            </button>
            <p className="pair-label">{answer.parent
              ? <>Paired with: <strong>{entries.get(answer.parent)?.text || 'Attachment-only question'}</strong>
                {entries.get(answer.parent)?.excluded && ' (excluded question)'}</>
              : <strong>Unmatched</strong>}</p>
            <AttachmentList items={attachments(answer.id)} compact />
            <div className="match-actions">
              {answer.parent && <button className="secondary" disabled={disabled || answer.excluded}
                aria-label={`Unpair answer: ${answer.text || 'Attachment-only answer'}`}
                onClick={() => onPair(answer.id, '')}>Unpair</button>}
              <button className="secondary" disabled={disabled}
                aria-label={`${answer.excluded ? 'Restore' : 'Exclude'} answer: ${answer.text || 'Attachment-only answer'}`}
                onClick={() => onExclude(answer)}>{answer.excluded ? 'Restore answer' : 'Exclude answer'}</button>
              <a href="#entry-details" onClick={event => {
                if (!detail(answer)) event.preventDefault()
              }}>Edit / Attach files</a>
            </div>
          </article>)}
          {!answers.length && <p>No answers match this view.</p>}
          {answers.length > answerLimit && <button className="secondary"
            onClick={() => setAnswerLimit(limit => limit + 50)}>Show more answers</button>}
        </div>
      </section>
    </div>
    {selectedQuestion && <section className="panel matched-context" aria-label="Selected question and answers">
      <p className="eyebrow">Selected question · {selectedQuestion.day}</p>
      <p className="message-text">{selectedQuestion.text || 'Attachment-only question'}</p>
      <h3>Paired answers ({answersForQuestion.length})</h3>
      {answersForQuestion.map(answer => <div className="collection-answer" key={answer.id}>
        <p className="message-text">{answer.text || 'Attachment-only answer'}</p>
        <button className="secondary" disabled={disabled || answer.excluded}
          onClick={() => onPair(answer.id, '')}>Unpair this answer</button>
      </div>)}
      {!answersForQuestion.length && <p>No answers paired yet. Select an answer and use Match here.</p>}
    </section>}
  </section>
}
