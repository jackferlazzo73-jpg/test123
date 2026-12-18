<#
.SYNOPSIS
  test123 site sync: Quest -> encrypted site data -> GitHub, and website edits -> Quest.

.DESCRIPTION
  1. Pulls site-data.json from the Quest over USB (adb).
  2. Asks for the site password (hidden). The password is never written to disk or logs.
  3. Encrypts the data into data\site-data.enc.json (AES-256-GCM, key from PBKDF2-SHA256).
  4. Runs `git pull`, decrypts data\schedule-edits.enc.json (edits made on the website) and pushes it
     to the Quest as schedule-edits.json, where the game applies it.
  5. Commits the encrypted files and pushes with your own git sign-in.

  Only ciphertext is committed. Plain files stay in the git-ignored .local\ folder.

.PARAMETER NoPush
  Do everything except `git commit` and `git push`.
.PARAMETER NoGit
  Skip all git steps (no pull, commit or push).
.PARAMETER SkipAdb
  Do not talk to the Quest. Read the data from -DataFile instead, and do not push edits to the Quest.
.PARAMETER DataFile
  With -SkipAdb: the site-data.json to use (default .local\site-data.json).
.PARAMETER NewPassword
  Change the site password: asks for the current one, then the new one twice. Everyone must use the new
  password after this; remembered keys on devices stop working.
.PARAMETER Password
  For automated tests only (a SecureString). Normally leave it out and type the password at the prompt.

.EXAMPLE
  .\site-sync.ps1
.EXAMPLE
  .\site-sync.ps1 -NoPush
#>
[CmdletBinding()]
param(
  [switch]$NoPush,
  [switch]$NoGit,
  [switch]$SkipAdb,
  [string]$DataFile,
  [switch]$NewPassword,
  [Security.SecureString]$Password,
  [string]$RepoDir,
  [string]$GitHubRepo = 'jackferlazzo73-jpg/test123',
  [string]$Adb = 'C:\Program Files\Unity\Hub\Editor\6000.6.8f1\Editor\Data\PlaybackEngines\AndroidPlayer\SDK\platform-tools\adb.exe',
  [string]$Package = 'com.frostline.hockey',
  [int]$Iterations = 600000
)

Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
$Utf8 = New-Object System.Text.UTF8Encoding($false)
# Windows PowerShell 5.1 leaves $PSScriptRoot empty inside param() defaults, so work out the folder here.
if (-not $RepoDir) { $RepoDir = $PSScriptRoot }
if (-not $RepoDir) { $RepoDir = Split-Path -Parent $MyInvocation.MyCommand.Path }

$DataDir   = Join-Path $RepoDir 'data'
$LocalDir  = Join-Path $RepoDir '.local'
$KeyInfo   = Join-Path $DataDir 'keyinfo.json'
$SiteEnc   = Join-Path $DataDir 'site-data.enc.json'
$EditsEnc  = Join-Path $DataDir 'schedule-edits.enc.json'
$QuestDir  = "/sdcard/Android/data/$Package/files"
$CheckText = 'test123-key-check'
# Files the script may commit. Anything else staged makes it stop.
$CommitList = @('data/keyinfo.json', 'data/site-data.enc.json')

function Say([string]$msg) { Write-Host "  $msg" }
function Step([string]$msg) { Write-Host ""; Write-Host "== $msg" -ForegroundColor Cyan }
function Fail([string]$msg) { Write-Host ""; Write-Host "STOPPED: $msg" -ForegroundColor Red; exit 1 }

