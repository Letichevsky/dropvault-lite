#!/bin/sh
# Runs every test suite with a hard time limit per suite, so the test command always ends
# with a pass or a fail. Vitest bounds each test and hook, but not the loading of a test
# file: a file whose top-level code waits forever would hang the run (checked by experiment).
set -u

SUITE_TIMEOUT_SECONDS="${SUITE_TIMEOUT_SECONDS:-300}"

run_suite() {
  name="$1"
  echo "== $name (limit ${SUITE_TIMEOUT_SECONDS}s) =="
  # SIGTERM at the limit, SIGKILL 10 s later if the process ignores it.
  timeout -s TERM -k 10 "$SUITE_TIMEOUT_SECONDS" npm --prefix "$name" test
  code=$?
  if [ "$code" -eq 143 ] || [ "$code" -eq 137 ]; then
    echo "!! $name: suite did not finish within ${SUITE_TIMEOUT_SECONDS}s, treated as a failure"
  fi
  return "$code"
}

run_suite backend || exit $?
run_suite provider || exit $?
run_suite frontend || exit $?
echo "== all suites passed =="
