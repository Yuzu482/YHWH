#!/bin/bash
# Run by wsl.exe --exec. Only the gzip stream goes through stdin.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
unset TAR_OPTIONS GZIP
fail() { echo "WSL transfer: $*" >&2; exit 1; }

digest=$1
size=$2
count=$3
shift 3
[[ $digest =~ ^[0-9a-f]{64}$ && $size =~ ^[1-9][0-9]*$ && $count == "$#" && $# -gt 0 ]] || fail 'invalid batch header'

stage=$(mktemp -d /tmp/pi-kether-install.XXXXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
trap 'exit 1' HUP INT TERM
cd "$stage"
# Read one extra byte so truncation and trailing data both fail before tar.
head -c "$((size+1))" > payload.tar.gz
[[ $(wc -c < payload.tar.gz) -eq $size ]] || fail 'incorrect archive length'
printf '%s  payload.tar.gz\n' "$digest" | sha256sum -c - >/dev/null || fail 'archive checksum mismatch'

mkdir files
cd files
seen=' '
for entry in "$@"; do
  [[ $entry =~ ^([0-9a-f]{64}):([a-z0-9][a-z0-9.-]*)$ ]] || fail 'invalid file descriptor'
  hash=${BASH_REMATCH[1]}
  name=${BASH_REMATCH[2]}
  [[ $seen != *" $name "* ]] || fail 'duplicate file descriptor'
  seen+="$name "
  printf '%s  %s\n' "$hash" "$name"
done > ../SHA256SUMS

tar -xzf ../payload.tar.gz --no-same-owner --no-same-permissions --keep-old-files
shopt -s dotglob nullglob
files=(*)
[[ ${#files[@]} -eq $count ]] || fail 'unexpected file count'
for name in "${files[@]}"; do
  [[ -f $name && ! -L $name ]] || fail 'expected regular files only'
done
sha256sum -c ../SHA256SUMS >/dev/null || fail 'file checksum mismatch'
[[ -f provision-wsl.sh ]] || fail 'missing provisioner'
PI_KETHER_HARDEN_DISTRO=1 /bin/bash "$PWD/provision-wsl.sh" </dev/null
