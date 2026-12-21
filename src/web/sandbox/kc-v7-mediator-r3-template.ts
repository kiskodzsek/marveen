// kc-v7-mediator-r3 = kc-v7-mediator-r2 byte for byte, plus block (M8) at the end (card e87fea66, the mail archive
// slice). The mediator serves header-level queries from the mail archive database (no attachment content, no
// attachment path). Measured under kc-v7-mediator-r2 (security review, 2026-12-21): the live mediator could read the
// archive database, list the archive folder and its attachments folder, and read every file in it; writing was already
// refused by block (M).
// (M8) refuses every read below the archive folder, then gives back exactly three things: the database file, its
// rollback journal (the archive runs in journal_mode=delete: no -wal, no -shm file, measured), and the metadata of the
// archive folder itself. The folder metadata is needed: a node:sqlite read-only open resolves the database path and
// lstats the folder; without it the open fails (measured outside a sandbox with sandbox-exec on a synthetic tree:
// deny + the two files gives "sqlite open" ERR_SQLITE_ERROR, with the folder metadata the open and a select pass,
// while the folder listing, the attachments folder, an attachment and any other file stay EPERM).
// The block stands before the engine block and the LaunchAgents block (the render appends them after the template);
// in SBPL the last matching rule wins, and neither of those blocks allows anything below the archive folder.
// Do not edit by hand: a change is a new profile, a new name in SANDBOX_PROFILES and a new hash review.
import { KC_V7_MEDIATOR_R2_TEMPLATE } from './kc-v7-mediator-r2-template.js'

export const KC_V7_MEDIATOR_R3_BLOCK = String.raw`
;; ---- mediator r3 (card e87fea66, the mail archive slice of 2026-12-21).

;; (M8) the mail archive: the database and its rollback journal only, and the folder's own metadata so a read-only
;;      open resolves the path. Not the folder listing, not the attachments, not any other file below it.
(deny file-read* (subpath "@HOME@/archivum"))
(allow file-read*
  (literal "@HOME@/archivum/archivum.db")
  (literal "@HOME@/archivum/archivum.db-journal"))
(allow file-read-metadata (literal "@HOME@/archivum"))
`

export const KC_V7_MEDIATOR_R3_TEMPLATE = KC_V7_MEDIATOR_R2_TEMPLATE + KC_V7_MEDIATOR_R3_BLOCK
