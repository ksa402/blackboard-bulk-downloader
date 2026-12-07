# Installs the PDF converter for the current Windows user (no administrator rights needed).
#   -ExtensionId  the ID of a copy loaded by hand ("Load unpacked"); the store version is always allowed.
#   -Uninstall    removes everything this script added.
param([string[]]$ExtensionId = @(), [switch]$Uninstall, [switch]$Ask)
$ErrorActionPreference = 'Stop'

$name = 'com.ksa402.course_pdf'
$storeId = ''                    # filled in once the extension is in the store
$folder = Join-Path $env:LOCALAPPDATA 'ksa402\course-pdf'
$manifest = Join-Path $folder "$name.json"
$browsers = 'Google\Chrome', 'BraveSoftware\Brave-Browser', 'Microsoft\Edge', 'Chromium'

if ($Uninstall) {
    foreach ($browser in $browsers) {
        Remove-Item "HKCU:\Software\$browser\NativeMessagingHosts\$name" -Force -ErrorAction SilentlyContinue
    }
    Remove-Item -LiteralPath $folder -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host 'تم حذف محوّل PDF.  The PDF converter was removed.'
    return
}

if ($Ask) {
    Write-Host 'إذا ثبّت الإضافة من متجر كروم اضغط Enter.'
    Write-Host 'وإذا حمّلتها يدويا (Load unpacked) الصق معرّف الإضافة الظاهر تحت خيار PDF ثم Enter.'
    Write-Host 'Store version: press Enter. Loaded by hand: paste the extension ID shown under the PDF option.'
    $typed = (Read-Host 'Extension ID').Trim()
    if ($typed) { $ExtensionId += $typed }
}

$ids = @($storeId) + $ExtensionId
if (Test-Path -LiteralPath $manifest) {
    # copies allowed earlier stay allowed
    $earlier = (Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json).allowed_origins
    $ids += @($earlier | ForEach-Object { $_ -replace '^chrome-extension://|/$' })
}
$ids = @($ids | Where-Object { $_ } | Select-Object -Unique)
foreach ($id in $ids) {
    if ($id -cnotmatch '^[a-p]{32}$') { throw "This is not an extension ID: $id" }
}

$null = New-Item -ItemType Directory -Path $folder -Force
foreach ($file in 'host.ps1', 'host.bat') {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $folder -Force
    Unblock-File -LiteralPath (Join-Path $folder $file)
}

$json = ConvertTo-Json -InputObject ([ordered]@{
        name            = $name
        description     = 'Office files to PDF for Course Files Downloader'
        path            = (Join-Path $folder 'host.bat')
        type            = 'stdio'
        allowed_origins = @($ids | ForEach-Object { "chrome-extension://$_/" })
    })
[IO.File]::WriteAllText($manifest, $json, (New-Object Text.UTF8Encoding $false))

foreach ($browser in $browsers) {
    $key = "HKCU:\Software\$browser\NativeMessagingHosts\$name"
    $null = New-Item -Path $key -Force
    Set-Item -Path $key -Value $manifest
}

Write-Host ''
Write-Host 'تم تثبيت محوّل PDF. افتح الإضافة وشغّل خيار التحويل.'
Write-Host 'The PDF converter is installed. Turn the PDF option on in the extension.'
foreach ($program in 'Word', 'PowerPoint', 'Excel') {
    if (-not (Test-Path "Registry::HKEY_CLASSES_ROOT\$program.Application\CurVer")) {
        Write-Warning "Microsoft $program was not found: its files will be kept as they are."
    }
}
