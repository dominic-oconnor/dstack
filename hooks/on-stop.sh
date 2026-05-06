#!/usr/bin/env bash
# dstack on-stop hook shim. Forwards stdin to the TS dispatcher.
exec node "$(dirname "$0")/dist/cli.js" on-stop
