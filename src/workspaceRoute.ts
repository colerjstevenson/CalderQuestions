import { useCallback, useEffect, useRef, useState } from 'react'

export type WorkspaceView = 'collection' | 'favorites' | 'cleanup' | 'stats' | 'tags' | 'map' | 'export'
export interface WorkspaceRoute {
  view: WorkspaceView
  question: string
}

function readRoute(): WorkspaceRoute {
  const parts = window.location.hash.slice(1).split('/')
  const view = parts[0] === 'favorites' || parts[0] === 'cleanup' || parts[0] === 'stats'
    || parts[0] === 'tags' || parts[0] === 'map' || parts[0] === 'export' ? parts[0] : 'collection'
  return { view, question: parts[1] === 'questions' ? parts.slice(2).join('/') : '' }
}

export function routeHash(route: WorkspaceRoute) {
  return `#${route.view}${route.question ? `/questions/${route.question}` : ''}`
}

export function useWorkspaceRoute(allowLeave: () => boolean, onRouteChange?: (route: WorkspaceRoute) => void) {
  const [route, setRoute] = useState(readRoute)
  const current = useRef({ route, index: 0 })
  const restoring = useRef(false)
  const guard = useRef(allowLeave)
  const routeChange = useRef(onRouteChange)
  useEffect(() => { guard.current = allowLeave }, [allowLeave])
  useEffect(() => { routeChange.current = onRouteChange }, [onRouteChange])
  useEffect(() => {
    window.history.replaceState({ workspaceIndex: 0 }, '', window.location.href)
    const changed = () => {
      const next = readRoute()
      if (restoring.current) {
        if (routeHash(next) === routeHash(current.current.route)) restoring.current = false
        return
      }
      if (routeHash(next) === routeHash(current.current.route)) return
      const index: unknown = window.history.state?.workspaceIndex
      if (!guard.current()) {
        if (typeof index === 'number' && index !== current.current.index) {
          restoring.current = true
          window.history.go(current.current.index - index)
        } else {
          window.history.replaceState({ workspaceIndex: current.current.index }, '', routeHash(current.current.route))
        }
        return
      }
      current.current = { route: next, index: typeof index === 'number' ? index : current.current.index + 1 }
      window.history.replaceState({ workspaceIndex: current.current.index }, '', routeHash(next))
      setRoute(next)
      routeChange.current?.(next)
    }
    window.addEventListener('popstate', changed)
    window.addEventListener('hashchange', changed)
    return () => {
      window.removeEventListener('popstate', changed)
      window.removeEventListener('hashchange', changed)
    }
  }, [])
  const navigate = useCallback((next: WorkspaceRoute) => {
    if (routeHash(next) === routeHash(current.current.route) || !guard.current()) return
    const index = current.current.index + 1
    window.history.pushState({ workspaceIndex: index }, '', routeHash(next))
    current.current = { route: next, index }
    setRoute(next)
    routeChange.current?.(next)
  }, [])
  return { route, navigate }
}
