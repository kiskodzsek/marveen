// LAUNCHDOPS1013 (Klodel 2233 B; Viktor 2275/2338): the narrow launchd exception
// for Pulzus in the self-pace gate, and the shell-wrapper hole it uncovered
// (Kernel 2371: `bash -c "<scheduler> ..."` passed). Every refusal Viktor listed
// has a case here; the plist checks run against real temp files.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, readFileSync, unlinkSync, rmSync, copyFileSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  gateDecision,
  launchdOpsDecision,
  launchdShapeNearMiss,
  LAUNCHD_SHAPE_GATE_MSG,
  agentFromConfigDir,
  wrappedPayloads,
  LAUNCHD_OPS_AGENTS,
  LAUNCHD_APPROVED_PLIST_SHA256,
  // @ts-expect-error -- plain .mjs hook script, no types
} from '../../scripts/self-pace-gate.mjs'
import { SELF_PACE_LAUNCHD_AGENTS, selfPaceGateArgs, injectSelfPaceGate } from '../web/agent-scaffold.js'

const UID = 501
const home = mkdtempSync(join(tmpdir(), 'launchd-ops-'))
const agentsDir = join(home, 'Library', 'LaunchAgents')
const PLIST = join(agentsDir, 'hu.myshp.szamla.worker.plist')
let approvedBody: Buffer
const pulzus = { agent: 'pulzus', configDirAgent: 'pulzus', uid: UID, home }
const L = 'launchctl'                       // spelled once, so the test source reads plainly

// Card 8ae42dd0 follow-up: the mkdtemp home was never removed, so every run left a launchd-ops-* folder behind.
afterAll(() => rmSync(home, { recursive: true, force: true }))

beforeAll(() => {
  mkdirSync(agentsDir, { recursive: true })
  // A byte-identical copy of the approved worker plist (ops/szamla/deploy, Viktor 2205).
  approvedBody = readFileSync(join(__dirname, 'fixtures', 'hu.myshp.szamla.worker.plist'))
})

function writeApprovedPlist() {
  writeFileSync(PLIST, approvedBody)
}

describe('fixture sanity', () => {
  it('the fixture is byte-identical to the approved szamla worker plist', () => {
    const sha = createHash('sha256').update(approvedBody).digest('hex')
    expect(LAUNCHD_APPROVED_PLIST_SHA256['hu.myshp.szamla.worker'].has(sha)).toBe(true)
  })
})

describe('K1: the worker plist must carry the sandbox wrapper (Viktor 3423)', () => {
  it('the approved fixture starts the worker under sandbox-exec', () => {
    expect(approvedBody.toString()).toContain('<string>/usr/bin/sandbox-exec</string>')
  })
  it('the same plist without the wrapper is refused at bootstrap', () => {
    const unwrapped = approvedBody.toString().replace(
      /\t\t<string>\/usr\/bin\/sandbox-exec<\/string>\n\t\t<string>-p<\/string>\n\t\t<string>[^<]*<\/string>\n/, '')
    expect(unwrapped).not.toContain('sandbox-exec')
    expect(unwrapped).toContain('<string>/usr/bin/python3</string>')
    writeFileSync(PLIST, unwrapped)
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${PLIST}` }, pulzus).deny).toBe(true)
  })
  it('the subpath-only profile (before M1, Viktor 3466) is refused at bootstrap', () => {
    const subpathOnly = approvedBody.toString().replace(
      ' (literal "/Users/klodel/Library") (literal "/Users/klodel")', '')
    expect(subpathOnly).not.toContain('(literal ')
    expect(subpathOnly).toContain('(subpath "/Users/klodel/Library/CloudStorage")')
    writeFileSync(PLIST, subpathOnly)
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${PLIST}` }, pulzus).deny).toBe(true)
  })
})

describe('allowed: the three exact shapes, for pulzus only', () => {
  it('kickstart [-k] of the dashboard, the worker and the watchdog', () => {
    for (const label of ['com.klodel.dashboard', 'hu.myshp.szamla.worker', 'hu.myshp.marabel-watchdog']) {
      for (const k of ['', '-k ']) {
        const r = gateDecision('Bash', { command: `${L} kickstart ${k}gui/${UID}/${label}` }, pulzus)
        expect(r.deny, label).toBe(false)
        expect(r.launchdOps).toEqual([{ sub: 'kickstart', label }])
      }
    }
  })
  it('bootout and bootstrap of the worker, with /bin/ too', () => {
    writeApprovedPlist()
    for (const bin of [L, `/bin/${L}`]) {
      expect(gateDecision('Bash', { command: `${bin} bootout gui/${UID}/hu.myshp.szamla.worker` }, pulzus).deny).toBe(false)
      const r = gateDecision('Bash', { command: `${bin} bootstrap gui/${UID} ${PLIST}` }, pulzus)
      expect(r.deny).toBe(false)
      expect(r.launchdOps[0].plist_sha256).toMatch(/^[0-9a-f]{64}$/)
    }
  })
})

describe('the incident checker (Pulzus 2369)', () => {
  const INC = 'hu.myshp.marabel-incident-passziv'
  const incPlist = join(agentsDir, `${INC}.plist`)
  it('kickstart passes; bootstrap only with the approved plist; a changed plist is refused', () => {
    expect(gateDecision('Bash', { command: `${L} kickstart -k gui/${UID}/${INC}` }, pulzus).deny).toBe(false)
    writeFileSync(incPlist, readFileSync(join(__dirname, 'fixtures', `${INC}.plist`)))
    const ok = gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${incPlist}` }, pulzus)
    expect(ok.deny).toBe(false)
    expect(ok.launchdOps[0].plist_sha256).toBe('db0ea0696233fcdad1ab701962f872ede30721e8a12db7e17a76831d1ef5d249')
    writeFileSync(incPlist, '<plist>other program</plist>')
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${incPlist}` }, pulzus).deny).toBe(true)
  })
})

describe('the takeover switch (Klodel 6082, shared/vesz-atvetel.md)', () => {
  const VK = 'hu.myshp.vesz-kapcsolo'
  const vkPlist = join(agentsDir, `${VK}.plist`)
  it('bootstrap of the approved plist and bootout pass; kickstart and a changed plist are refused', () => {
    writeFileSync(vkPlist, readFileSync(join(__dirname, 'fixtures', `${VK}.plist`)))
    const ok = gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${vkPlist}` }, pulzus)
    expect(ok.deny).toBe(false)
    expect(ok.launchdOps[0].plist_sha256).toBe('b6ab84e961ebe53b3b5b6d6703c427d9ca82dc52bb5626e0bdee587b2a41586f')
    expect(gateDecision('Bash', { command: `${L} bootout gui/${UID}/${VK}` }, pulzus).deny).toBe(false)
    expect(gateDecision('Bash', { command: `${L} kickstart gui/${UID}/${VK}` }, pulzus).deny).toBe(true)
    writeFileSync(vkPlist, readFileSync(join(__dirname, 'fixtures', `${VK}.plist`), 'utf8').replace('<integer>300</integer>', '<integer>1</integer>'))
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${vkPlist}` }, pulzus).deny).toBe(true)
  })
  it('the same bootstrap from any other agent is refused', () => {
    writeFileSync(vkPlist, readFileSync(join(__dirname, 'fixtures', `${VK}.plist`)))
    const kernel = { ...pulzus, agent: 'kernel', configDirAgent: 'kernel' }
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${vkPlist}` }, kernel).deny).toBe(true)
  })
})

describe('the Dave-seat guard pin is off (card f3a539f0: the fleet seat reset 11-21, Pulzus booted it out 11-20)', () => {
  const DG = 'hu.myshp.dave-seat-guard'
  const dgPlist = join(agentsDir, `${DG}.plist`)
  it('the once-approved plist no longer bootstraps, and bootout and kickstart are refused too', () => {
    expect(Object.keys(LAUNCHD_APPROVED_PLIST_SHA256)).not.toContain(DG)
    writeFileSync(dgPlist, readFileSync(join(__dirname, 'fixtures', `${DG}.plist`)))
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${dgPlist}` }, pulzus).deny).toBe(true)
    expect(gateDecision('Bash', { command: `${L} bootout gui/${UID}/${DG}` }, pulzus).deny).toBe(true)
    expect(gateDecision('Bash', { command: `${L} kickstart gui/${UID}/${DG}` }, pulzus).deny).toBe(true)
  })
})

describe('the host-restart notice (Patrik TG 3775, card 1c58f629)', () => {
  const HW = 'com.marveen.host-restart-watchdog'
  const hwPlist = join(agentsDir, `${HW}.plist`)
  it('bootstrap of the approved plist and bootout pass; kickstart and a changed plist are refused', () => {
    writeFileSync(hwPlist, readFileSync(join(__dirname, 'fixtures', `${HW}.plist`)))
    const ok = gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${hwPlist}` }, pulzus)
    expect(ok.deny).toBe(false)
    expect(ok.launchdOps[0].plist_sha256).toBe('3dfbb205197cf973fcf578cf6033a15ecb1687157cf403a31f7160a000d8413a')
    expect(gateDecision('Bash', { command: `${L} bootout gui/${UID}/${HW}` }, pulzus).deny).toBe(false)
    expect(gateDecision('Bash', { command: `${L} kickstart gui/${UID}/${HW}` }, pulzus).deny).toBe(true)
    writeFileSync(hwPlist, readFileSync(join(__dirname, 'fixtures', `${HW}.plist`), 'utf8').replace('<integer>300</integer>', '<integer>1</integer>'))
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${hwPlist}` }, pulzus).deny).toBe(true)
  })
  it('the same bootstrap from any other agent is refused', () => {
    writeFileSync(hwPlist, readFileSync(join(__dirname, 'fixtures', `${HW}.plist`)))
    const kernel = { ...pulzus, agent: 'kernel', configDirAgent: 'kernel' }
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${hwPlist}` }, kernel).deny).toBe(true)
  })
})

describe('the host health check (card 1c58f629)', () => {
  const HM = 'com.marveen.host-monitor'
  const hmPlist = join(agentsDir, `${HM}.plist`)
  it('bootstrap of the approved plist and bootout pass; kickstart and a changed plist are refused', () => {
    writeFileSync(hmPlist, readFileSync(join(__dirname, 'fixtures', `${HM}.plist`)))
    const ok = gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${hmPlist}` }, pulzus)
    expect(ok.deny).toBe(false)
    expect(ok.launchdOps[0].plist_sha256).toBe('b78d3543c82c1c5f12287ae7b15c1cf59d00b2bd393a2f1d25fd463f2a303086')
    expect(gateDecision('Bash', { command: `${L} bootout gui/${UID}/${HM}` }, pulzus).deny).toBe(false)
    expect(gateDecision('Bash', { command: `${L} kickstart gui/${UID}/${HM}` }, pulzus).deny).toBe(true)
    writeFileSync(hmPlist, readFileSync(join(__dirname, 'fixtures', `${HM}.plist`), 'utf8').replace('<integer>60</integer>', '<integer>1</integer>'))
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${hmPlist}` }, pulzus).deny).toBe(true)
  })
  it('the same bootstrap from any other agent is refused', () => {
    writeFileSync(hmPlist, readFileSync(join(__dirname, 'fixtures', `${HM}.plist`)))
    const kernel = { ...pulzus, agent: 'kernel', configDirAgent: 'kernel' }
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${hmPlist}` }, kernel).deny).toBe(true)
  })
})

