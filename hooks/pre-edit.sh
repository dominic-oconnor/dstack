#!/usr/bin/env bash
# dstack pre-edit hook shim. Forwards stdin to the TS dispatcher.
exec node "$(dirname "$0")/dist/cli.js" pre-edit
