#!/bin/sh
# S3-compatible object storage for uploads (SeaweedFS). Internal only: no port is published.
# The API's S3 user can read, write and list objects in one bucket, and nothing else (no other buckets,
# no bucket creation): the storage counterpart of the database's restricted rag_app role.
set -eu
: "${S3_BUCKET:?}" "${S3_ACCESS_KEY_ID:?}" "${S3_SECRET_ACCESS_KEY:?}"

umask 077
cat > /tmp/s3.json <<JSON
{"identities":[{"name":"rag_app",
  "credentials":[{"accessKey":"${S3_ACCESS_KEY_ID}","secretKey":"${S3_SECRET_ACCESS_KEY}"}],
  "actions":["Read:${S3_BUCKET}","Write:${S3_BUCKET}","List:${S3_BUCKET}"]}]}
JSON

weed server -dir=/data -s3 -s3.config=/tmp/s3.json &
pid=$!
trap 'kill -TERM "$pid"' TERM INT

until wget -q -O /dev/null http://127.0.0.1:8333/healthz 2>/dev/null; do sleep 1; done
# Creating an existing bucket is harmless; the healthcheck waits for this marker.
echo "s3.bucket.create -name ${S3_BUCKET}" | weed shell >/dev/null 2>&1 || true
touch /tmp/ready
wait "$pid"