# ---------------------------------------------------------------- crypto (Windows CNG; works in PowerShell 5.1)
if (-not ('Test123Gcm' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
public static class Test123Gcm {
  [StructLayout(LayoutKind.Sequential)]
  struct AuthInfo {
    public int cbSize; public int dwInfoVersion;
    public IntPtr pbNonce; public int cbNonce;
    public IntPtr pbAuthData; public int cbAuthData;
    public IntPtr pbTag; public int cbTag;
    public IntPtr pbMacContext; public int cbMacContext;
    public int cbAAD; public long cbData; public int dwFlags;
  }
  [DllImport("bcrypt.dll", CharSet = CharSet.Unicode)] static extern int BCryptOpenAlgorithmProvider(out IntPtr h, string alg, string impl, int flags);
  [DllImport("bcrypt.dll", CharSet = CharSet.Unicode)] static extern int BCryptSetProperty(IntPtr h, string prop, byte[] val, int cb, int flags);
  [DllImport("bcrypt.dll")] static extern int BCryptGenerateSymmetricKey(IntPtr hAlg, out IntPtr hKey, IntPtr obj, int cbObj, byte[] secret, int cbSecret, int flags);
  [DllImport("bcrypt.dll")] static extern int BCryptEncrypt(IntPtr hKey, byte[] input, int cbIn, ref AuthInfo info, byte[] iv, int cbIv, byte[] output, int cbOut, out int cbResult, int flags);
  [DllImport("bcrypt.dll")] static extern int BCryptDecrypt(IntPtr hKey, byte[] input, int cbIn, ref AuthInfo info, byte[] iv, int cbIv, byte[] output, int cbOut, out int cbResult, int flags);
  [DllImport("bcrypt.dll")] static extern int BCryptDestroyKey(IntPtr h);
  [DllImport("bcrypt.dll")] static extern int BCryptCloseAlgorithmProvider(IntPtr h, int flags);

  static void Ok(int st, string what) { if (st != 0) throw new CryptographicException(what + " failed: 0x" + st.ToString("X8")); }

  static byte[] Run(bool enc, byte[] key, byte[] nonce, byte[] data, byte[] tagIn, out byte[] tagOut) {
    IntPtr alg, hKey; tagOut = null;
    Ok(BCryptOpenAlgorithmProvider(out alg, "AES", null, 0), "open");
    try {
      byte[] mode = System.Text.Encoding.Unicode.GetBytes("ChainingModeGCM\0");
      Ok(BCryptSetProperty(alg, "ChainingMode", mode, mode.Length, 0), "mode");
      Ok(BCryptGenerateSymmetricKey(alg, out hKey, IntPtr.Zero, 0, key, key.Length, 0), "key");
      try {
        byte[] tag = enc ? new byte[16] : tagIn;
        GCHandle hn = GCHandle.Alloc(nonce, GCHandleType.Pinned), ht = GCHandle.Alloc(tag, GCHandleType.Pinned);
        try {
          AuthInfo ai = new AuthInfo();
          ai.cbSize = Marshal.SizeOf(typeof(AuthInfo)); ai.dwInfoVersion = 1;
          ai.pbNonce = hn.AddrOfPinnedObject(); ai.cbNonce = nonce.Length;
          ai.pbTag = ht.AddrOfPinnedObject(); ai.cbTag = tag.Length;
          byte[] output = new byte[data.Length]; int n;
          int st = enc ? BCryptEncrypt(hKey, data, data.Length, ref ai, null, 0, output, output.Length, out n, 0)
                       : BCryptDecrypt(hKey, data, data.Length, ref ai, null, 0, output, output.Length, out n, 0);
          if (!enc && st == unchecked((int)0xC000A002)) throw new CryptographicException("Wrong password (authentication failed).");
          Ok(st, enc ? "encrypt" : "decrypt");
          if (enc) tagOut = tag;
          return output;
        } finally { hn.Free(); ht.Free(); }
      } finally { BCryptDestroyKey(hKey); }
    } finally { BCryptCloseAlgorithmProvider(alg, 0); }
  }

  // Returns ciphertext || 16-byte tag (the WebCrypto layout).
  public static byte[] Encrypt(byte[] key, byte[] nonce, byte[] plain) {
    byte[] tag; byte[] ct = Run(true, key, nonce, plain, null, out tag);
    byte[] all = new byte[ct.Length + 16]; Buffer.BlockCopy(ct, 0, all, 0, ct.Length); Buffer.BlockCopy(tag, 0, all, ct.Length, 16);
    return all;
  }
  public static byte[] Decrypt(byte[] key, byte[] nonce, byte[] ctAndTag) {
    if (ctAndTag.Length < 16) throw new CryptographicException("Ciphertext too short.");
    byte[] ct = new byte[ctAndTag.Length - 16], tag = new byte[16];
    Buffer.BlockCopy(ctAndTag, 0, ct, 0, ct.Length); Buffer.BlockCopy(ctAndTag, ct.Length, tag, 0, 16);
    byte[] unused; return Run(false, key, nonce, ct, tag, out unused);
  }
}
'@
}

function New-RandomBytes([int]$n) {
  $b = New-Object byte[] $n
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $rng.GetBytes($b); $rng.Dispose()
  return ,$b
}

# PBKDF2-SHA256 from a SecureString, without making a managed string of the password.
function Get-DerivedKey([Security.SecureString]$Secure, [byte[]]$Salt, [int]$Iter) {
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToGlobalAllocUnicode($Secure)
  $chars = New-Object char[] $Secure.Length
  $pw = $null
  try {
    [Runtime.InteropServices.Marshal]::Copy($ptr, $chars, 0, $chars.Length)
    $pw = [Text.Encoding]::UTF8.GetBytes($chars)
    $kdf = New-Object Security.Cryptography.Rfc2898DeriveBytes($pw, $Salt, $Iter, [Security.Cryptography.HashAlgorithmName]::SHA256)
    $key = $kdf.GetBytes(32); $kdf.Dispose()
    return ,$key
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeGlobalAllocUnicode($ptr)
    [Array]::Clear($chars, 0, $chars.Length)
    if ($pw) { [Array]::Clear($pw, 0, $pw.Length) }
  }
}

function Protect-Bytes([byte[]]$Key, [byte[]]$Plain) {
  $iv = New-RandomBytes 12
  $ct = [Test123Gcm]::Encrypt($Key, $iv, $Plain)
  return [ordered]@{ v = 1; alg = 'AES-256-GCM'; iv = [Convert]::ToBase64String($iv); ct = [Convert]::ToBase64String($ct) }
}
function Unprotect-Bytes([byte[]]$Key, $Envelope) {
  if ($Envelope.alg -ne 'AES-256-GCM') { throw "Unknown file format '$($Envelope.alg)'" }
  return ,([Test123Gcm]::Decrypt($Key, [Convert]::FromBase64String($Envelope.iv), [Convert]::FromBase64String($Envelope.ct)))
}
function Write-Json([string]$Path, $Obj) {
  [IO.File]::WriteAllText($Path, ((ConvertTo-Json $Obj -Depth 5 -Compress) + "`n"), $Utf8)
}
function Read-Secure([string]$Prompt) {
  if ($Password) { return $Password }
  $s = Read-Host -Prompt $Prompt -AsSecureString
  if ($s.Length -eq 0) { Fail 'No password typed.' }
  return $s
}
function Test-SameSecure([Security.SecureString]$A, [Security.SecureString]$B) {
  # Compare via a throwaway PBKDF2 (no plain strings).
  $salt = New-RandomBytes 16
  $x = Get-DerivedKey $A $salt 1000; $y = Get-DerivedKey $B $salt 1000
  return ([Convert]::ToBase64String($x) -eq [Convert]::ToBase64String($y))
}
function Strip-Bom([byte[]]$b) {
  if ($b.Length -ge 3 -and $b[0] -eq 0xEF -and $b[1] -eq 0xBB -and $b[2] -eq 0xBF) { return ,([byte[]]$b[3..($b.Length - 1)]) }
  return ,$b
}

# Runs a native program; stderr is captured as text (PowerShell 5.1 would otherwise treat it as an error).
function Invoke-Native([string]$Exe, [string[]]$ArgList) {
  $ErrorActionPreference = 'Continue'
  $out = & $Exe @ArgList 2>&1 | ForEach-Object { if ($_ -is [Management.Automation.ErrorRecord]) { $_.Exception.Message } else { "$_" } }
  return [pscustomobject]@{ Code = $LASTEXITCODE; Text = ($out -join "`n").Trim() }
}
function Invoke-Adb { Invoke-Native $Adb @($args | ForEach-Object { $_ }) }
function Invoke-Git { Invoke-Native 'git' (@('-C', $RepoDir) + @($args | ForEach-Object { $_ })) }

# ---------------------------------------------------------------- start
Write-Host "test123 site sync" -ForegroundColor White
Say "Site folder: $RepoDir"
New-Item -ItemType Directory -Force -Path $DataDir, $LocalDir | Out-Null

$isRepo = $false
if (-not $NoGit) {
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Fail 'git is not installed. Install it from https://git-scm.com/download/win, or run with -NoGit.' }
  $r = Invoke-Git rev-parse --is-inside-work-tree
  $isRepo = ($r.Code -eq 0 -and $r.Text -eq 'true')
  if (-not $isRepo) { Say 'This folder is not a git repo yet, so git steps are skipped. See SETUP.md, step 2.' }
}
$hasUpstream = $false
if ($isRepo) {
  $origin = (Invoke-Git remote get-url origin).Text
  if ($origin -and $origin -notmatch [regex]::Escape($GitHubRepo)) { Write-Warning "This repo's origin is $origin, not github.com/$GitHubRepo. Pass -GitHubRepo owner/name if that is on purpose." }
  $hasUpstream = ((Invoke-Git rev-parse --abbrev-ref --symbolic-full-name '@{u}').Code -eq 0)
  if (-not $hasUpstream) { Say 'This repo is not linked to GitHub yet (no upstream branch), so pull and push are skipped. See SETUP.md, step 2.' }
}

