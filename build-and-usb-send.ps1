$projectDir = "C:\Users\s0764\Desktop\50 APPS and GAMES\matiks-solo"
$androidDir = Join-Path $projectDir "android"
$apkPath    = Join-Path $androidDir "app\build\outputs\apk\debug\app-debug.apk"
$zipPath    = Join-Path $env:TEMP "gradle-9.8.2-bin.zip"
$expectedBytes = 151620138

# 0. Use Android Studio bundled JBR (JDK 25) if present
$jbr = "C:\Program Files\Android\Android Studio\jbr"
if (Test-Path "$jbr\bin\java.exe") {
  $env:JAVA_HOME = $jbr
  $env:Path = "$jbr\bin;$env:Path"
}

# 1. Find ADB
$adbCmd = Get-Command adb -ErrorAction SilentlyContinue
if ($adbCmd) {
  $adb = $adbCmd.Source
} elseif (Test-Path "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe") {
  $adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
} else {
  Write-Error "adb.exe not found."
  exit 1
}

# 2. Check USB phone connection
Write-Host "Checking USB connected phone..." -ForegroundColor Cyan
$devicesOut = & $adb devices
$devicesOut | Write-Host
$readyDevice = $devicesOut | Where-Object { $_ -match "\tdevice$" }
if (-not $readyDevice) {
  Write-Error "Phone not detected. Reconnect USB and tap Allow USB Debugging."
  exit 1
}

# 3. Build web app + sync Capacitor
Set-Location $projectDir
Write-Host "Building web app and syncing Capacitor..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) { Write-Error "npm run build failed."; exit 1 }

npx cap sync android
if ($LASTEXITCODE -ne 0) { Write-Error "npx cap sync android failed."; exit 1 }

# 4. Resume/download Gradle 9.8.2 bin zip (no 5-min cutoff, resumes from partial file)
$needDownload = $true
if ((Test-Path $zipPath) -and ((Get-Item $zipPath).Length -eq $expectedBytes)) {
  $needDownload = $false
}

if ($needDownload) {
  Write-Host "Downloading/resuming gradle-9.8.2-bin.zip (144.5 MB)..." -ForegroundColor Cyan
  curl.exe -L -C - --retry 10 --retry-delay 3 --connect-timeout 30 --speed-time 60 --speed-limit 1024 "https://services.gradle.org/distributions/gradle-9.8.2-bin.zip" -o $zipPath
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $zipPath) -or ((Get-Item $zipPath).Length -ne $expectedBytes)) {
    Write-Warning "Resume did not reach full size. Retrying fresh download..."
    Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
    curl.exe -L --retry 10 --retry-delay 3 --connect-timeout 30 --speed-time 60 --speed-limit 1024 "https://services.gradle.org/distributions/gradle-9.8.2-bin.zip" -o $zipPath
  }
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $zipPath) -or ((Get-Item $zipPath).Length -ne $expectedBytes)) {
    Write-Error "Gradle zip download incomplete. Check internet and re-run."
    exit 1
  }
}

# Validate zip archive
Add-Type -AssemblyName System.IO.Compression.FileSystem
try {
  $z = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
  $z.Dispose()
} catch {
  Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
  Write-Error "Downloaded zip was corrupted and removed. Please re-run the script."
  exit 1
}

$wrapperProps = Join-Path $androidDir "gradle\wrapper\gradle-wrapper.properties"
$escapedZip = ($zipPath -replace '\\','/') -replace ':','\:'
$lines = Get-Content $wrapperProps | ForEach-Object {
  if ($_ -like 'distributionUrl=*') { "distributionUrl=file\:///$escapedZip" } else { $_ }
}
Set-Content -Path $wrapperProps -Value $lines -Encoding ASCII

# 5. Build Debug APK
Set-Location $androidDir
Write-Host "Building Android Debug APK..." -ForegroundColor Cyan
.\gradlew.bat --stop
.\gradlew.bat assembleDebug
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $apkPath)) {
  Write-Error "Gradle assembleDebug failed."
  exit 1
}

# 6. Push APK to Phone Downloads + Direct Install via USB
Write-Host "Sending APK to phone Download folder via USB..." -ForegroundColor Cyan
& $adb push $apkPath "/sdcard/Download/matiks-solo-debug.apk"
if ($LASTEXITCODE -ne 0) { Write-Error "ADB push failed."; exit 1 }

Write-Host "Installing Matiks Solo on phone via USB..." -ForegroundColor Cyan
& $adb install -r $apkPath
if ($LASTEXITCODE -ne 0) {
  Write-Warning "Auto-install blocked by phone settings. APK is already in Downloads/matiks-solo-debug.apk - tap it in Files app to install."
} else {
  Write-Host "SUCCESS! Matiks Solo installed on phone + saved in Downloads/matiks-solo-debug.apk" -ForegroundColor Green
}