#!/bin/sh
set -eu
cd /home/vane
test -s data/config.json
cat /lab/engines.yml > /etc/searxng/settings.yml
printf '\nserver:\n  secret_key: "%s"\n' "$(cat /proc/sys/kernel/random/uuid)" >> /etc/searxng/settings.yml
exec /home/vane/entrypoint.sh
