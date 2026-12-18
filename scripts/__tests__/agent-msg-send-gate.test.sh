#!/usr/bin/env bash
# agent-msg.sh send gate (card aba42256, DREAM 11-11): scripts/lib/msg_gate.py in front of the POST.
#
# WHAT THIS GUARDS. Refused with exit 3 and ZERO POSTs: a secret shape from src/security/secret-gate.ts to anyone;
# to or from majsztro, more than 12 000 characters or an e-mail address outside marabel.hu / myshp.hu. The refusal
# never echoes the matched value. Sent (one POST): exactly 12 000 characters to majsztro, our own addresses to
# majsztro, a long text or a foreign address between other agents. A broken gate (unreadable or emptied pattern
# source) is exit 4 with zero POSTs, never a silent "clean". A missing gate file sends with a WARN.
#
# Retro R5 (card 858f80bc): a klodel work order on a Patrik TG is refused without a KERES-SZO-SZERINT line whose
# quote is in that inbound TG message of a synthetic ledger, and without IGEN: TG m when the source is an idea.
#
# Rule 5b (Klodel 69191): a klodel text with "lemez" and a delete/cleanup word that is not negated, not "... nélkül"
# and not a VISSZAVONVA revocation needs a KERES-SZO-SZERINT line that holds in the ledger; the 69186 text is refused.
# Round 2 (Viktor 69205): both stems trigger inside a word (verbal prefix, compound), "elemez" is not the disk word.
# Round 3 (Viktor 69221): a revocation passes only if its non-negated delete words are all the noun (törlés,
# takarítás); "nélküli" counts like "nélkül".
#
# Retro R10 (card 1f943050): a shared/**.md file Radar delivers (a delivery word on the path's line) must pass
# scripts/lib/hiany_lint.py; a mention, a negated delivery, another sender pass; the lint missing is exit 4.
#
# Rule 7 (card 42b5e28a): a material brief from a briefer to a producer naming a pen, glue, handwriting, writing in
# the book, journaling or an empty journal is refused, also as a contrast; a TILOS: line and Patrik's quote on a TG
# line pass; the word list missing is exit 4.
#
# Rule 8 (card fc1d5065, Viktor 40687): the text itself, as sent, every sender: a placeholder time or a measured time
# 1-15 minutes ahead of the clock (the time-claim-gate's send-path rules, loaded from scripts/hooks/) is refused;
# the hook file missing is exit 4 for every sender. The clock is pinned with TIME_CLAIM_GATE_NOW.
#
# Rule 9 (Klodel 48538, hibanapló 11-20): a klodel text that puts a TG number next to Patrik's name is refused when a
# synthetic sender log ($SANDBOX/tgstate/inbound-senders.jsonl) says another user wrote it ("csoport" = group rows,
# "privát" = private rows, none = any row, a foreign one only if at most 3 days old); a Patrik row, a negated name,
# another person's name in between, another sender pass; no row is a pass with a warning on stderr; no log is a
# warning, an unreadable log exit 4. Every run gets the synthetic log, so no case reads the live one.
#
# Run:  bash scripts/__tests__/agent-msg-send-gate.test.sh
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
HELPER="${HELPER_BIN:-$ROOT/scripts/agent-msg.sh}"
GATE="$ROOT/scripts/lib/msg_gate.py"
FAILS=0; N=0
ok() { N=$((N+1)); if [ "$2" = "0" ]; then echo "PASS  $1"; else echo "FAIL  $1${3:+  -- $3}"; FAILS=$((FAILS+1)); fi; }

[ -r "$HELPER" ] || { echo "FATAL: the helper is missing: $HELPER" >&2; exit 2; }
[ -r "$GATE" ] || { echo "FATAL: the gate is missing: $GATE" >&2; exit 2; }

SANDBOX="$(mktemp -d "${TMPDIR:-/tmp}/msggate.XXXXXX")"
trap 'rm -rf "$SANDBOX"' EXIT
# a gate copied into $SANDBOX/<dir>/ loads rule 8 from $SANDBOX/hooks/, as the repo's lib/ loads it from hooks/
mkdir -p "$SANDBOX/hooks"; cp "$ROOT/scripts/hooks/time-claim-gate.py" "$SANDBOX/hooks/"
BIN="$SANDBOX/bin"; mkdir -p "$BIN"
printf 'test-token\n' > "$SANDBOX/token"

