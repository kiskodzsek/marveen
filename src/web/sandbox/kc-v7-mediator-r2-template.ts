// kc-v7-mediator-r2 = kc-v7-mediator byte for byte, plus block (M7) at the end (card e87fea66, runbook 6(a)). The live
// probe of 2026-12-21 under the loaded kc-v7-mediator found the vault headers helper (scripts/vault-headers-helper.mjs)
// unable to give the mediator its Stripe header: the helper opens its own key (allowed by the (M6) literal), then checks
// the key path with realpathSync, which lstats every component; (M6) refuses every agent's .claude-config folder, the
// mediator's own included, so the lstat of that folder is EPERM and the helper fails closed ("the own agent key path is
// not readable"). Measured under the loaded profile with sandbox-exec (security review, the lstat reproduction): the
// folder's lstat and realpathSync(key) EPERM; with (M7) both ok, while the folder's listing, another agent's key and
// another agent's .claude-config stay refused.
// (M7) gives back the metadata of that ONE folder (its mode, times and size): no file-read-data, so its listing stays
// refused, and every other file in it but the key stays unreadable. Allow only; nothing else changes. The LaunchAgents
// block is appended after this one by the render, as for every profile.
// Do not edit by hand: a change is a new profile, a new name in SANDBOX_PROFILES and a new hash review.
import { KC_V7_MEDIATOR_TEMPLATE } from './kc-v7-mediator-template.js'

export const KC_V7_MEDIATOR_R2_BLOCK = String.raw`
;; ---- mediator r2 (card e87fea66, 6(a) of 2026-12-21).

;; (M7) the own key's folder: metadata only, so the vault headers helper's realpath of its own key resolves (it lstats
;;      every component of the path). Not its listing, not any other file in it: (M6) still refuses those.
(allow file-read-metadata (literal "@ROOT@/agents/@SELF@/.claude-config"))
`

export const KC_V7_MEDIATOR_R2_TEMPLATE = KC_V7_MEDIATOR_TEMPLATE + KC_V7_MEDIATOR_R2_BLOCK
