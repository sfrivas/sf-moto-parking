#!/bin/bash
# Safe default: verify the specified deployment without changing cloud resources.
set -euo pipefail
cd "$(dirname "$0")"
: "${PROJECT_ID:?Set PROJECT_ID to the target Google Cloud project}"
export REGION="${REGION:-us-west1}"
case "${1:---check}" in
  --check) python3 bootstrap.py --check ;;
  --apply)
    python3 bootstrap.py --apply
    python3 configure.py
    bash deploy.sh
    bash schedule.sh
    python3 bootstrap.py --run
    python3 bootstrap.py --check
    ;;
  *) echo 'Usage: bash setup.sh [--check|--apply]' >&2; exit 2 ;;
esac
