// kc-v7-juro = the approved kc-v6-juro template byte for byte, plus the kc-v7 block (17)-(18) (cards efeedb88,
// 0031d482). Rendered for juro only (SANDBOX_PROFILES onlyFor).
// Do not edit by hand: a change is a new profile, a new name in SANDBOX_PROFILES and a new hash review.
import { KC_V6_JURO_TEMPLATE } from './kc-v6-juro-template.js'
import { KC_V7_BLOCK } from './kc-v7-template.js'

export const KC_V7_JURO_TEMPLATE = KC_V6_JURO_TEMPLATE + KC_V7_BLOCK