# curl stub: nothing leaves the machine; every -d body is one line in $BODIES, call n answers id=n.
cat > "$BIN/curl" <<'STUB'
#!/usr/bin/env bash
while [ $# -gt 0 ]; do
  if [ "$1" = "-d" ]; then printf '%s\n' "$2" >> "$BODIES"; shift; fi
  shift
done
n=$(wc -l < "$BODIES" | tr -d ' ')
printf '{"id":%s,"status":"pending"}\n200' "$n"
STUB
chmod +x "$BIN/curl"
printf '#!/usr/bin/env bash\nexit 0\n' > "$BIN/sleep"; chmod +x "$BIN/sleep"

# Synthetic Telegram ledger for the request rule (rule 5): conversation_log rows (chat, message_id, direction,
# text, created_at). Chat 111 is the private chat, -222 the group; id 500 exists in both (as measured live).
python3 - "$SANDBOX/ledger.db" <<'PY2'
import sqlite3, sys
con = sqlite3.connect(sys.argv[1])
con.execute("CREATE TABLE conversation_log (id INTEGER PRIMARY KEY, agent_id TEXT, chat_id TEXT, direction TEXT, "
            "message_id TEXT, text TEXT, ts TEXT, created_at INTEGER)")
rows = [
    ('111', '17858', 'in', 'közben épüljön az új csapatunk', 1000),
    ('111', '18000', 'in', 'Csináljuk meg a receptkönyv borítóját holnapra.', 2000),
    ('111', '18009', 'in', 'igen', 2900),
    ('111', '18010', 'in', 'mi lenne ha csinálnánk egy AI influenszert?', 3000),
    ('111', '18011', 'in', 'igen, mehet', 3100),
    ('-222', '18012', 'in', 'igen', 3200),
    ('111', '18013', 'in', 'nem jó, így ne', 3300),
    ('111', '18014', 'in', 'ok?', 3400),
    ('111', '500', 'in', 'a borító legyen kék', 4000),
    ('-222', '500', 'in', 'lehetne zöld is a háttér', 4100),
    ('111', '18020', 'out', 'készítsd el a teljes tervet most', 5000),
    ('111', '18030', 'in', 'Lehetne egy új oldal. Csináld meg a gombot!', 6000),
    ('111', '18040', 'in', 'Csináld meg a borítót. Lehetne kék is.', 7000),
    ('111', '18050', 'in', 'Megcsinálod a borítót holnapra?', 8000),
    ('111', '18060', 'in', 'Esetleg csináld meg a borítót.', 9000),
    ('111', '18061', 'in', 'Szerintem a gomb legyen piros.', 9100),
    ('111', '18062', 'in', 'Mi van, ha kékre festjük a hátteret.', 9200),
    ('111', '18063', 'in', 'Mi van ha zöld lesz a háttér.', 9300),
    # card 8dd5c726: Patrik's verbatim TG 18808 and 18802 (store/claudeclaw.db), and the shapes that stay ideas
    ('111', '18808', 'in', 'kültéri konyha, mekkora piac?', 9400),
    ('111', '18802', 'in', 'építészetben vhogy lehetne hasznositani vaagy hogy tudnék beszállni?', 9410),
    ('111', '18070', 'in', 'Mekkora piac lenne erre?', 9420),
    ('111', '18071', 'in', 'Hány oldala legyen a receptkönyv?', 9430),
    ('111', '18072', 'in', 'Miért nem popup?', 9440),
    ('111', '18073', 'in', 'Milyen közönséget érintő problémára nyújtana megoldást?', 9450),
    ('111', '18074', 'in', 'Hány seat-et vegyek?', 9460),
    ('111', '18075', 'in', 'Hol tartunk most a folyamatban?', 9470),
    ('111', '18076', 'in', 'Mennyi kredit ment el a keretből?', 9480),
    # card 8dd5c726 round 2 (Viktor 50740): choice and conditional shapes that stay ideas, and two known-limit pins
    ('111', '18080', 'in', 'Milyen színűre csináljuk a borítót?', 9500),
    ('111', '18081', 'in', 'Mennyiért adjuk a könyvet?', 9510),
    ('111', '18082', 'in', 'Melyik képet tegyük be?', 9520),
    ('111', '18083', 'in', 'Mikor induljon a kampány?', 9530),
    ('111', '18084', 'in', 'Milyen áron árazzuk?', 9540),
    ('111', '18085', 'in', 'Melyik csomagot vegyük meg?', 9550),
    ('111', '18086', 'in', 'Mennyit kérjünk érte?', 9560),
    ('111', '18087', 'in', 'Mikor küldjük ki a levelet?', 9570),
    ('111', '18088', 'in', 'Hogyan nevezzük el, melyik név?', 9580),
    ('111', '18089', 'in', 'Hol kezdjem el a munkát?', 9590),
    ('111', '18090', 'in', 'Melyik verzió menjen ki?', 9600),
    ('111', '18091', 'in', 'Melyik közös élményt tennétek bele?', 9610),
    ('111', '18092', 'in', 'Mennyiért csinálnál egy logót?', 9620),
    ('111', '18093', 'in', 'Mennyit érne ez nekünk?', 9630),
    ('111', '18094', 'in', 'Mennyit fizessünk érte?', 9640),
    ('111', '18095', 'in', 'Mikor tanítsuk be az ügynököt?', 9650),
    ('111', '18096', 'in', 'Melyik zenét játsszuk le?', 9660),
    ('111', '18097', 'in', 'Mikor hozzuk ki az új terméket?', 9670),
    ('111', '18098', 'in', 'Mikor induljanak a hirdetések?', 9680),
    ('111', '18099', 'in', 'Milyen színűt csináljatok nekem?', 9690),
    ('111', '18100', 'in', 'Mennyit írjak a levélbe?', 9700),
    ('111', '18101', 'in', 'Hova vigyük a csomagot?', 9710),
    ('111', '18102', 'in', 'Milyen uzletbe kezdjonk most?', 9720),
    ('111', '18103', 'in', 'Mennyiért csinálnám meg ezt?', 9730),
    ('111', '18104', 'in', 'Melyik csomagot vennétek meg?', 9740),
    ('111', '18105', 'in', 'Mennyit adnának érte a vevők?', 9750),
    ('111', '18106', 'in', 'Mikor csinálnád meg a borítót?', 9760),
    ('111', '18107', 'in', 'Hol tudnánk eladni a könyvet?', 9770),
    ('111', '18108', 'in', 'Mennyit kérnék érte összesen?', 9780),
    ('111', '18109', 'in', 'Mikor döntsük el végleg?', 9790),
    ('111', '18110', 'in', 'Hány oldalasak legyenek a könyvek?', 9800),
    ('111', '18113', 'in', 'Mennyit kérjek érte?', 9900),
    ('111', '18114', 'in', 'Mikor küldjétek el a levelet?', 9910),
    ('111', '18111', 'in', 'Milyen színű a borító most?', 9810),
    ('111', '18112', 'in', 'Hova vigye a futár a csomagot?', 9820),
    ('111', '18115', 'in', 'Mennyit kérj érte?', 9920),
    ('111', '18116', 'in', 'Mennyit kérjél érte?', 9930),
    ('111', '18117', 'in', 'Melyik képet küldd ki?', 9940),
    ('111', '18118', 'in', 'Melyik képet küldjed ki?', 9950),
    ('111', '18119', 'in', 'Hova tedd a logót?', 9960),
    ('111', '18120', 'in', 'Mikor fizesd ki a nyomdát?', 9970),
    ('111', '18121', 'in', 'Mikor eddzük be a modellt?', 9980),
    ('111', '18122', 'in', 'Milyen bort igyunk a bemutatón?', 9990),
    ('111', '18123', 'in', 'Hol együnk az egyeztetés után?', 10000),
    ('111', '18124', 'in', 'Mikor hozd ki az új terméket?', 10010),
    ('111', '18125', 'in', 'Melyik képet hagyd ki?', 10020),
    ('111', '18126', 'in', 'Mikor tanítsd be az ügynököt?', 10030),
    ('111', '18127', 'in', 'Mennyit adj érte?', 10040),
    ('111', '18128', 'in', 'Hány darabot fizessél ki?', 10050),
    ('111', '18129', 'in', 'Mikor csináld meg a borítót?', 10060),
    ('111', '18130', 'in', 'Mennyiért adhatom el?', 10070),
    ('111', '18131', 'in', 'Melyik verziót lehet kiküldeni?', 10080),
    ('111', '18132', 'in', 'Melyik a jobb borító?', 10090),
    ('111', '18133', 'in', 'Melyik borítóval indulunk?', 10100),
    ('111', '18134', 'in', 'Mennyit adjál érte?', 10110),
    ('111', '18135', 'in', 'Hova rakjad a logót?', 10120),
    ('111', '18136', 'in', 'Hány darabot csinálj belőle?', 10130),
    ('111', '18137', 'in', 'Mikor fizess be?', 10140),
    ('111', '18138', 'in', 'Melyik nyomdát válassz?', 10150),
    ('111', '18139', 'in', 'Hány órát taníts be?', 10160),
    ('111', '18140', 'in', 'Hány képet fűzz be?', 10170),
    ('111', '18141', 'in', 'Mekkora lufit fújj fel?', 10180),
    ('111', '18142', 'in', 'Melyik a jó, a kék vagy a piros?', 10190),
    ('111', '18143', 'in', 'Mikor a kampány, holnap vagy jövő héten?', 10200),
    ('111', '18144', 'in', 'Milyen ár a csomagra, 9990 vagy 12990?', 10210),
    ('111', '18145', 'in', 'Hova tégy még egy képet?', 10220),
    ('111', '18146', 'in', 'Melyik a jó: a kék vagy a piros?', 10230),
    ('111', '18147', 'in', 'Hol tart a nyomda, Bence? Vagy mikor jön a csomag?', 10240),
    ('111', '18148', 'in', 'Mikor hívjalak fel újra?', 10250),
    ('111', '18149', 'in', 'Mikor keresselek meg téged?', 10260),
    ('111', '18150', 'in', 'Mikor hívnálak fel?', 10270),
    ('111', '18151', 'in', 'Mikor, holnap avagy pénteken?', 10280),
    ('111', '18152', 'in', 'Melyik borító: kék/piros?', 10290),
    ('111', '18153', 'in', 'Hányszor eddz egy héten?', 10300),
    ('111', '18154', 'in', 'Mikor gyertek át hozzánk?', 10310),
    ('111', '18155', 'in', 'Melyik a kiküldendő verzió?', 10320),
    ('111', '18156', 'in', 'Hova lőj a képen?', 10330),
    ('111', '18157', 'in', 'Mikor kiküldeni a levelet?', 10340),
    ('111', '18158', 'in', 'Mikor kérnélek meg rá?', 10350),
    ('111', '18159', 'in', 'Hova üss a képen?', 10360),
    ('111', '18160', 'in', 'Melyik a jó: kék v a piros?', 10370),
    ('111', '18161', 'in', 'Hány részre osszuk el a keretet?', 10380),
    ('111', '18162', 'in', 'Melyik a kiküldhető verzió?', 10390),
    ('111', '18163', 'in', 'Melyik szín: kék, piros, zöld?', 10400),
    ('111', '18164', 'in', 'Melyik branch, main or develop?', 10410),
    # rule 5b (Klodel 69191): a synthetic standing cleanup word of Patrik's
    ('111', '19000', 'in', 'nem kell lista, töröljétek ami feleslegesen foglal helyet', 11000),
]
con.executemany("INSERT INTO conversation_log (agent_id, chat_id, message_id, direction, text, created_at) "
                "VALUES ('klodel', ?, ?, ?, ?, ?)", rows)
con.commit()
PY2

# Synthetic sender log for rule 9: user 111 = Patrik (his private chat is 111), 8366648365 = Balázs, chat -222 the
# group. 6582: Balázs in the group, now. 6585: Balázs, now. 6400: Balázs, 5 days ago. 6537: Patrik in the group.
# 18717: Patrik in private. 6000: Patrik in private AND Balázs in the group (one id, two chats). 6591: Balázs in his
# private chat. 6592: Balázs, logged a day in the future. 6593: Balázs in the group, only in the rotated .1.
mkdir -p "$SANDBOX/tgstate"
python3 - "$SANDBOX/tgstate/inbound-senders.jsonl" <<'PY9'
import json, sys, time
now = int(time.time() * 1000); day = 86400000
rows = [('-222', 6582, '8366648365', now), ('-222', 6585, '8366648365', now), ('-222', 6400, '8366648365', now - 5 * day),
        ('-222', 6537, '111', now), ('111', 18717, '111', now), ('111', 6000, '111', now - 40 * day),
        ('-222', 6000, '8366648365', now), ('8366648365', 6591, '8366648365', now),
        ('-222', 6592, '8366648365', now + day)]
with open(sys.argv[1], 'w') as f:
    for c, m, u, at in rows:
        f.write(json.dumps({'at': at, 'chat_id': c, 'message_id': str(m), 'user_id': u}) + '\n')
    f.write('not json\n')
with open(sys.argv[1] + '.1', 'w') as f:
    f.write(json.dumps({'at': now, 'chat_id': '-222', 'message_id': '6593', 'user_id': '8366648365'}) + '\n')
PY9

# run <from> <to> ; the text comes from $SANDBOX/text (STDIN mode, so 20 000 characters fit)
run() {
  : > "$SANDBOX/bodies"
  OUT="$(env PATH="$BIN:$PATH" BODIES="$SANDBOX/bodies" MARVEEN_TOKEN_FILE="$SANDBOX/token" \
             MARVEEN_MAJSZTRO_STATE=/nonexistent MARVEEN_HOMOGLYPH_BIN=/nonexistent \
             MARVEEN_MSG_GATE_LEDGER="$SANDBOX/ledger.db" MARVEEN_MSG_GATE_TG_STATE="$SANDBOX/tgstate" \
             MARVEEN_OWNER_PRIVATE_CHAT=111 ${GATE_ENV:-} \
             /bin/bash "$HELPER" "$1" "$2" - < "$SANDBOX/text" 2>"$SANDBOX/err")"
  RC=$?
  POSTS=$(wc -l < "$SANDBOX/bodies" | tr -d ' ')
}
text() { printf '%s' "$1" > "$SANDBOX/text"; }
chars() { python3 -c 'import sys; sys.stdout.write("é" * int(sys.argv[1]))' "$1" > "$SANDBOX/text"; }
refused() { [ "$RC" = "3" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1; }
sent() { [ "$RC" = "0" ] && [ "$POSTS" = "1" ] && echo 0 || echo 1; }

# Fake secrets are assembled at run time so this file itself never carries a secret shape (the commit gate
# scans it). Each is a shape from SECRET_PATTERNS, not a real key.
STRIPE="sk_""live_$(printf 'Ab1%.0s' $(seq 1 8))"
GH="gh""p_$(printf 'aB3%.0s' $(seq 1 12))"
PEM="-----BEGIN RSA ""PRIVATE KEY-----"

# --- secrets: refused for everyone ---
text "a kulcs: $STRIPE kész"
run kernel dave
ok "Stripe key shape to dave: exit 3, no POST" "$(refused)" "rc=$RC posts=$POSTS"
ok "the refusal names the pattern" "$(grep -q 'Stripe secret/restricted key' "$SANDBOX/err" && echo 0 || echo 1)"
ok "the refusal never echoes the value" "$(grep -qF "$STRIPE" "$SANDBOX/err" && echo 1 || echo 0)"
ok "nothing on stdout but no OK line" "$(printf '%s' "$OUT" | grep -q '^OK' && echo 1 || echo 0)"

text "token: $GH"
run viktor klodel
ok "GitHub token shape viktor->klodel: refused" "$(refused)" "rc=$RC posts=$POSTS"

text "$PEM
MIIE..."
run pulzus kernel
ok "private key block: refused" "$(refused)" "rc=$RC posts=$POSTS"

text "STRIPE_SECRET_KEY a Vaultban, helykitöltő: sk_live_<helykitöltő>"
run kernel dave
ok "secret named by its place, placeholder in <>: sent" "$(sent)" "rc=$RC posts=$POSTS"

# --- Majsztro: length ---
chars 12001
run radar majsztro
ok "12 001 characters to majsztro: refused" "$(refused)" "rc=$RC posts=$POSTS"
ok "the refusal points to a file under kontext/" "$(grep -q 'agents/majsztro/kontext/' "$SANDBOX/err" && echo 0 || echo 1)"

chars 12000
run radar majsztro
ok "exactly 12 000 characters (multibyte é) to majsztro: sent" "$(sent)" "rc=$RC posts=$POSTS"

chars 12001
run majsztro klodel
ok "12 001 characters FROM majsztro: refused" "$(refused)" "rc=$RC posts=$POSTS"

chars 20000
run radar Majsztro
ok "recipient in other case (Majsztro): refused" "$(refused)" "rc=$RC posts=$POSTS"

chars 20000
run klodel dave
ok "20 000 characters klodel->dave: sent (not Majsztro's traffic)" "$(sent)" "rc=$RC posts=$POSTS"

# --- Majsztro: e-mail ---
text "Sajtócím: press@example-radio.hu, írj nekik."
run magnes majsztro
ok "third-party address to majsztro: refused" "$(refused)" "rc=$RC posts=$POSTS"
ok "the refusal never echoes the address" "$(grep -q 'example-radio' "$SANDBOX/err" && echo 1 || echo 0)"

text "Kérdés esetén: adatvedelem@marabel.hu vagy info@mail.myshp.hu."
run mira majsztro
ok "our own domains (and a subdomain) to majsztro: sent" "$(sent)" "rc=$RC posts=$POSTS"

text "Lookalike: info@marabel.hu.evil.net"
run mira majsztro
ok "lookalike domain marabel.hu.evil.net: refused" "$(refused)" "rc=$RC posts=$POSTS"

text "A vevő címe: vevo@gmail.com"
run klodel pulzus
ok "foreign address klodel->pulzus: sent (only Majsztro's traffic is e-mail-gated)" "$(sent)" "rc=$RC posts=$POSTS"

# --- the gate itself fails: exit 4, nothing sent ---
text "ártalmatlan"
GATE_ENV="MARVEEN_MSG_GATE_SECRET_SRC=$SANDBOX/missing.ts" run kernel dave
ok "pattern source unreadable: exit 4, no POST" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"
ok "the crash says it is not a verdict" "$(grep -q 'not a verdict' "$SANDBOX/err" && echo 0 || echo 1)"

printf 'export const SECRET_PATTERNS = [\n];\n' > "$SANDBOX/empty.ts"
GATE_ENV="MARVEEN_MSG_GATE_SECRET_SRC=$SANDBOX/empty.ts" run kernel dave
ok "empty pattern list: exit 4, never a silent clean" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"

# --- the live list really is read (a pattern only there catches) ---
python3 - "$ROOT/src/security/secret-gate.ts" "$SANDBOX/extra.ts" <<'PY'
import sys
s = open(sys.argv[1]).read()
s = s.replace("export const SECRET_PATTERNS: { name: string; pattern: RegExp }[] = [\n",
              "export const SECRET_PATTERNS: { name: string; pattern: RegExp }[] = [\n  { name: 'test-only shape', pattern: /\\bzzqx_[0-9]{6}\\b/ },\n", 1)
open(sys.argv[2], 'w').write(s)
PY
text "érték: zzqx_123456"
GATE_ENV="MARVEEN_MSG_GATE_SECRET_SRC=$SANDBOX/extra.ts" run kernel dave
ok "a pattern added to secret-gate.ts is enforced without touching the gate" "$(refused)" "rc=$RC posts=$POSTS"

# --- every entry of the live list is read (a reformatted secret-gate.ts must break CI, not the fleet) ---
# The gate parses one-line `{ name: '...', pattern: /.../ }` entries. An entry written differently would be
# skipped silently, and a list reformatted wholesale would drop below MIN_PATTERNS and stop every message.
PARITY="$(python3 -I - "$GATE" "$ROOT/src/security/secret-gate.ts" <<'PY'
import importlib.util, sys
spec = importlib.util.spec_from_file_location('msg_gate', sys.argv[1]); g = importlib.util.module_from_spec(spec); spec.loader.exec_module(g)
src = open(sys.argv[2]).read(); s = src.index('export const SECRET_PATTERNS'); block = src[s:src.index('\n];', s)]
print(len(g.load_secret_patterns(sys.argv[2])), block.count("name: '"))
PY
)"
ok "every SECRET_PATTERNS entry is parsed (parsed, entries: $PARITY)" "$(set -- $PARITY; [ -n "${1:-}" ] && [ "$1" = "${2:-x}" ] && echo 0 || echo 1)"

# --- Viktor 37183 F2: an entry the parser cannot read stops the gate at run time, not only in CI ---
python3 - "$ROOT/src/security/secret-gate.ts" "$SANDBOX/unparsed.ts" <<'PY'
import sys
s = open(sys.argv[1]).read()
s = s.replace("export const SECRET_PATTERNS: { name: string; pattern: RegExp }[] = [\n",
              "export const SECRET_PATTERNS: { name: string; pattern: RegExp }[] = [\n  { name: 'slash in class', pattern: /\\bzz[/]q_[0-9]{6}/ },\n", 1)
open(sys.argv[2], 'w').write(s)
PY
text "ártalmatlan"
GATE_ENV="MARVEEN_MSG_GATE_SECRET_SRC=$SANDBOX/unparsed.ts" run kernel dave
ok "an unparsed entry (unescaped / in a class, legal in JS): exit 4, no POST (F2)" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"
ok "F2: stderr says how many entries were read" "$(grep -q 'SECRET_PATTERNS entries' "$SANDBOX/err" && echo 0 || echo 1)"

# --- Viktor 37183 F1: JS \b is ASCII; a non-ASCII letter next to the key must not hide it ---
text "é$STRIPE"
run kernel dave
ok "é right before a Stripe key: refused (F1, leading \\b)" "$(refused)" "rc=$RC posts=$POSTS"
AWS="AKIA""$(printf 'QWERTYUIOPASDFGH')"
text "kulcs: ${AWS}é"
run kernel dave
ok "é right after an AWS key id: refused (F1, trailing \\b)" "$(refused)" "rc=$RC posts=$POSTS"
text "kulcs: ${AWS}X"
run kernel dave
ok "an ASCII letter after the AWS key id: no boundary, sent (as in JS)" "$(sent)" "rc=$RC posts=$POSTS"

# --- missing gate file at the DEFAULT path: send, loudly (an install without the file) ---
mkdir -p "$SANDBOX/inst/scripts"; cp "$HELPER" "$SANDBOX/inst/scripts/agent-msg.sh"
text "ártalmatlan"
HELPER_SAVED="$HELPER"; HELPER="$SANDBOX/inst/scripts/agent-msg.sh"
run kernel dave
HELPER="$HELPER_SAVED"
ok "missing gate at the default path: sent" "$(sent)" "rc=$RC posts=$POSTS"
ok "missing gate at the default path: WARN on stderr" "$(grep -q 'send gate not found' "$SANDBOX/err" && echo 0 || echo 1)"

# --- Viktor 37183 (a): an explicitly named gate that cannot be read: refused ---
GATE_ENV="MARVEEN_MSG_GATE_BIN=/nonexistent" run kernel dave
ok "MARVEEN_MSG_GATE_BIN set but unreadable: exit 4, no POST" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"

# --- Klodel 37876 (UGYANAZ A HIBA KÉTSZER NEM): a stop order from klodel needs Patrik's explicit stop word ---
# negative: the 37874 text (Patrik's opinion "senkik vannak" read as a stop)
text "37872 TÁRGYTALAN, állj le: Patrik TG 5294 a Creatorz-alkotókról: 'senkik vannak'. Nem kell lista. Köszi."
run klodel radar
ok "stop: 37874 (opinion read as a stop) klodel->radar: refused" "$(refused)" "rc=$RC posts=$POSTS"
ok "stop: the refusal names the LEÁLLÍTÁS-OK line" "$(grep -q 'LEÁLLÍTÁS-OK: TG' "$SANDBOX/err" && echo 0 || echo 1)"
# positive: the Klodel-given example
text 'Radar, állj le a K+F-szállal, az anyagok maradnak.
LEÁLLÍTÁS-OK: TG 5282 "na én ezt most hagyom"'
run klodel radar
ok "stop: with LEÁLLÍTÁS-OK TG 5282 \"na én ezt most hagyom\": sent" "$(sent)" "rc=$RC posts=$POSTS"
# Patrik types without accents, and "ne allitsd le" (TG 5297) is the opposite of a stop
text 'TÁRGYTALAN, állj le.
LEÁLLÍTÁS-OK: TG 5297 "ne allitsd le"'
run klodel radar
ok "stop: a negated quote \"ne allitsd le\" does not unlock: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'Állj le.
LEÁLLÍTÁS-OK: TG 5300 "nem kell leállítani"'
run klodel radar
ok "stop: \"nem kell leállítani\" does not unlock: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'Állj le.
LEÁLLÍTÁS-OK: TG 5294 "senkik vannak"'
run klodel radar
ok "stop: a quote without a stop word (an opinion) does not unlock: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'Tárgytalan, LEÁLLÍTÁS-OK: TG 5282 "hagyom"'
run klodel radar
ok "stop: LEÁLLÍTÁS-OK not on its own line: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'Tárgytalan, a 4949d8de lezárva.
LEÁLLÍTÁS-OK: TG 5301 "ezt allitsuk le"'
run klodel szigma
ok "stop: accent-free quote \"ezt allitsuk le\": sent" "$(sent)" "rc=$RC posts=$POSTS"
text "targytalan, allj le"
run klodel radar
ok "stop: an accent-free trigger is caught too: refused" "$(refused)" "rc=$RC posts=$POSTS"
# Klodel 39243: Patrik TG 4943 "nem azt mondtam zárd le" denies a stop; quoted in a brief it is not a stop order
text 'Brief (ea036ae1). Kérés szó szerint, Patrik TG 4943: "nem azt mondtam zárd le, csak nem látom hogy lehetne őket jól csinálni"'
run klodel radar
ok "stop: TG 4943 \"nem azt mondtam zárd le\" quoted in a brief: sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Patrik: nem azt kértem, hogy zárd le, hanem hogy nézd meg.'
run klodel radar
ok "stop: \"nem azt kértem, hogy zárd le\": sent" "$(sent)" "rc=$RC posts=$POSTS"
# negative: the denial is narrow; a stop after it in the same sentence still counts
text 'Nem azt mondtam, hogy folytasd, hanem zárd le.'
run klodel radar
ok "stop: \"nem azt mondtam, hogy folytasd, hanem zárd le\": refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'Nem azt mondtam zárd le. Állj le a K+F-szállal.'
run klodel radar
ok "stop: a denied stop next to a real \"állj le\": refused" "$(refused)" "rc=$RC posts=$POSTS"
# negative: the denial does not unlock a stop either
text 'Állj le.
LEÁLLÍTÁS-OK: TG 4943 "nem azt mondtam zárd le"'
run klodel radar
ok "stop: LEÁLLÍTÁS-OK quoting \"nem azt mondtam zárd le\" does not unlock: refused" "$(refused)" "rc=$RC posts=$POSTS"
text "VISSZAVONVA a 37874 leállítás: Patrik TG 5297 'ne allitsd le'. A 37872 MEGY tovább."
run klodel radar
ok "stop: Klodel's revocation of a stop (37875 shape): sent" "$(sent)" "rc=$RC posts=$POSTS"
text "TÁRGYTALAN, állj le."
run viktor radar
ok "stop: only klodel is gated, viktor->radar: sent" "$(sent)" "rc=$RC posts=$POSTS"
text "Kész a riport, a 446b8283 marad nyitva."
run klodel kernel
ok "stop: a klodel message without a stop word: sent" "$(sent)" "rc=$RC posts=$POSTS"

# --- Viktor 37886: L1 (stop verbs, \s+), L2 (revocation needs the msg_id and exempts only itself), L4 (zero-width) ---
text "Állítsd le Radart most."
run klodel radar
ok "stop L1: \"Állítsd le\" (imperative verb): refused" "$(refused)" "rc=$RC posts=$POSTS"
text "Hagyd abba a kutatást."
run klodel radar
ok "stop L1: \"Hagyd abba\": refused" "$(refused)" "rc=$RC posts=$POSTS"
text "állj  le"
run klodel radar
ok "stop L1: double space \"állj  le\": refused" "$(refused)" "rc=$RC posts=$POSTS"
text "Patrik TG 5297: ne állítsd le, megy tovább."
run klodel radar
ok "stop L1: a negated verb \"ne állítsd le\" is not a stop: sent" "$(sent)" "rc=$RC posts=$POSTS"
text "VISSZAVONVA: a 37875 leállítás. Közben: állj le Radar."
run klodel radar
ok "stop L2: a revocation does not exempt a new stop after it: refused" "$(refused)" "rc=$RC posts=$POSTS"
text "VISSZAVONVA, állj le"
run klodel radar
ok "stop L2: VISSZAVONVA without a msg_id exempts nothing: refused" "$(refused)" "rc=$RC posts=$POSTS"
printf 'á\342\200\213llj le' > "$SANDBOX/text"
run klodel radar
ok "stop L4: a zero-width space inside \"állj le\": refused" "$(refused)" "rc=$RC posts=$POSTS"

# --- Viktor 37910: L5 (linear on many negated verbs), L6 (full-width letters), "nem kell leállítani" in the text ---
python3 -c 'import sys; sys.stdout.write("ne állj le " * 20000)' > "$SANDBOX/text"
T0=$(python3 -c 'import time; print(time.time())')
run klodel radar
T1=$(python3 -c 'import time; print(time.time())')
ok "stop L5: 220 KB of negated verbs finishes within 2 s and is sent" \
   "$([ "$(python3 -c "print(int($T1 - $T0 < 2))")" = 1 ] && [ "$RC" = 0 ] && echo 0 || echo 1)" "rc=$RC secs=$(python3 -c "print(round($T1 - $T0, 2))")"
printf '\357\275\201\357\275\214\357\275\214\357\275\212 \357\275\214\357\275\205' > "$SANDBOX/text"
run klodel radar
ok "stop L6: full-width \"allj le\": refused" "$(refused)" "rc=$RC posts=$POSTS"
text "Nem kell leállítani Radart, megy tovább."
run klodel radar
ok "stop: \"Nem kell leállítani\" in the text is not a stop: sent" "$(sent)" "rc=$RC posts=$POSTS"

# --- Klodel 38950 (hibanapló 2026-11-12 08:24): SPEC LOCK, no code release on a locked card without SPEC-OK ---
printf '{"d9bc643b": {"reason": "code only after Patrik spec OK", "keywords": ["saját rendszer"]}}' > "$SANDBOX/spec.json"
SPEC="MARVEEN_MSG_GATE_SPEC_LOCK=$SANDBOX/spec.json"
# negative: the 38939 release (shortened, wording kept)
REL='KERES-SZO-SZERINT: „közben épüljön az új csapatunk” (TG 17858)
Klodel -> Kernel (d9bc643b saját rendszer): Patrik TG 17858 szó szerint: „közben épüljön az új csapatunk”. Kész, ha: terv-muszaki-1111.md 6. pont 1. lépése fut a mi gépünkön: repó-váz, runner, claude-adapter. Gazda: te (mag).'
text "$REL"
GATE_ENV="$SPEC" run klodel kernel
ok "spec lock: the 38939 release without SPEC-OK: refused" "$(refused)" "rc=$RC posts=$POSTS"
ok "spec lock: the refusal names the card and the SPEC-OK line" "$(grep -q 'd9bc643b' "$SANDBOX/err" && grep -q 'SPEC-OK: TG' "$SANDBOX/err" && echo 0 || echo 1)"
ok "spec lock: the refusal never echoes the text" "$(grep -qF 'közben épüljön' "$SANDBOX/err" && echo 1 || echo 0)"
text "$REL
SPEC-OK: TG 17870"
GATE_ENV="$SPEC" run klodel kernel
ok "spec lock: with a SPEC-OK: TG line: sent" "$(sent)" "rc=$RC posts=$POSTS"
text "$REL SPEC-OK: TG 17870 a végén, nem külön sorban"
GATE_ENV="$SPEC" run klodel kernel
ok "spec lock: SPEC-OK not on its own line: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'Klodel -> Kernel (0742aba6): kész ág, push + PR-kérés hozzám, a kód mehet.'
GATE_ENV="$SPEC" run klodel kernel
ok "spec lock: a card that is not locked: sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Klodel -> Kernel: VISSZAVONVA a 38939 (saját rendszer első szelet KÓDJA). Patrik TG 17862: „be kéne fejezni a specifikaciot”. Kód, repó-váz, próba most NINCS. Ha már elkezdted: állj meg, ne pusholj, írd meg, mi készült. A time-claim-gate PR (38942) és a SEO (38918) marad.'
GATE_ENV="$SPEC" run klodel kernel
ok "spec lock: the 38944 revocation (kód most nincs): sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'A saját rendszer első szelete indulhat, worktree-ben.'
GATE_ENV="$SPEC" run klodel kernel
ok "spec lock: the keyword without the card id: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'd9bc643b: nem kell PR, de indulhat a kód.'
GATE_ENV="$SPEC" run klodel kernel
ok "spec lock: a plain negation is not a revocation: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'VISSZAVONVA 38939: helyette indulj a d9bc643b kódjával.'
GATE_ENV="$SPEC" run klodel kernel
ok "spec lock: VISSZAVONVA without a no-code statement: refused" "$(refused)" "rc=$RC posts=$POSTS"
text "$REL"
GATE_ENV="$SPEC" run dave kernel
ok "spec lock: only klodel's releases are gated (dave): sent" "$(sent)" "rc=$RC posts=$POSTS"
GATE_ENV="MARVEEN_MSG_GATE_SPEC_LOCK=$SANDBOX/nonexistent.json" run klodel kernel
ok "spec lock: no lock file means no lock: sent" "$(sent)" "rc=$RC posts=$POSTS"
printf '{"d9bc643b": ' > "$SANDBOX/spec-bad.json"
text "$REL"
GATE_ENV="MARVEEN_MSG_GATE_SPEC_LOCK=$SANDBOX/spec-bad.json" run klodel kernel
ok "spec lock: a malformed lock file: exit 4, no POST" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"
printf '{"d9bc643b": "code only after Patrik spec OK (TG 17604, 17862)"}' > "$SANDBOX/spec-str.json"
text 'Klodel -> Kernel (d9bc643b): indulhat a repó-váz.'
GATE_ENV="MARVEEN_MSG_GATE_SPEC_LOCK=$SANDBOX/spec-str.json" run klodel kernel
ok "spec lock: the plain {id: reason} form locks the id: refused" "$(refused)" "rc=$RC posts=$POSTS"

# --- retro R5 (card 858f80bc): a work order on a Patrik TG carries the request verbatim, an idea needs IGEN ---
WO='Kernel, Patrik TG 18000 kérése. Kész, ha: a borító kész, mobil és asztali képpel.'
text "$WO"
run klodel dave
ok "keres: a work order on a Patrik TG without KERES-SZO-SZERINT: refused" "$(refused)" "rc=$RC posts=$POSTS"
ok "keres: the refusal names the KERES-SZO-SZERINT line" "$(grep -q 'KERES-SZO-SZERINT' "$SANDBOX/err" && echo 0 || echo 1)"
text "$WO
KERES-SZO-SZERINT: \"Csináljuk meg a receptkönyv borítóját\" (TG 18000)"
run klodel dave
ok "keres: a verbatim quote found in TG 18000: sent" "$(sent)" "rc=$RC posts=$POSTS"
text "$WO
KERES-SZO-SZERINT: \"csinaljuk  meg a receptkonyv boritojat\" (TG 18000)"
run klodel dave
ok "keres: accent- and whitespace-free quote: sent" "$(sent)" "rc=$RC posts=$POSTS"
text "$WO
KÉRÉS-SZÓ-SZERINT: „Csináljuk meg a receptkönyv borítóját” (TG 18000)"
run klodel dave
ok "keres: accented label and Hungarian quotes: sent" "$(sent)" "rc=$RC posts=$POSTS"
text "$WO
KERES-SZO-SZERINT: \"csináljuk meg a teljes webshopot\" (TG 18000)"
run klodel dave
ok "keres: a quote Patrik did not write: refused" "$(refused)" "rc=$RC posts=$POSTS"
ok "keres: the refusal never echoes the quote" "$(grep -qF 'teljes webshopot' "$SANDBOX/err" && echo 1 || echo 0)"
text "$WO
KERES-SZO-SZERINT: \"Csináljuk meg\" (TG 18000)"
run klodel dave
ok "keres: a two-word quote: refused" "$(refused)" "rc=$RC posts=$POSTS"
text "$WO
KERES-SZO-SZERINT: \"Csináljuk meg a receptkönyv borítóját\" (TG 18999)"
run klodel dave
ok "keres: a TG that is not in the ledger: refused" "$(refused)" "rc=$RC posts=$POSTS"
text "$WO
KERES-SZO-SZERINT: \"készítsd el a teljes tervet\" (TG 18020)"
run klodel dave
ok "keres: our own outbound message is not Patrik's words: refused" "$(refused)" "rc=$RC posts=$POSTS"
text "$WO KERES-SZO-SZERINT: \"Csináljuk meg a receptkönyv borítóját\" (TG 18000)"
run klodel dave
ok "keres: KERES-SZO-SZERINT not on its own line: refused" "$(refused)" "rc=$RC posts=$POSTS"
# an idea (TG 17827/17829 shape): a question or conditional source needs Patrik's later yes in the same chat
IDEA='FELADAT (Patrik TG 18010), gazda: radar
KERES-SZO-SZERINT: "csinálnánk egy AI influenszert" (TG 18010)
Kész, ha: terv a kártyán.'
text "$IDEA"
run klodel radar
ok "keres: a conditional source without IGEN: refused" "$(refused)" "rc=$RC posts=$POSTS"
ok "keres: the refusal names the IGEN line" "$(grep -q 'IGEN: TG' "$SANDBOX/err" && echo 0 || echo 1)"
text "$IDEA
IGEN: TG 18011"
run klodel radar
ok "keres: with IGEN: TG 18011 (later, same chat, \"igen, mehet\"): sent" "$(sent)" "rc=$RC posts=$POSTS"
text "$IDEA
IGEN: TG 18012"
run klodel radar
ok "keres: a yes from another chat: refused" "$(refused)" "rc=$RC posts=$POSTS"
text "$IDEA
IGEN: TG 18009"
run klodel radar
ok "keres: a yes from before the idea: refused" "$(refused)" "rc=$RC posts=$POSTS"
text "$IDEA
IGEN: TG 18013"
run klodel radar
ok "keres: a negated \"nem jó\": refused" "$(refused)" "rc=$RC posts=$POSTS"
text "$IDEA
IGEN: TG 18014"
run klodel radar
ok "keres: \"ok?\" is a question, not a yes: refused" "$(refused)" "rc=$RC posts=$POSTS"
# the same message_id in both chats (measured live): each quote is checked where it is found
text "$WO
KERES-SZO-SZERINT: \"a borító legyen kék\" (TG 500)"
run klodel dave
ok "keres: TG 500, the private-chat sentence (imperative): sent" "$(sent)" "rc=$RC posts=$POSTS"
text "$WO
KERES-SZO-SZERINT: \"zöld is a háttér\" (TG 500)"
run klodel dave
ok "keres: TG 500, the group sentence (\"lehetne\") without IGEN: refused" "$(refused)" "rc=$RC posts=$POSTS"
# the source sentence is the quote's own: an idea next to an order does not taint it, and the reverse
text "$WO
KERES-SZO-SZERINT: \"Csináld meg a gombot\" (TG 18030)"
run klodel dave
ok "keres: an order after an idea sentence in the same message: sent" "$(sent)" "rc=$RC posts=$POSTS"
text "$WO
KERES-SZO-SZERINT: \"Lehetne egy új oldal\" (TG 18030)"
run klodel dave
ok "keres: the idea sentence of the same message: refused" "$(refused)" "rc=$RC posts=$POSTS"
text "$WO
KERES-SZO-SZERINT: \"Csináld meg a borítót.\" (TG 18040)"
run klodel dave
ok "keres: a quote ending in \".\" before an idea sentence: sent" "$(sent)" "rc=$RC posts=$POSTS"
text "$WO
KERES-SZO-SZERINT: \"Megcsinálod a borítót holnapra\" (TG 18050)"
run klodel dave
ok "keres: a plain question (\"?\" only, no idea word) without IGEN: refused" "$(refused)" "rc=$RC posts=$POSTS"
# Viktor 41430 INFO 4: esetleg / szerintem / mi van ha are idea marks too
# (each quote is also sent with its IGEN, so a refusal for any other reason would show)
for pair in '18060|Esetleg csináld meg a borítót' '18061|Szerintem a gomb legyen piros' \
            '18062|Mi van, ha kékre festjük a hátteret' '18062|kékre festjük a hátteret' \
            '18063|zöld lesz a háttér'; do
  tg="${pair%%|*}"; q="${pair#*|}"
  text "$WO
KERES-SZO-SZERINT: \"$q\" (TG $tg)"
  run klodel dave
  ok "keres: idea mark, \"$q\" (TG $tg) without IGEN: refused" "$(refused)" "rc=$RC posts=$POSTS"
  ok "keres: the refusal is the IGEN one" "$(grep -q 'IGEN: TG' "$SANDBOX/err" && echo 0 || echo 1)"
done
# card 8dd5c726 (Klodel): Patrik's information question is his request: TG 18808 "kültéri konyha, mekkora piac?" goes
# out without an IGEN; a conditional, a choice, a "miért nem" suggestion and a yes/no question stay ideas
for pair in '18808|kültéri konyha, mekkora piac' '18075|Hol tartunk most a folyamatban' \
            '18076|Mennyi kredit ment el a keretből'; do
  tg="${pair%%|*}"; q="${pair#*|}"
  text "$WO
KERES-SZO-SZERINT: \"$q\" (TG $tg)"
  run klodel dave
  ok "keres: info question, \"$q\" (TG $tg) without IGEN: sent" "$(sent)" "rc=$RC posts=$POSTS"
done
for pair in '18802|építészetben vhogy lehetne hasznositani' '18070|Mekkora piac lenne erre' \
            '18071|Hány oldala legyen a receptkönyv' '18072|Miért nem popup' \
            '18073|Milyen közönséget érintő problémára nyújtana megoldást' '18074|Hány seat-et vegyek'; do
  tg="${pair%%|*}"; q="${pair#*|}"
  text "$WO
KERES-SZO-SZERINT: \"$q\" (TG $tg)"
  run klodel dave
  ok "keres: still an idea, \"$q\" (TG $tg) without IGEN: refused" "$(refused)" "rc=$RC posts=$POSTS"
  ok "keres: the refusal is the IGEN one ($tg)" "$(grep -q 'IGEN: TG' "$SANDBOX/err" && echo 0 || echo 1)"
done
# card 8dd5c726 round 2 (Viktor 50740: 14 choice / conditional questions read as requests): a choice (imperative or
# subjunctive, with the assimilated mood sign) and a conditional stay ideas, one row per shape
for pair in '18080|Milyen színűre csináljuk a borítót' '18081|Mennyiért adjuk a könyvet' \
            '18082|Melyik képet tegyük be' '18083|Mikor induljon a kampány' '18084|Milyen áron árazzuk' \
            '18085|Melyik csomagot vegyük meg' '18086|Mennyit kérjünk érte' '18087|Mikor küldjük ki a levelet' \
            '18088|Hogyan nevezzük el, melyik név' '18089|Hol kezdjem el a munkát' \
            '18090|Melyik verzió menjen ki' '18091|Melyik közös élményt tennétek bele' \
            '18092|Mennyiért csinálnál egy logót' '18093|Mennyit érne ez nekünk' \
            '18094|Mennyit fizessünk érte' '18095|Mikor tanítsuk be az ügynököt' \
            '18096|Melyik zenét játsszuk le' '18097|Mikor hozzuk ki az új terméket' \
            '18098|Mikor induljanak a hirdetések' '18099|Milyen színűt csináljatok nekem' \
            '18100|Mennyit írjak a levélbe' '18101|Hova vigyük a csomagot' '18102|Milyen uzletbe kezdjonk most' \
            '18103|Mennyiért csinálnám meg ezt' '18104|Melyik csomagot vennétek meg' \
            '18105|Mennyit adnának érte a vevők' '18106|Mikor csinálnád meg a borítót' \
            '18107|Hol tudnánk eladni a könyvet' '18108|Mennyit kérnék érte összesen' \
            '18109|Mikor döntsük el végleg' '18110|Hány oldalasak legyenek a könyvek' \
           '18113|Mennyit kérjek érte' '18114|Mikor küldjétek el a levelet'; do
  tg="${pair%%|*}"; q="${pair#*|}"
  text "$WO
KERES-SZO-SZERINT: \"$q\" (TG $tg)"
  run klodel dave
  ok "keres r2: choice/conditional stays an idea, \"$q\" (TG $tg) without IGEN: refused" "$(refused)" "rc=$RC posts=$POSTS"
  ok "keres r2: the refusal is the IGEN one ($tg)" "$(grep -q 'IGEN: TG' "$SANDBOX/err" && echo 0 || echo 1)"
done
# known limits info-question-word-list and imperative-3sg-definite (msg_gate.py header): a plain question of fact meant
# as an idea, and the -ja/-je imperative, pass as requests; pinned so a change of either side is seen
for pair in '18111|Milyen színű a borító most' '18112|Hova vigye a futár a csomagot'; do
  tg="${pair%%|*}"; q="${pair#*|}"
  text "$WO
KERES-SZO-SZERINT: \"$q\" (TG $tg)"
  run klodel dave
  ok "keres r2: known limit, \"$q\" (TG $tg) without IGEN: sent" "$(sent)" "rc=$RC posts=$POSTS"
done
# card 8dd5c726 round 3 (Viktor 50775: 2nd person singular, -ddz, a one-letter stem read as requests): the long and
# the bare short 2nd person singular, -ddz and a one-letter stem before -gy stay ideas, one row per shape
for pair in '18115|Mennyit kérj érte' '18116|Mennyit kérjél érte' '18117|Melyik képet küldd ki' \
            '18118|Melyik képet küldjed ki' '18119|Hova tedd a logót' '18120|Mikor fizesd ki a nyomdát' \
            '18121|Mikor eddzük be a modellt' '18122|Milyen bort igyunk a bemutatón' \
            '18123|Hol együnk az egyeztetés után' '18124|Mikor hozd ki az új terméket' \
            '18125|Melyik képet hagyd ki' '18126|Mikor tanítsd be az ügynököt' '18127|Mennyit adj érte' \
            '18128|Hány darabot fizessél ki' '18134|Mennyit adjál érte' '18135|Hova rakjad a logót' \
            '18136|Hány darabot csinálj belőle'; do
  tg="${pair%%|*}"; q="${pair#*|}"
  text "$WO
KERES-SZO-SZERINT: \"$q\" (TG $tg)"
  run klodel dave
  ok "keres r3: choice stays an idea, \"$q\" (TG $tg) without IGEN: refused" "$(refused)" "rc=$RC posts=$POSTS"
  ok "keres r3: the refusal is the IGEN one ($tg)" "$(grep -q 'IGEN: TG' "$SANDBOX/err" && echo 0 || echo 1)"
done
# known limits imperative-2sg-short-d, hat-het, modal-infinitive, comparative, indicative-decision (msg_gate.py header,
# Viktor 50775): a decision asked in other words than a choice form passes as a request; pinned, one row each
for pair in '18129|Mikor csináld meg a borítót' '18130|Mennyiért adhatom el' '18131|Melyik verziót lehet kiküldeni' \
            '18132|Melyik a jobb borító' '18133|Melyik borítóval indulunk'; do
  tg="${pair%%|*}"; q="${pair#*|}"
  text "$WO
KERES-SZO-SZERINT: \"$q\" (TG $tg)"
  run klodel dave
  ok "keres r3: known limit, \"$q\" (TG $tg) without IGEN: sent" "$(sent)" "rc=$RC posts=$POSTS"
done
# card 8dd5c726 round 4 (Viktor 50820): the bare 2nd person singular with an assimilated sign (-ss, -ssz, -ts, -zz,
# vowel + -jj) and a choice of alternatives after a comma stay ideas, one row per shape
for pair in '18137|Mikor fizess be' '18138|Melyik nyomdát válassz' '18139|Hány órát taníts be' \
            '18140|Hány képet fűzz be' '18141|Mekkora lufit fújj fel' '18142|Melyik a jó, a kék vagy a piros' \
            '18143|Mikor a kampány, holnap vagy jövő héten' '18144|Milyen ár a csomagra, 9990 vagy 12990'; do
  tg="${pair%%|*}"; q="${pair#*|}"
  text "$WO
KERES-SZO-SZERINT: \"$q\" (TG $tg)"
  run klodel dave
  ok "keres r4: choice stays an idea, \"$q\" (TG $tg) without IGEN: refused" "$(refused)" "rc=$RC posts=$POSTS"
  ok "keres r4: the refusal is the IGEN one ($tg)" "$(grep -q 'IGEN: TG' "$SANDBOX/err" && echo 0 || echo 1)"
done
# known limits imperative-2sg-bare-gy and or-alternatives-without-comma (msg_gate.py header, Viktor 50820): pass as
# requests; pinned, one row each
for pair in '18145|Hova tégy még egy képet' '18146|Melyik a jó: a kék vagy a piros'; do
  tg="${pair%%|*}"; q="${pair#*|}"
  text "$WO
KERES-SZO-SZERINT: \"$q\" (TG $tg)"
  run klodel dave
  ok "keres r4: known limit, \"$q\" (TG $tg) without IGEN: sent" "$(sent)" "rc=$RC posts=$POSTS"
done
# a quote over two sentences: the comma of the first and the "vagy" of the next are no choice (ALTERNATIVES stops at
# a "?"), so the fact question stays a request
text "$WO
KERES-SZO-SZERINT: \"Hol tart a nyomda, Bence? Vagy mikor jön a csomag\" (TG 18147)"
run klodel dave
ok "keres r4: a comma and a \"vagy\" in two sentences (TG 18147) without IGEN: sent" "$(sent)" "rc=$RC posts=$POSTS"
# card 8dd5c726 round 5 (Viktor 50837, Klodel's decision on the card): the -lak/-lek ending (choice and conditional)
# and "avagy" after a comma stay ideas, one row per shape
for pair in '18148|Mikor hívjalak fel újra' '18149|Mikor keresselek meg téged' '18150|Mikor hívnálak fel' \
            '18151|Mikor, holnap avagy pénteken' '18158|Mikor kérnélek meg rá'; do
  tg="${pair%%|*}"; q="${pair#*|}"
  text "$WO
KERES-SZO-SZERINT: \"$q\" (TG $tg)"
  run klodel dave
  ok "keres r5: choice stays an idea, \"$q\" (TG $tg) without IGEN: refused" "$(refused)" "rc=$RC posts=$POSTS"
  ok "keres r5: the refusal is the IGEN one ($tg)" "$(grep -q 'IGEN: TG' "$SANDBOX/err" && echo 0 || echo 1)"
done
# known limits imperative-2sg-bare-vowel-j, infinitive-bare, or-alternatives-slash, imperative-2sg-bare-ddz,
# imperative-irregular, participle-ando-endo (msg_gate.py header, Viktor 50837, Klodel's decision): pass as requests;
# pinned, one row each
for pair in '18156|Hova lőj a képen' '18157|Mikor kiküldeni a levelet' '18152|Melyik borító: kék/piros' \
            '18153|Hányszor eddz egy héten' '18154|Mikor gyertek át hozzánk' '18155|Melyik a kiküldendő verzió'; do
  tg="${pair%%|*}"; q="${pair#*|}"
  text "$WO
KERES-SZO-SZERINT: \"$q\" (TG $tg)"
  run klodel dave
  ok "keres r5: known limit, \"$q\" (TG $tg) without IGEN: sent" "$(sent)" "rc=$RC posts=$POSTS"
done
# known limits imperative-one-letter-stem-assimilated and or-alternatives-abbreviated (msg_gate.py header, Viktor 50848,
# Klodel's decision on the card: a ceiling per class, no new round), then -ssz in the first, participle-hato-heto,
# or-alternatives-enumeration, or-alternatives-english-or (Viktor 50862): pass as requests; pinned, one row each
for pair in '18159|Hova üss a képen' '18160|Melyik a jó: kék v a piros' \
            '18161|Hány részre osszuk el a keretet' '18162|Melyik a kiküldhető verzió' \
            '18163|Melyik szín: kék, piros, zöld' '18164|Melyik branch, main or develop'; do
  tg="${pair%%|*}"; q="${pair#*|}"
  text "$WO
KERES-SZO-SZERINT: \"$q\" (TG $tg)"
  run klodel dave
  ok "keres r5: known limit, \"$q\" (TG $tg) without IGEN: sent" "$(sent)" "rc=$RC posts=$POSTS"
done
# Viktor 41430 INFO 1: a ledger path with ? # % keeps mode=ro and opens the right file; the connection is read-only
mkdir -p "$SANDBOX/a?b#c%d" && cp "$SANDBOX/ledger.db" "$SANDBOX/a?b#c%d/ledger.db"
text "$WO
KERES-SZO-SZERINT: \"Csináljuk meg a receptkönyv borítóját\" (TG 18000)"
GATE_ENV="MARVEEN_MSG_GATE_LEDGER=$SANDBOX/a?b#c%d/ledger.db" run klodel dave
ok "keres: a ledger under a path with ? # %: read, sent" "$(sent)" "rc=$RC posts=$POSTS"
RO="$(python3 -I - "$GATE" "$SANDBOX/a?b#c%d/ledger.db" <<'PY3'
import importlib.util, sqlite3, sys
spec = importlib.util.spec_from_file_location('mg', sys.argv[1]); mg = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mg)
con = mg.open_ledger(sys.argv[2])
try:
    con.execute('CREATE TABLE w (a)')
    print('writable')
