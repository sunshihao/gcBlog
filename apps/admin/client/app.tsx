import { useEffect, useState } from 'react'

import { api, onUnauthorized } from './api.ts'
import { Spinner } from './components.tsx'
import { Link, navigate, usePath } from './router.tsx'
import { CategoriesPage } from './pages/categories.tsx'
import { FriendsPage } from './pages/friends.tsx'
import { CommentsPage } from './pages/comments.tsx'
import { EditorPage } from './pages/editor.tsx'
import { LoginPage } from './pages/login.tsx'
import { MediaPage } from './pages/media.tsx'
import { PostsPage } from './pages/posts.tsx'
import { SettingsPage } from './pages/settings.tsx'
import { StatsPage } from './pages/stats.tsx'
import { TagsPage } from './pages/tags.tsx'
import { ThemePage } from './pages/theme.tsx'

const NAV_ITEMS = [
  { href: '/', label: '文章' },
  { href: '/comments', label: '评论' },
  { href: '/stats', label: '访问' },
  { href: '/media', label: '媒体' },
  { href: '/theme', label: '主题' },
  { href: '/settings', label: '设置' },
]

const POSTS_SECTION_PATHS = ['/', '/tags', '/categories', '/friends']

const POSTS_SUBNAV = [
  { href: '/', label: '文章列表' },
  { href: '/tags', label: '标签' },
  { href: '/categories', label: '分类' },
  { href: '/friends', label: '友链' },
]

function isPostsSection(path: string): boolean {
  return path.startsWith('/posts/') || POSTS_SECTION_PATHS.includes(path)
}

function isActive(path: string, href: string): boolean {
  if (href === '/') return isPostsSection(path)
  if (href === '/settings') return path === '/settings' || path === '/export'
  return path === href
}

function isSubActive(path: string, href: string): boolean {
  if (href === '/') return path === '/' || path.startsWith('/posts/')
  return path === href
}

function NotFoundPage() {
  return (
    <section className="page">
      <div className="empty-state">
        <strong>页面不存在</strong>
        <p>
          <Link href="/" className="inline-link">
            返回文章列表
          </Link>
        </p>
      </div>
    </section>
  )
}

function Shell({
  children,
  onLogout,
}: {
  children: React.ReactNode
  onLogout: () => void
}) {
  const path = usePath()

  return (
    <div className="shell">
      <header className="topbar">
        <Link href="/" className="brand">
          <span className="brand-mark" aria-hidden="true">
            G
          </span>
          <span className="brand-name">博客管理端</span>
        </Link>

        <nav className="nav" aria-label="主导航">
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={isActive(path, item.href) ? 'nav-link is-active' : 'nav-link'}
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="topbar-actions">
          <Link href="/posts/new" className="btn btn-primary btn-small">
            新建文章
          </Link>
          <button className="btn btn-ghost btn-small" type="button" onClick={onLogout}>
            退出
          </button>
        </div>
      </header>

      {isPostsSection(path) ? (
        <nav className="subnav" aria-label="文章导航">
          <div className="subnav-inner">
            {POSTS_SUBNAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={isSubActive(path, item.href) ? 'subnav-link is-active' : 'subnav-link'}
              >
                {item.label}
              </Link>
            ))}
          </div>
        </nav>
      ) : null}

      <main className="content">{children}</main>
    </div>
  )
}

function renderRoute(path: string) {
  if (path === '/') return <PostsPage />
  if (path === '/posts/new') return <EditorPage id={null} />
  if (path === '/tags') return <TagsPage />
  if (path === '/categories') return <CategoriesPage />
  if (path === '/friends') return <FriendsPage />
  if (path === '/comments') return <CommentsPage />
  if (path === '/stats') return <StatsPage />
  if (path === '/media') return <MediaPage />
  if (path === '/theme') return <ThemePage />
  if (path === '/settings') return <SettingsPage />
  if (path === '/export') return <SettingsPage initialTab="export" />

  const editMatch = /^\/posts\/(\d+)\/edit$/.exec(path)
  if (editMatch) return <EditorPage key={editMatch[1]} id={editMatch[1]} />

  return <NotFoundPage />
}

export function App() {
  const path = usePath()
  const [authenticated, setAuthenticated] = useState<boolean | null>(null)

  useEffect(() => {
    let alive = true
    api<{ authenticated: boolean }>('/api/auth/me')
      .then((result) => {
        if (alive) setAuthenticated(result.authenticated)
      })
      .catch(() => {
        if (alive) setAuthenticated(false)
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => onUnauthorized(() => setAuthenticated(false)), [])

  useEffect(() => {
    if (authenticated && path === '/login') navigate('/')
  }, [authenticated, path])

  if (authenticated === null) {
    return (
      <div className="boot">
        <Spinner label="正在启动管理端…" />
      </div>
    )
  }

  if (!authenticated) {
    return (
      <LoginPage
        onSuccess={() => {
          setAuthenticated(true)
          if (path === '/login') navigate('/')
        }}
      />
    )
  }

  async function logout() {
    try {
      await api('/api/auth/logout', { method: 'POST' })
    } finally {
      setAuthenticated(false)
      navigate('/login')
    }
  }

  return <Shell onLogout={logout}>{renderRoute(path)}</Shell>
}
