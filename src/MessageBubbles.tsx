import type { CleanupAttachment, CleanupEntry } from './lib/api'

export type PngTheme = 'light' | 'dark' | 'transparent'

function attachmentKind(name: string) {
  if (/\.(mp3|m4a|aac|wav|ogg|caf)$/i.test(name)) return 'Audio'
  if (/\.(mp4|mov|m4v|webm)$/i.test(name)) return 'Video'
  if (/\.(heic|heif|tiff?|bmp|svg)$/i.test(name)) return 'Image file'
  return 'File'
}

export function MessageBubbles({ entries, attachments, timezone, theme, timestamps, includeAttachments }: {
  entries: CleanupEntry[]; attachments: CleanupAttachment[]; timezone: string
  theme: PngTheme; timestamps: boolean; includeAttachments: boolean
}) {
  const dateFormat = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  })
  return <div className={`message-exchange exchange-${theme}`}>
    {entries.map(entry => {
      const files = attachments.filter(item => item.entry === entry.id)
      return <div className={`exchange-message exchange-${entry.kind}`} key={entry.id}>
        {timestamps && <time dateTime={entry.sentAt}>{dateFormat.format(new Date(entry.sentAt))}</time>}
        <div className="exchange-bubble">
          {entry.text && <div className="exchange-text">{entry.text}</div>}
          {includeAttachments && files.map(file => /\.(png|jpe?g|gif|webp)$/i.test(file.name)
            ? <img key={file.id} src={`${file.url}?preview=1`} alt={file.name} />
            : <div className="exchange-file" key={file.id}>{attachmentKind(file.name)}: {file.name}</div>)}
          {!entry.text && (!includeAttachments || !files.length) && <div className="exchange-text">
            {includeAttachments ? 'Attachment unavailable' : 'Attachments not included'}
          </div>}
        </div>
      </div>
    })}
  </div>
}
