#!/bin/sh
set -eu
cd /home/vane
if [ "${VANE_MANUAL:-0}" = 1 ]; then
    if [ ! -e data/.iishko-initialized ]; then
        cp /lab/config.json data/config.json
        touch data/.iishko-initialized
    fi
else
    cp /lab/config.json data/config.json
fi
cat /lab/engines.yml > /etc/searxng/settings.yml
printf '\nserver:\n  secret_key: "%s"\n' "$(cat /proc/sys/kernel/random/uuid)" >> /etc/searxng/settings.yml
exec /home/vane/entrypoint.sh