# ---------------------------------------------------------------- 1. data from the Quest
Step '1. Game data'
$plainData = Join-Path $LocalDir 'site-data.json'
if ($SkipAdb) {
  $src = if ($DataFile) { $DataFile } else { $plainData }
  if (-not (Test-Path $src)) { Fail "No data file at $src. Give -DataFile, or plug in the Quest and run without -SkipAdb." }
  if ((Resolve-Path $src).Path -ne (Join-Path (Resolve-Path $LocalDir).Path 'site-data.json')) { Copy-Item $src $plainData -Force }
  Say "Using $src (no Quest)."
} else {
  if (-not (Test-Path $Adb)) { Fail "adb not found at $Adb. Pass -Adb <path to adb.exe>." }
  $d = Invoke-Adb devices
  $devs = @($d.Text -split "`r?`n" | Where-Object { $_ -match "`tdevice$" })
  if ($devs.Count -eq 0) {
    if ($d.Text -match 'unauthorized') { Fail 'The Quest is connected but not allowed. Put the headset on and accept "Allow USB debugging".' }
    Fail 'No Quest found. Plug it in with USB, wake it, and check that developer mode is on.'
  }
  if ($devs.Count -gt 1) { Fail 'More than one Android device is connected. Unplug the others.' }
  $p = Invoke-Adb pull "$QuestDir/site-data.json" $plainData
  if ($p.Code -ne 0) { Fail "Could not copy site-data.json from the Quest.`n  $($p.Text)`n  Start the game once (it writes the file on every save), then try again." }
  Say 'Copied site-data.json from the Quest.'
}
$dataBytes = Strip-Bom ([IO.File]::ReadAllBytes($plainData))
try { $data = $Utf8.GetString($dataBytes) | ConvertFrom-Json } catch { Fail "site-data.json is not valid JSON: $($_.Exception.Message)" }
if ($data.schema -ne 'frostline-site-data') { Fail "site-data.json has schema '$($data.schema)', expected 'frostline-site-data'." }
if ($data.version -ne 1) { Write-Warning "site-data.json is version $($data.version); the site understands version 1. Update the site files." }
Say "Data generated $($data.generatedAt)."

