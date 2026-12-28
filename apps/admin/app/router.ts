import { createRouter } from 'remix/router'

import { getMe, postLogin, postLogout } from './actions/auth.ts'
import {
  deleteFriendLinkAction,
  getFriendLinkStatuses,
  getFriendLinks,
  patchFriendLink,
  postFriendLink,
} from './actions/friends.ts'
import { getAdminComments, getPostComments, patchComment, postComment } from './actions/comments.ts'
import {
  deleteGuestbook,
  getGuestbook,
  patchGuestbook,
  postGuestbook,
  postGuestbookReply,
  postGuestbookReplyVote,
  postGuestbookVote,
  patchGuestbookReply,
  deleteGuestbookReply,
} from './actions/guestbook.ts'
import {
  deleteMediaAction,
  deleteMediaGroup,
  getMedia,
  getMediaGroups,
  getMediaReferences,
  patchMedia,
  patchMediaGroup,
  postMedia,
  postMediaGroup,
} from './actions/media.ts'
import {
  deletePostAction,
  getPost,
  getPosts,
  patchPost,
  postPosts,
} from './actions/posts.ts'
import { getMusicMeta } from './actions/music.ts'
import { getPostCounts, getSiteStats, postReaction, postView } from './actions/reactions.ts'
import { getHeat, postHeatRecompute } from './actions/heat.ts'
import {
  getPageStats,
  getVisitorStats,
  postInternalHits,
  postPageview,
} from './actions/pageviews.ts'
import {
  deleteCategoryAction,
  deleteTagAction,
  getCategories,
  getTags,
  patchCategory,
  patchTag,
  postCategory,
  postTag,
  postTagMerge,
} from './actions/taxonomy.ts'
import { getExport, getSiteSettings, postImport, putSiteSettings } from './actions/settings.ts'
import { getRebuildStatus, postRebuild } from './actions/rebuild.ts'
import { getTheme, getThemeSchema, postThemeReset, putTheme } from './actions/theme.ts'
import {
  serveClientAsset,
  serveFavicon,
  serveSpa,
  serveUpload,
} from './actions/static.ts'
import { errorResponse } from './http.ts'
import { cors, errorBoundary, originGuard } from './middleware.ts'

export const router = createRouter({
  middleware: [errorBoundary(), cors(), originGuard()],
  defaultHandler({ url }) {
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return errorResponse(404, 'not_found')
    }
    return new Response('Not Found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    })
  },
})

// --- 公开 API（SPEC §3） ----------------------------------------------------

router.get('/api/posts', getPosts)
router.get('/api/posts/:slug', getPost)
router.get('/api/tags', getTags)
router.get('/api/categories', getCategories)
router.get('/api/posts/:slug/comments', getPostComments)
router.post('/api/posts/:slug/comments', postComment)
router.post('/api/posts/:slug/reactions', postReaction)
router.post('/api/posts/:slug/views', postView)
router.get('/api/posts/:slug/counts', getPostCounts)
router.get('/api/site-stats', getSiteStats)
router.post('/api/pageviews', postPageview)
router.post('/api/internal/hits', postInternalHits)
router.get('/api/stats/pages', getPageStats)
router.get('/api/stats/visitors/:hash', getVisitorStats)
router.get('/api/heat', getHeat)
router.get('/api/guestbook', getGuestbook)
router.post('/api/guestbook', postGuestbook)
router.post('/api/guestbook/:id/vote', postGuestbookVote)
router.post('/api/guestbook/:id/replies', postGuestbookReply)

router.get('/api/theme', getTheme)
router.get('/api/music/meta', getMusicMeta)
router.get('/api/friend-links', getFriendLinks)
router.get('/api/friend-links/status', getFriendLinkStatuses)

// --- 认证 ------------------------------------------------------------------

router.post('/api/auth/login', postLogin)
router.post('/api/auth/logout', postLogout)
router.get('/api/auth/me', getMe)

// --- 管理端 API -------------------------------------------------------------

router.post('/api/posts', postPosts)
router.patch('/api/posts/:id', patchPost)
router.delete('/api/posts/:id', deletePostAction)
router.post('/api/tags', postTag)
router.post('/api/tags/merge', postTagMerge)
router.patch('/api/tags/:id', patchTag)
router.delete('/api/tags/:id', deleteTagAction)
router.post('/api/categories', postCategory)
router.patch('/api/categories/:id', patchCategory)
router.delete('/api/categories/:id', deleteCategoryAction)
router.post('/api/friend-links', postFriendLink)
router.patch('/api/friend-links/:id', patchFriendLink)
router.delete('/api/friend-links/:id', deleteFriendLinkAction)
router.get('/api/comments', getAdminComments)
router.patch('/api/comments/:id', patchComment)
// 注意顺序：/api/guestbook/replies/:id 必须排在 /api/guestbook/:id 之前，
// 否则 ':id' 会把 'replies' 吃掉（2026-12-11）。
// 回复投票：同样要排在 /:id 之前，否则 :id 会把 'replies' 当 id 吃掉
router.post('/api/guestbook/replies/:id/vote', postGuestbookReplyVote)
router.patch('/api/guestbook/replies/:id', patchGuestbookReply)
router.delete('/api/guestbook/replies/:id', deleteGuestbookReply)
router.patch('/api/guestbook/:id', patchGuestbook)
router.delete('/api/guestbook/:id', deleteGuestbook)
router.get('/api/media/groups', getMediaGroups)
router.post('/api/media/groups', postMediaGroup)
router.patch('/api/media/groups/:slug', patchMediaGroup)
router.delete('/api/media/groups/:slug', deleteMediaGroup)
router.get('/api/media/references', getMediaReferences)
router.get('/api/media', getMedia)
router.post('/api/media', postMedia)
router.patch('/api/media/:id', patchMedia)
router.delete('/api/media/:id', deleteMediaAction)
router.get('/api/settings', getSiteSettings)
router.put('/api/settings', putSiteSettings)
router.get('/api/theme/schema', getThemeSchema)
router.put('/api/theme', putTheme)
router.post('/api/theme/reset', postThemeReset)
router.get('/api/export', getExport)
router.post('/api/import', postImport)
router.post('/api/heat/recompute', postHeatRecompute)
router.post('/api/rebuild', postRebuild)
router.get('/api/rebuild', getRebuildStatus)

// --- 静态资源与 SPA 壳 ------------------------------------------------------

router.get('/assets/*path', serveClientAsset)
router.get('/uploads/*path', serveUpload)
router.get('/favicon.svg', serveFavicon)
router.get('/favicon.ico', serveFavicon)

for (const path of [
  '/',
  '/login',
  '/posts/new',
  '/posts/:id/edit',
  '/tags',
  '/categories',
  '/friends',
  '/comments',
  '/stats',
  '/media',
  '/theme',
  '/settings',
  '/export',
] as const) {
  router.get(path, serveSpa)
}
