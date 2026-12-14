$ErrorActionPreference = 'Stop'
$package = Join-Path $PSScriptRoot '..\outputs\Windows-x64-cloud'
. (Join-Path $package 'transfer\transfer.ps1')
$root = Join-Path $PSScriptRoot ('dist\transfer-' + [guid]::NewGuid().ToString('N'))
$previous = $env:LOCALAPPDATA
function Select-TeacherFile { return $script:transferPath }
function Read-TeacherPassword { return $script:pass }
function Read-Host { return $script:answer }
function Assert-Transfer($Condition, $Message) { if (!$Condition) { throw $Message } }
function Assert-Rejected($Action) {
    try { Invoke-TeacherTransfer $Action }
    catch { return }
    throw "unexpected success $Action"
}
try {
    $env:LOCALAPPDATA = Join-Path $root 'source'
    $source = Join-Path $env:LOCALAPPDATA 'MicInterpreterCloud'
    [void][IO.Directory]::CreateDirectory($source)
    $script:transferPath = Join-Path $root 'private.micteacher'
    $script:pass = 'short'
    Assert-Rejected Export
    $key = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
    $json = @{origin='https://test.example.workers.dev';key=$key;extra='excluded'} | ConvertTo-Json -Compress
    $fixture = ConvertFrom-SecureString (ConvertTo-SecureString $json -AsPlainText -Force)
    [IO.File]::WriteAllText((Join-Path $source 'teacher.dpapi'), $fixture)
    Assert-Rejected Export
    $password = [char]0x4e2d + [string][guid]::NewGuid() + ' $&^!'
    $script:pass = $password
    Invoke-TeacherTransfer Export
    Assert-Rejected Export
    $encrypted = [IO.File]::ReadAllText($transferPath)
    Assert-Transfer (!$encrypted.Contains($key)) 'plaintext'
    $env:LOCALAPPDATA = Join-Path $root 'destination'
    $dest = Join-Path $env:LOCALAPPDATA 'MicInterpreterCloud\teacher.dpapi'
    $script:pass = $password + 'x'
    Assert-Rejected Import
    $script:pass = $password
    $bytes = [Convert]::FromBase64String($encrypted)
    $bytes[60] = $bytes[60] -bxor 1
    [IO.File]::WriteAllText($transferPath, [Convert]::ToBase64String($bytes))
    Assert-Rejected Import
    Assert-Transfer (![IO.File]::Exists($dest)) 'invalid file installed'
    [IO.File]::WriteAllText($transferPath, $encrypted)
    Invoke-TeacherTransfer Import
    $saved = (Get-Content -LiteralPath $dest -Raw).Trim()
    $parsed = [Net.NetworkCredential]::new('', (ConvertTo-SecureString $saved)).Password | ConvertFrom-Json
    Assert-Transfer ($parsed.key -ceq $key -and $parsed.origin -eq 'https://test.example.workers.dev' -and !$parsed.extra) 'roundtrip'
    Invoke-TeacherTransfer Import
    Assert-Transfer ([IO.File]::ReadAllText($dest) -ceq $saved) 'unexpected rewrite'
    $other = ConvertFrom-SecureString (ConvertTo-SecureString ($json.Replace($key, ('a' * 64))) -AsPlainText -Force)
    [IO.File]::WriteAllText($dest, $other)
    $script:answer = 'no'
    Invoke-TeacherTransfer Import
    Assert-Transfer ([IO.File]::ReadAllText($dest) -ceq $other) 'overwritten'
    $script:answer = 'YES'
    Invoke-TeacherTransfer Import
    $backup = Get-ChildItem -LiteralPath (Split-Path $dest) -Filter '*.bak'
    Assert-Transfer ([IO.File]::ReadAllText($backup.FullName) -ceq $other) 'backup incorrect'
    Assert-Transfer ([Net.NetworkCredential]::new('', (ConvertTo-SecureString ([IO.File]::ReadAllText($dest)))).Password.Contains($key)) 'replacement failed'
    Write-Host 'PASS transfer, validation, tampering, cancellation, backup and replacement'
} finally { $env:LOCALAPPDATA = $previous }