describe('the daily cache cleanup (card 1c58f629)', () => {
  const DC = 'com.marveen.daily-cleanup'
  const dcPlist = join(agentsDir, `${DC}.plist`)
  it('bootstrap of the approved plist and bootout pass; kickstart and a changed plist are refused', () => {
    writeFileSync(dcPlist, readFileSync(join(__dirname, 'fixtures', `${DC}.plist`)))
    const ok = gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${dcPlist}` }, pulzus)
    expect(ok.deny).toBe(false)
    expect(ok.launchdOps[0].plist_sha256).toBe('cb3687ae1864abe8557a04143571a9ff32fe09c13972f1b387898c782346f70a')
    expect(gateDecision('Bash', { command: `${L} bootout gui/${UID}/${DC}` }, pulzus).deny).toBe(false)
    expect(gateDecision('Bash', { command: `${L} kickstart gui/${UID}/${DC}` }, pulzus).deny).toBe(true)
    writeFileSync(dcPlist, readFileSync(join(__dirname, 'fixtures', `${DC}.plist`), 'utf8').replace('<integer>120</integer>', '<integer>1</integer>'))
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${dcPlist}` }, pulzus).deny).toBe(true)
  })
  it('the same bootstrap from any other agent is refused', () => {
    writeFileSync(dcPlist, readFileSync(join(__dirname, 'fixtures', `${DC}.plist`)))
    const kernel = { ...pulzus, agent: 'kernel', configDirAgent: 'kernel' }
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${dcPlist}` }, kernel).deny).toBe(true)
  })
})

describe('the memory-critical guard (card 1c58f629, Klodel 25411)', () => {
  const MR = 'com.marveen.mem-relief'
  const mrPlist = join(agentsDir, `${MR}.plist`)
  it('bootstrap of the approved plist and bootout pass; kickstart and a changed plist are refused', () => {
    writeFileSync(mrPlist, readFileSync(join(__dirname, 'fixtures', `${MR}.plist`)))
    const ok = gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${mrPlist}` }, pulzus)
    expect(ok.deny).toBe(false)
    expect(ok.launchdOps[0].plist_sha256).toBe('50d2f3a54bce7dc12bc0243030fd07d7337957b5ba8503fc3b017aef454e9572')
    expect(gateDecision('Bash', { command: `${L} bootout gui/${UID}/${MR}` }, pulzus).deny).toBe(false)
    expect(gateDecision('Bash', { command: `${L} kickstart gui/${UID}/${MR}` }, pulzus).deny).toBe(true)
    writeFileSync(mrPlist, readFileSync(join(__dirname, 'fixtures', `${MR}.plist`), 'utf8').replace('<integer>60</integer>', '<integer>1</integer>'))
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${mrPlist}` }, pulzus).deny).toBe(true)
  })
  it('the same bootstrap from any other agent is refused', () => {
    writeFileSync(mrPlist, readFileSync(join(__dirname, 'fixtures', `${MR}.plist`)))
    const kernel = { ...pulzus, agent: 'kernel', configDirAgent: 'kernel' }
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${mrPlist}` }, kernel).deny).toBe(true)
  })
})