# ---------------------------------------------------------------- 2. git pull (so we see the latest website edits)
if ($isRepo -and $hasUpstream) {
  Step '2. git pull'
  $st = Invoke-Git status --porcelain --untracked-files=no -- data
  if ($st.Text) { Say "Local changes in data\ will be overwritten by this sync:`n$($st.Text)"; $null = Invoke-Git checkout -- data }
  $r = Invoke-Git pull --ff-only
  if ($r.Code -ne 0) { Fail "git pull failed:`n$($r.Text)" }
  Say $r.Text
}

# ---------------------------------------------------------------- 3. password and key
Step '3. Password'
$key = $null
$info = $null
if (Test-Path $KeyInfo) { $info = Get-Content $KeyInfo -Raw | ConvertFrom-Json }
$oldKey = $null

if ($info -and -not $NewPassword) {
  $sec = Read-Secure 'Site password'
  $key = Get-DerivedKey $sec ([Convert]::FromBase64String($info.salt)) ([int]$info.iter)
  try { $null = Unprotect-Bytes $key $info.check }
  catch { Fail 'That is not the site password. (To change the password, run with -NewPassword.)' }
  Say 'Password OK.'
} else {
  if ($info) {
    $cur = Read-Secure 'Current site password'
    $oldKey = Get-DerivedKey $cur ([Convert]::FromBase64String($info.salt)) ([int]$info.iter)
    try { $null = Unprotect-Bytes $oldKey $info.check } catch { Fail 'That is not the current site password.' }
    Say 'Current password OK. Now choose the new one.'
  } else {
    Say 'First run: choose the site password (at least 4 characters). Anyone with it can read the site.'
  }
  $sec = Read-Secure 'New site password'
  if (-not $Password) {
    if ($sec.Length -lt 4) { Fail 'Use at least 4 characters.' }
    if ($sec.Length -lt 10) { Say 'Note: a short password is easy to guess; the site data is public on GitHub, only locked by this password.' }
    $again = Read-Host -Prompt 'Type it again' -AsSecureString
    if (-not (Test-SameSecure $sec $again)) { Fail 'The two passwords did not match. Nothing changed.' }
  }
  $salt = New-RandomBytes 16
  $key = Get-DerivedKey $sec $salt $Iterations
  $info = [ordered]@{ v = 1; kdf = 'PBKDF2-SHA256'; iter = $Iterations; salt = [Convert]::ToBase64String($salt); check = (Protect-Bytes $key $Utf8.GetBytes($CheckText)) }
  # Re-encrypt website edits under the new key before replacing keyinfo.
  if ($oldKey -and (Test-Path $EditsEnc)) {
    $plainEdits = Unprotect-Bytes $oldKey (Get-Content $EditsEnc -Raw | ConvertFrom-Json)
    Write-Json $EditsEnc (Protect-Bytes $key $plainEdits)
    [Array]::Clear($plainEdits, 0, $plainEdits.Length)
    Say 'Re-encrypted the website edits with the new password.'
  }
  Write-Json $KeyInfo $info
  Say 'New key written (data\keyinfo.json holds only the salt and a check value, no secret).'
}
$sec = $null; $Password = $null