except sqlite3.OperationalError as e:
    print('readonly' if 'readonly' in str(e) else 'other: %s' % e)
PY3
)"
ok "keres: the gate's ledger connection refuses a write (mode=ro)" "$([ "$RO" = readonly ] && echo 0 || echo 1)" "got=$RO"
# the header's TG must be the quoted one; every KERES line must hold
text 'FELADAT (Patrik TG 18010), gazda: dave
KERES-SZO-SZERINT: "Csináljuk meg a receptkönyv borítóját" (TG 18000)
Kész, ha: kész.'
run klodel dave
ok "keres: FELADAT header TG not quoted (another TG quoted): refused" "$(refused)" "rc=$RC posts=$POSTS"
text "$WO
KERES-SZO-SZERINT: \"Csináljuk meg a receptkönyv borítóját\" (TG 18000)
KERES-SZO-SZERINT: \"csináljuk meg a teljes webshopot\" (TG 18000)"
run klodel dave
ok "keres: one valid and one false KERES line: refused" "$(refused)" "rc=$RC posts=$POSTS"
# scope
text "$WO"
run dave kernel
ok "keres: only klodel's work orders are gated (dave): sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'A Patrik TG 18000 szerinti borító kész, a kártya done.'
run klodel kernel
ok "keres: a Patrik TG without a work order: sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Kész, ha: a CI zöld és a PR mergelve.'
run klodel kernel
ok "keres: a work order without a Patrik TG: sent" "$(sent)" "rc=$RC posts=$POSTS"
text "$WO
KERES-SZO-SZERINT: \"Csináljuk meg a receptkönyv borítóját\" (TG 18000)"
GATE_ENV="MARVEEN_MSG_GATE_LEDGER=$SANDBOX/nonexistent.db" run klodel dave
ok "keres: the ledger missing when the rule fires: exit 4, no POST" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"
text 'Kész a riport.'
GATE_ENV="MARVEEN_MSG_GATE_LEDGER=$SANDBOX/nonexistent.db" run klodel dave
ok "keres: the ledger missing when the rule does not fire: sent" "$(sent)" "rc=$RC posts=$POSTS"