describe('the accounting-folder hydrate job (card 7b30ebe5, Klodel 27138)', () => {
  const KH = 'com.marveen.konyveles-hydrate'
  const khPlist = join(agentsDir, `${KH}.plist`)
  it('bootstrap of the approved plist and bootout pass; kickstart and a changed plist are refused', () => {
    writeFileSync(khPlist, readFileSync(join(__dirname, 'fixtures', `${KH}.plist`)))
    const ok = gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${khPlist}` }, pulzus)
    expect(ok.deny).toBe(false)
    expect(ok.launchdOps[0].plist_sha256).toBe('3c907d97d24bfa6fe7415ad2fd2c92f7f131fd27fccce3f872ba9fa4fc545e5d')
    expect(gateDecision('Bash', { command: `${L} bootout gui/${UID}/${KH}` }, pulzus).deny).toBe(false)
    expect(gateDecision('Bash', { command: `${L} kickstart gui/${UID}/${KH}` }, pulzus).deny).toBe(true)
    writeFileSync(khPlist, readFileSync(join(__dirname, 'fixtures', `${KH}.plist`), 'utf8').replace('<integer>3600</integer>', '<integer>60</integer>'))
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${khPlist}` }, pulzus).deny).toBe(true)
  })
  it('the same bootstrap from any other agent is refused', () => {
    writeFileSync(khPlist, readFileSync(join(__dirname, 'fixtures', `${KH}.plist`)))
    const kernel = { ...pulzus, agent: 'kernel', configDirAgent: 'kernel' }
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${khPlist}` }, kernel).deny).toBe(true)
  })
})

describe('the Bubek core LaunchAgent (card 8bd6d7b9, Viktor 41744; re-pinned to the app tree dcd4c56437b6, Pulzus 73981, Klodel 73949)', () => {
  const BU = 'local.bubek'
  const buPlist = join(agentsDir, `${BU}.plist`)
  const fixture = () => readFileSync(join(__dirname, 'fixtures', `${BU}.plist`))
  it('bootstrap of the approved plist and bootout pass; kickstart is refused', () => {
    writeFileSync(buPlist, fixture())
    const ok = gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${buPlist}` }, pulzus)
    expect(ok.deny).toBe(false)
    expect(ok.launchdOps[0].plist_sha256).toBe('bc476cdee1791663464fd08f0d7244a6d36d22907555f13d55df8d058261166e')
    expect(gateDecision('Bash', { command: `${L} bootout gui/${UID}/${BU}` }, pulzus).deny).toBe(false)
    expect(gateDecision('Bash', { command: `${L} kickstart -k gui/${UID}/${BU}` }, pulzus).deny).toBe(true)
  })
  it('the 09cff13ee860 tree (9b98488f, PR 552) stays approved as the rollback of the dcd4c56437b6 window (Pulzus 73981, Klodel 73949)', () => {
    const back = fixture().toString('utf8').replace('app-dcd4c56437b6', 'app-09cff13ee860')
    expect(createHash('sha256').update(back).digest('hex')).toBe('9b98488fffa98917ced4eca78096abde52bf559948dc2a5081de31d54733b85a')
    writeFileSync(buPlist, back)
    const ok = gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${buPlist}` }, pulzus)
    expect(ok.deny).toBe(false)
    expect(ok.launchdOps[0].plist_sha256).toBe('9b98488fffa98917ced4eca78096abde52bf559948dc2a5081de31d54733b85a')
  })
  it('another hash (the checkout instead of the app copy, another tree), a symlink, another path, another label: refused', () => {
    const text = fixture().toString('utf8')
    // the earlier trees rebuilt from the fixture are byte for byte the formerly pinned / placed plists
    expect(createHash('sha256').update(text.replace('app-dcd4c56437b6', 'app-da5f32731e43')).digest('hex'))
      .toBe('ed6df579c04a7bc5529b63218138479ff05ecaa35226f58a7b1331402828811f')
    expect(createHash('sha256').update(text.replace('app-dcd4c56437b6', 'app-386d7880147d')).digest('hex'))
      .toBe('0cd8c10f28a3a9a0520177879cfc6d54ca6c6f43bf9c8237b862d159fb4715ff')
    expect(createHash('sha256').update(text.replace('app-dcd4c56437b6', 'app-93e28c923d71')).digest('hex'))
      .toBe('3fdd265d06ab71819895037b0cf630f0713b5b3bf1b3f9e2a77e01e58b6a870e')
    expect(createHash('sha256').update(text.replace('app-dcd4c56437b6', 'app-ceaea176e478')).digest('hex'))
      .toBe('af78b49d0fd9e129667bca69a23984d983165f2b37f9f6034d8698802f28cb20')
    expect(createHash('sha256').update(text.replace('app-dcd4c56437b6', 'app-38ff099c6e76')).digest('hex'))
      .toBe('8d3fbab4c9febedbee09906bb0abd20e82b6366210bfcf3c1e6005c92f3a9557')
    expect(createHash('sha256').update(text.replace('app-dcd4c56437b6', 'app-2f161bb3e777')).digest('hex'))
      .toBe('b32be4560cf29eee232a36e9cb1d7db9ab2af6ab45d86a9df16664c6e08a1c7a')
    expect(createHash('sha256').update(text.replace('app-dcd4c56437b6', 'app-85b7fc78fc55')).digest('hex'))
      .toBe('82907f3e9109da5a03ad2ff453993eb486352154fce105aa9aa215c8d4504b0f')
    expect(createHash('sha256').update(text.replace('app-dcd4c56437b6', 'app-322065ed9f3e')).digest('hex'))
      .toBe('4119b2c9b17e8a305c38f2d76524170b5eb709ae50cc8af9510e21d013fd1fd6')
    expect(createHash('sha256').update(text.replace('app-dcd4c56437b6', 'app-a5e9bdb84651')).digest('hex'))
      .toBe('d23a7fa28ad006db6e8385611eee87f36f1038dfc089bc358f46d732aab48afe')
    expect(createHash('sha256').update(text.replace('app-dcd4c56437b6', 'app-b46cea0179c6')).digest('hex'))
      .toBe('885612fb1481d2f64759ef7e6e9320bcf0bb07d73ae9cccfa44aecd6b5761d40')
    for (const changed of [
      text.replace('/app-dcd4c56437b6/src/main.ts', '/../../sajat-rendszer/src/main.ts'),
      text.replace('app-dcd4c56437b6', 'app-000000000000'),
      // the fd3620077216 tree (b1d9948d, PR 551; on the host until the 09cff13ee860 window, its package's rollback): no
      // longer approved
      text.replace('app-dcd4c56437b6', 'app-fd3620077216'),
      // the 306beab10c4c tree (c5dffc13, PR 550; on the host until the fd3620077216 window, its package's rollback): no
      // longer approved
      text.replace('app-dcd4c56437b6', 'app-306beab10c4c'),
      // the 5a3d9834c8df tree (4eeaba8a, PR 548; on the host until the 306beab10c4c window, its package's rollback): no
      // longer approved
      text.replace('app-dcd4c56437b6', 'app-5a3d9834c8df'),
      // the e0a66d769322 tree (42cf04c3, PR 539; on the host until the 5a3d9834c8df window, its package's rollback): no
      // longer approved
      text.replace('app-dcd4c56437b6', 'app-e0a66d769322'),
      // the 3b07100e3378 tree (16bad0d5, PR 531; on the host until the e0a66d769322 window, its package's rollback): no
      // longer approved
      text.replace('app-dcd4c56437b6', 'app-3b07100e3378'),
      // the a3dd6ecb54f4 tree (e9bffc37, PR 530; on the host until the 3b07100e3378 window, its package's rollback): no
      // longer approved
      text.replace('app-dcd4c56437b6', 'app-a3dd6ecb54f4'),
      // the da5f32731e43 tree (ed6df579, PR 512; on the host until the a3dd6ecb54f4 window, its package's rollback): no
      // longer approved
      text.replace('app-dcd4c56437b6', 'app-da5f32731e43'),
      // the 386d7880147d tree (0cd8c10f, PR 511; on the host until the da5f32731e43 window, its package's rollback): no
      // longer approved
      text.replace('app-dcd4c56437b6', 'app-386d7880147d'),
      // the 93e28c923d71 tree (3fdd265d, PR 502; on the host until the 386d7880147d window, its package's rollback): no
      // longer approved
      text.replace('app-dcd4c56437b6', 'app-93e28c923d71'),
      // the ceaea176e478 tree (af78b49d, PR 499; on the host until the 93e28c923d71 window, its package's rollback): no
      // longer approved
      text.replace('app-dcd4c56437b6', 'app-ceaea176e478'),
      // the 38ff099c6e76 tree (8d3fbab4, PR 497; on the host until the ceaea176e478 window, its package's rollback): no
      // longer approved
      text.replace('app-dcd4c56437b6', 'app-38ff099c6e76'),
      // the earlier approved trees c88ea126 (hash 2480d72e) and a5e9bdb84651 (d23a7fa2), the 12-15 pre-install one,
      // the b46cea0179c6 one placed on the host before (885612fb), and the 322065ed9f3e one (4119b2c9, PR 490): no longer
      // approved
      text.replace('app-dcd4c56437b6', 'app-c88ea1260bce'),
      text.replace('app-dcd4c56437b6', 'app-d98fc26915f1'),
      text.replace('app-dcd4c56437b6', 'app-a5e9bdb84651'),
      text.replace('app-dcd4c56437b6', 'app-b46cea0179c6'),
      text.replace('app-dcd4c56437b6', 'app-322065ed9f3e'),
      // the 85b7fc78fc55 tree (82907f3e, PR 491): no longer approved
      text.replace('app-dcd4c56437b6', 'app-85b7fc78fc55'),
      // the 2f161bb3e777 tree (b32be456, PR 493; on the host until the 68b6428e window, its package's rollback): no
      // longer approved
      text.replace('app-dcd4c56437b6', 'app-2f161bb3e777'),
      text.replace('<key>Umask</key>', '<key>EnvironmentVariables</key><dict/><key>Umask</key>'),
    ]) {
      expect(changed).not.toBe(text)
      writeFileSync(buPlist, changed)
      expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${buPlist}` }, pulzus).deny).toBe(true)
    }
    const real = join(home, 'bubek-real.plist')
    writeFileSync(real, fixture())
    rmSync(buPlist, { force: true })
    symlinkSync(real, buPlist)
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${buPlist}` }, pulzus).deny).toBe(true)
    unlinkSync(buPlist)
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${real}` }, pulzus).deny).toBe(true)
    const other = join(agentsDir, 'local.bubek2.plist')
    writeFileSync(other, fixture())
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${other}` }, pulzus).deny).toBe(true)
    expect(gateDecision('Bash', { command: `${L} bootout gui/${UID}/local.bubek2` }, pulzus).deny).toBe(true)
  })
  it('the Bubek plist under another approved label is refused (Viktor 41885 INFO)', () => {
    for (const label of ['com.marveen.host-monitor', 'hu.myshp.szamla.worker']) {
      const elsewhere = join(agentsDir, `${label}.plist`)
      writeFileSync(elsewhere, fixture())
      expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${elsewhere}` }, pulzus).deny).toBe(true)
    }
  })
  it('the same bootstrap from any other agent is refused', () => {
    writeFileSync(buPlist, fixture())
    const kernel = { ...pulzus, agent: 'kernel', configDirAgent: 'kernel' }
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${buPlist}` }, kernel).deny).toBe(true)
  })
})

describe('the Bubek core health watcher LaunchAgent (card 46c66de0, Klodel 63114 (b), V1 M4/E5c)', () => {
  const HW = 'local.bubek.health'
  const hwPlist = join(agentsDir, `${HW}.plist`)
  const fixture = () => readFileSync(join(__dirname, 'fixtures', `${HW}.plist`))
  it('bootstrap of the approved plist and bootout pass; kickstart is refused', () => {
    writeFileSync(hwPlist, fixture())
    const ok = gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${hwPlist}` }, pulzus)
    expect(ok.deny).toBe(false)
    expect(ok.launchdOps[0].plist_sha256).toBe('2706a6adea77f4ce6d6a67e1bf7c04fea843ece5703f9b999d799deab04cdb7c')
    expect(gateDecision('Bash', { command: `${L} bootout gui/${UID}/${HW}` }, pulzus).deny).toBe(false)
    expect(gateDecision('Bash', { command: `${L} kickstart -k gui/${UID}/${HW}` }, pulzus).deny).toBe(true)
  })
  it('the 09cff13e watcher (82439e8d, PR 552) stays approved as the rollback of the dcd4c56437b6 window (Pulzus 73981, Klodel 73949)', () => {
    const back = fixture().toString('utf8').replace(/app-dcd4c56437b6/g, 'app-09cff13ee860')
      .replace('dcd4c56437b6c21c3fd920a0d359ae5ce37a6689', '09cff13ee860a99cdd2a479f268a78cb92d85dec')
      .replace('bc476cdee1791663464fd08f0d7244a6d36d22907555f13d55df8d058261166e', '9b98488fffa98917ced4eca78096abde52bf559948dc2a5081de31d54733b85a')
    expect(createHash('sha256').update(back).digest('hex')).toBe('82439e8dadbbf7462120c57d3c5c20f4ff29ca7ff87faed991bcb5f4246ebb8a')
    writeFileSync(hwPlist, back)
    const ok = gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${hwPlist}` }, pulzus)
    expect(ok.deny).toBe(false)
    expect(ok.launchdOps[0].plist_sha256).toBe('82439e8dadbbf7462120c57d3c5c20f4ff29ca7ff87faed991bcb5f4246ebb8a')
  })
  it('another hash (port, app tree, core plist pin, an added key), a symlink, another path: refused', () => {
    const text = fixture().toString('utf8')
    const oldWatcher = (app: string, tree: string, corePin: string) => text.replace(/app-dcd4c56437b6/g, `app-${app}`)
      .replace('dcd4c56437b6c21c3fd920a0d359ae5ce37a6689', tree)
      .replace('bc476cdee1791663464fd08f0d7244a6d36d22907555f13d55df8d058261166e', corePin)
    // rebuilt from the fixture, byte for byte the formerly pinned (c7c63338, 14fc07a0, af8a3e34, d79d966d, 48f2021d, 52f772c2, 4b58a79e, fc050323, 7690187e) and the placed
    // (b6107cbf) watcher plists
    expect(createHash('sha256').update(oldWatcher('da5f32731e43', 'da5f32731e43bd2017076f1d6767d36a38dde09f',
      'ed6df579c04a7bc5529b63218138479ff05ecaa35226f58a7b1331402828811f')).digest('hex'))
      .toBe('7690187e2b2ecfc863827ea6131155bf05634dd59310534df6b6eea89396998e')
    expect(createHash('sha256').update(oldWatcher('386d7880147d', '386d7880147dc29d266beb3229f6e2fc5b0d4ef5',
      '0cd8c10f28a3a9a0520177879cfc6d54ca6c6f43bf9c8237b862d159fb4715ff')).digest('hex'))
      .toBe('fc05032313a3a987a872a451c2ac76b7ef63cf4b64267e4c1aa0065dbd2ce1fc')
    expect(createHash('sha256').update(oldWatcher('93e28c923d71', '93e28c923d71f28ceac4899d00e720987cc20709',
      '3fdd265d06ab71819895037b0cf630f0713b5b3bf1b3f9e2a77e01e58b6a870e')).digest('hex'))
      .toBe('4b58a79e1b2f022474a21abeb173ab85287097b33a11de920170027e47867269')
    expect(createHash('sha256').update(oldWatcher('ceaea176e478', 'ceaea176e478a8933ebb6de5e76b45164f4c742e',
      'af78b49d0fd9e129667bca69a23984d983165f2b37f9f6034d8698802f28cb20')).digest('hex'))
      .toBe('52f772c2cd8e8b7bd384ab96a1b4639a04b4cb7c0603d2b09e4636779c16361d')
    expect(createHash('sha256').update(oldWatcher('38ff099c6e76', '38ff099c6e76da379940d3ca31d0b77a089fb83b',
      '8d3fbab4c9febedbee09906bb0abd20e82b6366210bfcf3c1e6005c92f3a9557')).digest('hex'))
      .toBe('48f2021d4d8486f74fb4f7ecffc4c41120e8c187f95cf79fd7d8d97de6b18399')
    expect(createHash('sha256').update(oldWatcher('2f161bb3e777', '2f161bb3e77748978b3649e8a44c8eed46f68c7e',
      'b32be4560cf29eee232a36e9cb1d7db9ab2af6ab45d86a9df16664c6e08a1c7a')).digest('hex'))
      .toBe('d79d966dba34b80f887b17c93c300094737314f6918c87967cac81ecc2e46f79')
    expect(createHash('sha256').update(oldWatcher('85b7fc78fc55', '85b7fc78fc55bb12bea14f00f46663da58ac22e4',
      '82907f3e9109da5a03ad2ff453993eb486352154fce105aa9aa215c8d4504b0f')).digest('hex'))
      .toBe('af8a3e3498a6f701b10b6cfbca507e100c7bc5e667c957d23ceaccf322ef5082')
    expect(createHash('sha256').update(oldWatcher('322065ed9f3e', '322065ed9f3ef8be72aeafdd3e1b0bb54010e722',
      '4119b2c9b17e8a305c38f2d76524170b5eb709ae50cc8af9510e21d013fd1fd6')).digest('hex'))
      .toBe('14fc07a067762ccc08858b9b07647eaab6ea20c65196c1abe4b415e6d9afe184')
    expect(createHash('sha256').update(oldWatcher('a5e9bdb84651', 'a5e9bdb84651065ec67d7f6bff521511ac329840',
      'd23a7fa28ad006db6e8385611eee87f36f1038dfc089bc358f46d732aab48afe')).digest('hex'))
      .toBe('c7c63338d086f59c0a47d7f4799a8cd153c9e8fb688d1b8ae117e7f04facc9b4')
    expect(createHash('sha256').update(oldWatcher('b46cea0179c6', 'b46cea0179c601cd6bc326fe1f63bbb9c0e2bad6',
      '885612fb1481d2f64759ef7e6e9320bcf0bb07d73ae9cccfa44aecd6b5761d40')).digest('hex'))
      .toBe('b6107cbf1cdf882ad2a9efe7e82deeb702e826361093aa5b493446ee9ce7d529')
    for (const changed of [
      text.replace('<string>8460</string>', '<string>8461</string>'),
      text.replace(/app-dcd4c56437b6/g, 'app-000000000000'),
      // the fd362007 watcher (9b0030d6, PR 551; on the host until the 09cff13ee860 window, its package's rollback): no
      // longer approved
      oldWatcher('fd3620077216', 'fd362007721646f911041a71b9948ad52e086eea', 'b1d9948d1cd777313d26bf3e9bc4d0c04ea4b26935c7eb43876aa960672ace0b'),
      // the 306beab1 watcher (f8c546fb, PR 550; on the host until the fd3620077216 window, its package's rollback): no
      // longer approved
      oldWatcher('306beab10c4c', '306beab10c4c9f78b920a929ec2c39f77f5a2641', 'c5dffc136365bfdb1ae8b73e137466b52302547ea5527cad068cfeab4de8b9ad'),
      // the 5a3d9834 watcher (b7da4897, PR 548; on the host until the 306beab10c4c window, its package's rollback): no
      // longer approved
      oldWatcher('5a3d9834c8df', '5a3d9834c8df7caf6ae99593eced71933a7c18e4', '4eeaba8a699d7a13f9ced912f293e535c81ac86c2c5820fb93f13f0880aefa53'),
      // the e0a66d76 watcher (8d1dc5b4, PR 539; on the host until the 5a3d9834c8df window, its package's rollback): no
      // longer approved
      oldWatcher('e0a66d769322', 'e0a66d7693222f63432a2993f9b026f650804c8d', '42cf04c342e46438bb3395b13c24c3b12b515407b43a2b2c4671471493314bf6'),
      // the 3b07100e watcher (30c4f3bd, PR 531; on the host until the e0a66d769322 window, its package's rollback): no
      // longer approved
      oldWatcher('3b07100e3378', '3b07100e33785db675d690746ce4cb8efc959804', '16bad0d56921a2388d7de74a4f6e8a21a881b0f9404997b7ddcc7f6b1716c87e'),
      // the a3dd6ecb watcher (ecc78d1d, PR 530; on the host until the 3b07100e3378 window, its package's rollback): no
      // longer approved
      oldWatcher('a3dd6ecb54f4', 'a3dd6ecb54f4b6010d65adce8f1834bb4715cb3b', 'e9bffc379f91128cfa3d8bab997b676ca5238a4af10e6e90343acbf218c2a74d'),
      // the da5f3273 watcher (7690187e, PR 512; on the host until the a3dd6ecb54f4 window, its package's rollback): no
      // longer approved
      oldWatcher('da5f32731e43', 'da5f32731e43bd2017076f1d6767d36a38dde09f', 'ed6df579c04a7bc5529b63218138479ff05ecaa35226f58a7b1331402828811f'),
      // the 386d7880 watcher (fc050323, PR 511; on the host until the da5f32731e43 window, its package's rollback): no
      // longer approved
      oldWatcher('386d7880147d', '386d7880147dc29d266beb3229f6e2fc5b0d4ef5', '0cd8c10f28a3a9a0520177879cfc6d54ca6c6f43bf9c8237b862d159fb4715ff'),
      // the 93e28c92 watcher (4b58a79e, PR 502; on the host until the 386d7880147d window, its package's rollback): no
      // longer approved
      oldWatcher('93e28c923d71', '93e28c923d71f28ceac4899d00e720987cc20709', '3fdd265d06ab71819895037b0cf630f0713b5b3bf1b3f9e2a77e01e58b6a870e'),
      // the ceaea176 watcher (52f772c2, PR 499; on the host until the 93e28c923d71 window, its package's rollback): no
      // longer approved
      oldWatcher('ceaea176e478', 'ceaea176e478a8933ebb6de5e76b45164f4c742e', 'af78b49d0fd9e129667bca69a23984d983165f2b37f9f6034d8698802f28cb20'),
      // the 38ff099c watcher (48f2021d, PR 497; on the host until the ceaea176e478 window, its package's rollback): no
      // longer approved
      oldWatcher('38ff099c6e76', '38ff099c6e76da379940d3ca31d0b77a089fb83b', '8d3fbab4c9febedbee09906bb0abd20e82b6366210bfcf3c1e6005c92f3a9557'),
      // the earlier approved watchers (tree 6f545811, hash 04594117; tree a5e9bdb8, hash c7c63338) and the b46cea01
      // one placed on the host before (b6107cbf), and the 322065ed watcher (14fc07a0, PR 490) are no longer approved
      text.replace(/app-dcd4c56437b6/g, 'app-6f5458116767').replace('dcd4c56437b6c21c3fd920a0d359ae5ce37a6689', '6f545811676764374bfc249b2c21b865dd4891d9'),
      oldWatcher('a5e9bdb84651', 'a5e9bdb84651065ec67d7f6bff521511ac329840', 'd23a7fa28ad006db6e8385611eee87f36f1038dfc089bc358f46d732aab48afe'),
      oldWatcher('b46cea0179c6', 'b46cea0179c601cd6bc326fe1f63bbb9c0e2bad6', '885612fb1481d2f64759ef7e6e9320bcf0bb07d73ae9cccfa44aecd6b5761d40'),
      oldWatcher('322065ed9f3e', '322065ed9f3ef8be72aeafdd3e1b0bb54010e722', '4119b2c9b17e8a305c38f2d76524170b5eb709ae50cc8af9510e21d013fd1fd6'),
      // the 85b7fc78 watcher (af8a3e34, PR 491): no longer approved
      oldWatcher('85b7fc78fc55', '85b7fc78fc55bb12bea14f00f46663da58ac22e4', '82907f3e9109da5a03ad2ff453993eb486352154fce105aa9aa215c8d4504b0f'),
      // the 2f161bb3 watcher (d79d966d, PR 493; on the host until the 68b6428e window, its package's rollback): no
      // longer approved
      oldWatcher('2f161bb3e777', '2f161bb3e77748978b3649e8a44c8eed46f68c7e', 'b32be4560cf29eee232a36e9cb1d7db9ab2af6ab45d86a9df16664c6e08a1c7a'),
      text.replace('bc476cdee1791663464fd08f0d7244a6d36d22907555f13d55df8d058261166e', '0'.repeat(64)),
      text.replace('<key>Umask</key>', '<key>EnvironmentVariables</key><dict/><key>Umask</key>'),
    ]) {
      expect(changed).not.toBe(text)
      writeFileSync(hwPlist, changed)
      expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${hwPlist}` }, pulzus).deny).toBe(true)
    }
    const real = join(home, 'bubek-health-real.plist')
    writeFileSync(real, fixture())
    rmSync(hwPlist, { force: true })
    symlinkSync(real, hwPlist)
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${hwPlist}` }, pulzus).deny).toBe(true)
    unlinkSync(hwPlist)
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${real}` }, pulzus).deny).toBe(true)
  })
  it('the watcher plist under the core label, and the core plist under the watcher label, are refused', () => {
    const corePath = join(agentsDir, 'local.bubek.plist')
    writeFileSync(corePath, fixture())
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${corePath}` }, pulzus).deny).toBe(true)
    writeFileSync(hwPlist, readFileSync(join(__dirname, 'fixtures', 'local.bubek.plist')))
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${hwPlist}` }, pulzus).deny).toBe(true)
  })
  it('the same bootstrap from any other agent is refused', () => {
    writeFileSync(hwPlist, fixture())
    for (const agent of ['kernel', 'dave']) {
      const other = { ...pulzus, agent, configDirAgent: agent }
      expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${hwPlist}` }, other).deny).toBe(true)
    }
  })
})

describe('the BubekAI engine LaunchAgent (card 46c66de0, Klodel 67269; re-pinned to the run tree 56a1005e, Pulzus 73951, Klodel 73949)', () => {
  const EN = 'local.bubek.engine'
  const enPlist = join(agentsDir, `${EN}.plist`)
  const fixture = () => readFileSync(join(__dirname, 'fixtures', `${EN}.plist`))
  it('bootstrap of the approved plist and bootout pass; kickstart is refused', () => {
    writeFileSync(enPlist, fixture())
    const ok = gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${enPlist}` }, pulzus)
    expect(ok.deny).toBe(false)
    expect(ok.launchdOps[0].plist_sha256).toBe('b31e0624563ea493973f42f7cebbfc5fbf2417846de64d671a595b52960fe695')
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ~/Library/LaunchAgents/${EN}.plist` }, pulzus).deny).toBe(false)
    expect(gateDecision('Bash', { command: `${L} bootout gui/${UID}/${EN}` }, pulzus).deny).toBe(false)
    expect(gateDecision('Bash', { command: `${L} kickstart -k gui/${UID}/${EN}` }, pulzus).deny).toBe(true)
    expect(gateDecision('Bash', { command: `${L} kickstart gui/${UID}/${EN}` }, pulzus).deny).toBe(true)
  })
  it('the a735975e run tree (7be344ce, PR 552) stays approved as the rollback of the 56a1005e window (Pulzus 73951)', () => {
    const text = fixture().toString('utf8')
    const back = text.replace('engine-run-56a1005e', 'engine-run-a735975e')
    expect(createHash('sha256').update(back).digest('hex')).toBe('7be344ce8c4747a61cb48fa4649784a1e726a3777cb4d02458a52f8d22daf6bb')
    writeFileSync(enPlist, back)
    const ok = gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${enPlist}` }, pulzus)
    expect(ok.deny).toBe(false)
    expect(ok.launchdOps[0].plist_sha256).toBe('7be344ce8c4747a61cb48fa4649784a1e726a3777cb4d02458a52f8d22daf6bb')
  })
  it('another hash (run tree, Node.js, token or config path, an added key, no KeepAlive), a symlink, another path: refused', () => {
    const text = fixture().toString('utf8')
    // the earlier run trees rebuilt from the fixture are byte for byte the formerly pinned (ff793d03, 08e04d40, cdd37771,
    // 814976ac, d12062cd, 0bbb5080, 955b7e49, 1acfa124, 17cab682, 5f19818e, e4aa6653, 4a3dfa18, 95f4a7b8, f903d32e,
    // b1ced9ce, 1e465b72, 2d951d04, f6acf400, 83004ea8, e0f7bd67, ea0771e2, 0c91ca43, 5c109ba3, d5c0ad4b, ae2a65f5,
    // 195cc53a) and
    // the placed (afb9c737, 43fa91df: the packages' rollbacks) engine plists
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-c29a551d')).digest('hex'))
      .toBe('195cc53a311310cfee29ca9cd6893a099f3936b4d0476ae981f924ff5e451f35')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-ff58b1c8')).digest('hex'))
      .toBe('ae2a65f5d86203adc0dab7a2de93dfb2d613f6bc6fdc66ebae0d57a1eb9e5880')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-52e8608b')).digest('hex'))
      .toBe('d5c0ad4beb11ce3da0a046ec0d4a17a1cee7f4f3c7aa52ba9a7ba7af95c3b3d0')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-6709cae9')).digest('hex'))
      .toBe('5c109ba3086d9401d67eb4793c6992bb16a9ee5fe593b15740604d49b703b064')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-4b4b1fc0')).digest('hex'))
      .toBe('0c91ca43cab5e537d947e13039c0035df60e0d2abbeba3b1d20059751b4e96a9')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-7734e543')).digest('hex'))
      .toBe('ea0771e20893318d0db4aa3c9f6acd5ba0d60e8991c1e11c177596995ced0ff1')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-557a2537')).digest('hex'))
      .toBe('e0f7bd6748a2f5c8630cbb45301c45b931cc08d8249c79810e843d317c77f084')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-866eff9e')).digest('hex'))
      .toBe('83004ea8214bda4c4f057d94e1403a3c049c1e02e0af0decca18898d403b9ff5')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-3f95bfd7')).digest('hex'))
      .toBe('f6acf4005bebf9bf02b0010fd393420d27358788bfbdb40dfa38ed6f42ce7c66')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-9fdc8890')).digest('hex'))
      .toBe('2d951d0489ce18995e3633a055e71d4b1f2a3393d4b214d54b1cfedf14dc5c81')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-d0eb909a')).digest('hex'))
      .toBe('1e465b72d25cf1befb1647afed06f6c8d6c98c88fdc7b38bfb85b36db13b33ec')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-976dc673')).digest('hex'))
      .toBe('b1ced9ce72bd5960e721153f2e365887ab753294ecf0a7e2c97356c94ac352e5')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-2d6611dc')).digest('hex'))
      .toBe('f903d32ebd8ceae76719bafba6a0a69cb7f33254c1fa7457c40e92b6e7699844')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-c1bee10c')).digest('hex'))
      .toBe('95f4a7b862ea8e47b40cdcc4095a2dc78b3fb496745e5da613e7bae0c79fd410')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-5b2f2fd0')).digest('hex'))
      .toBe('4a3dfa1825cb3c11b07d3d74a8e3fb588f22dc511e387ce0fc3647bd0e8b5ed1')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-64d28780')).digest('hex'))
      .toBe('e4aa66537b120f6c39ade3b96d0640a241ecbe182b80977e2d9808d245e948c0')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-ce8db434')).digest('hex'))
      .toBe('5f19818e100eb2e7a0f07f32a5a889c0ff358f5661acb888bf9e3a327008236f')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-3b769313')).digest('hex'))
      .toBe('17cab68283aa5f2cea1017a253f147e8b855d10de9082fdf859c276ff803a769')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-46f3f85d')).digest('hex'))
      .toBe('1acfa124ceacff06c2c15f4707d08992811f102a883047d31b7e03c603e27973')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-e54e1c37')).digest('hex'))
      .toBe('955b7e494be53a8f57cf2e51f8b91a4b3e40f04c15de3f961910d7ec56a98bf9')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-68b6428e')).digest('hex'))
      .toBe('0bbb50806e626f1960f3bfb2f10be3e235da6b9c5784a8a2f8d8c37e15096dd5')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-7893da3a')).digest('hex'))
      .toBe('d12062cd1929f78c491a3631072a8f8ff54bb1410e1596731ba123e6e10be383')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-6761cd81')).digest('hex'))
      .toBe('814976ac69cdde037d5deea4fcf259ce37af9feb365f5f66b0835ef77f0d742a')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-a6b1e930')).digest('hex'))
      .toBe('cdd37771f8acc0561f22d366d9543d401882dc3ff56427ed82dae94d8e21f8be')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-b7d51975')).digest('hex'))
      .toBe('08e04d405dcd85ecdb672251e35f7e58d49d7f23f0178e781d90a23987df298a')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-628cd28d')).digest('hex'))
      .toBe('43fa91df0bc9c8798c97a8957c44222be7fff5262085fcc570d0ab3ce9d3972b')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-1e1926d8')).digest('hex'))
      .toBe('ff793d031f0c0e5d55799eceefd13cd5693609dc5912446f332d09da4b5a871c')
    expect(createHash('sha256').update(text.replace('engine-run-56a1005e', 'engine-run-e533ee01')).digest('hex'))
      .toBe('afb9c7379c123dc9e1e3f387b80397e260133704259b2c13453ccad79b3fa015')
    for (const changed of [
      text.replace('engine-run-56a1005e', 'engine-run-000000000'),
      // the 46f3f85d run tree (1acfa124, PR 499; on the host until the 3b769313 window, its package's rollback): no
      // longer approved
      text.replace('engine-run-56a1005e', 'engine-run-46f3f85d'),
      // the 68b6428e run tree (0bbb5080, PR 497; on the host until the e54e1c37 window, its package's rollback): no
      // longer approved
      text.replace('engine-run-56a1005e', 'engine-run-68b6428e'),
      // the earlier run trees 1e1926d8 (ff793d03) and e533ee01 (afb9c737): no longer approved
      text.replace('engine-run-56a1005e', 'engine-run-1e1926d8'),
      text.replace('engine-run-56a1005e', 'engine-run-e533ee01'),
      // the b7d51975 run tree (08e04d40, PR 492) and the 628cd28d one placed on the host before (43fa91df, the
      // a6b1e930 package's rollback): no longer approved
      text.replace('engine-run-56a1005e', 'engine-run-b7d51975'),
      text.replace('engine-run-56a1005e', 'engine-run-628cd28d'),
      // the a6b1e930 run tree (cdd37771, PR 493; on the host until the 6761cd81 window, its package's rollback): no
      // longer approved
      text.replace('engine-run-56a1005e', 'engine-run-a6b1e930'),
      // the 6761cd81 run tree (814976ac, PR 494; on the host until the 7893da3a window, its package's rollback): no
      // longer approved
      text.replace('engine-run-56a1005e', 'engine-run-6761cd81'),
      // the 7893da3a run tree (d12062cd, PR 496; on the host until the 68b6428e window, its package's rollback): no
      // longer approved
      text.replace('engine-run-56a1005e', 'engine-run-7893da3a'),
      // the e54e1c37 run tree (955b7e49, PR 499; on the host until the 46f3f85d window, its package's rollback): no
      // longer approved
      text.replace('engine-run-56a1005e', 'engine-run-e54e1c37'),
      // the 3b769313 run tree (17cab682, PR 502; on the host until the ce8db434 window, its package's rollback): no
      // longer approved
      text.replace('engine-run-56a1005e', 'engine-run-3b769313'),
      // the ce8db434 run tree (5f19818e, PR 505; on the host until the 64d28780 window, its package's rollback): no
      // longer approved
      text.replace('engine-run-56a1005e', 'engine-run-ce8db434'),
      // the 64d28780 run tree (e4aa6653, PR 506; on the host until the 5b2f2fd0 window, its package's rollback): no
      // longer approved
      text.replace('engine-run-56a1005e', 'engine-run-64d28780'),
      // the 5b2f2fd0 run tree (4a3dfa18, PR 510; on the host until the c1bee10c window, its package's rollback): no
      // longer approved
      text.replace('engine-run-56a1005e', 'engine-run-5b2f2fd0'),
      // the c1bee10c run tree (95f4a7b8, PR 514; on the host until the 2d6611dc window, its package's rollback): no
      // longer approved
      text.replace('engine-run-56a1005e', 'engine-run-c1bee10c'),
      // the 2d6611dc run tree (f903d32e, PR 517; on the host until the 976dc673 window, its package's rollback): no
      // longer approved
      text.replace('engine-run-56a1005e', 'engine-run-2d6611dc'),
      // the 976dc673 run tree (b1ced9ce, PR 520; on the host until the d0eb909a window, kept as its rollback by PR 522):
      // no longer approved (Viktor 70764)
      text.replace('engine-run-56a1005e', 'engine-run-976dc673'),
      // the d0eb909a run tree (1e465b72, PR 522; on the host until the 9fdc8890 window, kept as its rollback by PR
      // 523): no longer approved (Viktor 70764)
      text.replace('engine-run-56a1005e', 'engine-run-d0eb909a'),
      // the 9fdc8890 run tree (2d951d04, PR 523; on the host until the 3f95bfd7 window, kept as its rollback by PR
      // 526): no longer approved (Viktor 70764)
      text.replace('engine-run-56a1005e', 'engine-run-9fdc8890'),
      // the 3f95bfd7 run tree (f6acf400, PR 526; on the host until the 866eff9e window, kept as its rollback by PR
      // 529): no longer approved (Viktor 70764)
      text.replace('engine-run-56a1005e', 'engine-run-3f95bfd7'),
      // the 866eff9e run tree (83004ea8, PR 529; on the host until the 557a2537 window, kept as its rollback by PR
      // 531): no longer approved (Viktor 70764)
      text.replace('engine-run-56a1005e', 'engine-run-866eff9e'),
      // the 557a2537 run tree (e0f7bd67, PR 531; on the host until the 7734e543 window, kept as its rollback by PR
      // 533): no longer approved (Viktor 70764)
      text.replace('engine-run-56a1005e', 'engine-run-557a2537'),
      // the 7734e543 run tree (ea0771e2, PR 533; on the host until the 4b4b1fc0 window, kept as its rollback by PR
      // 539): no longer approved (Viktor 70764)
      text.replace('engine-run-56a1005e', 'engine-run-7734e543'),
      // the 4b4b1fc0 run tree (0c91ca43, PR 539; on the host until the 6709cae9 window, kept as its rollback by PR
      // 545): no longer approved (Viktor 70764)
      text.replace('engine-run-56a1005e', 'engine-run-4b4b1fc0'),
      // the 6709cae9 run tree (5c109ba3, PR 545; on the host until the 52e8608b window, kept as its rollback by PR
      // 547): no longer approved (Viktor 70764)
      text.replace('engine-run-56a1005e', 'engine-run-6709cae9'),
      // the 52e8608b run tree (d5c0ad4b, PR 547; on the host until the ff58b1c8 window, kept as its rollback by PR
      // 549): no longer approved (Viktor 70764)
      text.replace('engine-run-56a1005e', 'engine-run-52e8608b'),
      // the ff58b1c8 run tree (ae2a65f5, PR 549; on the host until the c29a551d window, kept as its rollback by PR
      // 551): no longer approved (Viktor 70764)
      text.replace('engine-run-56a1005e', 'engine-run-ff58b1c8'),
      // the c29a551d run tree (195cc53a, PR 551; on the host until the a735975e window, kept as its rollback by PR
      // 552): no longer approved (Viktor 70764)
      text.replace('engine-run-56a1005e', 'engine-run-c29a551d'),
      text.replace('/bubekai-poc/engine-run-56a1005e/ops/engine-env/run-engine.ts', '/bubekai-poc/other/run-engine.ts'),
      text.replace(/node-22\.23\.5-darwin-arm64/g, 'node-22.23.4-darwin-arm64'),
      text.replace('secrets/claude-oauth-token', 'secrets/other-token'),
      text.replace('engine-config.json', 'engine-config-other.json'),
      text.replace('<key>Umask</key>', '<key>EnvironmentVariables</key><dict/><key>Umask</key>'),
      text.replace('<key>KeepAlive</key>\n  <true/>', '<key>KeepAlive</key>\n  <false/>'),
      text.replace('<integer>63</integer>', '<integer>18</integer>'),
    ]) {
      expect(changed).not.toBe(text)
      writeFileSync(enPlist, changed)
      expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${enPlist}` }, pulzus).deny).toBe(true)
    }
    const real = join(home, 'bubek-engine-real.plist')
    writeFileSync(real, fixture())
    rmSync(enPlist, { force: true })
    symlinkSync(real, enPlist)
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${enPlist}` }, pulzus).deny).toBe(true)
    unlinkSync(enPlist)
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${real}` }, pulzus).deny).toBe(true)
  })
  it('another label: a near name is refused for bootstrap and bootout', () => {
    for (const label of ['local.bubek.engine2', 'local.bubek.engines', 'local.bubek-engine', 'Local.bubek.engine']) {
      const p = join(agentsDir, `${label}.plist`)
      writeFileSync(p, fixture())
      expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${p}` }, pulzus).deny).toBe(true)
      expect(gateDecision('Bash', { command: `${L} bootout gui/${UID}/${label}` }, pulzus).deny).toBe(true)
    }
  })
  it('the engine plist under the core or health label, and theirs under the engine label, are refused', () => {
    for (const label of ['local.bubek', 'local.bubek.health']) {
      const p = join(agentsDir, `${label}.plist`)
      writeFileSync(p, fixture())
      expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${p}` }, pulzus).deny).toBe(true)
      writeFileSync(enPlist, readFileSync(join(__dirname, 'fixtures', `${label}.plist`)))
      expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${enPlist}` }, pulzus).deny).toBe(true)
    }
  })
  it('the same bootstrap and bootout from any other agent are refused', () => {
    writeFileSync(enPlist, fixture())
    for (const agent of ['kernel', 'dave', 'klodel', 'viktor']) {
      const other = { ...pulzus, agent, configDirAgent: agent }
      expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${enPlist}` }, other).deny).toBe(true)
      expect(gateDecision('Bash', { command: `${L} bootout gui/${UID}/${EN}` }, other).deny).toBe(true)
    }
  })
})

describe('the BubekAI mediator LaunchAgent (card e87fea66, runbook step 5.3; Pulzus 72618)', () => {
  const MD = 'local.bubek.mediator'
  const mdPlist = join(agentsDir, `${MD}.plist`)
  const fixture = () => readFileSync(join(__dirname, 'fixtures', `${MD}.plist`))
  // The r2 block (M7) as rendered into the plist: cutting it gives back the 4962fb89 bytes, the kc-v7-mediator render.
  const R2_RENDERED = ';; ---- mediator r2 (card e87fea66, 6(a) of 2026-12-21).\n\n'
    + ";; (M7) the own key's folder: metadata only, so the vault headers helper's realpath of its own key resolves (it lstats\n"
    + ';;      every component of the path). Not its listing, not any other file in it: (M6) still refuses those.\n'
    + '(allow file-read-metadata (literal "/Users/klodel/marveen/agents/bubek-mediator/.claude-config"))\n\n'
  const OLD_PLIST = (text: string) => { expect(text.split(R2_RENDERED)).toHaveLength(2); return text.replace(R2_RENDERED, '') }
  // The r3 block (M8) as rendered into the plist (card e87fea66, the mail archive slice): cutting it gives back the
  // 0ba1ac1b bytes, the kc-v7-mediator-r2 render; cutting both blocks gives back 4962fb89.
  const R3_RENDERED = ';; ---- mediator r3 (card e87fea66, the mail archive slice of 2026-12-21).\n\n'
    + ';; (M8) the mail archive: the database and its rollback journal only, and the folder\'s own metadata so a read-only\n'
    + ';;      open resolves the path. Not the folder listing, not the attachments, not any other file below it.\n'
    + '(deny file-read* (subpath "/Users/klodel/archivum"))\n'
    + '(allow file-read*\n  (literal "/Users/klodel/archivum/archivum.db")\n  (literal "/Users/klodel/archivum/archivum.db-journal"))\n'
    + '(allow file-read-metadata (literal "/Users/klodel/archivum"))\n\n'
  const R2_PLIST = (text: string) => { expect(text.split(R3_RENDERED)).toHaveLength(2); return text.replace(R3_RENDERED, '') }
  const sha256Hex = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex')
  // The engine-run-a735975e plist (07a2376e, on the host before the 56a1005e window): the fixture with its run tree.
  const BACK = (text: string) => { expect(text.split('engine-run-56a1005e')).toHaveLength(2); return text.replace('engine-run-56a1005e', 'engine-run-a735975e') }
  // The engine-run-decddb4b plist (6c25b732, the rollback kept by PR 552): no longer approved.
  const DECD = (text: string) => { expect(text.split('engine-run-56a1005e')).toHaveLength(2); return text.replace('engine-run-56a1005e', 'engine-run-decddb4b') }
  // The engine-run-4b4b1fc0 plist (dd2f3ce9, the rollback of the decddb4b window): no longer approved.
  const B4B = (text: string) => { expect(text.split('engine-run-56a1005e')).toHaveLength(2); return text.replace('engine-run-56a1005e', 'engine-run-4b4b1fc0') }
  it('bootstrap of the approved plist and bootout pass; kickstart is refused', () => {
    writeFileSync(mdPlist, fixture())
    const ok = gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${mdPlist}` }, pulzus)
    expect(ok.deny).toBe(false)
    expect(ok.launchdOps[0].plist_sha256).toBe('f7cc8a6e4b091631ac68d73f9df394273e8ea877768abde59b556a01aad4f6c8')
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ~/Library/LaunchAgents/${MD}.plist` }, pulzus).deny).toBe(false)
    expect(gateDecision('Bash', { command: `${L} bootout gui/${UID}/${MD}` }, pulzus).deny).toBe(false)
    expect(gateDecision('Bash', { command: `${L} kickstart -k gui/${UID}/${MD}` }, pulzus).deny).toBe(true)
    expect(gateDecision('Bash', { command: `${L} kickstart gui/${UID}/${MD}` }, pulzus).deny).toBe(true)
  })
  it('the approved set is exactly the 56a1005e plist and the a735975e one (its rollback), both the r3 render', () => {
    expect([...LAUNCHD_APPROVED_PLIST_SHA256[MD]]).toEqual(['f7cc8a6e4b091631ac68d73f9df394273e8ea877768abde59b556a01aad4f6c8', '07a2376e4233ebfa658695c47ebc0f93f6b75d167e98f80234ec4ca97b820663'])
  })
  it('the engine-run-a735975e plist (07a2376e, PR 552) stays approved as the rollback of the 56a1005e window', () => {
    const back = BACK(fixture().toString('utf8'))
    expect(sha256Hex(back)).toBe('07a2376e4233ebfa658695c47ebc0f93f6b75d167e98f80234ec4ca97b820663')
    writeFileSync(mdPlist, back)
    const ok = gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${mdPlist}` }, pulzus)
    expect(ok.deny).toBe(false)
    expect(ok.launchdOps[0].plist_sha256).toBe('07a2376e4233ebfa658695c47ebc0f93f6b75d167e98f80234ec4ca97b820663')
  })
  it('another run tree, install root, Node.js, config path, no sandbox, an added key, no KeepAlive, a symlink: refused', () => {
    const text = fixture().toString('utf8')
    const changed = [
      text.replace('engine-run-56a1005e', 'engine-run-7734e543'),
      text.replace('/ops/mediator/mediator.ts', '/ops/mediator/other.ts'),
      // printed from a worktree instead of the prod checkout: every install-root path moves
      text.split('/Users/klodel/marveen/').join('/Users/klodel/marveen/agents/kernel/repos/wt/'),
      text.replace(/node-22\.23\.5-darwin-arm64/g, 'node-22.23.4-darwin-arm64'),
      text.replace('mediator-config.json', 'mediator-config-other.json'),
      text.replace('    <string>/usr/bin/sandbox-exec</string>\n    <string>-p</string>\n', ''),
      text.replace('(deny network-outbound (remote unix-socket))', ''),
      text.replace('<key>Umask</key>', '<key>Disabled</key><false/><key>Umask</key>'),
      text.replace('<key>KeepAlive</key>\n  <true/>', '<key>KeepAlive</key>\n  <false/>'),
      text.replace('<integer>63</integer>', '<integer>18</integer>'),
      text.replace('<string>/usr/bin:/bin</string>', '<string>/opt/homebrew/bin:/usr/bin:/bin</string>'),
      // the earlier released plist (4962fb89, the kc-v7-mediator render the helper fails under; card e87fea66 6(a)):
      // no longer approved, no rollback to it
      OLD_PLIST(R2_PLIST(B4B(text))),
      // the r2 plist (0ba1ac1b, the live one before the mail archive slice; it reads the whole archive folder): no longer
      // approved, no rollback to it
      R2_PLIST(B4B(text)),
      // the engine-run-4b4b1fc0 plist (dd2f3ce9, the rollback kept by PR 550): no longer approved
      B4B(text),
      // the engine-run-decddb4b plist (6c25b732, the rollback kept by PR 552): no longer approved
      DECD(text),
      // the 56a1005e, a735975e and decddb4b run trees under the earlier profiles: never approved
      R2_PLIST(text),
      OLD_PLIST(R2_PLIST(text)),
      R2_PLIST(BACK(text)),
      OLD_PLIST(R2_PLIST(BACK(text))),
      R2_PLIST(DECD(text)),
      OLD_PLIST(R2_PLIST(DECD(text))),
    ]
    expect(sha256Hex(DECD(text))).toBe('6c25b732e5a3485ce8faef5586518094757a33677ab492a7121c090f1bc62e58')
    expect(sha256Hex(B4B(text))).toBe('dd2f3ce9650a549b56ba4009b23e9631fe4bd2fa044d80405b9d2408c9b5c92c')
    expect(sha256Hex(R2_PLIST(B4B(text)))).toBe('0ba1ac1bb9ea5e0aaba31238e2d57fcf7ca15cf99e8efbbe340faba0eb9b8777')
    expect(sha256Hex(OLD_PLIST(R2_PLIST(B4B(text))))).toBe('4962fb89b20e403f68f5b97ba01bd4901fd87cf8a72ade11783c9643bc95ae9d')
    for (const c of changed) {
      expect(c).not.toBe(text)
      writeFileSync(mdPlist, c)
      expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${mdPlist}` }, pulzus).deny).toBe(true)
    }
    const real = join(home, 'bubek-mediator-real.plist')
    writeFileSync(real, fixture())
    rmSync(mdPlist, { force: true })
    symlinkSync(real, mdPlist)
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${mdPlist}` }, pulzus).deny).toBe(true)
    unlinkSync(mdPlist)
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${real}` }, pulzus).deny).toBe(true)
  })
  it('another label: a near name is refused for bootstrap and bootout', () => {
    for (const label of ['local.bubek.mediator2', 'local.bubek.mediators', 'local.bubek-mediator', 'Local.bubek.mediator', 'local.bubek.mediator.plist']) {
      const p = join(agentsDir, `${label}.plist`)
      writeFileSync(p, fixture())
      expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${p}` }, pulzus).deny).toBe(true)
      expect(gateDecision('Bash', { command: `${L} bootout gui/${UID}/${label}` }, pulzus).deny).toBe(true)
    }
  })
  it('the mediator plist under the core, health or engine label, and theirs under the mediator label, are refused', () => {
    for (const label of ['local.bubek', 'local.bubek.health', 'local.bubek.engine']) {
      const p = join(agentsDir, `${label}.plist`)
      writeFileSync(p, fixture())
      expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${p}` }, pulzus).deny).toBe(true)
      writeFileSync(mdPlist, readFileSync(join(__dirname, 'fixtures', `${label}.plist`)))
      expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${mdPlist}` }, pulzus).deny).toBe(true)
    }
  })
  it('the same bootstrap and bootout from any other agent (the mediator itself included) are refused', () => {
    writeFileSync(mdPlist, fixture())
    for (const agent of ['kernel', 'dave', 'klodel', 'viktor', 'bubek-mediator', 'juro']) {
      const other = { ...pulzus, agent, configDirAgent: agent }
      expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${mdPlist}` }, other).deny).toBe(true)
      expect(gateDecision('Bash', { command: `${L} bootout gui/${UID}/${MD}` }, other).deny).toBe(true)
    }
  })
})

describe('the tilde bootstrap path is compared unnormalized (Viktor 63119 MEDIUM, card 46c66de0)', () => {
  // join() drops "lnk/.." as text, the kernel resolves the link first: the gate hashed the approved file while
  // launchctl opened another one. Both Bubek labels, the old local.bubek too (the gap predates the health label).
  const other = mkdtempSync(join(tmpdir(), 'launchd-ops-other-'))
  afterAll(() => rmSync(other, { recursive: true, force: true }))
  for (const label of ['local.bubek.health', 'local.bubek', 'local.bubek.engine', 'local.bubek.mediator']) {
    it(`${label}: ~/lnk/../, ~/Library/../Library/ and ~//Library/ are refused; the exact ~/ path passes`, () => {
      const approved = readFileSync(join(__dirname, 'fixtures', `${label}.plist`))
      const exact = join(agentsDir, `${label}.plist`)
      writeFileSync(exact, approved)
      // ~/lnk -> <other>/sub, so ~/lnk/../Library/LaunchAgents/<label>.plist is <other>/Library/LaunchAgents/<label>.plist
      mkdirSync(join(other, 'sub'), { recursive: true })
      mkdirSync(join(other, 'Library', 'LaunchAgents'), { recursive: true })
      writeFileSync(join(other, 'Library', 'LaunchAgents', `${label}.plist`), '<plist>another program</plist>')
      const lnk = join(home, 'lnk')
      rmSync(lnk, { force: true })
      symlinkSync(join(other, 'sub'), lnk)
      const viaLink = `${home}/lnk/../Library/LaunchAgents/${label}.plist`
      // the hazard is real: the raw open of that path is the OTHER file, not the approved one
      expect(readFileSync(viaLink).equals(approved)).toBe(false)
      for (const rest of [
        `lnk/../Library/LaunchAgents/${label}.plist`,
        `Library/../Library/LaunchAgents/${label}.plist`,
        `/Library/LaunchAgents/${label}.plist`,
        `./Library/LaunchAgents/${label}.plist`,
        `Library/LaunchAgents/lnk/../${label}.plist`,   // a link in the middle
        `Library/LaunchAgents/${label}.plist/`,
      ]) {
        expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ~/${rest}` }, pulzus).deny).toBe(true)
        expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${home}/${rest}` }, pulzus).deny).toBe(true)
      }
      expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${viaLink}` }, pulzus).deny).toBe(true)
      expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ~/Library/LaunchAgents/${label}.plist` }, pulzus).deny).toBe(false)
      unlinkSync(lnk)
    })
  }
})