# ---------------------------------------------------------------- 4. encrypt site data
Step '4. Encrypt site data'
Write-Json $SiteEnc (Protect-Bytes $key $dataBytes)
# Self-check: decrypt what was just written.
$back = Unprotect-Bytes $key (Get-Content $SiteEnc -Raw | ConvertFrom-Json)
if ([Convert]::ToBase64String($back) -ne [Convert]::ToBase64String($dataBytes)) { Fail 'Self-check failed: encrypted data did not decrypt back.' }
Say "Wrote data\site-data.enc.json ($([math]::Round((Get-Item $SiteEnc).Length / 1KB)) KB, encrypted)."

# ---------------------------------------------------------------- 5. website edits -> Quest
Step '5. Schedule edits from the website'
$plainEdits = Join-Path $LocalDir 'schedule-edits.json'
if (Test-Path $EditsEnc) {
  try { $eb = Unprotect-Bytes $key (Get-Content $EditsEnc -Raw | ConvertFrom-Json) }
  catch { Fail "Could not decrypt data\schedule-edits.enc.json with this password: $($_.Exception.Message)" }
  [IO.File]::WriteAllBytes($plainEdits, $eb)
  $edits = $Utf8.GetString($eb) | ConvertFrom-Json
  $n = @($edits.edits).Count
  $applied = @($data.complex.edits.applied).Count
  $rejected = @($data.complex.edits.rejected).Count
  Say "$n edit(s) in the file. The game reported $applied applied and $rejected rejected so far."
  if ($SkipAdb) { Say "Not sent to the Quest (-SkipAdb). Plain copy: .local\schedule-edits.json" }
  else {
    $p = Invoke-Adb push $plainEdits "$QuestDir/schedule-edits.json"
    if ($p.Code -ne 0) { Fail "Could not copy schedule-edits.json to the Quest:`n  $($p.Text)" }
    Say 'Sent schedule-edits.json to the Quest. The game applies it within 30 seconds, or on its next start.'
    Say 'Run site-sync again later to publish the result.'
  }
} else { Say 'No website edits yet.' }

