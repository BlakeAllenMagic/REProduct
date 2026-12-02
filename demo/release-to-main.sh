#!/usr/bin/env bash
# DEV BRANCH ONLY. Releases dev to main WITHOUT the dev-only demo.
#   bash demo/release-to-main.sh
# 1. Merges dev into main, then removes the demo in the same merge commit
#    (demo/strip-demo.mjs): src/demo/, demo/, DEMO-START..DEMO-END blocks,
#    and the "three" package.
# 2. Runs npm test and npm run test:e2e on the result; stops if anything fails
#    (nothing is committed or pushed then).
# 3. Commits and pushes main (Cloudflare Pages publishes it).
# 4. Back on dev, records that release as merged WITHOUT taking its changes
#    (git merge -s ours), so merging main into dev later never deletes the
#    demo from dev, and the next release only carries what's new.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
[ "$(git branch --show-current)" = dev ] || { echo "Run this on the dev branch."; exit 1; }
git diff --quiet && git diff --cached --quiet || { echo "Commit or stash your changes first."; exit 1; }
git fetch -q origin
git merge --ff-only -q origin/dev
tmp="$(mktemp -d)"
cp demo/strip-demo.mjs "$tmp/"
git checkout -q main
git merge --ff-only -q origin/main
# Conflicts in demo files are expected (main has deleted them): the strip resolves them.
git merge --no-ff --no-commit -q dev || true
node "$tmp/strip-demo.mjs"
if [ -n "$(git diff --name-only --diff-filter=U)" ]; then
  echo "Unresolved merge conflicts (not demo files):"; git diff --name-only --diff-filter=U
  echo "Resolve them, or run: git merge --abort && git checkout dev"; exit 1
fi
npm ci --no-audit --no-fund >/dev/null
if ! npm test || ! npm run test:e2e; then
  echo "Tests failed: nothing committed or pushed. Undo with: git merge --abort && git checkout dev && npm ci"
  exit 1
fi
git commit -q -m "Release dev to main (without the dev-only demo)"
release="$(git rev-parse HEAD)"
git push -q origin main
git checkout -q dev
git merge -q -s ours --no-edit -m "Record release ${release:0:7} on dev (keeps the dev-only demo)" "$release"
npm ci --no-audit --no-fund >/dev/null
git push -q origin dev
echo "Released ${release:0:7} to main; dev records it and keeps the demo."