# --- rule 5b (Klodel 69191): a disk delete order carries Patrik's words verbatim ---
# the 69186 text, verbatim (it says "03:01-kor", so the clock is pinned past it for rule 8)
D1='Lemez: 17 GiB szabad (df), a 20 GiB-os jelzési szint alatt (daily-cleanup 69185; az automatikus kör 03:01-kor lefutott). Kérlek: (1) előbb az író okozó: mi nőtt az elmúlt 24 órában (du a bubekai-poc/work, agents/*/work, scratchpad, tmp alatt); (2) a biztosan újragyártható szemét törlése (tmp, cache, test-results, köztes futás-logok, beolvasztott worktree-k node_modules-a, az ervenytelen-NE-IMPORTALD staging-mappák Dave OK-jával). Nem törölhető: adat, mentés, store/, backups/, shared/ leadott anyagai, ~/archivum, Family OS, pusholatlan repó. Kétes tételnél a gazdája dönt, Patrik elé nem megy lista. Eredmény: szabad GiB előtte/utána, a kártyára.'
NOW5="TIME_CLAIM_GATE_NOW=14:20"
text "$D1"
GATE_ENV="$NOW5" run klodel kernel
ok "disk: the 69186 text without KERES-SZO-SZERINT: refused" "$(refused)" "rc=$RC posts=$POSTS"
ok "disk: the refusal names the KERES-SZO-SZERINT line and the disk rule" "$(grep -q 'KERES-SZO-SZERINT' "$SANDBOX/err" && grep -q 'lemez' "$SANDBOX/err" && echo 0 || echo 1)"
text "KERES-SZO-SZERINT: \"töröljétek ami feleslegesen foglal helyet\" (TG 19000)
$D1"
GATE_ENV="$NOW5" run klodel kernel
ok "disk: the 69186 text with a verbatim KERES line first: sent" "$(sent)" "rc=$RC posts=$POSTS"
text "KERES-SZO-SZERINT: \"töröljétek ami feleslegesen foglal helyet\" (Patrik privát TG 19000, 2026-11-30 16:04)
$D1"
GATE_ENV="$NOW5" run klodel kernel
ok "disk: the 69191 form, date inside the parentheses (not parsed): refused" "$(refused)" "rc=$RC posts=$POSTS"
text "KERES-SZO-SZERINT: \"töröljétek az egész store mappát\" (TG 19000)
$D1"
GATE_ENV="$NOW5" run klodel kernel
ok "disk: a quote Patrik did not write: refused" "$(refused)" "rc=$RC posts=$POSTS"
text "KERES-SZO-SZERINT: \"töröljétek ami feleslegesen foglal helyet\" (TG 19999)
$D1"
GATE_ENV="$NOW5" run klodel kernel
ok "disk: a TG that is not in the ledger: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'LEMEZ 9 GiB. Takarítsd ki a tmp-t.'
run klodel kernel
ok "disk: upper-case LEMEZ and an imperative takarít-: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'A lemezt töröld ki a régi buildekből.'
run klodel pulzus
ok "disk: \"lemezt\" + \"töröld\" to another agent: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'Lemez: 10 GiB szabad. Kérés, CSAK mérés, törlés nélkül: mi nőtt ma?'
run klodel kernel
ok "disk: \"törlés nélkül\" (measure only): sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Lemez: 17 GiB szabad. Nem törölhető: adat, mentés. Mérd meg, mi nőtt.'
run klodel kernel
ok "disk: only a negated delete word (\"Nem törölhető\"): sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'VISSZAVONVA, ne törölj. A data_delete 1-es és zárolt, a lemez törlése Patrik döntése.'
run klodel dave
ok "disk: the 54005-shaped revocation: sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'VISSZAVONVA 69186: helyette töröld a lemezről a régi buildeket.'
run klodel kernel
ok "disk: VISSZAVONVA with no negated delete word is no revocation: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'Ne törölj a lemezről. Közben töröld a tmp-t.'
run klodel kernel
ok "disk: one negated and one plain delete word, no VISSZAVONVA: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'Töröld a tmp-t, a régi buildeket és a cache-t.'
run klodel kernel
ok "disk: a delete word without \"lemez\": sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Lemez: 17 GiB szabad, a napi kör rendben.'
run klodel kernel
ok "disk: \"lemez\" without a delete word: sent" "$(sent)" "rc=$RC posts=$POSTS"
text "$D1"
GATE_ENV="$NOW5" run dave kernel
ok "disk: only klodel is gated (dave sends the 69186 text): sent" "$(sent)" "rc=$RC posts=$POSTS"
text "KERES-SZO-SZERINT: \"töröljétek ami feleslegesen foglal helyet\" (TG 19000)
Lemez: töröld a tmp-t."
GATE_ENV="MARVEEN_MSG_GATE_LEDGER=$SANDBOX/nonexistent.db" run klodel kernel
ok "disk: the ledger missing when the rule fires with a KERES line: exit 4, no POST" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"
python3 -c 'import sys; sys.stdout.write("ne töröld a lemezt " * 12000)' > "$SANDBOX/text"
# (round 2: the scan is word by word, so a 230 KB text stays linear)
T0=$(python3 -c 'import time; print(time.time())')
run klodel kernel
T1=$(python3 -c 'import time; print(time.time())')
ok "disk: 230 KB of negated delete words finishes within 2 s and is sent" \
   "$([ "$(python3 -c "print(int($T1 - $T0 < 2))")" = 1 ] && [ "$RC" = 0 ] && echo 0 || echo 1)" "rc=$RC secs=$(python3 -c "print(round($T1 - $T0, 2))")"
