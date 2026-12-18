// kc-v6-juro = the approved kc-v5-juro template byte for byte, plus the kc-v6 block (14)-(16) (card 869b949c): Juro's
// three connector ports (13) and the per-agent temporary folders. Rendered for juro only (SANDBOX_PROFILES onlyFor).
// Do not edit by hand: a change is a new profile, a new name in SANDBOX_PROFILES and a new hash review.
import { KC_V5_JURO_TEMPLATE } from './kc-v5-juro-template.js'
import { KC_V6_BLOCK } from './kc-v6-template.js'

export const KC_V6_JURO_TEMPLATE = KC_V5_JURO_TEMPLATE + KC_V6_BLOCK
