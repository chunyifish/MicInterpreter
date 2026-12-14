param([ValidateSet('Export','Import')][string]$Mode)
$ErrorActionPreference = 'Stop'

function Invoke-TeacherCrypto([string]$Action, [string]$Password, [string]$Value) {
    $start = New-Object System.Diagnostics.ProcessStartInfo
    $start.FileName = Join-Path $PSScriptRoot '..\MicInterpreterCloud.exe'
    $start.Arguments = '"' + (Join-Path $PSScriptRoot 'transfer.cjs') + '"'
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.EnvironmentVariables['ELECTRON_RUN_AS_NODE'] = '1'
    $start.RedirectStandardInput = $true
    $start.RedirectStandardOutput = $true
    $process = [Diagnostics.Process]::Start($start)
    try {
        $inputBytes = [Text.Encoding]::UTF8.GetBytes((@{mode=$Action; password=$Password; value=$Value} | ConvertTo-Json -Compress))
        $process.StandardInput.BaseStream.Write($inputBytes, 0, $inputBytes.Length)
        $process.StandardInput.Close()
        $result = $process.StandardOutput.ReadToEnd()
        $process.WaitForExit()
        if ($process.ExitCode -ne 0 -or !$result) {
            if ($Action -eq 'Import') { throw '移轉密碼錯誤或檔案損壞，未更動教師憑證。' }
            throw '匯出失敗，請確認教師憑證有效且雲端版資料夾完整。'
        }
        return $result
    } finally { $process.Dispose() }
}

function Read-TeacherPassword([string]$Prompt) {
    $secret = Read-Host $Prompt -AsSecureString
    try { return [Net.NetworkCredential]::new('', $secret).Password }
    finally { $secret.Dispose() }
}

function Select-TeacherFile([string]$Action) {
    Add-Type -AssemblyName System.Windows.Forms
    if ($Action -eq 'Export') {
        $dialog = New-Object Windows.Forms.SaveFileDialog
        $dialog.Title = '選擇移轉檔儲存位置，請放在程式資料夾以外'
        $dialog.FileName = '雲端教室-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.micteacher'
    } else {
        $dialog = New-Object Windows.Forms.OpenFileDialog
        $dialog.Title = '選擇原電腦匯出的教師憑證'
    }
    $dialog.Filter = '教師憑證移轉檔 (*.micteacher)|*.micteacher'
    $dialog.InitialDirectory = [Environment]::GetFolderPath('DesktopDirectory')
    try {
        if ($dialog.ShowDialog() -eq 'OK') { return $dialog.FileName }
    } finally { $dialog.Dispose() }
}

function Invoke-TeacherTransfer([string]$Action) {
    $dir = Join-Path $env:LOCALAPPDATA 'MicInterpreterCloud'
    $file = Join-Path $dir 'teacher.dpapi'
    if ($Action -eq 'Export') {
        if (![IO.File]::Exists($file)) { throw '找不到教師憑證。請在已授權的原電腦執行匯出。' }
        $secure = ConvertTo-SecureString ([IO.File]::ReadAllText($file).Trim())
        $source = [Net.NetworkCredential]::new('', $secure).Password
        Write-Host '匯出雲端教師憑證，不含 Gemini 金鑰。請將移轉檔與密碼分開保管。'
        $path = Select-TeacherFile $Action
        if (!$path) { return }
        if ([IO.Path]::GetExtension($path) -ne '.micteacher' -or [IO.File]::Exists($path)) { throw '請選擇新的 .micteacher 檔名，不會覆寫舊檔。' }
        $password = Read-TeacherPassword '設定移轉密碼（至少 12 個字元，請使用獨立長密碼）'
        if ($password.Trim().Length -lt 12) { throw '密碼過短，請重新匯出。' }
        if (!$password.Equals((Read-TeacherPassword '再輸入一次移轉密碼'))) { throw '兩次輸入不同，未建立檔案。' }
        $encrypted = Invoke-TeacherCrypto Export $password $source
        $stream = [IO.File]::Open($path, 'CreateNew', 'Write')
        try {
            $bytes = [Text.Encoding]::ASCII.GetBytes($encrypted)
            $stream.Write($bytes, 0, $bytes.Length)
        } finally { $stream.Dispose() }
        Write-Host "已匯出至 $path"
        return
    }

    Write-Host '僅在自己的電腦匯入可信來源的移轉檔。'
    $path = Select-TeacherFile $Action
    if (!$path) { return }
    if ([IO.Path]::GetExtension($path) -ne '.micteacher' -or (Get-Item -LiteralPath $path).Length -gt 4096) { throw '請選擇有效的 .micteacher 檔。' }
    $password = Read-TeacherPassword '輸入原電腦匯出時設定的移轉密碼'
    $json = Invoke-TeacherCrypto Import $password ([IO.File]::ReadAllText($path))
    Write-Host ('雲端教室 ' + ($json | ConvertFrom-Json).origin)
    $replace = [IO.File]::Exists($file)
    if ($replace) {
        try {
            $old = ConvertTo-SecureString ([IO.File]::ReadAllText($file).Trim())
            $current = [Net.NetworkCredential]::new('', $old).Password | ConvertFrom-Json
            $incoming = $json | ConvertFrom-Json
            if ($current.key -ceq $incoming.key -and $current.origin -ceq $incoming.origin) {
                Write-Host '本機已有相同教師憑證，不需更新。'
                return
            }
        } catch { Write-Host '無法讀取原有教師憑證。' }
        if ((Read-Host '本機已有教師憑證。確定要備份並替換嗎？輸入 YES 才會替換') -cne 'YES') { return }
    }
    $protected = ConvertFrom-SecureString (ConvertTo-SecureString $json -AsPlainText -Force)
    [void][IO.Directory]::CreateDirectory($dir)
    $temp = Join-Path $dir ([IO.Path]::GetRandomFileName())
    try {
        [IO.File]::WriteAllText($temp, $protected, [Text.Encoding]::ASCII)
        if ($replace) {
            $backup = $file + '.' + [guid]::NewGuid().ToString('N') + '.bak'
            [IO.File]::Replace($temp, $file, $backup)
            Write-Host "原憑證已備份至 $backup"
        } else { [IO.File]::Move($temp, $file) }
    } finally { if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) } }
    Write-Host '已匯入。請開啟雲端版，按「開啟手機口譯」測試 QR Code。Gemini 金鑰請另行輸入。'
}

if ($Mode) {
    try { Invoke-TeacherTransfer $Mode }
    catch {
        if ($_.Exception -is [Management.Automation.RuntimeException] -and $_.FullyQualifiedErrorId -eq $_.Exception.Message) {
            Write-Host $_.Exception.Message
        } else { Write-Host '操作失敗，請確認使用原 Windows 帳戶、資料夾完整且可讀寫。' }
        exit 1
    }
}
