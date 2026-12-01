// kc-v5 = the approved kc-v4 template byte for byte, plus blocks (10), (11) and (12) at the end (security reviews 58674,
// 58705 and 58735, all HIGH; owner's deputy decision 58680; card 6aa0a853). Under kc-v4 the dashboard database was readable AND writable from inside the
// profile: a forged agent_messages row with from_agent='system' would pass the directive check, an inserted agent_keys
// row would mint a narrow key in any agent's name, and every message, memory and conversation_log row was readable.
// Do not edit by hand: a change is a new profile, a new name in SANDBOX_PROFILES and a new hash review.
import { KC_V4_TEMPLATE } from './kc-v4-template.js'

// file-read-data, NOT file-read*: the metadata stays readable, so `[[ -e store/claudeclaw.db ]]` (the Marveen-install
// check of scripts/worktree-add.sh) keeps answering true and that guard does not fall away silently. Measured by the
// reviewer on the candidate (58674): all six opens (rb, r+b on the three files) refused errno 1, the backup refused, a
// hard link refused, test -e and isfile unchanged. SBPL: the later rule wins, and nothing after this block allows.
// A hard link made while an agent ran under kc-v4 survives this rule: after the switch, `stat -f %l` on the files = 1.
export const KC_V5_TEMPLATE = KC_V4_TEMPLATE + String.raw`
;; ---- v5 (security review 58674 HIGH; card 6aa0a853). The dashboard database and its copies: no content read, no write,
;;      no hard link, under store/ and backups/ at any depth (the -wal, -shm and -journal side files included).

;; (10) the dashboard database
(deny file-read-data file-write*
  (regex #"^@ROOT@/(store|backups)/(.*/)?claudeclaw\.db(-wal|-shm|-journal)?$"))

;; (11) the folders above path rules cannot be renamed (security review 58705 HIGH): a rule matches a path, so moving
;;      an ancestor ("mv store store2") would expose the database, the store/backups .env copies (3) and the user-level
;;      channel state (9) under a new path. The folder entries themselves: no rename, remove, chmod or utimes; new
;;      files and folders inside them stay possible.
(deny file-write*
  (literal "@ROOT@/store")
  (literal "@ROOT@/backups")
  (literal "@HOME@/.claude"))

;; (12) no clone, no folder carried out (security review 58735 HIGH): clonefile(2) on a folder copies the whole tree
;;      without a per-file read check, so a clone of an ancestor exposed every path rule above under a new path; and a
;;      folder below store/ or backups/ moved out ("mv backups/store-x mine/") took its database and .env copies along.
;;      Refused: every clone (cp -c included), rename and rmdir of any folder below store/ and backups/. Still going:
;;      cp, cp -R, ditto, new folders and files below store/, writing and removing files there.
(deny file-clone)
(deny file-write-unlink
  (require-all (regex #"^@ROOT@/(store|backups)/") (vnode-type DIRECTORY)))
`
