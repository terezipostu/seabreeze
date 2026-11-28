#!/bin/bash
set -e
pnpm install --frozen-lockfile
pnpm --filter db push
# Rebuild the shared libraries (generated API client / zod types) so the
# artifacts typecheck against the merged OpenAPI spec, not stale .d.ts output.
pnpm run typecheck:libs
