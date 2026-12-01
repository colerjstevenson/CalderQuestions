import type { VisualKind } from './lib/visualPng'

export function VisualExportMarker({ title, context, filename, kind }: {
  title: string; context: string; filename: string; kind: VisualKind
}) {
  return <span hidden data-visual-omit data-visual-title={title} data-visual-context={context}
    data-visual-filename={filename} data-visual-kind={kind} />
}
