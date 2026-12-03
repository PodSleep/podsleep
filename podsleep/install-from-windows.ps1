# Run in PowerShell on a Windows 10 or 11 PC on the same network as your Pod.
#   .\install-from-windows.ps1             install or update PodSleep
#   .\install-from-windows.ps1 uninstall   put Free Sleep's own screens back
#   .\install-from-windows.ps1 -Pod 192.168.1.50   use this Pod (and remember it for next time)
# The first time it asks for your Pod's address; after that it uses the one it saved.
# Uses Windows' built-in OpenSSH. Needs SSH access to the Pod (Free Sleep's setup_ssh.sh, port 8822).
param([string]$Action = "install", [string]$Pod = "")
Set-Location -Path $PSScriptRoot
$saved = Join-Path $HOME ".podsleep-pod"
$last = if (Test-Path $saved) { (Get-Content $saved -Raw).Trim() } else { "" }
if (-not $pod -and $last) {
  $pod = $last
  Write-Host "Using your Pod at $pod (saved from last time)."
  Write-Host "Different Pod? Run: .\install-from-windows.ps1 -Pod <address>"
}
if (-not $pod) { $pod = Read-Host "Your Pod's IP address" }
if (-not $pod) { Write-Host "No address given."; exit 1 }
Write-Host "Connecting to the Pod at $pod..."
ssh -p 8822 -o ConnectTimeout=10 "root@$pod" "rm -rf /tmp/podsleep && mkdir -p /tmp/podsleep"
if ($LASTEXITCODE -ne 0) { Write-Host "Couldn't connect. Check the address and that SSH is set up (Free Sleep's setup_ssh.sh)."; exit 1 }
Set-Content -Path $saved -Value $pod   # remembered only once the Pod has answered
if ($Action -eq "uninstall") {
  scp -P 8822 uninstall.sh "root@${pod}:/tmp/podsleep/"
  ssh -p 8822 "root@$pod" "sed -i 's/\r$//' /tmp/podsleep/uninstall.sh && bash /tmp/podsleep/uninstall.sh"
} else {
  Write-Host "Copying PodSleep (about 6 MB)..."
  scp -q -P 8822 -r public server pod install.sh uninstall.sh VERSION "root@${pod}:/tmp/podsleep/"
  # Scripts copied from Windows can carry Windows line endings; strip them before running.
  ssh -p 8822 "root@$pod" "sed -i 's/\r$//' /tmp/podsleep/*.sh /tmp/podsleep/VERSION && bash /tmp/podsleep/install.sh"
  Write-Host "Open http://${pod}:3000 (reload if it was already open)."
}