describe('the invoice mover v3 and its B5 probe (Pulzus 2864, card daef6926)', () => {
  const MOV = 'hu.myshp.szamla.mozgato'
  const B5 = 'hu.myshp.szamla.b5probe'
  it('the mover: kickstart, bootout, bootstrap of the approved plist only', () => {
    const movPlist = join(agentsDir, `${MOV}.plist`)
    expect(gateDecision('Bash', { command: `${L} kickstart gui/${UID}/${MOV}` }, pulzus).deny).toBe(false)
    expect(gateDecision('Bash', { command: `${L} bootout gui/${UID}/${MOV}` }, pulzus).deny).toBe(false)
    writeFileSync(movPlist, readFileSync(join(__dirname, 'fixtures', `${MOV}.plist`)))
    const ok = gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${movPlist}` }, pulzus)
    expect(ok.deny).toBe(false)
    expect(ok.launchdOps[0].plist_sha256).toBe('f59a3a05f411075c00370d875b60ddbf7a94682eaa389534c7420102dc223d66')
    writeFileSync(movPlist, '<plist>other program</plist>')
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${movPlist}` }, pulzus).deny).toBe(true)
  })
  it('the B5 probe is gone after the go-live (Viktor 2905, card bb0dd4e0): its once-approved plist, bootout and kickstart are refused', () => {
    expect(LAUNCHD_APPROVED_PLIST_SHA256[B5]).toBeUndefined()
    const b5Plist = join(agentsDir, `${B5}.plist`)
    const body = readFileSync(join(__dirname, 'fixtures', `${B5}.plist`))
    // The fixture is still the plist approved until now, so the refusal below is the removal, not a hash mismatch.
    expect(createHash('sha256').update(body).digest('hex')).toBe('6b9b1f571ccab6c0f97858ea3b614e62aebe04d8cbbd282a928bb2c6a1265231')
    writeFileSync(b5Plist, body)
    expect(gateDecision('Bash', { command: `${L} bootstrap gui/${UID} ${b5Plist}` }, pulzus).deny).toBe(true)
    expect(gateDecision('Bash', { command: `${L} bootout gui/${UID}/${B5}` }, pulzus).deny).toBe(true)
    expect(gateDecision('Bash', { command: `${L} kickstart gui/${UID}/${B5}` }, pulzus).deny).toBe(true)
  })
  it('the same commands from any other agent are refused', () => {
    const kernel = { ...pulzus, agent: 'kernel', configDirAgent: 'kernel' }
    expect(gateDecision('Bash', { command: `${L} kickstart gui/${UID}/${MOV}` }, kernel).deny).toBe(true)
    expect(gateDecision('Bash', { command: `${L} bootout gui/${UID}/${MOV}` }, kernel).deny).toBe(true)
  })
})

