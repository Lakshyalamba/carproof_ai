#!/usr/bin/env bash
set -euo pipefail
tag="carproof-check-$$"
pg_id=""
workspace_id=""
public_id=""
negative_id=""
cleanup_local_test_containers() {
 for test_id in "$negative_id" "$workspace_id" "$pg_id" "$public_id"; do
  if [[ -n "$test_id" ]]; then docker rm -fv "$test_id" >/dev/null 2>&1 || echo "Check test container cleanup: $test_id" >&2; fi
 done
 docker image rm "$tag-portfolio" "$tag-workspace" >/dev/null 2>&1 || echo "Some test tags absent or still in use" >&2
}
trap cleanup_local_test_containers EXIT
trap 'exit 1' TERM INT
for mode in portfolio workspace; do
 docker build -f "Dockerfile.$mode" -t "$tag-$mode" .
done
wait_until_ready() {
 for ((attempt=0; attempt<60; attempt++)); do
   if "$@" >/dev/null 2>&1; then return 0; fi
   sleep 1
 done
 echo "Startup check failed: $1" >&2
 return 1
}
public_id=$(docker run -d --memory 512m -p 127.0.0.1::3001 "$tag-portfolio")
binding=$(docker port "$public_id" 3001/tcp)
if [[ ! $binding =~ ^127\.0\.0\.1:([1-9][0-9]{0,4})$ ]] || (( BASH_REMATCH[1] > 65535 )); then
  echo "Portfolio test port is not bound exclusively to IPv4 loopback" >&2
  exit 1
fi
endpoint="http://$binding"
loopback_ready() {
  local status
  status=$(curl -q --noproxy '*' --proto '=http' --silent --show-error --max-time 2 \
    --output /dev/null --write-out '%{http_code}' "$endpoint/api/ready") &&
    [[ $status == 200 ]]
}
wait_until_ready loopback_ready
NO_PROXY=127.0.0.1 no_proxy=127.0.0.1 PORTFOLIO_BASE_URL="$endpoint" npm run evaluate:portfolio
negative_id=$(docker run -d --network none --tmpfs /app/portfolio-data "$tag-portfolio")
stopped() {
  [[ $(docker inspect -f '{{.State.Status}}' "$negative_id") == exited ]]
}
wait_until_ready stopped
failure=$(docker logs "$negative_id" 2>&1)
[[ $(docker wait "$negative_id") == 1 && $failure == *PUBLIC_FIXTURES* && $failure != *listening* ]]
echo "Missing fixtures rejected before listening"
pg_id=$(docker run -d --network none --tmpfs /var/lib/postgresql/data -e POSTGRES_HOST_AUTH_METHOD=trust pgvector/pgvector@sha256:e6d8e5e37ceb25639628e11ca011b90ff6f2b7beb9c2698b2575f3b0038a4c30)
wait_until_ready docker exec "$pg_id" pg_isready -h 127.0.0.1 -U postgres
workspace_id=$(docker run -d --network container:"$pg_id" --memory 512m -e DATABASE_URL=postgresql://postgres@127.0.0.1:5432/postgres -e NEON_AUTH_BASE_URL=https://auth.invalid -e NEON_AUTH_COOKIE_SECRET=synthetic-only-synthetic-only-synthetic-only -e PDF_STORAGE=local "$tag-workspace")
wait_until_ready docker exec "$workspace_id" node -e 'fetch("http://127.0.0.1:3001/api/ready",{signal:AbortSignal.timeout(1500)}).then(r=>process.exit(+!r.ok))'
docker exec "$pg_id" psql -X -U postgres -v ON_ERROR_STOP=1 -c "
 SELECT 1 / (current_database()='postgres' AND current_user='postgres'
 AND EXISTS (SELECT FROM pg_extension WHERE extname='vector')
 AND (SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND indexname IN
 ('extraction_jobs_pending','extraction_jobs_expired','extraction_jobs_owner','extraction_jobs_case','storage_cleanup_due','storage_cleanup_expired','app_documents_file'))=7)::int;"
docker exec "$workspace_id" node --input-type=module -e 'import assert from "node:assert/strict";for (const path of ["live","ready","cases","cases/mileage","documents/mileage-service/file"]){const r=await fetch("http://127.0.0.1:3001/api/"+path);console.log(path,r.status);assert.equal(r.status,path.startsWith("cases")||path.startsWith("documents")?401:200)}'
docker exec "$workspace_id" node --import tsx scripts/verify-jobs.ts
echo "Disposable workspace checks passed"
