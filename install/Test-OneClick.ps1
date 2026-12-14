#requires -Version 7.0
[CmdletBinding()]
param([string]$Installer)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$buildErrors=$null
$buildAst=[Management.Automation.Language.Parser]::ParseFile((Join-Path $repo 'Build-Release.ps1'),[ref]$null,[ref]$buildErrors)
if($buildErrors){throw 'Build-Release parser errors.'}
foreach($fn in $buildAst.FindAll({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst]},$false)) {
  if($fn.Name -in @('Invoke-ValidationProcess','Test-ValidationSuccess','Assert-ValidationSuccess')){. ([scriptblock]::Create($fn.Extent.Text))}
}
$source = Join-Path $repo 'Install-YHWH.ps1'
$test = Join-Path $repo ('.test\one click ' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $test -Force | Out-Null
$checks = 0
function Check([bool]$Passed, [string]$Name) {
  if (-not $Passed) { throw "FAIL: $Name" }
  $script:checks++
  Write-Host "[PASS] $Name"
}
function Reject([scriptblock]$Action, [string]$Message) {
  $rejected = $false
  try { & $Action | Out-Null } catch { $rejected = $_.Exception.Message -like "*$Message*"; if(-not $rejected){throw} }
  Check $rejected "Reject: $Message"
}
# Load function declarations only. Never invoke the real installer/WSL/download path.
$parseErrors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($source,[ref]$null,[ref]$parseErrors)
Check (-not $parseErrors) 'Bootstrap parses in this PowerShell version'
foreach ($fn in $ast.FindAll({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst]}, $false)) {
  . ([scriptblock]::Create($fn.Extent.Text))
}
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
function MakeZip([string]$Name, [string[]]$Entries) {
  $path=Join-Path $test $Name
  $zip=[IO.Compression.ZipFile]::Open($path,[IO.Compression.ZipArchiveMode]::Create)
  try {
    foreach($entry in $Entries) {
      $writer=[IO.StreamWriter]::new($zip.CreateEntry($entry).Open())
      try{$writer.Write('fixture')}finally{$writer.Dispose()}
    }
  }finally{$zip.Dispose()}
  return $path
}
$zip=MakeZip 'valid.zip' @('pi-kether-portable/.codex-plugin/plugin.json','pi-kether-portable/README.en.md')
$out=Join-Path $test 'valid extracted'
Expand-YhwhArchive $zip $out
Check (Test-Path -LiteralPath (Join-Path $out 'pi-kether-portable/.codex-plugin/plugin.json')) 'Extraction preserves dotfiles and spaces'
Reject {Expand-YhwhArchive $zip $out} 'new directory'
foreach($entry in @('../escaped.txt','/rooted.txt','folder/../../escaped.txt','folder/file:stream','NUL.txt','folder./file.txt')) {
  $bad=MakeZip ([guid]::NewGuid().ToString('N')+'.zip') @($entry)
  $badOut=Join-Path $test ([guid]::NewGuid().ToString('N'))
  Reject {Expand-YhwhArchive $bad $badOut} 'Unsafe'
  Check (-not(Test-Path -LiteralPath $badOut)) 'Unsafe archive rejected before destination creation'
}
$bad=MakeZip 'duplicate.zip' @('File.txt','file.txt')
Reject {Expand-YhwhArchive $bad (Join-Path $test 'duplicates')} 'duplicate'
$hash=(Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
Assert-YhwhHash $zip $hash
Reject {Assert-YhwhHash $zip ('0'*64)} 'SHA256'
$script:PayloadBase64=[Convert]::ToBase64String([IO.File]::ReadAllBytes($zip))
$script:PayloadSha256='0'*64
Reject {Expand-YhwhPayload (Join-Path $test 'tampered')} 'checksum mismatch'
Check (-not(Test-Path -LiteralPath (Join-Path $test 'tampered'))) 'Tampered payload makes no destination'
$script:PayloadSha256=$hash
$expanded=Expand-YhwhPayload (Join-Path $test 'embedded')
Check (Test-Path -LiteralPath (Join-Path $expanded 'README.en.md')) 'Embedded payload round-trip'

# Mocks fail closed if a test takes an unexpected external-action branch.
function Get-CimInstance { [pscustomobject]@{CommandLine=$script:fakeCommand} }
$fakePlugin=Join-Path $test 'existing plugin'
New-Item -ItemType Directory -Path $fakePlugin | Out-Null
Reject {Assert-YhwhInstallAllowed $fakePlugin} 'already installed'
$script:fakeCommand='node.exe "'+$fakePlugin+'\scripts\stdio-server.mjs"'
Reject {Assert-YhwhInstallAllowed $fakePlugin -Upgrade} 'runtime is active'
$script:fakeCommand='node.exe unrelated.js'
Assert-YhwhInstallAllowed $fakePlugin -Upgrade
Check $true 'Explicit stopped upgrade allowed'
function wsl.exe {
  $global:LASTEXITCODE=0
  if (($args -join ' ') -eq '--list --quiet') { return 'YHWH' }
  if (($args -join ' ') -in @('-d YHWH -u root -- cat /etc/yhwh-owner','-d YHWH -u root cat /etc/yhwh-owner')) { return $script:fakeOwner }
  throw "Unexpected WSL mutation in tests: $($args -join ' ')"
}
function Get-YhwhDownload { throw 'Unexpected download in ownership tests' }
$ownerRoot=Join-Path $test 'owner'
New-Item -ItemType Directory -Path $ownerRoot | Out-Null
Reject {Initialize-YhwhDistro $ownerRoot $null $null} 'unmanaged'
@{id=('a'*32)}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $ownerRoot 'distro-owner.json') -Encoding UTF8
$script:fakeOwner='b'*32
Reject {Initialize-YhwhDistro $ownerRoot $null $null} 'ownership mismatch'
$script:fakeOwner='a'*32
Initialize-YhwhDistro $ownerRoot $null $null
Check $true 'Owned WSL reused without import or download'

