#!/usr/bin/env bash
# Every migration step ends here, and every step must leave it green.
#
# The same checks CI's gate job runs, so green here means green there. Three
# differences, the first and last about this being a working tree:
#
#  - The web build goes to a scratch directory, not `dist/`: `npm run build`
#    wipes `dist/`, and somebody may be serving it. `JOJO_DIST` names the
#    directory, and `vite.config.ts`, `spa-fallback.mjs` and `make-sw.mjs` all
#    read it, so this runs web's own `build:bundle` script — pack the
#    extension, the icons, `vite build`, the SPA fallback, and `make-sw`, which
#    is where `precache-guard` fails a worker that would not boot offline —
#    rather than a list of its steps copied here, which a step added to the
#    script would have silently left out. CI runs `build`, which is `tsc -b`
#    and then `build:bundle`; web's "tsc" line here has already run that
#    compile, with --force. It adds a few seconds; a bundle that does not build is a
#    release that cannot ship, and this used to find that out in CI.
#  - The order. Here the web build and the smoke test of it follow the other
#    web checks; CI runs them last, after mobile. The checks do not depend on
#    one another (the smoke test needs only the build before it), so the order
#    changes which failure is read first and nothing about what is green.
#  - Nothing is skipped silently. The service suite was skipped when its
#    vitest config was not where this looked, so moving or renaming that file
#    turned the gate green with zero service tests run (R35). It fails now.
set -uo pipefail
fail=0
log=$(mktemp)
out=$(mktemp -d)
trap 'rm -rf "$log" "$out"' EXIT
run() { printf '  %-34s' "$1"; shift; if "$@" >"$log" 2>&1; then echo "ok"; else echo "FAIL"; tail -5 "$log"; fail=1; fi; }

echo "service"
if [ -f service/vitest.config.mts ] || [ -f service/vitest.config.ts ]; then
  run "lint (the layer guards)" npm -w @jojo/service run lint
  run "tsc"                     npm -w @jojo/service exec -- tsc -b
  # test:coverage, as CI runs it: the same suite plus the kg/core and kg/agent
  # coverage floors in service/vitest.config.mts.
  run "test (+ coverage floors)"  npm -w @jojo/service run test:coverage
else
  echo "  FAIL: no service/vitest.config.mts or .ts — the service suite would not run."
  echo "        If the config moved, update gate.sh (and CI) to find it."
  fail=1
fi

echo "web"
run "tsc"  npm -w web exec -- tsc -b --force
run "lint" npm -w web run lint
run "test (+ coverage floors)" npm -w web run test:coverage
run "build (+ precache guard)"  env JOJO_DIST="$out" npm -w web run build:bundle
# The one check that opens the app: the bundle just built, served the way the
# static host serves it, in a headless Chrome — boot, first run, add, move,
# undo, reload, delete, a deep link, and again with the server gone. It needs a
# Chrome on this machine (JOJO_CHROME names one that is somewhere unusual) and
# fails without one rather than skipping.
run "smoke (the built app, in Chrome)" env JOJO_DIST="$out" npm -w web run smoke

echo "mobile"
run "tsc"  npm -w jojo-mobile exec -- tsc --noEmit
run "lint" npm -w jojo-mobile run lint
run "test (+ coverage floors)" npm -w jojo-mobile run test:coverage
# Both phones' bundles, built: one logic layer, and each phone only its own
# platform files (Q365). About thirty seconds.
run "platform bundles" npm -w jojo-mobile run check:platforms

# Formatting, last: it is the cheapest thing to fix (`npm run format`) and the
# least interesting failure to read first. One root script, covering the three
# workspaces and the root `scripts/` folder, so CI and this run the same list.
echo "format"
run "prettier" npm run format:check

[ $fail -eq 0 ] && echo "GATE GREEN" || echo "GATE RED"
exit $fail