# ---------------------------------------------------------------- 6. commit and push
[IO.File]::WriteAllText((Join-Path $RepoDir '.nojekyll'), '', $Utf8)
if ($isRepo) {
  Step '6. Commit'
  $toAdd = @($CommitList + '.nojekyll')
  if (Test-Path $EditsEnc) { $toAdd += 'data/schedule-edits.enc.json' }
  $r = Invoke-Git add -- $toAdd
  if ($r.Code -ne 0) { Fail "git add failed:`n$($r.Text)" }
  $staged = @((Invoke-Git diff --cached --name-only).Text -split "`r?`n" | Where-Object { $_ })
  $allowedPrefix = '^(data/[^/]+\.enc\.json|data/keyinfo\.json|index\.html|css/.*|js/.*|SETUP\.md|site-sync\.ps1|site-sync\.cmd|\.gitignore|\.nojekyll|README\.md)$'
  $bad = @($staged | Where-Object { $_ -notmatch $allowedPrefix })
  if ($bad.Count) { Fail "These staged files are not expected in the site repo, so nothing was committed:`n  $($bad -join "`n  ")`n  Unstage them with: git reset" }
  if ($staged.Count -eq 0) { Say 'Nothing changed since the last sync.' }
  elseif ($NoPush) { Say "Staged, not committed (-NoPush): $($staged -join ', ')" }
  else {
    $r = Invoke-Git commit -m "Site data $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
    if ($r.Code -ne 0) { Fail "git commit failed:`n$($r.Text)" }
    if (-not $hasUpstream) { Say 'Committed. Not pushed: first link the repo to GitHub (SETUP.md, step 2), then run: git push -u origin main'; Write-Host ''; Write-Host 'Done.' -ForegroundColor Green; exit 0 }
    Step '7. Push'
    $r = Invoke-Git push
    if ($r.Code -ne 0) { Fail "git push failed:`n$($r.Text)" }
    $gh = $GitHubRepo.Split('/')
    Say "Pushed. GitHub Pages updates in a minute or two: https://$($gh[0]).github.io/$($gh[1])/"
  }
}

[Array]::Clear($key, 0, $key.Length)
Write-Host ""
Write-Host "Done." -ForegroundColor Green
exit 0
