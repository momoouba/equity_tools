#!/bin/bash
set -e
chown -R 10001:10001 /app/static
chown 10001:10001 /app/config.yaml
exec setpriv --reuid=10001 --regid=10001 --clear-groups --no-new-privs /app/start.sh
