# Course Files Downloader: turns Word, PowerPoint and Excel files into PDF with the Office installed on
# this computer, so the result looks like "Save as PDF". The browser starts this script when the
# extension needs it and talks to it through standard input and output (native messaging); nothing
# listens on the network and no file leaves the computer.
#
# Every message is a 4-byte length followed by JSON. Files travel in pieces, in both directions.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$WarningPreference = 'SilentlyContinue'

$Chunk = 512KB                    # the browser accepts at most 1 MB per message from here
$MaxBytes = 1GB
$TimeoutSeconds = 300             # per file; a file Office cannot finish must not block the rest
$WordTypes = 'doc', 'docx', 'docm', 'rtf'
$SlideTypes = 'ppt', 'pptx', 'pptm', 'pps', 'ppsx'
$SheetTypes = 'xls', 'xlsx', 'xlsm'

$stdin = [Console]::OpenStandardInput()
$stdout = [Console]::OpenStandardOutput()

$script:word = $null
$script:slides = $null
$script:excel = $null
$script:owned = @{}               # process ids of the Office programs started here
$script:restore = @{}             # the user's Office settings that were changed for the conversion

function Read-Exactly([int]$count) {
    $buffer = New-Object byte[] $count
    $at = 0
    while ($at -lt $count) {
        $read = $stdin.Read($buffer, $at, $count - $at)
        if ($read -le 0) { return $null }
        $at += $read
    }
    , $buffer
}

function Read-Message {
    $head = Read-Exactly 4
    if ($null -eq $head) { return $null }
    $length = [BitConverter]::ToInt32($head, 0)
    if ($length -le 0 -or $length -gt 2MB) { return $null }
    $body = Read-Exactly $length
    if ($null -eq $body) { return $null }
    [Text.Encoding]::UTF8.GetString($body) | ConvertFrom-Json
}

function Send-Json([string]$json) {
    $body = [Text.Encoding]::UTF8.GetBytes($json)
    $stdout.Write([BitConverter]::GetBytes([int]$body.Length), 0, 4)
    $stdout.Write($body, 0, $body.Length)
    $stdout.Flush()
}

function Send-Message($message) { Send-Json (ConvertTo-Json -Compress -InputObject $message) }

function Test-Office([string]$program) { Test-Path "Registry::HKEY_CLASSES_ROOT\$program.Application\CurVer" }

