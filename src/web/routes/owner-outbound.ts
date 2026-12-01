import { lastOwnerOutboundAt } from '../../db.js'
import { resolveOwnerChatId } from '../../owner-chat.js'
import { MAIN_AGENT_ID } from '../../config.js'
import { json, methodNotAllowed } from '../http-helpers.js'
import type { RouteContext } from './types.js'

// GET /api/owner-outbound/last -> {"at": <unix s> | null}
//
// The time of the main agent's latest outbound channel line to the owner (his private chat or a group chat), and
// nothing else: no text, no chat id, no other agent, no query (card 6aa0a853, decision 58681). Two guards read it
// (patrik-csend-or, patrik-wait-guard: "has the owner been answered since X?"); under the kc-v5 sandbox profile they
// can no longer open the database file, and an agent's narrow key reaches only this one number.
//
// 503 when the owner chat cannot be resolved: a guard must fail closed (not measurable), never read "no line yet"
// as an answer. 400 on any query parameter, so the endpoint cannot grow a filter by accident.
export async function tryHandleOwnerOutbound(ctx: RouteContext): Promise<boolean> {
  const { res, path, method, url } = ctx
  if (path !== '/api/owner-outbound/last') return false
  if (method !== 'GET') {
    methodNotAllowed(res, method, ['GET'])
    return true
  }
  if ([...url.searchParams.keys()].length > 0) {
    json(res, { error: 'no query parameter on this endpoint' }, 400)
    return true
  }
  const owner = resolveOwnerChatId()
  if (owner === null) {
    json(res, { error: 'owner chat not resolvable' }, 503)
    return true
  }
  json(res, { at: lastOwnerOutboundAt(MAIN_AGENT_ID, owner) })
  return true
}