python3 -c 'import sys; sys.stdout.write("lemez " + "a" * 230000)' > "$SANDBOX/text"
T0=$(python3 -c 'import time; print(time.time())')
run klodel kernel
T1=$(python3 -c 'import time; print(time.time())')
ok "disk r2: one 230 KB word next to \"lemez\" finishes within 2 s and is sent" \
   "$([ "$(python3 -c "print(int($T1 - $T0 < 2))")" = 1 ] && [ "$RC" = 0 ] && echo 0 || echo 1)" "rc=$RC secs=$(python3 -c "print(round($T1 - $T0, 2))")"
# known limits, pinned one row each (msg_gate.py rule 5b)
text 'Tárhely 9 GiB: töröld a tmp-t.'
run klodel kernel
ok "disk: known limit disk-word-lemez-only (\"tárhely\"): sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Lemez 9 GiB: szabadíts fel helyet a buildekből.'
run klodel kernel
ok "disk: known limit delete-word-stems-only (\"szabadíts fel\"): sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'VISSZAVONVA 69186: ne töröld a buildeket; a lemezről a cache törlése mehet.'
run klodel kernel
ok "disk: known limit revocation-noun-order (a new order worded with the noun only): sent" "$(sent)" "rc=$RC posts=$POSTS"
# round 2 (Viktor 69205 L1): a verbal prefix and a compound trigger; negation and "nélkül" bind the whole word
for f in 'Kitörlöd a régi mappákat?' 'letörlöd a cache-t' 'kitakarítod a tmp-t' 'eltakarítod a régi rendereket' \
         'feltakarítasz a work alatt' 'a régi körök kitörlése mehet' 'KITÖRÖLD a régi buildeket' 'kitorold a regi buildeket'; do
  text "Lemez 9 GiB. $f"
  run klodel kernel
  ok "disk r2: prefixed delete word \"$f\": refused" "$(refused)" "rc=$RC posts=$POSTS"