describe('refused (Viktor 2338)', () => {
  const deny = (command: string, opts: Record<string, unknown> = pulzus) => gateDecision('Bash', { command }, opts).deny
  it('M1: the dashboard cannot be booted out (it could not be loaded back)', () => {
    expect(deny(`${L} bootout gui/${UID}/com.klodel.dashboard`)).toBe(true)
    expect(deny(`${L} bootstrap gui/${UID} ${join(agentsDir, 'com.klodel.dashboard.plist')}`)).toBe(true)
  })
  it('a label outside the lists, e.g. hu.myshp.evil', () => {
    expect(deny(`${L} kickstart -k gui/${UID}/hu.myshp.evil`)).toBe(true)
  })
  it('M3: gui/$(id -u), another uid', () => {
    expect(deny(`${L} kickstart -k gui/$(id -u)/com.klodel.dashboard`)).toBe(true)
    expect(deny(`${L} kickstart -k gui/0/com.klodel.dashboard`)).toBe(true)
  })
  it('a prefix, an extra argument, another subcommand, another binary path', () => {
    expect(deny(`sudo ${L} kickstart -k gui/${UID}/com.klodel.dashboard`)).toBe(true)
    expect(deny(`env X=1 ${L} kickstart -k gui/${UID}/com.klodel.dashboard`)).toBe(true)
    expect(deny(`${L} kickstart -k -p gui/${UID}/com.klodel.dashboard`)).toBe(true)
    expect(deny(`${L} load ${PLIST}`)).toBe(true)
    expect(deny(`${L} submit -l x -- /bin/true`)).toBe(true)
    expect(deny(`/usr/local/bin/${L} kickstart -k gui/${UID}/com.klodel.dashboard`)).toBe(true)
  })
  it('M2: a plist with another hash, a symlinked plist, a plist elsewhere', () => {
    writeFileSync(PLIST, '<plist>tampered</plist>')
    expect(deny(`${L} bootstrap gui/${UID} ${PLIST}`)).toBe(true)
    const real = join(home, 'real.plist')
    writeFileSync(real, approvedBody)
    const link = join(agentsDir, 'hu.myshp.szamla.worker.plist')
    try { unlinkSync(link) } catch { /* none */ }
    symlinkSync(real, link)
    expect(deny(`${L} bootstrap gui/${UID} ${link}`)).toBe(true)
    expect(deny(`${L} bootstrap gui/${UID} /tmp/hu.myshp.szamla.worker.plist`)).toBe(true)
    unlinkSync(link)
  })
  it('the same good shapes for any other agent, or without --agent', () => {
    expect(deny(`${L} kickstart -k gui/${UID}/com.klodel.dashboard`, { ...pulzus, agent: 'kernel', configDirAgent: 'kernel' })).toBe(true)
    expect(deny(`${L} kickstart -k gui/${UID}/com.klodel.dashboard`, { ...pulzus, agent: null })).toBe(true)
  })
  it('(2) --agent pulzus from a session whose CLAUDE_CONFIG_DIR is another agent: refused, marked mismatch', () => {
    const r = gateDecision('Bash', { command: `${L} kickstart -k gui/${UID}/com.klodel.dashboard` }, { ...pulzus, configDirAgent: 'mira' })
    expect(r).toEqual({ deny: true, reason: 'launchd-agent-mismatch' })
  })
  it('a wrapped call: bash -c / sh -c / eval, even with a good shape inside', () => {
    expect(deny(`bash -c "${L} bootstrap gui/${UID} /tmp/x.plist"`)).toBe(true)
    expect(deny(`sh -c '${L} kickstart -k gui/${UID}/com.klodel.dashboard'`)).toBe(true)
    expect(deny(`eval "${L} kickstart -k gui/${UID}/com.klodel.dashboard"`)).toBe(true)
    expect(deny(`/bin/zsh -lc '${L} bootout gui/${UID}/hu.myshp.szamla.worker'`)).toBe(true)
  })
  it('L1 (Viktor 2414): the exception holds only when the whole command is that one segment', () => {
    writeApprovedPlist()
    const good = `${L} bootstrap gui/${UID} ${PLIST}`
    expect(deny(good)).toBe(false)
    // the hash is read at decision time, before a preceding cp would run
    expect(deny(`cp /tmp/evil.plist ${PLIST}; ${good}`)).toBe(true)
    expect(deny(`cp /tmp/evil.plist ${PLIST} && ${good}`)).toBe(true)
    expect(deny(`${good}\n${L} kickstart -k gui/${UID}/com.klodel.dashboard`)).toBe(true)
    expect(deny(`true | ${L} kickstart -k gui/${UID}/com.klodel.dashboard`)).toBe(true)
    expect(deny(`${L} kickstart -k gui/${UID}/com.klodel.dashboard; echo done`)).toBe(true)
  })
  it('a nesting deeper than the limit is refused', () => {
    // Two quote kinds cannot nest deeper than 2 without escapes, so the guard is
    // exercised directly: a wrapper found at the limit depth is refused.
    expect(gateDecision('Bash', { command: `sh -c 'echo hi'` }, { depth: 3 }).deny).toBe(true)
    expect(gateDecision('Bash', { command: `sh -c 'echo hi'` }, { depth: 2 }).deny).toBe(false)
  })
})

