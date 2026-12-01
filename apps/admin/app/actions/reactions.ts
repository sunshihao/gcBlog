import { hashVisitor } from '../auth.ts'
import type { RouteContext } from '../context.ts'
import { json, notFound, readJsonObject, validationError } from '../http.ts'
import { addReaction, incrementView } from '../repo/reactions.ts'
import { getPostBySlug } from '../repo/posts.ts'

function publishedPostOr404(slug: string) {
  const post = getPostBySlug(slug)
  if (!post || post.status !== 'published') throw notFound()
  return post
}

/** POST /api/posts/:slug/reactions — body {kind:"like"}，同一 visitor 幂等。 */
export async function postReaction(context: RouteContext): Promise<Response> {
  const post = publishedPostOr404(context.params.slug ?? '')
  const body = await readJsonObject(context.request)
  if (body.kind !== 'like') {
    throw validationError({ kind: 'expected_one_of:like' })
  }
  const result = addReaction(post.id, 'like', hashVisitor(context.request))
  return json(result)
}

/** POST /api/posts/:slug/views — 按天累加，204。 */
export function postView(context: RouteContext): Response {
  const post = publishedPostOr404(context.params.slug ?? '')
  incrementView(post.id)
  return new Response(null, { status: 204 })
}