done
for f in 'A merevlemezen töröld a régi buildeket.' 'A merevlemez tele: töröld a tmp-t.' 'Hanglemez-mappa: töröld.'; do
  text "$f"
  run klodel kernel
  ok "disk r2: compound disk word \"$f\": refused" "$(refused)" "rc=$RC posts=$POSTS"
done
for f in 'Lemez 9 GiB. Ne töröld ki a régi buildeket.' 'Lemez 9 GiB. Nem kell kitakarítani, csak mérd meg.' \
         'Lemez 9 GiB, kitörlés nélkül mérd meg, mi nőtt.'; do
  text "$f"
  run klodel kernel
  ok "disk r2: negated or \"nélkül\" prefixed word \"$f\": sent" "$(sent)" "rc=$RC posts=$POSTS"
done
for f in 'Elemezd a naplót, és töröld a tmp-t.' 'Kielemezd a logot, utána töröld a régi buildeket.'; do
  text "$f"
  run klodel kernel
  ok "disk r2: \"elemez\" is not the disk word \"$f\": sent" "$(sent)" "rc=$RC posts=$POSTS"
done
text 'Elemezd a lemez foglaltságát, és töröld a tmp-t.'
run klodel kernel
ok "disk r2: \"elemezd\" next to a real \"lemez\": refused" "$(refused)" "rc=$RC posts=$POSTS"
# INFO 1: a revocation passes only without a plain imperative delete verb
text 'VISSZAVONVA 69186: ne töröld a buildeket, helyette töröld a lemezről a cache-t.'
run klodel kernel
ok "disk r2: a revocation that orders a new imperative delete: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'VISSZAVONVA 69186: ne töröljétek a lemezt, helyette kitakarítsátok a tmp-t.'
run klodel kernel
ok "disk r2: a revocation with a prefixed imperative (kitakarítsátok): refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'VISSZAVONVA 69186: ne töröljétek a lemezt; a törlés Patrik döntése, a takarítás áll.'
run klodel kernel
ok "disk r2: a revocation with only nouns after the negated verb: sent" "$(sent)" "rc=$RC posts=$POSTS"
# round 3 (Viktor 69221 L1): in a revocation every non-negated delete word but the noun is a new order
for f in 'töröltesd ki a cache-t' 'kitöröltesd a cache-t' 'takaríttasd ki a tmp-t' 'töröltessétek a buildeket' \
         'a cache törlődjön' 'a régi körök kitörlődjenek' 'törölgesd a tmp-t' 'takarítgasd a work-öt' \
         'törölheted a cache-t' 'a cache-t ugyanúgy törlöd' 'a cache-t törölni kell' 'a törlendő cache marad' \
         'töröljétek a cache-t' 'kitörölje a cache-t' 'töröljük a cache-t' 'kitorolhetitek a cache-t'; do
  text "VISSZAVONVA, ne töröld a lemezt; $f."
  run klodel kernel
  ok "disk r3: a revocation with a verb form \"$f\": refused" "$(refused)" "rc=$RC posts=$POSTS"
done
for f in 'a takarítás áll' 'a kitörlésről Patrik dönt' 'a lemez-takarítás szünetel' 'TÖRLÉS NINCS'; do
  text "VISSZAVONVA, ne töröld a lemezt; $f."
  run klodel kernel
  ok "disk r3: a revocation with the noun \"$f\": sent" "$(sent)" "rc=$RC posts=$POSTS"
done
text 'Lemez 9 GiB, törlés nélküli mérés kell: mi nőtt?'
run klodel kernel
ok "disk r3: \"törlés nélküli\" (INFO 1): sent" "$(sent)" "rc=$RC posts=$POSTS"
# round 4 (Viktor 69225 L2): a noun written together with another delete stem is a new order
for f in 'a tmp-t törléstöröld' 'takarításkitöröld a cache-t' 'a tmp-t torlestorold' 'TÖRLÉSTAKARÍTSD a tmp-t' \
         'töröldtörlés a tmp-t'; do
  text "VISSZAVONVA, ne töröld a lemezt; $f."
  run klodel kernel
  ok "disk r4: a revocation with a noun written together with a delete stem \"$f\": refused" "$(refused)" "rc=$RC posts=$POSTS"
done
# Viktor 69225 INFO 2 (a): a VISSZAVONVA text with no negated delete word is no revocation, even with the noun only
text 'VISSZAVONVA a 69186: a lemezen a cache törlése mehet.'
run klodel kernel
ok "disk r4: VISSZAVONVA without a negated delete word, noun-only order: refused" "$(refused)" "rc=$RC posts=$POSTS"
# Viktor 69221 INFO 2 (b): an "elemez"-headed word with a real second disk stem is the disk word
text 'Az elemezőlemezről töröld a régi buildeket.'
run klodel kernel
ok "disk r3: \"elemezőlemez\" (second, real stem): refused" "$(refused)" "rc=$RC posts=$POSTS"

# --- retro R10 (card 1f943050): a shared file Radar DELIVERS must pass scripts/lib/hiany_lint.py ---
HR="$SANDBOX/root"; mkdir -p "$HR/shared/k"
printf 'Nyitott felhívás: NINCS ADAT\n' > "$HR/shared/k/bad.md"
printf -- '- eMAG: NINCS ADAT, 410 botvédelem (emag.hu, 11-13)\n' > "$HR/shared/k/good.md"
printf 'Ilyen itthon nincs.\n' > "$HR/shared/k/itthon.md"
HROOT="MARVEEN_HIANY_ROOT=$HR"
text 'KÉSZ: shared/k/bad.md, a 3. pont kész.'
GATE_ENV="$HROOT" run radar klodel
ok "hiany: a delivered file with a bare NINCS ADAT: refused" "$(refused)" "rc=$RC posts=$POSTS"
ok "hiany: the refusal names the file and R10b" "$(grep -q 'shared/k/bad.md' "$SANDBOX/err" && grep -q 'R10b' "$SANDBOX/err" && echo 0 || echo 1)"
text 'Leadva: /Users/klodel/marveen/shared/k/itthon.md'
GATE_ENV="$HROOT" run radar klodel
ok "hiany: an absolute path, an absence claim without ITTHON-MERT: refused (R10a)" "$(refused)" "rc=$RC posts=$POSTS"
ok "hiany: the refusal says R10a" "$(grep -q 'R10a' "$SANDBOX/err" && echo 0 || echo 1)"
text 'KÉSZ: shared/k/good.md (forrás a soron).'
GATE_ENV="$HROOT" run radar klodel
ok "hiany: a delivered file that passes the lint: sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Dave riportja (shared/k/bad.md) alapján dolgozom, a saját anyagom holnap.'
GATE_ENV="$HROOT" run radar klodel
ok "hiany: a mere mention of a file, no delivery word: sent (Radar 41293)" "$(sent)" "rc=$RC posts=$POSTS"
text 'A shared/k/bad.md még nem kész, parkolva.'
GATE_ENV="$HROOT" run radar klodel
ok "hiany: \"még nem kész\" is not a delivery: sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Kész.
Háttér: shared/k/bad.md'
GATE_ENV="$HROOT" run radar klodel
ok "hiany: the delivery word on another line than the path: sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'KÉSZ: shared/k/nincs-ilyen.md'
GATE_ENV="$HROOT" run radar klodel
ok "hiany: a delivered file that does not exist: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'KÉSZ: shared/../../etc/x.md'
GATE_ENV="$HROOT" run radar klodel
ok "hiany: a path that leaves shared/: refused" "$(refused)" "rc=$RC posts=$POSTS"
printf 'Semmi hiány.\n' > "$HR/outside.md"
text 'KÉSZ: shared/../outside.md'
GATE_ENV="$HROOT" run radar klodel
ok "hiany: a clean, existing file outside shared/ (via ..): refused" "$(refused)" "rc=$RC posts=$POSTS"
# Viktor 41461 INFO 4: a symlink inside shared/ that resolves to a sibling "shared-evil/" (prefix without separator)
# or out of the install (abspath instead of realpath) is refused
mkdir -p "$HR/shared-evil" "$SANDBOX/out"; printf 'Semmi hiány.\n' > "$HR/shared-evil/x.md"; printf 'Semmi hiány.\n' > "$SANDBOX/out/y.md"
ln -s "$HR/shared-evil/x.md" "$HR/shared/k/evil.md"; ln -s "$SANDBOX/out/y.md" "$HR/shared/k/out.md"
text 'KÉSZ: shared/k/evil.md'
GATE_ENV="$HROOT" run radar klodel
ok "hiany: a symlink in shared/ to a sibling shared-evil/: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'KÉSZ: shared/k/out.md'
GATE_ENV="$HROOT" run radar klodel
ok "hiany: a symlink in shared/ out of the install: refused" "$(refused)" "rc=$RC posts=$POSTS"
# Viktor 41461 LOW 3: a long run of "shared/" without a blank stays linear
python3 -c 'import sys; sys.stdout.write("kész " + "shared/" * 20000)' > "$SANDBOX/text"
T0=$(python3 -c 'import time; print(time.time())')
GATE_ENV="$HROOT" run radar klodel
T1=$(python3 -c 'import time; print(time.time())')
ok "hiany: 140 KB of shared/ on a delivery line finishes within 2 s" "$([ "$(python3 -c "print(int($T1 - $T0 < 2))")" = 1 ] && echo 0 || echo 1)" "secs=$(python3 -c "print(round($T1 - $T0, 2))")"
text 'KÉSZ: shared/k/bad.md'
GATE_ENV="$HROOT" run kernel klodel
ok "hiany: only radar's deliveries are linted (kernel): sent" "$(sent)" "rc=$RC posts=$POSTS"
# the lint missing next to the gate: exit 4, nothing sent (never a silent pass)
mkdir -p "$SANDBOX/gate-only"; cp "$GATE" "$SANDBOX/gate-only/msg_gate.py"
text 'KÉSZ: shared/k/good.md'
GATE_ENV="$HROOT MARVEEN_MSG_GATE_BIN=$SANDBOX/gate-only/msg_gate.py MARVEEN_MSG_GATE_SECRET_SRC=$ROOT/src/security/secret-gate.ts" run radar klodel
ok "hiany: the lint missing when the rule fires: exit 4, no POST" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"
text 'Kész a heti összefoglaló, nincs fájl.'
GATE_ENV="$HROOT MARVEEN_MSG_GATE_BIN=$SANDBOX/gate-only/msg_gate.py MARVEEN_MSG_GATE_SECRET_SRC=$ROOT/src/security/secret-gate.ts" run radar klodel
ok "hiany: the lint missing, no delivered file: sent" "$(sent)" "rc=$RC posts=$POSTS"

