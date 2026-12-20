// Card cd62fff1: kc-v9-juro = kc-v7-juro + the kc-v9 block (20)-(22), rendered for juro only (its connector ports, block
// (13), stay as in kc-v7-juro). Do not edit by hand: a change is a new hash review.
import { KC_V7_JURO_TEMPLATE } from './kc-v7-juro-template.js'
import { KC_V9_BLOCK } from './kc-v9-template.js'

export const KC_V9_JURO_TEMPLATE = KC_V7_JURO_TEMPLATE + KC_V9_BLOCK
