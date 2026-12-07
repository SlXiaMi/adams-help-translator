param(
    [Parameter(Mandatory)]
    [ValidateSet('Setup', 'Recover')]
    [string]$Action,
    [switch]$F1
)

$ErrorActionPreference = 'Stop'
$serverPath = Join-Path $PSScriptRoot 'server.js'
$launcherPath = Join-Path $PSScriptRoot 'launch_server.vbs'
$pidPath = Join-Path $PSScriptRoot 'server.pid'
$helpRoot = Split-Path -Parent $PSScriptRoot

function Find-Node {
    $node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue |
        Select-Object -First 1
    $nodePath = if ($node) {
        $node.Source
    } else {
        Join-Path (Split-Path -Parent $helpRoot) 'Win64\node.exe'
    }
    if (!(Test-Path -LiteralPath $nodePath -PathType Leaf)) {
        throw 'Node.js 18 or newer was not found in PATH or the Adams Win64 directory.'
    }
    $versionText = (& $nodePath --version | Select-Object -First 1)
    if ($versionText -notmatch '^v?(\d+)\.') { throw 'Could not determine the Node.js version.' }
    if ([int]$Matches[1] -lt 18) { throw 'Image translation requires Node.js 18 or newer.' }
    return $nodePath
}

function Stop-ManagedServer {
    # Match the complete command created by the launcher, even if its PID record
    # was lost. A port or a process name alone does not identify this instance.
    $escapedPath = [regex]::Escape($serverPath)
    $command = '^\s*(?:"[^"]+"|\S+)\s+(?:"{0}"|{0})\s*$' -f $escapedPath
    Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | ForEach-Object {
        if ($_.CommandLine -match $command) {
            $instance = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue
            if ($instance -and [Math]::Abs(($instance.StartTime - $_.CreationDate).TotalSeconds) -lt 1) {
                Stop-Process -InputObject $instance -Force
                if (!$instance.WaitForExit(5000)) { throw 'The existing service did not stop.' }
            }
        }
    }
    if (Test-Path -LiteralPath $pidPath) { Remove-Item -LiteralPath $pidPath }
}

function Wait-ForService($instance, $port) {
    $healthUrl = "http://127.0.0.1:$port/__health"
    for ($attempt = 0; $attempt -lt 20 -and !$instance.HasExited; $attempt++) {
        try {
            $response = Invoke-WebRequest -Uri $healthUrl -UseBasicParsing -TimeoutSec 1 -MaximumRedirection 0
            if ($response.StatusCode -eq 200 -and
                $response.Headers['X-Adams-Help-Translator'] -eq '1' -and
                $response.Headers['X-Adams-Help-Pid'] -eq [string]$instance.Id) {
                return
            }
        } catch {
            # The child may still be starting.
        }
        Start-Sleep -Milliseconds 200
    }
    throw "Could not verify this installation's service on port $port. Check server.log and whether the port is in use."
}

function Remove-OwnShortcut($shell, $shortcutPath) {
    if ((Test-Path -LiteralPath $shortcutPath -PathType Leaf) -and
        $shell.CreateShortcut($shortcutPath).TargetPath -eq $launcherPath) {
        Remove-Item -LiteralPath $shortcutPath
    }
}

function Remove-LegacyStartupTask {
    try {
        $task = Get-ScheduledTask -TaskName 'AdamsHelpTranslator' -TaskPath '\' -ErrorAction SilentlyContinue
        if ($task) {
            if ($task.State -eq 'Running') { $task | Stop-ScheduledTask }
            $task | Unregister-ScheduledTask -Confirm:$false
        }
    } catch {
        Write-Warning 'Could not remove the old AdamsHelpTranslator scheduled task.'
    }
}

$instance = $null
$setupReady = $false
$setupLock = New-Object Threading.Mutex($false, 'Local\AdamsHelpTranslatorSetup')
$hasLock = $false
try {
    try { $hasLock = $setupLock.WaitOne(0) }
    catch [Threading.AbandonedMutexException] { $hasLock = $true }
    if (!$hasLock) { throw 'Another Adams Help Translator setup or recovery is already running.' }

    if (!(Test-Path -LiteralPath (Join-Path $helpRoot 'master.htm') -PathType Leaf)) {
        throw 'Put the tool in the translation subdirectory of the Adams help folder containing master.htm.'
    }
    $nodePath = Find-Node
    $shell = New-Object -ComObject WScript.Shell
    $startup = [Environment]::GetFolderPath('Startup')
    $shortcutPath = Join-Path $startup 'AdamsHelpTranslator.lnk'
    $legacyShortcut = Join-Path $startup 'launch_server.lnk'

    if ($Action -eq 'Recover') {
        & $nodePath (Join-Path $PSScriptRoot 'recover.js')
        if ($LASTEXITCODE -ne 0) { throw 'Could not recover the help files.' }
        Remove-OwnShortcut $shell $shortcutPath
        Remove-OwnShortcut $shell $legacyShortcut
        Stop-ManagedServer
        Remove-LegacyStartupTask
        Write-Host 'Recovery complete.'
        exit 0
    }

    $port = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'config.json') -Raw | ConvertFrom-Json).port
    if ($port -isnot [int] -or $port -lt 1 -or $port -gt 65535) { throw 'Invalid port in config.json.' }
    if ((Test-Path -LiteralPath $shortcutPath -PathType Leaf) -and
        $shell.CreateShortcut($shortcutPath).TargetPath -ne $launcherPath) {
        throw 'The startup shortcut points to another Adams Help Translator installation.'
    }
    Stop-ManagedServer
    $arguments = '"' + $serverPath + '"'
    $instance = Start-Process -FilePath $nodePath -ArgumentList $arguments -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru
    Wait-ForService $instance $port

    $launcher = @(
        'Set ws = CreateObject("WScript.Shell")'
        ('ws.Run """{0}"" ""{1}""", 0, False' -f $nodePath, $serverPath)
    )
    Set-Content -LiteralPath $launcherPath -Value $launcher -Encoding Unicode
    $shortcut = $shell.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = $launcherPath
    $shortcut.WorkingDirectory = $PSScriptRoot
    $shortcut.Save()
    $setupReady = $true
    Remove-OwnShortcut $shell $legacyShortcut
    Remove-LegacyStartupTask

    if ($F1) {
        & $nodePath (Join-Path $PSScriptRoot 'inject.js')
        if ($LASTEXITCODE -ne 0) { throw 'The browser entry is ready, but F1 setup failed. Check permissions or run recover.bat to revert partial changes.' }
    }

    Write-Host "Setup complete! Open http://localhost:$port/ in Edge."
    if ($F1) { Write-Host 'Adams F1 redirection is enabled.' }
    exit 0
} catch {
    if ($instance -and !$instance.HasExited -and !$setupReady) {
        Stop-Process -InputObject $instance -Force -ErrorAction SilentlyContinue
    }
    [Console]::Error.WriteLine('[ERROR] ' + $_.Exception.Message)
    exit 1
} finally {
    if ($hasLock) { $setupLock.ReleaseMutex() }
    $setupLock.Dispose()
}
