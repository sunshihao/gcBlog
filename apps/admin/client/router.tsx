import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'

const NAVIGATE_EVENT = 'admin:navigate'

export function navigate(to: string): void {
  if (window.location.pathname + window.location.search === to) return
  window.history.pushState(null, '', to)
  window.dispatchEvent(new Event(NAVIGATE_EVENT))
}

export function usePath(): string {
  const [path, setPath] = useState(window.location.pathname)

  useEffect(() => {
    const update = () => setPath(window.location.pathname)
    window.addEventListener('popstate', update)
    window.addEventListener(NAVIGATE_EVENT, update)
    return () => {
      window.removeEventListener('popstate', update)
      window.removeEventListener(NAVIGATE_EVENT, update)
    }
  }, [])

  return path
}

interface LinkProps {
  href: string
  className?: string
  children: ReactNode
  onClick?: () => void
}

export function Link({ href, className, children, onClick }: LinkProps) {
  return (
    <a
      href={href}
      className={className}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
        event.preventDefault()
        onClick?.()
        navigate(href)
      }}
    >
      {children}
    </a>
  )
}