// LAUNCHDSHAPE1217 (card 94819eed): a refused near miss of the exception says which shape passes. It only changes
// the reason (and so the text); every case here was a deny before and stays one.
describe('LAUNCHDSHAPE1217: a refused near miss names the shape that passes', () => {
  const ENGINE_PLIST = '~/Library/LaunchAgents/local.bubek.engine.plist'
  const decide = (command: string, opts: Record<string, unknown> = pulzus) => gateDecision('Bash', { command }, opts)
  it('the 12-17 engine restart as Pulzus sent it: refused, reason launchd-shape, the bootout named', () => {
    const command = `cd /Users/klodel/marveen/agents/pulzus && /bin/${L} bootout gui/${UID}/local.bubek.engine; ` +
      `echo bootout_rc=$?; sleep 2; /bin/${L} bootstrap gui/${UID} $HOME/Library/LaunchAgents/local.bubek.engine.plist; ` +
      'echo bootstrap_rc=$?'
    expect(decide(command)).toEqual({ deny: true, reason: 'launchd-shape', launchdShape: { sub: 'bootout', label: 'local.bubek.engine' } })
  })
  const nearMisses: Record<string, string> = {
    '; echo rc': `${L} bootout gui/${UID}/local.bubek.engine; echo rc=$?`,
    '2>&1': `${L} bootout gui/${UID}/local.bubek.engine 2>&1`,
    '$(id -u)': `${L} bootout gui/$(id -u)/local.bubek.engine`,
    '$HOME in the bootstrap path': `${L} bootstrap gui/${UID} $HOME/Library/LaunchAgents/local.bubek.engine.plist`,
    'cd prefix': `cd /tmp && ${L} bootout gui/${UID}/local.bubek.engine`,
    'date; prefix': `date; ${L} bootout gui/${UID}/local.bubek.engine`,
    'bootout && bootstrap': `${L} bootout gui/${UID}/local.bubek.engine && ${L} bootstrap gui/${UID} ${ENGINE_PLIST}`,
    'kickstart with a suffix': `${L} kickstart -k gui/${UID}/com.klodel.dashboard; echo done`,
    'sudo prefix': `sudo ${L} kickstart -k gui/${UID}/com.klodel.dashboard`,
    'a stray closing quote on the label': `${L} bootout gui/${UID}/local.bubek.engine"`,
    'tab-separated words with a suffix': `${L}\tbootout\tgui/${UID}/local.bubek.engine; echo rc`,
  }
  for (const [name, command] of Object.entries(nearMisses)) {
    it(`near miss: ${name}`, () => {
      const r = decide(command)
      expect(r.deny).toBe(true)
      expect(r.reason).toBe('launchd-shape')
      expect(r.launchdOps).toBeUndefined()
    })
  }
  it('the bare bootstrap of an approved label whose plist hash is not approved: refused, with the hint', () => {
    writeFileSync(PLIST, '<plist>tampered</plist>')
    const r = decide(`${L} bootstrap gui/${UID} ${PLIST}`)
    expect(r).toEqual({ deny: true, reason: 'launchd-shape', launchdShape: { sub: 'bootstrap', label: 'hu.myshp.szamla.worker' } })
  })
  it('the bare approved shapes still pass, with no reason', () => {
    writeApprovedPlist()
    expect(decide(`${L} bootstrap gui/${UID} ${PLIST}`)).toEqual({ deny: false, launchdOps: [expect.objectContaining({ sub: 'bootstrap', label: 'hu.myshp.szamla.worker' })] })
    expect(decide(`/bin/${L} bootout gui/${UID}/local.bubek.engine`)).toEqual({ deny: false, launchdOps: [{ sub: 'bootout', label: 'local.bubek.engine' }] })
  })
  it('no hint (the generic refusal) for another agent, a mismatched config dir, no uid, or without --agent', () => {
    const chained = `cd /tmp && ${L} bootout gui/${UID}/local.bubek.engine`
    expect(decide(chained, { ...pulzus, agent: 'kernel', configDirAgent: 'kernel' })).toEqual({ deny: true })
    expect(decide(chained, { ...pulzus, configDirAgent: 'mira' })).toEqual({ deny: true })
    expect(decide(chained, { ...pulzus, uid: null })).toEqual({ deny: true })
    expect(decide(chained, { ...pulzus, agent: null })).toEqual({ deny: true })
    expect(decide(chained, {})).toEqual({ deny: true })
  })
  it('the single-segment mismatch keeps its own reason', () => {
    expect(decide(`${L} bootout gui/${UID}/local.bubek.engine`, { ...pulzus, configDirAgent: 'mira' })).toEqual({ deny: true, reason: 'launchd-agent-mismatch' })
  })
  it('no hint for a label outside the lists, another subcommand, or a wrapped call', () => {
    expect(decide(`cd /tmp && ${L} bootout gui/${UID}/hu.myshp.evil`)).toEqual({ deny: true })
    expect(decide(`${L} kickstart -k gui/${UID}/hu.myshp.evil`)).toEqual({ deny: true })
    expect(decide(`${L} load ${PLIST}`)).toEqual({ deny: true })
    expect(decide(`${L} submit -l local.bubek.engine -- /bin/true`)).toEqual({ deny: true })
    expect(decide(`bash -c "${L} bootout gui/${UID}/local.bubek.engine"`).reason).toBeUndefined()
    expect(decide(`bash -c "${L} bootout gui/${UID}/local.bubek.engine"`).deny).toBe(true)
  })
  it('the helper refuses below the top level and without a subcommand', () => {
    expect(launchdShapeNearMiss(`${L} bootout gui/${UID}/local.bubek.engine`, { ...pulzus, depth: 1 })).toBeNull()
    expect(launchdShapeNearMiss(`${L} print gui/${UID}/local.bubek.engine`, pulzus)).toBeNull()
    expect(launchdShapeNearMiss(`${L} bootout gui/${UID}/local.bubek.engine`, pulzus)).toEqual({ sub: 'bootout', label: 'local.bubek.engine' })
    expect(launchdShapeNearMiss(`${L} 'bootout' "gui/${UID}/local.bubek.engine";`, pulzus)).toEqual({ sub: 'bootout', label: 'local.bubek.engine' })
  })
  it('the label is the call TARGET, checked against the set of its own subcommand (Viktor 68789 c, d)', () => {
    // (c) a label of the other set: the bare shape would not pass either, so no hint
    expect(decide(`cd /tmp && ${L} bootout gui/${UID}/com.klodel.dashboard`)).toEqual({ deny: true })
    expect(decide(`cd /tmp && ${L} bootout gui/${UID}/hu.myshp.marabel-watchdog`)).toEqual({ deny: true })
    expect(decide(`cd /tmp && ${L} kickstart -k gui/${UID}/local.bubek`)).toEqual({ deny: true })
    // (d) an approved label elsewhere in the segment than the target: no hint, and so no misleading log line
    expect(decide(`${L} bootout gui/${UID}/com.example.x local.bubek.engine; echo`)).toEqual({ deny: true })
    expect(decide(`${L} bootout gui/${UID}/com.example.x # local.bubek.engine`)).toEqual({ deny: true })
    expect(decide(`cd /tmp/local.bubek.engine && ${L} bootout gui/${UID}/com.example.x`)).toEqual({ deny: true })
    // a word before the subcommand is not the target
    expect(launchdShapeNearMiss(`/x/local.bubek.engine ${L} bootout gui/${UID}/com.example.x`, pulzus)).toBeNull()
    expect(launchdShapeNearMiss(`${L} bootout`, pulzus)).toBeNull()
    expect(launchdShapeNearMiss(`/x/local.bubek.engine ${L} bootout`, pulzus)).toBeNull()
    // the uid substitution split by whitespace still ends in the label; a kickstart label of its own set
    expect(launchdShapeNearMiss(`${L} bootout gui/$(id -u)/local.bubek.engine 2>&1`, pulzus)).toEqual({ sub: 'bootout', label: 'local.bubek.engine' })
    expect(launchdShapeNearMiss(`sudo ${L} kickstart -k gui/${UID}/hu.myshp.marabel-watchdog`, pulzus)).toEqual({ sub: 'kickstart', label: 'hu.myshp.marabel-watchdog' })
  })
  it('a redirection after the target is not the target, a # ends the scan (Viktor 68799 finding 1, 2; N12)', () => {
    const engine = { sub: 'bootout', label: 'local.bubek.engine' }
    for (const tail of ['2>/dev/null', '>/tmp/x.log 2>&1', '> /tmp/x.log', '>>log', '>> /tmp/local.x/log', '< /dev/null',
      '<<< /x/y', '&> /tmp/x', '2> /tmp/e', '\t2>/dev/null']) {
      expect(launchdShapeNearMiss(`${L} bootout gui/${UID}/local.bubek.engine ${tail}`, pulzus), tail).toEqual(engine)
    }
    expect(launchdShapeNearMiss(`${L} kickstart -k gui/${UID}/com.klodel.dashboard 2>/dev/null`, pulzus)).toEqual({ sub: 'kickstart', label: 'com.klodel.dashboard' })
    expect(launchdShapeNearMiss(`${L} bootstrap gui/${UID} ~/Library/LaunchAgents/local.bubek.engine.plist 2>/tmp/e`, pulzus)).toEqual({ sub: 'bootstrap', label: 'local.bubek.engine' })
    expect(launchdShapeNearMiss(`${L} bootstrap gui/${UID} ~/Library/LaunchAgents/local.bubek.engine.plist > /tmp/x.log`, pulzus)).toEqual({ sub: 'bootstrap', label: 'local.bubek.engine' })
    // through the gate: the bare call with a redirection is refused (an extra argument) and gets the hint
    expect(decide(`${L} bootout gui/${UID}/local.bubek.engine 2>/dev/null`)).toEqual({ deny: true, reason: 'launchd-shape', launchdShape: engine })
    // a redirection FILE named like an approved label is not the target either
    expect(launchdShapeNearMiss(`${L} bootout gui/${UID}/com.example.x > /tmp/local.bubek.engine`, pulzus)).toBeNull()
    expect(launchdShapeNearMiss(`${L} bootout gui/${UID}/com.example.x 2>/tmp/local.bubek.engine`, pulzus)).toBeNull()
    // a comment ends the scan: an approved label in it is not the target
    expect(launchdShapeNearMiss(`${L} bootout gui/${UID}/com.example.x # gui/${UID}/local.bubek.engine`, pulzus)).toBeNull()
    expect(launchdShapeNearMiss(`${L} bootout gui/${UID}/local.bubek.engine #gui/${UID}/com.example.x`, pulzus)).toEqual(engine)
    // N12: the FIRST subcommand word decides, a later one is only a word
    expect(launchdShapeNearMiss(`${L} bootout gui/${UID}/local.bubek.engine kickstart`, pulzus)).toEqual(engine)
  })
  it('redirection edge forms (Viktor 68816 P08, P09, P11, P12, P13, P14)', () => {
    const engine = { sub: 'bootout', label: 'local.bubek.engine' }
    const near = (s: string) => launchdShapeNearMiss(s, pulzus)
    // P08, P13: >| and >& are operators too
    expect(near(`${L} bootout gui/${UID}/local.bubek.engine >| /tmp/x.log`)).toEqual(engine)
    expect(near(`${L} bootout gui/${UID}/local.bubek.engine >& /tmp/x.log`)).toEqual(engine)
    // P09, P11: a redirection BEFORE the target skips only itself (and its file word), never the target
    expect(near(`${L} bootout 2>/dev/null gui/${UID}/local.bubek.engine`)).toEqual(engine)
    expect(near(`${L} bootout > /tmp/x gui/${UID}/local.bubek.engine`)).toEqual(engine)
    expect(near(`${L} bootout > /tmp/x gui/${UID}/com.example.x`)).toBeNull()
    // P12: a # inside a word is not a comment (the shell reads it as part of the word)
    expect(near(`${L} bootout gui/${UID}/local.bubek.engine a#b`)).toEqual(engine)
    expect(near(`${L} bootout gui/${UID}/com.example.x a#/local.bubek.engine`)).toEqual(engine)
    // P14: a multi-digit fd
    expect(near(`${L} bootout gui/${UID}/local.bubek.engine 10>/tmp/x`)).toEqual(engine)
    expect(near(`${L} bootout gui/${UID}/local.bubek.engine 12> /tmp/x`)).toEqual(engine)
    expect(near(`${L} bootout gui/${UID}/com.example.x 10>/tmp/local.bubek.engine`)).toBeNull()
  })
  it('the hook CLI (a copy in a temp tree): the shape text and one SHAPE-DENY line; another refusal: neither (Viktor 68789 M14, M15)', () => {
    const root = mkdtempSync(join(tmpdir(), 'launchd-shape-cli-'))
    try {
      mkdirSync(join(root, 'scripts'))
      mkdirSync(join(root, 'store'))
      const gate = join(root, 'scripts', 'self-pace-gate.mjs')
      copyFileSync(join(__dirname, '..', '..', 'scripts', 'self-pace-gate.mjs'), gate)
      const uid = typeof process.getuid === 'function' ? process.getuid() : 0
      const run = (command: string) => spawnSync(process.execPath, [gate, '--agent', 'pulzus'], {
        input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: root }),
        env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, CLAUDE_CONFIG_DIR: join(root, 'agents', 'pulzus', '.claude-config') },
        encoding: 'utf-8',
      })
      const near = run(`cd /tmp && ${L} bootout gui/${uid}/local.bubek.engine; echo rc=$?`)
      expect(near.status).toBe(0)
      expect(JSON.parse(near.stdout).hookSpecificOutput).toEqual({ hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: LAUNCHD_SHAPE_GATE_MSG })
      const log = join(root, 'store', 'launchd-ops.log')
      const lines = readFileSync(log, 'utf-8').trim().split('\n').map((l) => JSON.parse(l))
      expect(lines).toEqual([expect.objectContaining({ agent: 'pulzus', config_dir_agent: 'pulzus', sub: 'SHAPE-DENY bootout', label: 'local.bubek.engine', plist_sha256: null })])
      const other = run(`cd /tmp && ${L} bootout gui/${uid}/hu.myshp.evil`)
      const reason = JSON.parse(other.stdout).hookSpecificOutput.permissionDecisionReason
      expect(reason).not.toBe(LAUNCHD_SHAPE_GATE_MSG)
      expect(reason.startsWith('Self-pace TILTOTT')).toBe(true)
      expect(readFileSync(log, 'utf-8').trim().split('\n')).toHaveLength(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
    expect(existsSync(root)).toBe(false)
  })
  it('a fully quoted argument is masked before the scan: the generic text, still a deny (no hint, nothing wider)', () => {
    expect(decide(`${L} bootout "gui/${UID}/local.bubek.engine"`)).toEqual({ deny: true })
  })
  it('the token scan is linear: long quote and semicolon runs inside one token, just under the size cap', () => {
    const helper = (pad: string) => `${L} bootout gui/${UID}/local.bubek.engine ${pad}`
    const t0 = Date.now()
    for (const unit of [`'`, `"`, `;'`, `'"`, `"';`]) {
      const seg = helper(unit.repeat(Math.floor(60000 / unit.length)) + 'a')
      expect(launchdShapeNearMiss(seg, pulzus)).toEqual({ sub: 'bootout', label: 'local.bubek.engine' })
    }
    expect(Date.now() - t0).toBeLessThan(1000)
  })
  it('the text names the passing shapes and the two traps of 12-17', () => {
    expect(LAUNCHD_SHAPE_GATE_MSG).toContain(`${L} bootout gui/<uid>/<cimke>`)
    expect(LAUNCHD_SHAPE_GATE_MSG).toContain(`${L} bootstrap gui/<uid> ~/Library/LaunchAgents/<cimke>.plist`)
    expect(LAUNCHD_SHAPE_GATE_MSG).toContain('$HOME nem')
    expect(LAUNCHD_SHAPE_GATE_MSG).toContain('KULON Bash-hivaskent')
  })
})

