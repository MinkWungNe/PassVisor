<#
.SYNOPSIS
  PassVisor automated release builder (Windows Installers, Portable, and Android APK).

.DESCRIPTION
  Supports both an interactive CLI menu (when run with no -Targets) and direct
  non-interactive flags for CI/automation. Automatically syncs version from
  package.json -> src-tauri/Cargo.toml and orders Windows Portable (--no-bundle)
  before NSIS/MSI bundles to avoid redundant LTO relinking.

.EXAMPLE
  .\scripts\build.ps1
  .\scripts\build.ps1 -Targets all
  .\scripts\build.ps1 -Targets nsis,portable
  .\scripts\build.ps1 -Targets apk -WithTests
  .\scripts\build.ps1 -SetVersion 0.4.0 -Targets all -Checksums
#>

[CmdletBinding()]
param(
  [string[]]$Targets,
  [switch]$Clean,
  [switch]$WithTests,
  [string]$SetVersion,
  [ValidateSet("aarch64", "universal")]
  [string]$AndroidTarget = "aarch64",
  [switch]$Checksums,
  [string]$UpdaterKeyPath,
  [string]$ReleaseNotesFile,
  [switch]$DryRun,
  [switch]$Help
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Split-Path -Parent $ScriptDir
$PkgJsonPath = Join-Path $RepoRoot "package.json"
$CargoTomlPath = Join-Path $RepoRoot "src-tauri\Cargo.toml"
$TauriConfPath = Join-Path $RepoRoot "src-tauri\tauri.conf.json"
$BuildsDir = Join-Path $RepoRoot ".builds"

function Show-Usage {
  Write-Host ""
  Write-Host "PassVisor Release Builder" -ForegroundColor Cyan
  Write-Host "-------------------------" -ForegroundColor DarkGray
  Write-Host "Usage:"
  Write-Host "  .\scripts\build.ps1                       Open interactive build menu"
  Write-Host "  .\scripts\build.ps1 -Targets <list>       Build specified targets directly"
  Write-Host ""
  Write-Host "Targets (comma-separated or multiple):"
  Write-Host "  all           Full release (NSIS + MSI + Portable folder & zip + Android APK)"
  Write-Host "  windows       Desktop suite (NSIS + MSI + Portable folder & zip)"
  Write-Host "  nsis          Windows Setup installer (.exe)"
  Write-Host "  msi           Windows MSI installer (.msi)"
  Write-Host "  portable      Windows Portable folder + .zip archive"
  Write-Host "  portable-dir  Windows Portable folder only (faster local testing)"
  Write-Host "  apk           Android Release APK (signed, aarch64 by default)"
  Write-Host "  aab           Android Play Store AAB (signed, universal with native debug symbols)"
  Write-Host "  extension     Browser Extension ZIPs for Edge/Chrome and Firefox AMO"
  Write-Host ""
  Write-Host "Options:"
  Write-Host "  -Clean            Remove existing files in .builds\ before building (default for 'all')"
  Write-Host "  -WithTests        Run Rust (cargo test) and Frontend (npm test) checks first"
  Write-Host "  -SetVersion X.Y.Z Update version in package.json and sync Cargo.toml before build"
  Write-Host "  -AndroidTarget    'aarch64' (default) or 'universal'"
  Write-Host "  -Checksums        Generate .builds\SHA256SUMS.txt after build"
  Write-Host "  -UpdaterKeyPath   Optional path to Tauri Ed25519 private key (or set PASSVISOR_UPDATER_KEY_PATH in .env)"
  Write-Host "  -ReleaseNotesFile Optional path to curated Markdown notes embedded in .builds\latest.json"
  Write-Host "  -DryRun           Validate environment and print build plan without compiling"
  Write-Host "  -Help             Show this help message"
  Write-Host ""
}

function Write-Step($Title) {
  Write-Host ""
  Write-Host "==> $Title" -ForegroundColor Cyan
}

function Write-Ok($Message) {
  Write-Host "  [OK] $Message" -ForegroundColor Green
}

function Write-Warn($Message) {
  Write-Host "  [!]  $Message" -ForegroundColor Yellow
}

function Get-PackageJsonVersion {
  if (-not (Test-Path $PkgJsonPath)) {
    throw "Missing $PkgJsonPath"
  }
  $pkg = Get-Content $PkgJsonPath -Raw | ConvertFrom-Json
  if ([string]::IsNullOrWhiteSpace($pkg.version)) {
    throw "Version field is missing in package.json"
  }
  return [string]$pkg.version
}

function Set-PackageJsonVersion([string]$NewVersion) {
  $raw = Get-Content $PkgJsonPath -Raw
  $pattern = '(?m)^(\s*"version"\s*:\s*)"[^"]+"'
  if ($raw -notmatch $pattern) {
    throw "Could not locate version line in package.json"
  }
  $updated = [regex]::Replace($raw, $pattern, "`$1`"$NewVersion`"", 1)
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($PkgJsonPath, $updated, $utf8NoBom)
}

function Get-CargoPackageVersion {
  $lines = Get-Content $CargoTomlPath
  $inPackage = $false
  foreach ($line in $lines) {
    if ($line -match '^\s*\[(.+)\]\s*$') {
      $inPackage = ($matches[1].Trim() -eq 'package')
      continue
    }
    if ($inPackage -and $line -match '^\s*version\s*=\s*"([^"]+)"') {
      return $matches[1]
    }
  }
  throw "Could not read [package] version from src-tauri/Cargo.toml"
}

function Set-CargoPackageVersion([string]$TargetVersion) {
  $lines = Get-Content $CargoTomlPath
  $inPackage = $false
  $replaced = $false
  $out = New-Object System.Collections.Generic.List[string]
  foreach ($line in $lines) {
    if ($line -match '^\s*\[(.+)\]\s*$') {
      $inPackage = ($matches[1].Trim() -eq 'package')
    }
    if ($inPackage -and (-not $replaced) -and ($line -match '^(\s*version\s*=\s*)"[^"]+"(.*)$')) {
      $out.Add("$($matches[1])`"$TargetVersion`"$($matches[2])")
      $replaced = $true
    } else {
      $out.Add($line)
    }
  }
  if (-not $replaced) {
    throw "Could not update [package] version in src-tauri/Cargo.toml"
  }
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($CargoTomlPath, ($out -join "`r`n") + "`r`n", $utf8NoBom)
}

