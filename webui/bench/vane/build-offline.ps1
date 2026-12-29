# Compatibility entry point. An empty Docker cache requires network access.
param([string]$Tag = 'nexora-vane:local-build')
$ErrorActionPreference = 'Stop'
$context = Join-Path $PSScriptRoot '../../vane-src-ui'
docker build -f (Join-Path $context 'Dockerfile.nexora') -t $Tag $context
if ($LASTEXITCODE -ne 0) { throw 'Vane source build failed' }
