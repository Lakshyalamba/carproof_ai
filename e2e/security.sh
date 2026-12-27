#!/usr/bin/env bash
set -euo pipefail
# Only the checked-out tree, never local ignored files or Git credentials.
snapshot=$(mktemp -d)
trap 'rm -rf "$snapshot"' EXIT
git ls-files -z --cached --others --exclude-standard | tar -cf - --null -T - | tar xf - -C "$snapshot"
docker run --rm --user "$(id -u):$(id -g)" --network none -v "$snapshot:/src:ro" zricethezav/gitleaks@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f dir /src --redact --no-banner
docker run --rm --user "$(id -u):$(id -g)" --network none -v "$snapshot:/repo:ro" -w /repo rhysd/actionlint@sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667 .github/workflows/*.yml
workflow=.github/workflows/release-verification.yml
grep -qx 'permissions:' "$workflow"
grep -qx '  contents: read' "$workflow"
if grep -Eq 'pull_request_target|: write|write-all|secrets\.|persist-credentials: true' "$workflow" ||
   grep 'uses:' "$workflow" | grep -Ev '@[0-9a-f]{40}( |$)'; then
  echo 'Review permissions, triggers and action pins' >&2
  exit 1
fi
