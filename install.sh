#!/bin/sh
set -eu
agy_root=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
agy_mode=install
if [ "${1-}" = '--uninstall' ]; then
  agy_mode=uninstall
  shift
fi

check_node_ver() {
  "$1" -p "const v=process.versions.node.split('.').map(Number);v[0]>22||(v[0]===22&&v[1]>=13)" 2>/dev/null
}

agy_runtime=''
case "$(uname -s)" in
  Darwin) agy_embedded="${ANTIGRAVITY_USER_DATA_DIR:-$HOME/Library/Application Support/Antigravity}/bin/agy-node" ;;
  *) agy_embedded="${ANTIGRAVITY_USER_DATA_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/Antigravity}/bin/agy-node" ;;
esac

if command -v node >/dev/null 2>&1; then
  if [ "$(check_node_ver "$(command -v node)")" = "true" ]; then
    agy_runtime=$(command -v node)
  fi
fi

if [ -z "$agy_runtime" ] && [ -x "$agy_embedded" ]; then
  if [ "$(check_node_ver "$agy_embedded")" = "true" ]; then
    agy_runtime="$agy_embedded"
  fi
fi

if [ -z "$agy_runtime" ]; then
  printf '%s\n' '未找到可用的 Node.js（需要 22.13+），请安装 Node.js 22.13 或更高版本，或先启动一次 Antigravity。' >&2
  exit 1
fi

exec "$agy_runtime" "$agy_root/scripts/$agy_mode.mjs" "$@"