# --- rule 7 (card 42b5e28a, Patrik TG 18398, 18401, 18412): the buyer does not write ---
text 'Reel koncepció: anya tollal beleírja a könyvbe az első szót.'
run majsztro dave
ok "vni: a material brief with a pen and writing in the book: refused" "$(refused)" "rc=$RC posts=$POSTS"
ok "vni: the refusal names the labels and Patrik's TG" "$(grep -q 'toll' "$SANDBOX/err" && grep -q 'ír a könyvbe' "$SANDBOX/err" && grep -q 'TG 18398' "$SANDBOX/err" && echo 0 || echo 1)"
text 'Hirdetéskép szöveg: nem kell naplót vezetni, sem képet ragasztani.'
run mira magnes
ok "vni: the contrast form (\"nem kell naplót vezetni\") is refused too" "$(refused)" "rc=$RC posts=$POSTS"
text 'Videó jelenet: mellette egy üres babanapló és egy kézírásos cetli.'
run magnes mira
ok "vni: an empty journal and handwriting in a scene: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'Új jelenet: anya mesél, a könyv magától készül.
TILOS: toll, ragasztó, kézírás, ír a könyvbe, naplóz, üres babanapló'
run majsztro dave
ok "vni: the forbidden words on a TILOS: line: sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Videó: Patrik TG 18395 "a könyv ahogy naplóz anya benne", a jelenet mesélés.'
run majsztro dave
ok "vni: Patrik's own words quoted on a TG line: sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Videó: "anya naplóz benne" a jelenet.'
run majsztro dave
ok "vni: a quote without a TG number is checked: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'A kapu tesztje: toll, ragasztó, naplóz.'
run majsztro dave
ok "vni: not about material (no format word): sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Reel koncepció: anya tollal ír.'
run kernel dave
ok "vni: another sender (kernel): sent" "$(sent)" "rc=$RC posts=$POSTS"
run majsztro pulzus
ok "vni: another recipient (pulzus): sent" "$(sent)" "rc=$RC posts=$POSTS"
GATE_ENV="MARVEEN_MSG_GATE_VNI_FROM=radar MARVEEN_MSG_GATE_VNI_TO=pulzus" run radar pulzus
ok "vni: the sender/recipient lists come from the env" "$(refused)" "rc=$RC posts=$POSTS"
text 'Reel: Pamacs tollazata puha, ragasztott kötés, naplózva a ledgerben.'
run majsztro dave
ok "vni: the narrowed-out forms (tollazat, ragasztott kötés, naplózva): sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Reel koncepció: anya nap​lóz.'
run majsztro dave
ok "vni: a zero-width character inside the word: refused" "$(refused)" "rc=$RC posts=$POSTS"
# the word list missing next to the gate: exit 4, nothing sent (never a silent pass)
mkdir -p "$SANDBOX/gate-vni"; cp "$GATE" "$SANDBOX/gate-vni/msg_gate.py"
text 'Reel koncepció: anya mesél.'
GATE_ENV="MARVEEN_MSG_GATE_BIN=$SANDBOX/gate-vni/msg_gate.py MARVEEN_MSG_GATE_SECRET_SRC=$ROOT/src/security/secret-gate.ts" run majsztro dave
ok "vni: the word list missing when the rule fires: exit 4, no POST" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"
GATE_ENV="MARVEEN_MSG_GATE_BIN=$SANDBOX/gate-vni/msg_gate.py MARVEEN_MSG_GATE_SECRET_SRC=$ROOT/src/security/secret-gate.ts" run kernel dave
ok "vni: the word list missing, the rule does not fire (kernel): sent" "$(sent)" "rc=$RC posts=$POSTS"

# --- rule 8 (card fc1d5065): a measured time in the text itself, judged at the send ---
NOW8="TIME_CLAIM_GATE_NOW=14:20"
printf 'Kész, a teszt zöld.\nmérve 14:25 date\n' > "$SANDBOX/text"
GATE_ENV="$NOW8" run dave klodel
ok "time: a measured time 5 minutes ahead: refused" "$(refused)" "rc=$RC posts=$POSTS"
ok "time: the refusal names the line, the token and the clock" "$(grep -q '2. sor 14:25' "$SANDBOX/err" && grep -q 'most 14:20' "$SANDBOX/err" && grep -q '{{NOW}}' "$SANDBOX/err" && echo 0 || echo 1)"
GATE_ENV="$NOW8" run kernel pulzus
ok "time: every sender and recipient (kernel -> pulzus): refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'Kész, mérve 14:20 date.'
GATE_ENV="$NOW8" run dave klodel
ok "time: the current minute: sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Kész, mérve 14:05 date.'
GATE_ENV="$NOW8" run dave klodel
ok "time: a past measured time: sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Kész, mérve 14:40 date.'
GATE_ENV="$NOW8" run dave klodel
ok "time: 20 minutes ahead (outside the 15-minute send window): sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Mérve date, határidő 14:30-ig kész.'
GATE_ENV="$NOW8" run dave klodel
ok "time: a deadline (-ig) on a marker line: sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Kész, a teszt zöld 14:25-kor fut újra.'
GATE_ENV="$NOW8" run dave klodel
ok "time: a future time with no measurement word: sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Kész, mérve {{NOW}} date.'
GATE_ENV="$NOW8" run dave klodel
ok "time: the {{NOW}} token: sent" "$(sent)" "rc=$RC posts=$POSTS"
python3 -c 'import sys; sys.stdout.write("Mérve 14:" + "2x" + ", a futás kész.")' > "$SANDBOX/text"
GATE_ENV="$NOW8" run dave klodel
ok "time: a placeholder time: refused" "$(refused)" "rc=$RC posts=$POSTS"
python3 -c 'import sys; sys.stdout.write("mérve 14:25 date")' | env PATH="$BIN:$PATH" BODIES="$SANDBOX/bodies" MARVEEN_TOKEN_FILE="$SANDBOX/token" \
  MARVEEN_MAJSZTRO_STATE=/nonexistent MARVEEN_HOMOGLYPH_BIN=/nonexistent MARVEEN_MSG_GATE_LEDGER="$SANDBOX/ledger.db" \
  TIME_CLAIM_GATE_NOW=14:20 /bin/bash "$HELPER" dave klodel - >/dev/null 2>"$SANDBOX/err"; RC=$?
ok "time: a text piped in on stdin (what the PreToolUse hook does not see): refused" "$([ "$RC" = "3" ] && echo 0 || echo 1)" "rc=$RC"
# the hook file missing next to the gate: exit 4 for every sender, nothing sent (never a silent pass)
mkdir -p "$SANDBOX/alone/lib"; cp "$GATE" "$SANDBOX/alone/lib/msg_gate.py"
text 'Kész, a teszt zöld.'
GATE_ENV="MARVEEN_MSG_GATE_BIN=$SANDBOX/alone/lib/msg_gate.py MARVEEN_MSG_GATE_SECRET_SRC=$ROOT/src/security/secret-gate.ts" run kernel pulzus
ok "time: scripts/hooks/time-claim-gate.py missing: exit 4, no POST" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"
ok "time: the exit-4 reason names the hook file" "$(grep -q 'time-claim-gate.py does not load' "$SANDBOX/err" && echo 0 || echo 1)"
# Viktor 41626 LOW: a loaded file that exits while it loads (SystemExit is not an Exception) is exit 4 too, not a
# send with every rule off; a secret shape proves the other rules were not skipped either
mkdir -p "$SANDBOX/exits/lib" "$SANDBOX/exits/hooks"; cp "$GATE" "$SANDBOX/exits/lib/msg_gate.py"
printf 'import sys\nsys.exit(0)\n' > "$SANDBOX/exits/hooks/time-claim-gate.py"
EXITS="MARVEEN_MSG_GATE_BIN=$SANDBOX/exits/lib/msg_gate.py MARVEEN_MSG_GATE_SECRET_SRC=$ROOT/src/security/secret-gate.ts"
text 'Kész, a teszt zöld.'
GATE_ENV="$EXITS" run kernel pulzus
ok "time: the hook file calls sys.exit(0) while it loads: exit 4, no POST" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"
ok "time: the exit-4 reason names SystemExit" "$(grep -q 'SystemExit' "$SANDBOX/err" && echo 0 || echo 1)"
text "a kulcs: $STRIPE kész"
GATE_ENV="$EXITS" run kernel pulzus
ok "time: a secret shape with an exiting hook file: no POST" "$([ "$POSTS" = "0" ] && [ "$RC" != "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"
# the same for the two other files the gate loads (rule 6 hiany_lint.py, rule 7 vevo_nem_ir.py)
cp "$ROOT/scripts/hooks/time-claim-gate.py" "$SANDBOX/exits/hooks/time-claim-gate.py"
printf 'import sys\nsys.exit(0)\n' > "$SANDBOX/exits/lib/vevo_nem_ir.py"
text 'Reel koncepció: anya mesél.'
GATE_ENV="$EXITS" run majsztro dave
ok "vni: the word list calls sys.exit(0) while it loads: exit 4, no POST" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"
printf 'import sys\nsys.exit(0)\n' > "$SANDBOX/exits/lib/hiany_lint.py"
text 'KÉSZ: shared/k/good.md'
GATE_ENV="$EXITS $HROOT" run radar klodel
ok "hiany: the lint calls sys.exit(0) while it loads: exit 4, no POST" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"
# Viktor 41651 INFO (card 3629642f): the same exit AFTER the load, in a function the rule calls (outside the
# loaders' try). Each stub loads the real file and replaces one function with sys.exit; a secret shape in the text
# proves the reasons gathered before (the secret rule) are not lost. Before the fix: rc 0 and the message went out.
stub() {  # stub <file> <real path> <function> <exit arg>
  printf 'import importlib.util as _u, sys\n_s = _u.spec_from_file_location("_real_%s", %s)\n_m = _u.module_from_spec(_s)\n_s.loader.exec_module(_m)\nglobals().update({k: v for k, v in vars(_m).items() if not k.startswith("__")})\ndef %s(*a, **k):\n    sys.exit(%s)\n' \
    "$3" "'$2'" "$3" "$4" > "$1"
}
cp "$ROOT/scripts/lib/hiany_lint.py" "$SANDBOX/exits/lib/hiany_lint.py"
stub "$SANDBOX/exits/lib/vevo_nem_ir.py" "$ROOT/scripts/lib/vevo_nem_ir.py" is_material 0
text "Reel koncepció: anya mesél. a kulcs: $STRIPE"
GATE_ENV="$EXITS" run majsztro dave
ok "vni: is_material calls sys.exit(0) after the load, secret shape: exit 4, no POST" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"
ok "vni: the exit-4 reason names the rule and SystemExit" "$(grep -q 'vevo-nem-ir: a loaded file exited while the rule ran (SystemExit 0)' "$SANDBOX/err" && echo 0 || echo 1)"
stub "$SANDBOX/exits/lib/vevo_nem_ir.py" "$ROOT/scripts/lib/vevo_nem_ir.py" found None
text 'Reel koncepció: anya mesél, a babakönyvbe ír.'
GATE_ENV="$EXITS" run majsztro dave
ok "vni: found calls sys.exit() (None) after the load: exit 4, no POST" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"
stub "$SANDBOX/exits/lib/vevo_nem_ir.py" "$ROOT/scripts/lib/vevo_nem_ir.py" is_material 3
text 'Reel koncepció: anya mesél.'
GATE_ENV="$EXITS" run majsztro dave
ok "vni: an exit 3 from a loaded file is a gate failure too (exit 4), not a verdict" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"
cp "$ROOT/scripts/lib/vevo_nem_ir.py" "$SANDBOX/exits/lib/vevo_nem_ir.py"
stub "$SANDBOX/exits/lib/hiany_lint.py" "$ROOT/scripts/lib/hiany_lint.py" lint 0
text "KÉSZ: shared/k/good.md, a kulcs: $STRIPE"
GATE_ENV="$EXITS $HROOT" run radar klodel
ok "hiany: lint() calls sys.exit(0) after the load, secret shape: exit 4, no POST" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"
stub "$SANDBOX/exits/lib/hiany_lint.py" "$ROOT/scripts/lib/hiany_lint.py" root 0
text 'KÉSZ: shared/k/good.md'
GATE_ENV="$EXITS $HROOT" run radar klodel
ok "hiany: root() calls sys.exit(0) after the load: exit 4, no POST" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"
cp "$ROOT/scripts/lib/hiany_lint.py" "$SANDBOX/exits/lib/hiany_lint.py"
stub "$SANDBOX/exits/hooks/time-claim-gate.py" "$ROOT/scripts/hooks/time-claim-gate.py" send_findings 0
text "Kész, a kulcs: $STRIPE"
GATE_ENV="$EXITS" run kernel pulzus
ok "time: send_findings calls sys.exit(0) after the load, secret shape: exit 4, no POST" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"
cp "$ROOT/scripts/hooks/time-claim-gate.py" "$SANDBOX/exits/hooks/time-claim-gate.py"
text 'Reel koncepció: anya mesél.'
GATE_ENV="$EXITS" run majsztro dave
ok "the real files back in the sandbox: the same message passes (the stubs, not the sandbox, made it fail)" "$([ "$RC" = "0" ] && [ "$POSTS" = "1" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"