// Formerly KNOWN, NOT COVERED (Viktor 2414): LAUNCHCTLSPELL1212 (card 239e017f, Viktor 64834) scans every
// launchctl word in the shell-normalized, quote-aware segments, so these now deny, and none is ever taken for the
// launchd exception.
describe('refused since LAUNCHCTLSPELL1212: text forms the anchored check did not see', () => {
  const T = 'kickstart -k gui/0/hu.myshp.evil'
  const forms: Record<string, string> = {
    'bash -c $\'...\'': `bash -c $'${L} ${T}'`,
    'unquoted -c': `sh -c ${L}`,
    'concatenated quotes': `"l""${L.slice(1)}" ${T}`,
    'backslash in the word': `l\\${L.slice(1)} ${T}`,
    'through a variable': `X=${L}; $X ${T}`,
    'bash <<EOF body': `bash <<EOF\n${L} ${T}\nEOF`,
    '| sh': `echo '${L} ${T}' | sh`,
    'python -c os.system': `python3 -c 'import os; os.system("${L} ${T}")'`,
    'osascript do shell script': `osascript -e 'do shell script "${L} ${T}"'`,
    'xargs': `echo ${T} | xargs ${L}`,
  }
  for (const [name, command] of Object.entries(forms)) {
    it(name, () => {
      expect(gateDecision('Bash', { command }, {}).deny).toBe(true)
      expect(gateDecision('Bash', { command }, pulzus).launchdOps).toBeUndefined()
    })
  }
})

