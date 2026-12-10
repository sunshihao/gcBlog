import type { ReactNode } from 'react'

export type IconName =
  | 'bold'
  | 'italic'
  | 'strike'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'bulletList'
  | 'orderedList'
  | 'quote'
  | 'codeBlock'
  | 'inlineCode'
  | 'link'
  | 'image'
  | 'download'
  | 'table'
  | 'hr'
  | 'undo'
  | 'redo'

function Svg({ children }: { children: ReactNode }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

export function Icon({ name }: { name: IconName }) {
  switch (name) {
    case 'bold':
      return (
        <Svg>
          <path d="M7 5h6.2a3.5 3.5 0 0 1 0 7H7z" />
          <path d="M7 12h7.2a3.5 3.5 0 0 1 0 7H7z" />
        </Svg>
      )
    case 'italic':
      return (
        <Svg>
          <path d="M16 5h-4M12 19H8M14.5 5 9.5 19" />
        </Svg>
      )
    case 'strike':
      return (
        <Svg>
          <path d="M5 12h14" />
          <path d="M8.5 7.8A3.7 3.7 0 0 1 12 6c2 0 3.5.9 3.9 2.4" />
          <path d="M15.5 16.2A3.7 3.7 0 0 1 12 18c-2 0-3.5-.9-3.9-2.4" />
        </Svg>
      )
    case 'bulletList':
      return (
        <Svg>
          <path d="M9 6h11M9 12h11M9 18h11" />
          <circle cx="4.5" cy="6" r="1" fill="currentColor" stroke="none" />
          <circle cx="4.5" cy="12" r="1" fill="currentColor" stroke="none" />
          <circle cx="4.5" cy="18" r="1" fill="currentColor" stroke="none" />
        </Svg>
      )
    case 'orderedList':
      return (
        <Svg>
          <path d="M10 6h10M10 12h10M10 18h10" />
          <text x="2.5" y="8" fontSize="7" fill="currentColor" stroke="none">
            1
          </text>
          <text x="2.5" y="14.5" fontSize="7" fill="currentColor" stroke="none">
            2
          </text>
          <text x="2.5" y="21" fontSize="7" fill="currentColor" stroke="none">
            3
          </text>
        </Svg>
      )
    case 'quote':
      return (
        <Svg>
          <path d="M9 7H5.5A1.5 1.5 0 0 0 4 8.5v5A1.5 1.5 0 0 0 5.5 15H8l-2 4" />
          <path d="M19 7h-3.5A1.5 1.5 0 0 0 14 8.5v5a1.5 1.5 0 0 0 1.5 1.5H18l-2 4" />
        </Svg>
      )
    case 'codeBlock':
      return (
        <Svg>
          <path d="m8 8-4 4 4 4M16 8l4 4-4 4" />
        </Svg>
      )
    case 'inlineCode':
      return <span className="tb-letter tb-letter-mono">{'`'}</span>
    case 'link':
      return (
        <Svg>
          <path d="M10.5 13.5a4.5 4.5 0 0 0 6.4 0l2-2a4.5 4.5 0 0 0-6.4-6.4l-1.1 1.1" />
          <path d="M13.5 10.5a4.5 4.5 0 0 0-6.4 0l-2 2a4.5 4.5 0 0 0 6.4 6.4l1.1-1.1" />
        </Svg>
      )
    case 'image':
      return (
        <Svg>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <circle cx="8.5" cy="9.5" r="1.5" />
          <path d="m21 15-4.5-4.5L10 17l-2.5-2.5L3 19" />
        </Svg>
      )
    case 'download':
      return (
        <Svg>
          <path d="M12 4v10" />
          <path d="m7.5 10.5 4.5 4.5 4.5-4.5" />
          <path d="M5 19h14" />
        </Svg>
      )
    case 'table':
      return (
        <Svg>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M3 9.5h18M9.5 9.5V20M15 9.5V20M3 15h18" />
        </Svg>
      )
    case 'hr':
      return (
        <Svg>
          <path d="M4 12h16" />
          <path d="M7 7h10M7 17h10" opacity="0.45" />
        </Svg>
      )
    case 'undo':
      return (
        <Svg>
          <path d="M8 7 4 11l4 4" />
          <path d="M4 11h9a6 6 0 0 1 6 6" />
        </Svg>
      )
    case 'redo':
      return (
        <Svg>
          <path d="m16 7 4 4-4 4" />
          <path d="M20 11h-9a6 6 0 0 0-6 6" />
        </Svg>
      )
    case 'h1':
    case 'h2':
    case 'h3':
      return <span className="tb-letter">{name.toUpperCase()}</span>
    default:
      return null
  }
}