# --- rule 9: a TG message given to Patrik that someone else wrote (Klodel 48538) ---
warned() { grep -q 'figyelmeztet' "$SANDBOX/err" && echo 0 || echo 1; }
text 'FELADAT (Patrik csoport TG 6582), gazda: radar.'
run klodel radar
ok "r9: Patrik csoport TG 6582, Balázs wrote it: refused" "$(refused)" "rc=$RC posts=$POSTS"
ok "r9: the refusal names TG 6582 and Balázs" "$(grep -q 'TG 6582 (Balázs)' "$SANDBOX/err" && echo 0 || echo 1)"
text 'Patrik TG 6585: "delutan 3 a hatarido"'
run klodel radar
ok "r9: unqualified, a fresh Balázs message: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'Patrik TG 6580-6585 alapján'
run klodel radar
ok "r9: a range checks its ends (6585 Balázs): refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'Patrik TG 6400 szerint'
run klodel radar
ok "r9: unqualified, Balázs 5 days ago (an old private id may share it): sent" "$(sent)" "rc=$RC posts=$POSTS"
ok "r9: ... with a warning on stderr" "$(warned)"
text 'Patrik csoport TG 6400 szerint'
run klodel radar
ok "r9: the same id named as the group's: refused (any age)" "$(refused)" "rc=$RC posts=$POSTS"
text 'Patrik csoport TG 6537: csináljátok'
run klodel dave
ok "r9: Patrik's own group message: sent" "$(sent)" "rc=$RC posts=$POSTS"
ok "r9: ... without a warning" "$([ "$(warned)" = 1 ] && echo 0 || echo 1)" "$(head -c 200 "$SANDBOX/err")"
text 'Patrik TG 18717 kérése'
run klodel dave
ok "r9: Patrik's private message: sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Patrik TG 6000 szerint'
run klodel dave
ok "r9: one id in two chats, one of them Patrik's: sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Patrik privát TG 6582 szerint'
run klodel dave
ok "r9: privát narrows to private rows, none: sent with a warning" "$([ "$(sent)" = 0 ] && [ "$(warned)" = 0 ] && echo 0 || echo 1)" "rc=$RC"
text 'KÉRŐ: Balázs (nem Patrik), csoport TG 6582.'
run klodel dave
ok "r9: a negated name (nem Patrik) is no attribution: sent, no warning" "$([ "$(sent)" = 0 ] && [ "$(warned)" = 1 ] && echo 0 || echo 1)" "rc=$RC"
text 'Patrik döntése után Balázs TG 6582 kérése jön.'
run klodel dave
ok "r9: another person's name between: sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Patrik TG 99999 kérése'
run klodel dave
ok "r9: no row at all: sent with a warning" "$([ "$(sent)" = 0 ] && [ "$(warned)" = 0 ] && echo 0 || echo 1)" "rc=$RC"
text 'Patrik csoport TG 6582 kérése'
run dave klodel
ok "r9: another sender (dave): sent" "$(sent)" "rc=$RC posts=$POSTS"
text 'Patrik csoport TG 6582 kérése'
GATE_ENV="MARVEEN_MSG_GATE_TG_STATE=$SANDBOX/no-such-dir" run klodel radar
ok "r9: no sender log (an install without Telegram): sent with a warning" "$([ "$(sent)" = 0 ] && [ "$(warned)" = 0 ] && echo 0 || echo 1)" "rc=$RC"
mkdir -p "$SANDBOX/tgbad"; cp "$SANDBOX/tgstate/inbound-senders.jsonl" "$SANDBOX/tgbad/"; chmod 000 "$SANDBOX/tgbad/inbound-senders.jsonl"
GATE_ENV="MARVEEN_MSG_GATE_TG_STATE=$SANDBOX/tgbad" run klodel radar
if [ "$(id -u)" = "0" ]; then echo "SKIP  r9: unreadable log (root reads a 000 file)"; else
ok "r9: an unreadable sender log: exit 4, no POST" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"; fi
chmod 600 "$SANDBOX/tgbad/inbound-senders.jsonl"
text 'Patrik TG 18717 kérése'
GATE_ENV="MARVEEN_OWNER_PRIVATE_CHAT= MARVEEN_MSG_GATE_PROJEKTEK=$SANDBOX/no-such.json" run klodel radar
ok "r9: no owner id: sent with a warning" "$([ "$(sent)" = 0 ] && [ "$(warned)" = 0 ] && echo 0 || echo 1)" "rc=$RC"

# --- rule 9 follow-up (Viktor 48596): LOW 1 more numbers and forms, LOW 2 a name after the number, INFO 1 rows ---
text 'Patrik TG 6537 és TG 6582 alapján'
run klodel radar
ok "r9b: a second TG number is checked too (6582 Balázs): refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'Patrik TG 6537 + 6585 alapján'
run klodel radar
ok "r9b: a + joined number is checked: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'Patrik TG: 6582 szerint'
run klodel radar
ok "r9b: 'TG: n' is an attribution: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'Patrik TG-6582 szerint'
run klodel radar
ok "r9b: 'TG-n' is an attribution: refused" "$(refused)" "rc=$RC posts=$POSTS"
text 'Patrik TG 6537, Balázs TG 6582: kész'
run klodel radar
ok "r9b: a name with its own TG number after Patrik's: sent, no warning" "$([ "$(sent)" = 0 ] && [ "$(warned)" = 1 ] && echo 0 || echo 1)" "rc=$RC"
for t in 'Patrik szerint a TG 6582 (Balázs) üzenet jó' 'Patrik kérte; a TG 6582 viszont Balázsé' \
         'Patrik nem írta a TG 6582-t, Balázs igen' 'Patrik válaszolt Bazsi TG 6582-es kérdésére' \
         'Patrik és Tasnádi (TG 6582)'; do
  text "$t"; run klodel radar
  ok "r9b: another person named after the number or by nickname/surname: sent ($t)" "$(sent)" "rc=$RC"
done
text 'Patrik csoport TG 6591 kérése'
run klodel radar
ok "r9b (M02): csoport, the id only in a private row: sent with a warning" "$([ "$(sent)" = 0 ] && [ "$(warned)" = 0 ] && echo 0 || echo 1)" "rc=$RC"
text "Patrik kérte, $(printf 'x%.0s' $(seq 60)) TG 6582"
run klodel radar
ok "r9b (M06): more than 40 characters between: no attribution, sent" "$(sent)" "rc=$RC"
text 'Patrik kérte. TG 6582 rendben'
run klodel radar
ok "r9b (M07): a sentence end between: sent" "$(sent)" "rc=$RC"
text 'Patrik TG 6592 szerint'
run klodel radar
ok "r9b (M09): a row logged after now does not count: sent with a warning" "$([ "$(sent)" = 0 ] && [ "$(warned)" = 0 ] && echo 0 || echo 1)" "rc=$RC"
text 'Patrik TG 6593 szerint'
run klodel radar
ok "r9b (M10): a row only in the rotated .1: refused" "$(refused)" "rc=$RC posts=$POSTS"
printf '{not json' > "$SANDBOX/projektek-bad.json"
text 'Patrik TG 18717 kérése'
GATE_ENV="MARVEEN_OWNER_PRIVATE_CHAT= MARVEEN_MSG_GATE_PROJEKTEK=$SANDBOX/projektek-bad.json" run klodel radar
ok "r9b (M13): an unreadable projektek.json: exit 4, no POST" "$([ "$RC" = "4" ] && [ "$POSTS" = "0" ] && echo 0 || echo 1)" "rc=$RC posts=$POSTS"
text 'Patrikkal egyeztetve TG 6582'
run klodel radar
ok "r9b (M19): 'Patrikkal' is no attribution: sent" "$(sent)" "rc=$RC"
text 'Nem "Patrik" TG 6582'
run klodel radar
ok "r9b (M26): a negated quoted name: sent" "$(sent)" "rc=$RC"
text 'Patrik TG 6537 és 6582'
run klodel radar
ok "r9b (M28): 'és' joins the numbers: refused" "$(refused)" "rc=$RC posts=$POSTS"
# follow-up 2 (Viktor 48660): only a name bound to the number names its sender (INFO 1), the four mutant rows (INFO 2)
for t in 'Patrik TG 6582 kérte, Balázs is látta' 'Patrik TG 6582: mehet, szólok Balázsnak' \
         'Patrik TG 6537 és 6582, ezt Balázs is kérte' 'Patrik esztergomi útja TG 6582' \
         'Patrik TG 6582, Balázs TG 6537' 'Patrik TG 6582 kérte. Balázs is látta' \
         'Patrik TG 6582, Balázs TG: 6537' 'Patrik TG 6582, Balázs tg-csoportja'; do
  text "$t"; run klodel radar
  ok "r9c: a name not bound to the number leaves 6582 checked: refused ($t)" "$(refused)" "rc=$RC posts=$POSTS"
done
for t in 'Patrik szerint a TG 6582 Balázstól jött' 'Patrik TG 6582, Balázs írta' 'Patrik TG 6582 ( Bazsi )' \
         'Patrik csoport TG 6582" hivatkozással FAIL-t adjon (Balázs üzenete), egy valódi menjen át'; do
  text "$t"; run klodel radar
  ok "r9c: a name bound to the number names the sender: sent ($t)" "$(sent)" "rc=$RC"
done
text 'Patrik TG 6537, (Balázs) TG 6585 kész'
run klodel radar
ok "r9c: a bound name with its own TG number keeps Patrik's checked (6537 Patrik): sent, no warning" "$([ "$(sent)" = 0 ] && [ "$(warned)" = 1 ] && echo 0 || echo 1)" "rc=$RC"
python3 -c 'import sys; sys.stdout.write("Patrik TG 1 " * 20000)' > "$SANDBOX/long.txt"
EL=$(python3 -I -c '
import importlib.util, sys, time
spec = importlib.util.spec_from_file_location("g", sys.argv[1]); g = importlib.util.module_from_spec(spec); spec.loader.exec_module(g)
t = open(sys.argv[2]).read(); t0 = time.time(); g.attributed_tgs(t); print("%.2f" % (time.time() - t0))' "$ROOT/scripts/lib/msg_gate.py" "$SANDBOX/long.txt")
ok "r9c (LOW 1): a 240k-character line without punctuation is judged in under 2 s ($EL s)" "$(python3 -c "print(0 if $EL < 2 else 1)")"

# --- a plain message is untouched ---
text "Kész: PR #172, 'idézőjel' és \"dupla\"."
run kernel klodel
ok "plain message: OK id=1" "$([ "$OUT" = "OK id=1" ] && [ "$POSTS" = "1" ] && echo 0 || echo 1)" "out='$OUT'"
ok "the body is the sender's text, not the gate's output" \
   "$(sed -n 1p "$SANDBOX/bodies" | python3 -c 'import json,sys; print(json.load(sys.stdin)["content"])' | grep -qF "Kész: PR #172, 'idézőjel' és \"dupla\"." && echo 0 || echo 1)"

echo "---"; echo "$((N-FAILS))/$N passed"
[ "$FAILS" = "0" ]
