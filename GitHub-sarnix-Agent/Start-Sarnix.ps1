$ErrorActionPreference = 'Stop'
$sarnixNodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
$sarnixNode = if ($sarnixNodeCommand) { $sarnixNodeCommand.Source } else { $null }
if (-not $sarnixNode) {
    $sarnixRuntimeRoots = Get-ChildItem -LiteralPath 'C:\Program Files\WindowsApps' -Directory -Filter 'OpenAI.CodexPrimaryRuntime*' -ErrorAction SilentlyContinue
    foreach ($sarnixRuntime in $sarnixRuntimeRoots) {
        $sarnixCandidate = Join-Path $sarnixRuntime.FullName 'dependencies\node\bin\node.exe'
        if (Test-Path -LiteralPath $sarnixCandidate) { $sarnixNode = $sarnixCandidate; break }
    }
}
if (-not $sarnixNode) { Write-Host 'Install Node.js 22 or newer from https://nodejs.org and run again.'; exit 1 }
Set-Location -LiteralPath $PSScriptRoot
& $sarnixNode (Join-Path $PSScriptRoot 'server.mjs') @args
exit $LASTEXITCODE
