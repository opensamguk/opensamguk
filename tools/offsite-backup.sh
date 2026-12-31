#!/usr/bin/env bash
set -Eeuo pipefail
export LC_ALL=C.UTF-8
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'
umask 077

# T2-15/AC-M2-09. backup.sh가 만든 백업을 공개 열쇠로 잠가 서버 밖 S3 호환 보관소(R2)에 한 벌 더 둔다.
# 푸는 개인 열쇠는 서버에 두지 않는다. 보관소에 이미 있는 백업은 건너뛰므로 한 번 빠져도 다음 실행이 채운다.
# 처리방침은 백업을 최대 7일 보관한다고 약속한다. 만든 지 이틀 안의 것만 올리고 보관소가 나흘 뒤 지운다(삭제 지연 하루).
reason=INTERNAL work= webhook=
fail() { reason=$1; exit 1; }
# 어디서 멈추든 실패는 여기 한 곳에서 알린다. 본문에는 실패 이름만 싣는다.
finish() {
  local status=$?
  trap - EXIT
  [[ -z "$work" ]] || rm -rf -- "$work" || true
  if [[ "$status" -ne 0 ]]; then
    printf 'failed %s\n' "$reason" >&2
    if [[ -n "$webhook" ]]; then
      printf 'url = "%s"\ndata = "{\\"content\\":\\"오픈삼국 서버 밖 백업 실패: %s\\"}"\n' "$webhook" "$reason" |
        curl --config - --silent --fail --output /dev/null --max-time 20 --header 'content-type: application/json' || printf 'failed ALERT\n' >&2
    fi
  fi
  exit "$status"
}
trap finish EXIT

backup_dir= certificate= config=
while [[ $# -gt 0 ]]; do
  [[ $# -ge 2 && -n "$2" ]] || fail ARGUMENT
  case "$1" in
    --backup-dir) backup_dir=$2 ;;
    --certificate) certificate=$2 ;;
    --config) config=$2 ;;
    *) fail ARGUMENT ;;
  esac
  shift 2
done
[[ -d "$backup_dir" && -f "$certificate" && -f "$config" ]] || fail ARGUMENT

# 설정은 실행하지 않고 정해진 줄만 읽는다. 값은 화면과 명령 인자에 싣지 않는다.
endpoint= bucket= key_id= secret=
while IFS='=' read -r name value || [[ -n "$name" ]]; do
  value=${value%$'\r'}
  case "$name" in
    ENDPOINT) endpoint=$value ;;
    BUCKET) bucket=$value ;;
    ACCESS_KEY_ID) key_id=$value ;;
    SECRET_ACCESS_KEY) secret=$value ;;
    ALERT_WEBHOOK) [[ "$value" =~ ^https://discord\.com/api/webhooks/[0-9]+/[A-Za-z0-9_-]+$ || "$value" =~ ^http://127\.0\.0\.1:[0-9]+/[a-z0-9/-]+$ ]] || fail CONFIG; webhook=$value ;;
    ''|'#'*) ;;
    *) fail CONFIG ;;
  esac
done <"$config"
[[ "$endpoint" =~ ^https://[a-z0-9.-]+$ || "$endpoint" =~ ^http://127\.0\.0\.1:[0-9]+$ ]] || fail CONFIG
[[ "$bucket" =~ ^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$ ]] || fail CONFIG
[[ "$key_id" =~ ^[A-Za-z0-9]+$ && "$secret" =~ ^[A-Za-z0-9/+=]+$ ]] || fail CONFIG
openssl x509 -in "$certificate" -noout 2>/dev/null || fail CERTIFICATE

work=$(mktemp -d "$backup_dir/.offsite-XXXXXXXX") || fail WORK
trap 'fail INTERRUPTED' INT TERM

# 접속 열쇠는 표준 입력으로 넘겨 프로세스 목록에 보이지 않게 한다.
request() {
  printf 'user = "%s:%s"\n' "$key_id" "$secret" |
    curl --config - --silent --aws-sigv4 'aws:amz:auto:s3' --proto '=https,http' --connect-timeout 20 --max-time 900 \
      --output "$work/response" --write-out '%{http_code}' "$@"
}
digest() { sha256sum <"$1" | cut -d ' ' -f 1; }
empty=e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855

sent=0 kept=0 newest=0 now=$(date -u +%s)
for manifest in "$backup_dir"/backup-*.manifest.json; do
  [[ -f "$manifest" && ! -L "$manifest" ]] || continue
  name=$(basename -- "$manifest" .manifest.json)
  [[ "$name" =~ ^backup-[0-9]{8}t[0-9]{6}z-[0-9a-f]{32}$ ]] || continue
  created=$(sed -n 's/^"createdUnix":\([0-9]\{1,12\}\),$/\1/p' "$manifest")
  [[ -n "$created" ]] || fail MANIFEST
  [[ "$created" -ge $((now - 2*86400)) ]] || continue
  [[ "$created" -le "$newest" ]] || newest=$created
  dump="$backup_dir/$name.dump"
  [[ -f "$dump" && ! -L "$dump" ]] || fail DUMP_MISSING
  url="$endpoint/$bucket/$name.tar.cms"

  status=$(request --head --header "x-amz-content-sha256: $empty" "$url") || fail CONNECT
  if [[ "$status" == 200 ]]; then kept=$((kept + 1)); continue; fi
  [[ "$status" == 404 ]] || fail "HEAD_$status"

  # 깨진 백업을 올리지 않는다.
  expected=$(sed -n 's/^"sha256":"\([0-9a-f]\{64\}\)",$/\1/p' "$manifest")
  [[ -n "$expected" && "$(digest "$dump")" == "$expected" ]] || fail DUMP_HASH
  tar -C "$backup_dir" -c -- "$name.dump" "$name.manifest.json" >"$work/pair.tar" || fail PACK
  openssl cms -encrypt -binary -aes-256-gcm -outform DER -in "$work/pair.tar" -out "$work/pair.cms" "$certificate" || fail ENCRYPT
  rm -f -- "$work/pair.tar"

  sealed=$(digest "$work/pair.cms")
  status=$(request --upload-file "$work/pair.cms" --header 'content-type: application/octet-stream' \
    --header "x-amz-content-sha256: $sealed" "$url") || fail CONNECT
  [[ "$status" == 200 ]] || fail "PUT_$status"
  # 올린 것을 다시 받아 같은지 본다.
  status=$(request --header "x-amz-content-sha256: $empty" "$url") || fail CONNECT
  [[ "$status" == 200 && "$(digest "$work/response")" == "$sealed" ]] || fail VERIFY
  sent=$((sent + 1))
done
# 매일 백업이 끝난 뒤에 돈다. 새 백업이 없으면 그날 백업이 실패한 것이다.
[[ "$newest" -ge $((now - 20*3600)) ]] || fail STALE_BACKUP
printf 'ok sent=%s kept=%s\n' "$sent" "$kept"