# Starts an Office program, noting whether it is a new process (PowerPoint joins one that is open).
function Start-Office([string]$program, [string]$processName) {
    $before = @(Get-Process $processName -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
    $application = New-Object -ComObject "$program.Application"
    $new = @(Get-Process $processName -ErrorAction SilentlyContinue | Where-Object { $before -notcontains $_.Id })
    if ($new.Count -eq 1) { $script:owned[$program] = $new[0].Id }
    $application
}

function Test-Alive($application) {
    if ($null -eq $application) { return $false }
    try { $null = $application.Version; $true } catch { $false }
}

function Get-Word {
    if (-not (Test-Alive $script:word)) {
        $script:owned.Remove('Word')
        $script:word = Start-Office 'Word' 'WINWORD'
        $script:word.Visible = $false
        $script:word.DisplayAlerts = 0          # never stop at a question nobody can see
        $script:word.AutomationSecurity = 3     # macros in received files never run
        $script:restore.links = $script:word.Options.UpdateLinksAtOpen
        $script:word.Options.UpdateLinksAtOpen = $false
    }
    $script:word
}

function Get-Slides {
    if (-not (Test-Alive $script:slides)) {
        $script:owned.Remove('PowerPoint')
        $script:slides = Start-Office 'PowerPoint' 'POWERPNT'
        $script:restore.security = $script:slides.AutomationSecurity
        $script:restore.alerts = $script:slides.DisplayAlerts
        $script:slides.AutomationSecurity = 3
        $script:slides.DisplayAlerts = 1
    }
    $script:slides
}

function Get-Excel {
    if (-not (Test-Alive $script:excel)) {
        $script:owned.Remove('Excel')
        $script:excel = Start-Office 'Excel' 'EXCEL'
        $script:excel.Visible = $false
        $script:excel.DisplayAlerts = $false
        $script:excel.AutomationSecurity = 3
    }
    $script:excel
}

function Convert-WithExcel([string]$source, [string]$target) {
    $excel = Get-Excel
    # no link updates, read only; the wrong password makes a protected file fail instead of asking
    $book = $excel.Workbooks.Open($source, 0, $true, [Type]::Missing, 'no-password')
    try {
        $book.ExportAsFixedFormat(0, $target)
    } finally {
        $book.Close($false)
    }
}

function Convert-WithWord([string]$source, [string]$target) {
    $word = Get-Word
    # a wrong password on purpose: a protected file fails at once instead of showing a prompt
    $document = $word.Documents.Open($source, $false, $true, $false, 'no-password')
    try {
        # PDF, print quality, whole document, bookmarks from headings, tagged
        $document.ExportAsFixedFormat($target, 17, $false, 0, 0, 1, 1, 0, $true, $true, 1, $true, $true, $false)
    } finally {
        $document.Close($false)
    }
}

function Convert-WithPowerPoint([string]$source, [string]$target) {
    $powerpoint = Get-Slides
    # read only, no window; the password after the name makes a protected file fail instead of asking
    $presentation = $powerpoint.Presentations.Open("${source}::no-password::", -1, 0, 0)
    try {
        $presentation.SaveAs($target, 32) # ppSaveAsPDF
    } finally {
        $presentation.Close()
    }
}

# Newer Office files are zip archives; with a password they are wrapped in the old container instead.
function Test-Protected([string]$path, [string]$type) {
    if ($type -notin 'docx', 'docm', 'pptx', 'pptm', 'ppsx', 'xlsx', 'xlsm') { return $false }
    $stream = [IO.File]::OpenRead($path)
    try {
        $head = New-Object byte[] 4
        $null = $stream.Read($head, 0, 4)
        [BitConverter]::ToString($head) -eq 'D0-CF-11-E0'
    } finally { $stream.Dispose() }
}

# Closes the Office program if Office stays busy too long, which makes the waiting call fail.
function Start-Watchdog([string]$program) {
    $watch = [PowerShell]::Create()
    $null = $watch.AddScript({
        param($owned, $program, $seconds, $state)
        Start-Sleep -Seconds $seconds
        if ($owned.ContainsKey($program)) {
            $state.fired = $true
            Stop-Process -Id $owned[$program] -Force
        }
    }).AddArgument($script:owned).AddArgument($program).AddArgument($TimeoutSeconds)
    $state = [hashtable]::Synchronized(@{ fired = $false })
    $null = $watch.AddArgument($state)
    $null = $watch.BeginInvoke()
    @{ shell = $watch; state = $state }
}

function Convert-File($job) {
    $program = if ($job.ext -in $WordTypes) { 'Word' } elseif ($job.ext -in $SheetTypes) { 'Excel' } else { 'PowerPoint' }
    if (-not (Test-Office $program)) { return "no-$($program.ToLower())" }
    if (Test-Protected $job.source $job.ext) { return 'protected' }

    # the program is started first, so the watchdog knows which process it may close
    try {
        if ($program -eq 'Word') { $null = Get-Word } elseif ($program -eq 'Excel') { $null = Get-Excel } else { $null = Get-Slides }
    } catch { return 'failed' }
    $watch = Start-Watchdog $program
    try {
        if ($program -eq 'Word') { Convert-WithWord $job.source $job.target }
        elseif ($program -eq 'Excel') { Convert-WithExcel $job.source $job.target }
        else { Convert-WithPowerPoint $job.source $job.target }
        if (Test-Path -LiteralPath $job.target) { $null } else { 'failed' }
    } catch {
        if ($watch.state.fired) { 'timeout' }
        elseif ("$($_.Exception.Message)" -match 'password|كلمة المرور|كلمة مرور') { 'protected' }
        else { 'failed' }
    } finally {
        $watch.shell.Stop()
        $watch.shell.Dispose()
    }
}

function Send-File([string]$id, [string]$path) {
    $stream = [IO.File]::OpenRead($path)
    try {
        $buffer = New-Object byte[] $Chunk
        do {
            $count = $stream.Read($buffer, 0, $buffer.Length)
            $last = if ($stream.Position -ge $stream.Length) { 'true' } else { 'false' }
            Send-Json ('{"type":"pdf","id":"' + $id + '","last":' + $last + ',"chunk":"' + [Convert]::ToBase64String($buffer, 0, $count) + '"}')
        } while ($last -eq 'false')
    } finally { $stream.Dispose() }
}

function Stop-Office {
    if (Test-Alive $script:word) {
        try {
            if ($script:restore.ContainsKey('links')) { $script:word.Options.UpdateLinksAtOpen = $script:restore.links }
            # a document the user opened meanwhile keeps the program running
            if ($script:word.Documents.Count -eq 0) { $script:word.Quit([ref]0) } else { $script:word.Visible = $true }
        } catch { }
    }
    if (Test-Alive $script:slides) {
        try {
            $script:slides.AutomationSecurity = $script:restore.security
            $script:slides.DisplayAlerts = $script:restore.alerts
            if ($script:owned.ContainsKey('PowerPoint') -and $script:slides.Presentations.Count -eq 0) { $script:slides.Quit() }
        } catch { }
    }
    if (Test-Alive $script:excel) {
        try { if ($script:excel.Workbooks.Count -eq 0) { $script:excel.Quit() } else { $script:excel.Visible = $true } } catch { }
    }
    foreach ($application in $script:word, $script:slides, $script:excel) {
        if ($application) { try { $null = [Runtime.InteropServices.Marshal]::FinalReleaseComObject($application) } catch { } }
    }
    $script:word = $script:slides = $script:excel = $null
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
}

function Remove-Job($job) {
    if (-not $job) { return }
    if ($job.stream) { $job.stream.Dispose() }
    Remove-Item -LiteralPath $job.folder -Recurse -Force -ErrorAction SilentlyContinue
}

$job = $null
try {
    while ($null -ne ($message = Read-Message)) {
        if ($message.type -eq 'ping') {
            Send-Message @{ type = 'pong'; word = [bool](Test-Office 'Word'); powerpoint = [bool](Test-Office 'PowerPoint'); excel = [bool](Test-Office 'Excel') }
            continue
        }
        if ($message.type -eq 'bye') { break }
        if ($message.type -ne 'file') { continue }

        $id = [string]$message.id
        if ($id -notmatch '^[\w-]{1,64}$') { continue }
        if (-not $job -or $job.id -ne $id) {
            Remove-Job $job
            $job = $null
            $ext = ([string]$message.ext).ToLowerInvariant()
            if ($ext -notin ($WordTypes + $SlideTypes + $SheetTypes)) {
                if ($message.last) { Send-Message @{ type = 'error'; id = $id; code = 'failed' } }
                continue
            }
            # the file gets a name of our own: nothing received is ever used as a path
            $folder = Join-Path ([IO.Path]::GetTempPath()) ('course-pdf-' + [guid]::NewGuid().ToString('N'))
            $null = New-Item -ItemType Directory -Path $folder
            $job = @{
                id = $id; ext = $ext; folder = $folder
                source = Join-Path $folder "input.$ext"
                target = Join-Path $folder 'output.pdf'
            }
            $job.stream = [IO.File]::Create($job.source)
        }

        $bytes = [Convert]::FromBase64String([string]$message.chunk)
        if ($job.stream.Length + $bytes.Length -gt $MaxBytes) {
            Send-Message @{ type = 'error'; id = $id; code = 'failed' }
            Remove-Job $job
            $job = $null
            continue
        }
        $job.stream.Write($bytes, 0, $bytes.Length)
        if (-not $message.last) { continue }

        $job.stream.Dispose()
        $job.stream = $null
        $problem = Convert-File $job
        if ($problem) { Send-Message @{ type = 'error'; id = $id; code = $problem } }
        else { Send-File $id $job.target }
        Remove-Job $job
        $job = $null
    }
} finally {
    Remove-Job $job
    Stop-Office
    try { Send-Message @{ type = 'bye' } } catch { } # the browser may be gone already
}