function Sync-ExtensionManifestVersion([string]$ManifestPath, [string]$TargetVersion) {
  if (-not (Test-Path $ManifestPath)) {
    throw "Missing extension manifest: $ManifestPath"
  }
  $raw = Get-Content $ManifestPath -Raw
  $pattern = '(?m)^(\s*"version"\s*:\s*)"[^"]+"'
  if ($raw -notmatch $pattern) {
    throw "Could not locate version line in $ManifestPath"
  }
  $updated = [regex]::Replace($raw, $pattern, "`$1`"$TargetVersion`"", 1)
  if ($updated -ne $raw) {
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($ManifestPath, $updated, $utf8NoBom)
    return $true
  }
  return $false
}

function New-ExtensionStoreZip([string]$SourceDir, [string]$ZipPath, [string]$ManifestFile, [string[]]$ExcludeFiles) {
  Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
  if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }
  $zip = [System.IO.Compression.ZipFile]::Open($ZipPath, [System.IO.Compression.ZipArchiveMode]::Create)
  try {
    Get-ChildItem $SourceDir -Recurse -File | ForEach-Object {
      $rel = $_.FullName.Substring($SourceDir.Length + 1).Replace('\', '/')
      if ($ExcludeFiles -contains $rel) { return }
      $entryName = if ($rel -eq $ManifestFile) { "manifest.json" } else { $rel }
      [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $entryName, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
  } finally {
    $zip.Dispose()
  }
}

function Resolve-TargetTokens([string[]]$RawInputs) {
  $valid = @("all", "windows", "nsis", "msi", "portable", "portable-dir", "apk", "aab", "extension")
  $tokens = New-Object System.Collections.Generic.List[string]
  foreach ($entry in $RawInputs) {
    if ([string]::IsNullOrWhiteSpace($entry)) { continue }
    foreach ($part in ($entry -split ',')) {
      $t = $part.Trim().ToLowerInvariant()
      if ([string]::IsNullOrWhiteSpace($t)) { continue }
      if ($valid -notcontains $t) {
        throw "Unknown build target '$t'. Valid targets: $($valid -join ', ')"
      }
      if (-not $tokens.Contains($t)) {
        $tokens.Add($t)
      }
    }
  }
  return $tokens
}

function Show-InteractiveMenu([string]$Version) {
  Write-Host ""
  Write-Host "==================================================" -ForegroundColor DarkGray
  Write-Host "  PassVisor Release Builder (v$Version)" -ForegroundColor White
  Write-Host "==================================================" -ForegroundColor DarkGray
  Write-Host "  [1] All targets       (NSIS .exe, MSI, Portable dir & .zip, Android .apk)"
  Write-Host "  [2] Windows Setup     (NSIS installer: PassVisor_${Version}_x64-setup.exe)"
  Write-Host "  [3] Windows MSI       (MSI installer: PassVisor_${Version}_x64_en-US.msi)"
  Write-Host "  [4] Windows Portable  (Unzipped folder + .zip archive)"
  Write-Host "  [5] Portable Folder   (Unzipped folder only - fast local test)"
  Write-Host "  [6] Android Release   (Signed APK: PassVisor-v${Version}-android-release.apk)"
  Write-Host "  [7] Desktop Suite     (NSIS + MSI + Portable folder & .zip)"
  Write-Host "  [8] Play Store AAB    (Signed AAB with native debug symbols)"
  Write-Host "  [9] Browser Extension (Edge/Chrome + Firefox AMO .zip packages)"
  Write-Host ""

  $rawChoice = Read-Host "Select one or more numbers (e.g. 1 or 2,4 or 4,6), or Enter to cancel"
  if ([string]::IsNullOrWhiteSpace($rawChoice)) {
    return $null
  }

  $map = @{
    "1" = "all"
    "2" = "nsis"
    "3" = "msi"
    "4" = "portable"
    "5" = "portable-dir"
    "6" = "apk"
    "7" = "windows"
    "8" = "aab"
    "9" = "extension"
  }

  $selected = New-Object System.Collections.Generic.List[string]
  foreach ($part in ($rawChoice -split ',')) {
    $k = $part.Trim()
    if ([string]::IsNullOrWhiteSpace($k)) { continue }
    if (-not $map.ContainsKey($k)) {
      throw "Invalid menu selection '$k'. Choose numbers 1 through 9."
    }
    $targetName = $map[$k]
    if (-not $selected.Contains($targetName)) {
      $selected.Add($targetName)
    }
  }

  if ($selected.Count -eq 0) {
    return $null
  }

  $testAnswer = Read-Host "Run Rust & Frontend test suites before building? [y/N]"
  $runTests = $testAnswer.Trim().ToLowerInvariant() -in @("y", "yes")

  return @{
    Targets   = $selected.ToArray()
    WithTests = $runTests
  }
}

function Invoke-CheckedCommand([string]$Label, [scriptblock]$Command) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  & $Command
  $code = $LASTEXITCODE
  $sw.Stop()
  if ($code -ne 0) {
    throw "$Label failed with exit code $code"
  }
  return $sw.Elapsed
}

function Get-DotEnvValue([string]$Key) {
  $envPath = Join-Path $RepoRoot ".env"
  if (-not (Test-Path $envPath)) { return $null }
  foreach ($rawLine in (Get-Content $envPath)) {
    $line = $rawLine.Trim()
    if ([string]::IsNullOrWhiteSpace($line) -or $line.StartsWith("#")) { continue }
    $idx = $line.IndexOf("=")
    if ($idx -le 0) { continue }
    if ($line.Substring(0, $idx).Trim() -eq $Key) {
      $val = $line.Substring($idx + 1).Trim()
      if (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'"))) {
        if ($val.Length -ge 2) { $val = $val.Substring(1, $val.Length - 2) }
      }
      return $val
    }
  }
  return $null
}

if ($Help) {
  Show-Usage
  exit 0
}

Push-Location $RepoRoot
$scriptLoadedUpdaterKey = $false
try {
  # 1. Optional version update across Single Source of Truth (package.json)
  if (-not [string]::IsNullOrWhiteSpace($SetVersion)) {
    if ($SetVersion -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') {
      throw "Invalid semantic version '$SetVersion'. Expected format: X.Y.Z"
    }
    Set-PackageJsonVersion $SetVersion
    Write-Ok "Updated package.json version -> $SetVersion"
  }

  $Version = Get-PackageJsonVersion
  if ($Version -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') {
    throw "Invalid version '$Version' in package.json. Expected semantic version X.Y.Z."
  }

  # 2. Resolve target list (CLI flag or Interactive menu)
  $rawTargets = $Targets
  $runTestsNow = [bool]$WithTests
  $isInteractive = ($null -eq $rawTargets) -or ($rawTargets.Count -eq 0)

  if ($isInteractive) {
    $menuResult = Show-InteractiveMenu $Version
    if ($null -eq $menuResult) {
      Write-Host "Build cancelled." -ForegroundColor DarkGray
      exit 0
    }
    $rawTargets = $menuResult.Targets
    if ($menuResult.WithTests) {
      $runTestsNow = $true
    }
  }

  $tokens = Resolve-TargetTokens $rawTargets
  if ($tokens.Count -eq 0) {
    throw "No valid build targets selected."
  }

  $isFullAll = $tokens.Contains("all")
  $buildNsis = $isFullAll -or $tokens.Contains("windows") -or $tokens.Contains("nsis")
  $buildMsi = $isFullAll -or $tokens.Contains("windows") -or $tokens.Contains("msi")
  $buildPortableZip = $isFullAll -or $tokens.Contains("windows") -or $tokens.Contains("portable")
  $buildPortableDir = $buildPortableZip -or $tokens.Contains("portable-dir")
  $buildApk = $isFullAll -or $tokens.Contains("apk")
  $buildAab = $tokens.Contains("aab")
  $buildExtension = $tokens.Contains("extension")
  $aabTarget = if ($PSBoundParameters.ContainsKey("AndroidTarget")) { $AndroidTarget } else { "universal" }
  $shouldCleanBuilds = [bool]$Clean -or $isFullAll

  # 3. Pre-flight verification & version sync
  Write-Step "Pre-flight checks (v$Version)"

  $cargoVer = Get-CargoPackageVersion
  if ($cargoVer -ne $Version) {
    Set-CargoPackageVersion $Version
    Write-Ok "Synced src-tauri/Cargo.toml version: $cargoVer -> $Version"
  } else {
    Write-Ok "src-tauri/Cargo.toml matches v$Version"
  }

  $tauriConf = Get-Content $TauriConfPath -Raw | ConvertFrom-Json
  if ($tauriConf.version -eq "../package.json") {
    Write-Ok "src-tauri/tauri.conf.json inherits version from ../package.json"
  } elseif ($tauriConf.version -eq $Version) {
    Write-Ok "src-tauri/tauri.conf.json matches v$Version"
  } else {
    throw "Version mismatch in src-tauri/tauri.conf.json ('$($tauriConf.version)' != '$Version')"
  }

  if ($buildPortableDir) {
    $runningPortable = Get-Process -Name "passvisor" -ErrorAction SilentlyContinue |
      Where-Object { $_.Path -and $_.Path.StartsWith($BuildsDir, [System.StringComparison]::OrdinalIgnoreCase) }
    if ($runningPortable) {
      throw "PassVisor is currently running from .builds\. Close it before rebuilding Portable."
    }
  }

  if ($buildApk -or $buildAab) {
    $missingEnv = @()
    if ([string]::IsNullOrWhiteSpace($env:ANDROID_HOME)) { $missingEnv += "ANDROID_HOME" }
    if ([string]::IsNullOrWhiteSpace($env:NDK_HOME)) { $missingEnv += "NDK_HOME" }
    if ([string]::IsNullOrWhiteSpace($env:JAVA_HOME)) { $missingEnv += "JAVA_HOME" }
    if ($missingEnv.Count -gt 0) {
      throw "Missing Android environment variable(s): $($missingEnv -join ', ')"
    }
    $keystoreProps = Join-Path $RepoRoot "src-tauri\gen\android\keystore.properties"
    if (-not (Test-Path $keystoreProps)) {
      Write-Warn "keystore.properties not found; Android APK may be unsigned if not debug/default."
    } else {
      Write-Ok "Android SDK, NDK, Java 21, and keystore.properties verified"
    }
  }

  # 4. Build Plan Summary
  $plannedSteps = New-Object System.Collections.Generic.List[string]
  if ($shouldCleanBuilds) { $plannedSteps.Add("Clean .builds\ directory") }
  if ($runTestsNow) { $plannedSteps.Add("Run Rust (cargo test) and Frontend (npm test)") }
  if ($buildPortableDir) {
    if ($buildPortableZip) {
      $plannedSteps.Add("Build clean Windows Portable binary (--no-bundle) -> folder + .zip")
    } else {
      $plannedSteps.Add("Build clean Windows Portable binary (--no-bundle) -> folder only")
    }
  }
  $bundles = New-Object System.Collections.Generic.List[string]
  if ($buildNsis) { $bundles.Add("nsis") }
  if ($buildMsi) { $bundles.Add("msi") }
  if ($bundles.Count -gt 0) {
    $plannedSteps.Add("Build Windows installer(s) via --bundles $($bundles -join ',')")
  }
  if ($buildApk) {
    $plannedSteps.Add("Build Android release APK (--target $AndroidTarget)")
  }
  if ($buildAab) {
    $plannedSteps.Add("Build Android Play Store AAB (--target $aabTarget, with native debug symbols)")
  }
  if ($buildExtension) {
    $plannedSteps.Add("Sync extension manifests & package Edge/Chrome + Firefox AMO .zip archives")
  }
  if ($Checksums) {
    $plannedSteps.Add("Generate .builds\SHA256SUMS.txt")
  }

  Write-Step "Build plan"
  $idx = 1
  foreach ($s in $plannedSteps) {
    Write-Host "  $idx. $s"
    $idx++
  }

  if ($DryRun) {
    Write-Host ""
    Write-Ok "DryRun complete. No compilers or clean actions were executed."
    exit 0
  }

  # Prompt for updater signing key password upfront so full builds can run unattended
  if ($buildNsis -and [string]::IsNullOrWhiteSpace($env:TAURI_SIGNING_PRIVATE_KEY)) {
    $resolvedKeyPath = if (-not [string]::IsNullOrWhiteSpace($UpdaterKeyPath)) {
      $UpdaterKeyPath
    } else {
      Get-DotEnvValue "PASSVISOR_UPDATER_KEY_PATH"
    }
    if (-not [string]::IsNullOrWhiteSpace($resolvedKeyPath)) {
      if (-not (Test-Path $resolvedKeyPath)) {
        throw "Updater signing key not found at '$resolvedKeyPath'"
      }
      $env:TAURI_SIGNING_PRIVATE_KEY = Get-Content $resolvedKeyPath -Raw
      if ([string]::IsNullOrWhiteSpace($env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD)) {
        $dotEnvPwd = Get-DotEnvValue "PASSVISOR_UPDATER_KEY_PASSWORD"
        if (-not [string]::IsNullOrWhiteSpace($dotEnvPwd)) {
          $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = $dotEnvPwd
        } else {
          $secPwd = Read-Host "Updater signing key password" -AsSecureString
          $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secPwd)
          try {
            $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
          } finally {
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
          }
        }
      }
      $scriptLoadedUpdaterKey = $true
      Write-Ok "Loaded Ed25519 updater signing key for NSIS build"
    }
  }

  $totalStopwatch = [System.Diagnostics.Stopwatch]::StartNew()
  $timings = New-Object System.Collections.Generic.List[object]

  # Ensure .builds exists
  New-Item -ItemType Directory -Force -Path $BuildsDir | Out-Null
  if ($shouldCleanBuilds) {
    Write-Step "Cleaning .builds\ directory"
    Get-ChildItem $BuildsDir -Force | Remove-Item -Recurse -Force
    Write-Ok "Cleaned stale artifacts from .builds\"
  }

  # Optional pre-build test suites (mirrors GitHub Actions CI gates)
  if ($runTestsNow) {
    Write-Step "Running verification tests (clippy, tsc, cargo test, npm test)"
    $dClippy = Invoke-CheckedCommand "cargo clippy" {
      cargo clippy --manifest-path "src-tauri\Cargo.toml" --all-targets -- -D warnings
    }
    $timings.Add([PSCustomObject]@{ Step = "Rust clippy"; Duration = $dClippy })
    $dRust = Invoke-CheckedCommand "cargo test" {
      cargo test --manifest-path "src-tauri\Cargo.toml"
    }
    $timings.Add([PSCustomObject]@{ Step = "Rust tests"; Duration = $dRust })
    $dTsc = Invoke-CheckedCommand "tsc --noEmit" {
      npx tsc --noEmit
    }
    $timings.Add([PSCustomObject]@{ Step = "TypeScript check"; Duration = $dTsc })
    $dWeb = Invoke-CheckedCommand "npm test" {
      npm test
    }
    $timings.Add([PSCustomObject]@{ Step = "Frontend tests"; Duration = $dWeb })
  }

  # Step A: Portable first (keeps passvisor.exe unpatched and shares LTO binary with installers)
  if ($buildPortableDir) {
    Write-Step "Building Windows Portable (clean --no-bundle)"
    $dPort = Invoke-CheckedCommand "Windows Portable build" {
      npx tauri build --no-bundle
      if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
      if ($buildPortableZip) {
        powershell -ExecutionPolicy Bypass -File "scripts\package-portable.ps1"
      } else {
        powershell -ExecutionPolicy Bypass -File "scripts\package-portable.ps1" -NoZip
      }
    }
    $timings.Add([PSCustomObject]@{ Step = "Windows Portable"; Duration = $dPort })
  }

  # Step B: Windows Installers (NSIS / MSI)
  if ($bundles.Count -gt 0) {
    $bundleArg = $bundles -join ","
    Write-Step "Building Windows installer bundle(s): $bundleArg"
    $dInst = Invoke-CheckedCommand "Windows Installers ($bundleArg)" {
      npx tauri build --bundles $bundleArg
    }
    if ($buildNsis) {
      $nsisSrc = Join-Path $RepoRoot "src-tauri\target\release\bundle\nsis\PassVisor_${Version}_x64-setup.exe"
      if (-not (Test-Path $nsisSrc)) { throw "Expected NSIS installer not found: $nsisSrc" }
      Copy-Item $nsisSrc (Join-Path $BuildsDir "PassVisor_${Version}_x64-setup.exe") -Force
      $nsisSigSrc = "$nsisSrc.sig"
      if (Test-Path $nsisSigSrc) {
        $sigContent = (Get-Content $nsisSigSrc -Raw).Trim()
        $updaterNotes = "PassVisor v$Version release. See GitHub Release notes for full details."
        if ($ReleaseNotesFile) {
          if (-not (Test-Path $ReleaseNotesFile)) { throw "Release notes file not found: $ReleaseNotesFile" }
          $updaterNotes = (Get-Content $ReleaseNotesFile -Raw -Encoding UTF8).Trim() -replace "`r`n?", "`n"
          if ([string]::IsNullOrWhiteSpace($updaterNotes)) {
            throw "Release notes file is empty: $ReleaseNotesFile"
          }
          if ($updaterNotes -match '<[a-zA-Z!/][^>]*>') {
            Write-Warn "Release notes file contains raw HTML-like tags; ReleaseNotesMarkdown treats them as literal text. Remove HTML tags."
          }
          if ($updaterNotes -match '!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\(https?://') {
            Write-Warn "Release notes file contains Markdown links/images, which are disallowed in latest.json notes."
          }
        } else {
          Write-Warn "No -ReleaseNotesFile provided; .builds\latest.json uses placeholder notes. Pass curated Markdown notes before publishing."
        }
        $latestManifest = [ordered]@{
          version   = "v$Version"
          notes     = $updaterNotes
          pub_date  = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
          platforms = [ordered]@{
            "windows-x86_64" = [ordered]@{
              signature = $sigContent
              url       = "https://github.com/PassVisor/PassVisor/releases/download/v${Version}/PassVisor_${Version}_x64-setup.exe"
            }
          }
        } | ConvertTo-Json -Depth 5
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText((Join-Path $BuildsDir "latest.json"), $latestManifest, $utf8NoBom)
        Write-Ok "Generated signed updater manifest .builds\latest.json"
      }
    }
    if ($buildMsi) {
      $msiSrc = Join-Path $RepoRoot "src-tauri\target\release\bundle\msi\PassVisor_${Version}_x64_en-US.msi"
      if (-not (Test-Path $msiSrc)) { throw "Expected MSI installer not found: $msiSrc" }
      Copy-Item $msiSrc (Join-Path $BuildsDir "PassVisor_${Version}_x64_en-US.msi") -Force
    }
    $timings.Add([PSCustomObject]@{ Step = "Windows Installers"; Duration = $dInst })
  }

  # Step C: Android Release APK
  if ($buildApk) {
    Write-Step "Building Android Release APK (--target $AndroidTarget)"
    $dApk = Invoke-CheckedCommand "Android Release APK" {
      npx tauri android build --apk --target $AndroidTarget
    }
    $apkSrc = Join-Path $RepoRoot "src-tauri\gen\android\app\build\outputs\apk\universal\release\app-universal-release.apk"
    if (-not (Test-Path $apkSrc)) {
      throw "Expected Android APK not found: $apkSrc"
    }
    Copy-Item $apkSrc (Join-Path $BuildsDir "PassVisor-v${Version}-android-release.apk") -Force
    $timings.Add([PSCustomObject]@{ Step = "Android APK"; Duration = $dApk })
  }

  # Step D: Android Play Store AAB (unstripped Rust .so so AGP extracts Native Debug Symbols)
  if ($buildAab) {
    Write-Step "Building Android Play Store AAB (--target $aabTarget, with native debug symbols)"
    $prevCargoStrip = $env:CARGO_PROFILE_RELEASE_STRIP
    $prevCargoDebug = $env:CARGO_PROFILE_RELEASE_DEBUG
    try {
      $env:CARGO_PROFILE_RELEASE_STRIP = "false"
      $env:CARGO_PROFILE_RELEASE_DEBUG = "line-tables-only"
      $dAab = Invoke-CheckedCommand "Android Play Store AAB" {
        if ($aabTarget -eq "universal") {
          npx tauri android build --aab --target aarch64 --target armv7 --target x86_64
        } else {
          npx tauri android build --aab --target $aabTarget
        }
      }
    } finally {
      if ($null -eq $prevCargoStrip) {
        Remove-Item Env:CARGO_PROFILE_RELEASE_STRIP -ErrorAction SilentlyContinue
      } else {
        $env:CARGO_PROFILE_RELEASE_STRIP = $prevCargoStrip
      }
      if ($null -eq $prevCargoDebug) {
        Remove-Item Env:CARGO_PROFILE_RELEASE_DEBUG -ErrorAction SilentlyContinue
      } else {
        $env:CARGO_PROFILE_RELEASE_DEBUG = $prevCargoDebug
      }
    }
    $aabCandidates = @(
      (Join-Path $RepoRoot "src-tauri\gen\android\app\build\outputs\bundle\universalRelease\app-universal-release.aab"),
      (Join-Path $RepoRoot "src-tauri\gen\android\app\build\outputs\bundle\release\app-release.aab")
    )
    $aabSrc = $aabCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $aabSrc) {
      throw "Expected Android AAB not found in $($aabCandidates -join ' or ')"
    }
    Copy-Item $aabSrc (Join-Path $BuildsDir "PassVisor-v${Version}-android-release.aab") -Force
    $timings.Add([PSCustomObject]@{ Step = "Android AAB"; Duration = $dAab })
  }

  # Step E: Browser Extension Store Packages (Edge/Chrome + Firefox AMO)
  if ($buildExtension) {
    Write-Step "Packaging Browser Extension store ZIPs (v$Version)"
    $extSw = [System.Diagnostics.Stopwatch]::StartNew()
    $extDir = Join-Path $RepoRoot "browser-extension"
    $extVer = ($Version -split '-')[0]
    foreach ($mf in @("manifest.json", "manifest.firefox.json")) {
      $changed = Sync-ExtensionManifestVersion (Join-Path $extDir $mf) $extVer
      if ($changed) {
        Write-Ok "Synced browser-extension/$mf version -> $extVer"
      }
    }
    $edgeZip = Join-Path $BuildsDir "PassVisor-Extension-v${extVer}-edge.zip"
    $ffZip   = Join-Path $BuildsDir "PassVisor-Extension-v${extVer}-firefox.zip"
    New-ExtensionStoreZip $extDir $edgeZip "manifest.json" @("manifest.firefox.json", "README.md")
    New-ExtensionStoreZip $extDir $ffZip "manifest.firefox.json" @("manifest.json", "passkey_bridge.js", "README.md")
    $extSw.Stop()
    Write-Ok "Created .builds\PassVisor-Extension-v${extVer}-edge.zip & -firefox.zip"
    $timings.Add([PSCustomObject]@{ Step = "Browser Extension"; Duration = $extSw.Elapsed })
  }

  # Optional SHA-256 checksum manifest
  if ($Checksums) {
    Write-Step "Generating SHA256SUMS.txt"
    $sumFile = Join-Path $BuildsDir "SHA256SUMS.txt"
    if (Test-Path $sumFile) { Remove-Item $sumFile -Force }
    $hashLines = Get-ChildItem $BuildsDir -File |
      Where-Object { $_.Name -ne "SHA256SUMS.txt" } |
      Sort-Object Name |
      ForEach-Object {
        $h = (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        "$h  $($_.Name)"
      }
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllLines($sumFile, $hashLines, $utf8NoBom)
    Write-Ok "Wrote .builds\SHA256SUMS.txt"
  }

  $totalStopwatch.Stop()

  # Verify expected 5 artifacts when building 'all'
  if ($isFullAll) {
    $expectedAll = @(
      "PassVisor_${Version}_x64-setup.exe",
      "PassVisor_${Version}_x64_en-US.msi",
      "PassVisor-v${Version}-x64-portable",
      "PassVisor-v${Version}-x64-portable.zip",
      "PassVisor-v${Version}-android-release.apk"
    )
    foreach ($req in $expectedAll) {
      if (-not (Test-Path (Join-Path $BuildsDir $req))) {
        throw "Full build verification failed: missing .builds\$req"
      }
    }
  }

  Write-Step ("Build complete in {0:mm\:ss}" -f $totalStopwatch.Elapsed)
  if ($timings.Count -gt 0) {
    $timings | ForEach-Object {
      Write-Host ("  - {0,-20} {1:mm\:ss}" -f $_.Step, $_.Duration)
    }
  }

  Write-Host ""
  Write-Host "Artifacts in .builds\:" -ForegroundColor White
  Get-ChildItem $BuildsDir -Force | Sort-Object Name | ForEach-Object {
    if ($_.PSIsContainer) {
      Write-Host ("  [DIR]  {0}" -f $_.Name)
    } else {
      $mb = [math]::Round($_.Length / 1MB, 2)
      Write-Host ("  [FILE] {0,-40} {1,6} MB" -f $_.Name, $mb)
    }
  }
  Write-Host ""
}
catch {
  Write-Host ""
  Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
finally {
  if ($scriptLoadedUpdaterKey) {
    Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY -ErrorAction SilentlyContinue
    Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD -ErrorAction SilentlyContinue
  }
  Pop-Location
}
