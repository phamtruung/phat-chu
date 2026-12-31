$srcDir = Join-Path $PSScriptRoot "src"
$manifestPath = Join-Path $srcDir "manifest.json"
$swPath = Join-Path $PSScriptRoot "sw.js"

$chants = @()
$chantFolders = Get-ChildItem -LiteralPath $srcDir -Directory | Sort-Object Name

foreach ($chantFolder in $chantFolders) {
  $notePath = Join-Path $chantFolder.FullName "ghi_chu.txt"
  $noteFile = if (Test-Path -LiteralPath $notePath) { "ghi_chu.txt" } else { "" }

  $languages = @()
  $langOrder = @(
    [regex]::Unescape("Ph\u1EA1n Ng\u1EEF"),
    [regex]::Unescape("H\u00E1n Ng\u1EEF"),
    [regex]::Unescape("Di\u1EC5n Ngh\u0129a"),
    [regex]::Unescape("Vi\u1EC7t Ng\u1EEF")
  )
  $langFolders = Get-ChildItem -LiteralPath $chantFolder.FullName -Directory | Sort-Object {
    $idx = [array]::IndexOf($langOrder, $_.Name)
    if ($idx -ge 0) { $idx } else { 99 }
  }, Name

  foreach ($langFolder in $langFolders) {
    $txtFile = Get-ChildItem -LiteralPath $langFolder.FullName -File -Filter "*.txt" | Sort-Object Name | Select-Object -First 1
    if (-not $txtFile) { continue }

    $soundDir = Join-Path $langFolder.FullName "sound"
    if (-not (Test-Path -LiteralPath $soundDir)) {
      New-Item -ItemType Directory -Force -Path $soundDir | Out-Null
    }
    $mp3Files = Get-ChildItem -LiteralPath $soundDir -File -Filter "*.mp3" | Sort-Object Name | ForEach-Object { $_.Name }

    $languages += [ordered]@{
      name   = $langFolder.Name
      folder = $langFolder.Name
      txt    = $txtFile.Name
      files  = @($mp3Files)
    }
  }

  if ($languages.Count -eq 0) { continue }

  $chants += [ordered]@{
    title     = $chantFolder.Name
    folder    = $chantFolder.Name
    note      = $noteFile
    languages = @($languages)
  }
}

$json = $chants | ConvertTo-Json -Depth 6
[System.IO.File]::WriteAllText($manifestPath, $json, [System.Text.UTF8Encoding]::new($false))

# Auto-bump Service Worker cache version so updated audio/text always reloads on web
if (Test-Path -LiteralPath $swPath) {
  $swContent = [System.IO.File]::ReadAllText($swPath, [System.Text.UTF8Encoding]::new($false))
  $match = [regex]::Match($swContent, 'const CACHE_NAME = "tung-chu-offline-v(\d+)";')
  if ($match.Success) {
    $nextVer = ([int]$match.Groups[1].Value) + 1
    $newSw = [regex]::Replace($swContent, 'const CACHE_NAME = "tung-chu-offline-v\d+";', "const CACHE_NAME = `"tung-chu-offline-v$nextVer`";", 1)
    [System.IO.File]::WriteAllText($swPath, $newSw, [System.Text.UTF8Encoding]::new($false))
    Write-Host "Da tang CACHE_NAME len tung-chu-offline-v$nextVer"
  }
}

Write-Host "Da cap nhat src/manifest.json voi $($chants.Count) bai tung."
