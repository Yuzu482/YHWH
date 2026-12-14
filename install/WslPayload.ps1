#Requires -Version 7.0
# Only the two installer-controlled roots may supply files. Every destination
# is a single basename inside a fresh directory in the selected distribution.
function Get-WslPayloadFiles {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory)][string]$PackageRoot,
    [Parameter(Mandatory)][string]$PluginRoot
  )
  $receiver = Join-Path $PackageRoot 'install/receive-wsl.sh'
  if (!(Test-Path -LiteralPath $receiver -PathType Leaf)) { throw 'Missing WSL receiver.' }
  $manifest = Get-Content -LiteralPath (Join-Path $PackageRoot 'install/wsl-payload.json') -Raw -ErrorAction Stop |
    ConvertFrom-Json -AsHashtable -ErrorAction Stop
  $roots = [ordered]@{package=$PackageRoot; plugin=$PluginRoot}
  if ($manifest -isnot [Collections.IDictionary] -or $manifest.Count -ne $roots.Count) { throw 'Invalid WSL payload manifest.' }
  $files = [ordered]@{}
  foreach ($group in $roots.Keys) {
    if ($manifest[$group] -isnot [array] -or !$manifest[$group].Count) { throw "Missing WSL payload group: $group" }
    foreach ($relative in $manifest[$group]) {
      if ($relative -isnot [string] -or $relative -cnotmatch '\A(?:[a-z0-9][a-z0-9-]*/)+[a-z0-9][a-z0-9.-]*\z') {
        throw "Invalid WSL payload path in $group."
      }
      $name = [IO.Path]::GetFileName($relative)
      if ($files.Contains($name)) { throw "Duplicate WSL payload name: $name" }
      $path = [IO.Path]::GetFullPath($roots[$group])
      foreach ($part in $relative.Split('/')) {
        $path = [IO.Path]::Combine($path,$part)
        try { $attributes = [IO.File]::GetAttributes($path) }
        catch { throw "Missing or unreadable WSL payload file: $relative" }
        if ($attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Linked WSL payload path: $relative" }
      }
      if (![IO.File]::Exists($path)) { throw "Invalid WSL payload file: $relative" }
      $files[$name] = $path
    }
  }
  if (!$files.Contains('provision-wsl.sh')) { throw 'Missing WSL provisioner.' }
  return $files
}

function Invoke-WslProvisioning {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory)][string]$Distro,
    [Parameter(Mandatory)][Collections.IDictionary]$Files,
    [Parameter(Mandatory)][string]$WslExe,
    [Parameter(Mandatory)][string]$TarExe
  )
  $archive = [IO.MemoryStream]::new()
  $checks = [Collections.Generic.List[string]]::new()
  try {
    # Some Windows tar.exe builds lose Unicode paths in -C arguments.
    # .NET sets WorkingDirectory via CreateProcessW, even for a Unicode TEMP.
    $stage = $null
    try {
      if (@($Files.Values) -match '[^\x00-\x7f]') {
        $temp = Join-Path ([IO.Path]::GetTempPath()) ('yhwh-wsl-' + [guid]::NewGuid().ToString('N'))
        $stage = New-Item -ItemType Directory -Path $temp -ErrorAction Stop
      }
      Write-WslPayloadArchive -TarExe $TarExe -Files $Files -Stage $stage -Checks $checks -Archive $archive
    } finally {
      if ($stage) { $stage.Delete($true) }
    }

    $archive.Position = 0
    $digest = (Get-FileHash -InputStream $archive -Algorithm SHA256 -ErrorAction Stop).Hash.ToLowerInvariant()
    $archive.Position = 0
    $receiver = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'receive-wsl.sh')).Replace("`r`n","`n")
    $start = [Diagnostics.ProcessStartInfo]::new($WslExe)
    $start.UseShellExecute = $false
    $start.RedirectStandardInput = $true
    $start.StandardInputEncoding = [Text.UTF8Encoding]::new($false)
    foreach ($arg in @('-d',$Distro,'-u','root','--exec','/bin/bash','-c',$receiver,'yhwh-receive',$digest,$archive.Length,$checks.Count)) {
      $start.ArgumentList.Add([string]$arg)
    }
    foreach ($check in $checks) { $start.ArgumentList.Add($check) }
    Send-WslPayloadStream $start $archive
  } finally { $archive.Dispose() }
}

function Write-WslPayloadArchive($TarExe, $Files, $stage, $checks, $archive) {
  $tar = [Diagnostics.ProcessStartInfo]::new($TarExe)
  $tar.UseShellExecute = $false
  $tar.RedirectStandardOutput = $true
  [void]$tar.Environment.Remove('TAR_OPTIONS')
  [void]$tar.Environment.Remove('GZIP')
  $tar.Environment['COPYFILE_DISABLE'] = '1'
  foreach ($arg in @('-czf','-','--format','ustar','--no-recursion')) { $tar.ArgumentList.Add($arg) }
  if ($stage) { $tar.WorkingDirectory = $stage.FullName }
  $directory = $null
  foreach ($name in $Files.Keys) {
    $path = $Files[$name]
    $parent = [IO.Path]::GetDirectoryName($path)
    if ($stage) {
      # Copy bytes without inheriting read-only attributes from installation media.
      [IO.File]::WriteAllBytes((Join-Path $stage.FullName $name), [IO.File]::ReadAllBytes($path))
    } elseif ($parent -cne $directory) {
      $tar.ArgumentList.Add('-C')
      $tar.ArgumentList.Add($parent)
      $directory = $parent
    }
    $tar.ArgumentList.Add($name)
    $hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256 -ErrorAction Stop).Hash.ToLowerInvariant()
    $checks.Add("${hash}:$name")
  }

  $packer = [Diagnostics.Process]::Start($tar)
  try {
    $packer.StandardOutput.BaseStream.CopyTo($archive)
    $packer.WaitForExit()
    if ($packer.ExitCode -ne 0 -or !$archive.Length) { throw 'Could not build WSL payload.' }
  } finally { $packer.Dispose() }
}

function Send-WslPayloadStream([Diagnostics.ProcessStartInfo]$StartInfo, [IO.Stream]$Archive) {
  # Keep diagnostics attached and bypass PowerShell's text pipeline. Close
  # stdin before waiting so the receiver can verify EOF before provisioning.
  $process = [Diagnostics.Process]::Start($StartInfo)
  try {
    try { $Archive.CopyTo($process.StandardInput.BaseStream) }
    finally { $process.StandardInput.Close() }
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) { throw "WSL transfer or provisioning failed (exit $($process.ExitCode))." }
  } finally { $process.Dispose() }
}