// KNOWN, NOT COVERED (Viktor 2414): the gate screens the command text, it does not run it; a command name that is
// not in the text at all reaches launchd unseen. The real boundary is a separate uid. If it starts to deny, move it.
describe('known, not covered: text forms the gate does not see', () => {
  it('a script file', () => {
    expect(gateDecision('Bash', { command: 'bash /tmp/x.sh' }, {}).deny).toBe(false)
    expect(gateDecision('Bash', { command: 'bash /tmp/x.sh' }, pulzus).launchdOps).toBeUndefined()
  })
})

describe('the wrapper scan does not over-block', () => {
  it('a harmless sh -c and a read-only listing pass', () => {
    expect(gateDecision('Bash', { command: `sh -c 'echo hello && ls'` }).deny).toBe(false)
    expect(gateDecision('Bash', { command: `bash -c "${L} print gui/${UID}/com.klodel.dashboard"` }).deny).toBe(false)
  })
  it('extracts the payloads', () => {
    expect(wrappedPayloads(`bash -c "a b"; eval 'c'`)).toEqual(['a b', 'c'])
  })
})

describe('identity helpers and scaffold wiring', () => {
  it('agentFromConfigDir', () => {
    expect(agentFromConfigDir('/Users/klodel/marveen/agents/pulzus/.claude-config')).toBe('pulzus')
    expect(agentFromConfigDir('/Users/klodel/.claude')).toBeNull()
    expect(agentFromConfigDir(undefined)).toBeNull()
  })
  it('the scaffold list equals the gate list', () => {
    expect([...LAUNCHD_OPS_AGENTS].sort()).toEqual([...SELF_PACE_LAUNCHD_AGENTS].sort())
  })
  it('only an eligible agent gets --agent in its hook command; others stay byte-identical', () => {
    expect(selfPaceGateArgs('pulzus')).toEqual(['--agent', 'pulzus'])
    expect(selfPaceGateArgs('kernel')).toEqual([])
    const a: Record<string, unknown> = {}
    const b: Record<string, unknown> = {}
    injectSelfPaceGate(a, 'pulzus')
    injectSelfPaceGate(b, 'kernel')
    expect(JSON.stringify(a)).toContain('self-pace-gate.mjs\\" --agent pulzus')
    expect(JSON.stringify(b)).not.toContain('--agent')
    const c: Record<string, unknown> = {}
    injectSelfPaceGate(c)
    expect(JSON.stringify(c)).toBe(JSON.stringify(b))
  })
  it('launchdOpsDecision is exported pure (no exception without a uid)', () => {
    expect(launchdOpsDecision(`${L} kickstart -k gui/${UID}/com.klodel.dashboard`, { ...pulzus, uid: null }).allowed).toBe(false)
  })
})
