// Card e87fea66: prints the BubekAI mediator's LaunchAgent plist (local.bubek.mediator) to stdout, the only form the
// dashboard's release gate accepts (src/web/mediator-plist.ts). The operator writes it to a file, pins its hash in the
// self-pace gate and places it; this script writes nothing.
//   tsx scripts/mediator-plist.ts --node <bundled node> --code-tree <engine run tree>
// The install root is this checkout's real path; the home is the user's; the config is the fixed mediator config.
// So run it from the install checkout the dashboard runs from: a plist printed from a worktree holds the worktree's
// root, and the release gate refuses it (no key, reason plist-mismatch in the dashboard's "service keys" log line).
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderMediatorPlist } from '../src/web/mediator-plist.js'

function arg(name: string): string {
  const i = process.argv.indexOf(name)
  const v = i >= 0 ? process.argv[i + 1] : undefined
  if (v === undefined || v.startsWith('--')) {
    process.stderr.write(`usage: mediator-plist.ts --node <bundled node> --code-tree <engine run tree>\n`)
    process.exit(2)
  }
  return v
}

const root = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'))
const home = realpathSync(homedir())
try {
  process.stdout.write(renderMediatorPlist({
    root,
    home,
    node: arg('--node'),
    codeTree: arg('--code-tree'),
    config: `${home}/Library/Application Support/bubek/mediator-config.json`,
  }))
} catch (e) {
  process.stderr.write(`${(e as Error).message}\n`)
  process.exit(1)
}
