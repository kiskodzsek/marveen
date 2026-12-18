// kc-v7 = the approved kc-v6 template byte for byte, plus blocks (17)-(18) at the end (cards efeedb88 and 0031d482,
// decision Klodel 69813/69818: the fail-closed part of the installer guard is structural, in the profile; the command-
// text gate stays as a best-effort filter). Measured on the mini (macOS 27.0.1, 2026-12-18): the "Install Command Line
// Developer Tools" window is opened by the Aqua LaunchAgent com.apple.dt.CommandLineTools.installondemand
// (/System/Library/LaunchAgents/com.apple.dt.CommandLineTools.installondemand.plist: MachServices
// com.apple.dt.CommandLineTools.installondemand, Program = the installer app's binary). An Xcode shim run under an
// unknown name and xcode-select --install ask that service; refusing the lookup refuses every such path, whatever the
// file is called. The proof needs no window: sandbox_check() answers for the running profile without doing the
// operation (agents/kernel/tools/sandbox-check/sbcheck.py); under kc-v6 all of these were allowed.
// Not covered here (the command-text gate stays for them): open -a / LaunchServices (launchd starts the app, not this
// process), and agents without a sandbox profile.
// KC_V7_BLOCK is appended to kc-v6 (kc-v7) and to kc-v6-juro (kc-v7-juro): the same text, one hash each.
// Do not edit by hand: a change is a new profile, a new name in SANDBOX_PROFILES and a new hash review.
import { KC_V6_TEMPLATE } from './kc-v6-template.js'

export const KC_V7_BLOCK = String.raw`
;; ---- v7 (cards efeedb88, 0031d482). Deny only, no allow.

;; (17) the installer's on-demand service: an Xcode shim under an unknown name, xcode-select --install and any other
;;      client that asks for the "Install Command Line Developer Tools" window is refused the lookup.
(deny mach-lookup
  (global-name "com.apple.dt.CommandLineTools.installondemand"))

;; (18) programs an agent shell does not start: xcode-select, softwareupdate, the installer app itself, and the
;;      debuggers and tracers (card 0031d482: lldb in /usr/bin and in the Command Line Tools, gdb, debugserver, dtruss,
;;      dtrace, DevToolsSecurity), by their file name wherever they are installed.
(deny process-exec*
  (literal "/usr/bin/xcode-select")
  (literal "/usr/sbin/softwareupdate")
  (subpath "/System/Library/CoreServices/Install Command Line Developer Tools.app")
  (regex #"/(lldb|lldb-[^/]+|gdb|debugserver|dtruss|dtrace|DevToolsSecurity)$"))
`

export const KC_V7_TEMPLATE = KC_V6_TEMPLATE + KC_V7_BLOCK