$engine=Join-Path $PSHOME 'pwsh.exe'
$parentModulePath=$env:PSModulePath
$ps51=Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
$cp=Invoke-ValidationProcess $ps51 @('-NoProfile','-Command','[Console]::Write([Console]::OutputEncoding.CodePage)') 60 $test
Assert-ValidationSuccess $cp $ps51 60
Check ($cp.stdout -match '^\d+$') 'Windows PowerShell code page is numeric'
$legacyEncoding=[Text.Encoding]::GetEncoding([int]$cp.stdout)
$legacy=Invoke-ValidationProcess $ps51 @('-NoProfile','-Command','Get-Command Get-FileHash | Out-Null;[Console]::Error.Write("legacy-"+[char]0x00E9);exit 37') 10 $test $legacyEncoding
Check ($legacy.status -eq 37 -and $legacy.stderr -ceq ('legacy-'+[char]0x00E9) -and $legacy.stderr -ceq $legacyEncoding.GetString($legacyEncoding.GetBytes('legacy-'+[char]0x00E9))) 'Windows PowerShell modules and code-page diagnostics preserved'
Check ($env:PSModulePath -ceq $parentModulePath) 'Legacy child leaves parent module path unchanged'
$ok=Invoke-ValidationProcess $engine @('-NoProfile','-Command','[Console]::Write("out");[Console]::Error.Write("err")') 10 $test
Check ((Test-ValidationSuccess $ok) -and $ok.stdout -eq 'out' -and $ok.stderr -eq 'err') 'Process success accepts stderr and retains streams'
$fail=Invoke-ValidationProcess $engine @('-NoProfile','-Command','[Console]::Error.Write("failure");exit 37') 10 $test
Check ($fail.status -eq 37 -and $fail.stderr -eq 'failure' -and -not(Test-ValidationSuccess $fail)) 'Process nonzero status retained'
$missing=Invoke-ValidationProcess (Join-Path $test 'missing executable') @() 2 $test
Check ($null -eq $missing.status -and $missing.error -and -not(Test-ValidationSuccess $missing)) 'Missing executable has unknown status and error'
$fixture=Join-Path $test 'argument fixture.ps1'
'param([string]$Value); [Console]::Write($Value)' | Set-Content -LiteralPath $fixture
$quoted=Invoke-ValidationProcess $engine @('-NoProfile','-File',$fixture,'-Value','space "quoted" path') 10 $test
Check ((Test-ValidationSuccess $quoted) -and $quoted.stdout -eq 'space "quoted" path') 'Process arguments preserve quotes and spaces'
$large=Invoke-ValidationProcess $engine @('-NoProfile','-Command','[Console]::Out.Write("x"*100000);[Console]::Error.Write("y"*100000)') 15 $test
Check ((Test-ValidationSuccess $large) -and $large.stdout.Length -eq 100000 -and $large.stderr.Length -eq 100000) 'Process drains both large streams without deadlock'
$timer=[Diagnostics.Stopwatch]::StartNew()
$slow=Invoke-ValidationProcess $engine @('-NoProfile','-Command','Start-Sleep -Seconds 3') 1 $test
$timer.Stop()
Check ($slow.timedOut -and $null -ne $slow.status -and -not $slow.signal -and $timer.Elapsed.TotalSeconds -lt 8) 'Process timeout bounded and child reaped'
try { Assert-ValidationSuccess $fail $engine 10; $diagnostic='' } catch { $diagnostic=$_.Exception.Message }
Check ($diagnostic.Contains($engine) -and $diagnostic.Contains('timeout=10s') -and $diagnostic.Contains('37 (0x25)') -and $diagnostic.Contains('stderr:') -and $diagnostic.Contains('failure')) 'Failure diagnostic includes executable, timeout, status and stderr'
try { Invoke-ValidationProcess $engine @() 0 $test; $invalidTimeout=$false } catch { $invalidTimeout=$true }
Check $invalidTimeout 'Nonpositive process timeout rejected'
$planTarget=Join-Path $test 'plan install target'
foreach($planArguments in @(@('-NoProfile','-ExecutionPolicy','Bypass','-File',$source,'-PlanOnly','-InstallRoot',$planTarget),@('-NoProfile','-ExecutionPolicy','Bypass','-File',$source,'-PlanOnly','-InstallRoot',$planTarget,'-Hosts','cursor,vscode-copilot,windsurf,cline,roo-code,gemini-cli,kiro,zed,continue,lm-studio'))) {
  $r=Invoke-ValidationProcess $engine $planArguments 60 $test
  Assert-ValidationSuccess $r $engine 60
  Check (-not(Test-Path -LiteralPath $planTarget)) 'Plan is read-only'
}
$featureScript=Join-Path $PSScriptRoot 'Set-CodexFeatures.ps1'
$fresh=& $featureScript -Text ''
Check ($fresh -match '(?s)\[features\]\s+multi_agent = false') 'Fresh Codex config uses the features table'
$original="model = 'example'`n[features]`nother = true`nmulti_agent = true`n[projects.example]`nmulti_agent = true`n"
$updated=& $featureScript -Text $original
Check ($updated -match '(?s)\[features\].*?other = true.*?multi_agent = false') 'Existing features are preserved while Pi routing is selected'
Check ($updated -match '(?s)\[projects.example\]\s+multi_agent = true') 'Unrelated TOML tables are preserved'
Check ((& $featureScript -Text $updated) -eq $updated) 'Feature edit is idempotent'
$legacy=& $featureScript -Text "multi_agent = true`nmodel = 'example'"
Check (-not($legacy.StartsWith('multi_agent')) -and $legacy.Contains('[features]')) 'Legacy root feature migrates into its table'
$emptyTable=& $featureScript -Text '[features]'
Check ($emptyTable -match '(?s)\[features\]\s+multi_agent = false') 'Empty features table is supported'
Reject {& $featureScript -Text 'features = { other = true }'} 'manual migration'
if($Installer) {
  $actualOut=Join-Path $test 'release extracted'
  $r=Invoke-ValidationProcess $engine @('-NoProfile','-ExecutionPolicy','Bypass','-File',$Installer,'-ExtractOnly','-Destination',$actualOut) 180 $test
  Assert-ValidationSuccess $r $engine 180
  Check (Test-ValidationSuccess $r) 'Generated installer extracts successfully'
  $ps51Out=Join-Path $test 'PS51 release extracted'
  $r=Invoke-ValidationProcess $ps51 @('-NoProfile','-ExecutionPolicy','Bypass','-File',$Installer,'-ExtractOnly','-Destination',$ps51Out) 180 $test $legacyEncoding
  Assert-ValidationSuccess $r $ps51 180
  $ps51Package=Join-Path $ps51Out 'pi-kether-portable'
  $representative='payload/pi-dispatch/.codex-plugin/plugin.json'
  Check ((Test-Path -LiteralPath (Join-Path $ps51Package $representative)) -and ((Get-FileHash -LiteralPath (Join-Path $ps51Package $representative) -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath (Join-Path (Join-Path $actualOut 'pi-kether-portable') $representative) -Algorithm SHA256).Hash)) 'PS51 generated installer extraction matches PS7 payload SHA256'
  $package=Join-Path $actualOut 'pi-kether-portable'
  $packedManifest=Get-Content -LiteralPath (Join-Path $package 'portable.manifest.json') -Raw | ConvertFrom-Json
  $packedLock=Get-Content -LiteralPath (Join-Path $package 'payload/wsl-package-lock.json') -Raw | ConvertFrom-Json -AsHashtable
  $packedWsl=Get-Content -LiteralPath (Join-Path $package 'install/provision-wsl.sh') -Raw
  Check ($packedManifest.components.piCodingAgent -ceq '1.5.1' -and $packedLock.packages[''].dependencies['@earendil-works/pi-coding-agent'] -ceq '1.5.1' -and $packedLock.packages['node_modules/@earendil-works/pi-coding-agent'].version -ceq '1.5.1' -and $packedWsl.Contains('PI_VERSION="1.5.1"')) 'Packaged Windows and WSL Pi remain on 1.5.1'
  Check ((Get-FileHash -LiteralPath (Join-Path $package 'payload/wsl-package-lock.json') -Algorithm SHA256).Hash.ToLowerInvariant() -ceq '27887b43d9346d533cf0e7c4fde2d0994cb0e5311cd06c7a3ed253bceeb13389') 'Packaged Pi dependency lock matches the verified runtime'
  foreach($requiredPiFile in @('payload/pi-dispatch/scripts/sdk-tree-integrity.mjs','payload/pi-dispatch/scripts/pi-151-home.mjs','payload/pi-dispatch/extensions/data-capacity.js','licenses/pi-1.5.1-MIT.txt','install/check-pi-downgrade.py','install/HostPolicyPreservation.ps1','install/WslPayload.ps1','install/wsl-payload.json','install/receive-wsl.sh','install/assert-existing-plugin.mjs','install/Release-Files.ps1','install/Resolve-PackagedSource.ps1','install/Test-ReleaseContents.ps1')) {
    Check (Test-Path -LiteralPath (Join-Path $package $requiredPiFile) -PathType Leaf) "Release contains $requiredPiFile"
  }
  foreach($approvalFile in @('payload/pi-dispatch/scripts/stdio-proxy.mjs','payload/pi-dispatch/scripts/lsp-approval-runner.mjs','payload/pi-dispatch/scripts/lsp-approval-state.mjs','payload/pi-dispatch/scripts/lsp-approval-worker.mjs','payload/pi-dispatch/scripts/lsp-change-detector.mjs')) {
    $packed=Join-Path $package $approvalFile
    Check ((Test-Path -LiteralPath $packed -PathType Leaf) -and ((Get-FileHash -LiteralPath $packed -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath (Join-Path $repo $approvalFile) -Algorithm SHA256).Hash)) "Release preserves LSP confirmation: $approvalFile"
  }
  foreach($componentFile in @('install/Test-CloudInstall.ps1','payload/pi-dispatch/scripts/task-components.mjs','payload/pi-dispatch/scripts/project-memory-context.mjs','payload/pi-dispatch/scripts/gateway.mjs','payload/pi-dispatch/scripts/host-workflow.mjs','payload/pi-dispatch/tests/task-components.test.mjs','payload/pi-dispatch/tests/gateway-memory.test.mjs','payload/pi-dispatch/tests/host-workflow.test.mjs','payload/pi-dispatch/workflow/catalog.json','payload/workflow-skills/kether-governance/SKILL.md','templates/AGENTS.kether.md','templates/host-primary.md','templates/agent-references/pi-routing.md','templates/agent-references/coordinator-only.md','templates/agent-references/task-tiers.md','templates/agent-references/delegation.md')) {
    $packed=Join-Path $package $componentFile
    Check ((Test-Path -LiteralPath $packed -PathType Leaf) -and ((Get-FileHash -LiteralPath $packed -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath (Join-Path $repo $componentFile) -Algorithm SHA256).Hash)) "Release preserves task component support: $componentFile"
  }
  $proxy=Get-Content -LiteralPath (Join-Path $package 'payload/pi-dispatch/scripts/stdio-proxy.mjs') -Raw
  Check ($proxy.Contains('LSP_CONFIRMATION_TIMEOUT_MS=180000') -and $proxy.Contains('confirmation_unavailable')) 'Packaged LSP confirmation retains the timeout and fail-closed response'
  $shared=Get-Content -LiteralPath (Join-Path $package 'install/Get-SharedGatewayConnection.ps1') -Raw
  Check ($shared.Contains("'lsp_confirmed_request'")) 'Packaged shared connection exposes the confirmed LSP entry'
  foreach($required in @('Workflow.ps1','payload/pi-dispatch/.codex-plugin/plugin.json','payload/wsl-package-lock.json','templates/agent-references/pi-routing.md','README.md','README.en.md','.readme-assets/en.svg','install/bootstrap-dependencies.json','templates/host-primary.md','payload/pi-dispatch/workflow/catalog.json','payload/pi-dispatch/scripts/host-profiles.mjs','payload/pi-dispatch/scripts/check-host-connection.mjs','payload/pi-dispatch/scripts/reviewer-route-config.mjs','install/Export-HostProfiles.ps1','docs/host-integration.md','docs/host-integration.en.md','payload/pi-dispatch/scripts/common-client-profiles.mjs','docs/common-clients.md','docs/common-clients.en.md','install/Apply-HindsightWrapper.ps1','templates/hindsight-coding-agent/SKILL.md')) {
    Check (Test-Path -LiteralPath (Join-Path $package $required)) "Release contains $required"
  }
  foreach($licenseFile in @('install/Test-Multilspy.py','payload/pi-dispatch/tests/multilspy-probe.test.py','payload/pi-dispatch/tests/multilspy-server-fixture.py','payload/multilspy-requirements.txt','licenses/multilspy-dependencies.json','licenses/multilspy-dependency-notices.txt','licenses/multilspy-0.0.15-MIT.txt','licenses/multilspy-OLSP-MIT.txt','payload/pi-dispatch/scripts/multilspy-probe.py','payload/pi-dispatch/scripts/legacy-structural-bootstrap.mjs','LICENSE','NOTICE','THIRD_PARTY.md','THIRD_PARTY.en.md','licenses/sources.json','licenses/MIT-standard-reference.txt','licenses/pi-lsp-extension-evidence.json','docs/lsp-component.md','docs/lsp-component.en.md','docs/lsp-license-remediation.md','docs/lsp-license-remediation.en.md','docs/upstream-lsp-license-request.md','install/Set-ClaudeApiKey.ps1','payload/pi-dispatch/scripts/anthropic-api-credential.mjs','payload/pi-dispatch/scripts/claude-api-auth.mjs','licenses/dependency-inventory.json','licenses/pi-0.84.4-MIT.txt','licenses/pi-claude-code-provider-0.1.4-MIT.txt','licenses/pi-lsp-extension-NOTICE.txt','licenses/pi-lsp-extension-1.3.0.package.json','licenses/claude-code-2.1.250-NOTICE.txt','payload/pi-dispatch/LICENSE','payload/pi-dispatch/NOTICE','payload/pi-dispatch/THIRD_PARTY_NOTICES.txt','docs/claude-code-feasibility.md','docs/claude-code-feasibility.en.md')) {
    $packedFile=Join-Path $package $licenseFile
    Check ((Test-Path -LiteralPath $packedFile) -and ((Get-FileHash -LiteralPath $packedFile).Hash -eq (Get-FileHash -LiteralPath (Join-Path $repo $licenseFile)).Hash)) "Release preserves $licenseFile"
  }
  foreach($providerFile in @('install/Migrate-ApiCredentials.ps1','install/Test-ApiEncryption.ps1','payload/pi-dispatch/scripts/ApiCredentialStore.ps1','payload/pi-dispatch/scripts/Read-ApiCredential.ps1','payload/pi-dispatch/scripts/windows-api-credential.mjs','payload/pi-dispatch/scripts/accept-api-packet.mjs','install/Set-ProviderConfig.ps1','install/Set-ProviderApiKey.ps1','install/Open-YhwhProviders.ps1','install/provider-config.mjs','templates/provider-config.example.json','payload/pi-dispatch/scripts/controlled-provider.mjs','payload/pi-dispatch/scripts/provider-transport.mjs','payload/pi-dispatch/extensions/controlled-provider.js','payload/pi-dispatch/extensions/role-presets.js','docs/provider-configuration.md','docs/provider-configuration.en.md')) {
    $packed=Join-Path $package $providerFile
    Check ((Test-Path -LiteralPath $packed) -and ((Get-FileHash -LiteralPath $packed).Hash -eq (Get-FileHash -LiteralPath (Join-Path $repo $providerFile)).Hash)) "Release preserves $providerFile"
  }
  foreach($adapterFile in @('install/Test-PiLspAdapter.py','payload/pi-dispatch/extensions/lsp-proxy.js','payload/pi-dispatch/scripts/lsp-sandbox-broker.mjs','payload/pi-dispatch/pi-extensions/lsp/index.mjs','payload/pi-dispatch/pi-extensions/lsp/package.json','payload/pi-dispatch/tests/lsp-adapter-agent.mjs','docs/pi-lsp-adapter.md','docs/pi-lsp-adapter.en.md')) {
    $packed=Join-Path $package $adapterFile
    Check ((Test-Path -LiteralPath $packed) -and ((Get-FileHash -LiteralPath $packed).Hash -eq (Get-FileHash -LiteralPath (Join-Path $repo $adapterFile)).Hash)) "Release preserves $adapterFile"
  }
  foreach($sessionFile in @('install/provision-go-rust.sh','licenses/go-rust-runtime.json','payload/pi-dispatch/tests/lsp-reuse-benchmark.mjs','payload/pi-dispatch/tests/python-reuse-benchmark.mjs','payload/pi-dispatch/tests/cpp-reuse-benchmark.mjs','payload/pi-dispatch/tests/csharp-reuse-benchmark.mjs','payload/pi-dispatch/tests/java-reuse-benchmark.mjs','payload/pi-dispatch/scripts/java-probe-launch.py','payload/pi-dispatch/tests/csharp-probe.test.mjs','payload/pi-dispatch/scripts/csharp-probe-project.mjs','payload/pi-dispatch/tests/lsp-session-fixture.mjs','payload/pi-dispatch/tests/lsp-session.test.mjs')) {
    $packed=Join-Path $package $sessionFile
    Check ((Test-Path -LiteralPath $packed) -and ((Get-FileHash -LiteralPath $packed).Hash -eq (Get-FileHash -LiteralPath (Join-Path $repo $sessionFile)).Hash)) "Release preserves $sessionFile"
  }
  foreach($generatedPageFile in @('payload/pi-dispatch/extensions/source-window.js','payload/pi-dispatch/tests/source-window.test.mjs','docs/generated-page-adapter.md','docs/generated-page-adapter.en.md')) {
    $packed=Join-Path $package $generatedPageFile
    Check ((Test-Path -LiteralPath $packed) -and ((Get-FileHash -LiteralPath $packed -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath (Join-Path $repo $generatedPageFile) -Algorithm SHA256).Hash)) "Release preserves $generatedPageFile"
  }
  $files=@(Get-ChildItem -LiteralPath $package -Recurse -Force -File)
  $badFiles=@($files|Where-Object{$_.FullName -match '[\\/](node_modules|\.git|\.runtime)[\\/]|[\\/]auth\.json$|[\\/](anthropic-api-key|provider-config|provider-credentials)\.json$|[\\/]\.env[^\\/]*$'})
  Check ($badFiles.Count -eq 0) 'Release excludes dependencies, credentials and runtime state'
  $generatedPlan=Join-Path $test 'generated plan'
  $r=Invoke-ValidationProcess $engine @('-NoProfile','-ExecutionPolicy','Bypass','-File',$Installer,'-PlanOnly','-InstallRoot',$generatedPlan) 60 $test
  Assert-ValidationSuccess $r $engine 60
  Check ((Test-ValidationSuccess $r) -and -not(Test-Path -LiteralPath $generatedPlan)) 'Generated installer plan remains read-only'
  $ps51Plan=Join-Path $test 'PS51 generated plan target'
  $r=Invoke-ValidationProcess $ps51 @('-NoProfile','-ExecutionPolicy','Bypass','-File',$Installer,'-PlanOnly','-InstallRoot',$ps51Plan) 60 $test $legacyEncoding
  Assert-ValidationSuccess $r $ps51 60
  Check (-not(Test-Path -LiteralPath $ps51Plan)) 'PS51 generated installer plan remains read-only'
}
Write-Host "[PASS] $checks one-click checks; no host installation, WSL mutation or model calls."
