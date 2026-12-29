$ErrorActionPreference = 'Stop'
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$refs = @('System.Drawing.dll', 'System.Web.Extensions.dll', (Join-Path $framework 'WPF\UIAutomationClient.dll'), (Join-Path $framework 'WPF\UIAutomationTypes.dll'), (Join-Path $framework 'WPF\WindowsBase.dll'))
$compilerArgs = @('/nologo', '/target:exe', '/platform:x64', ('/out:' + (Join-Path $PSScriptRoot 'SarnixDesktopHost.exe')))
foreach ($reference in $refs) { $compilerArgs += '/r:' + $reference }
$compilerArgs += Join-Path $PSScriptRoot 'DesktopHost.cs'
& (Join-Path $framework 'csc.exe') @compilerArgs
if ($LASTEXITCODE -ne 0) { throw 'Desktop host compilation failed.' }
