import type { PngSettings } from './lib/png'

export function PngOptions({ settings, onChange, hasAnswers = true }: {
  settings: PngSettings; onChange: (settings: PngSettings) => void; hasAnswers?: boolean
}) {
  return <div className="png-options">
    <label>Theme<select value={settings.theme} onChange={event => {
      const theme = event.target.value
      if (theme === 'light' || theme === 'dark' || theme === 'transparent') onChange({ ...settings, theme })
    }}>
      <option value="light">Light</option><option value="dark">Dark</option><option value="transparent">Transparent</option>
    </select></label>
    <label><input type="checkbox" checked={settings.includeAnswers} disabled={!hasAnswers}
      onChange={event => onChange({ ...settings, includeAnswers: event.target.checked })} /> Include answers</label>
    <label><input type="checkbox" checked={settings.timestamps}
      onChange={event => onChange({ ...settings, timestamps: event.target.checked })} /> Show timestamps</label>
    <label><input type="checkbox" checked={settings.includeAttachments}
      onChange={event => onChange({ ...settings, includeAttachments: event.target.checked })} /> Include attachments</label>
  </div>
}
