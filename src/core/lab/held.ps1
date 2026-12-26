param([string]$Part)
$ErrorActionPreference = 'Continue'
$ev = "$env:RUNNER_TEMP\evidence"; $lab = "$env:RUNNER_TEMP\lab"; $work = "$lab\work"
New-Item -ItemType Directory -Force $ev, $lab | Out-Null
$probe = (Resolve-Path "$PSScriptRoot\probe.mjs").Path
$node = (Get-Command node).Source
$me = "$env:USERDOMAIN\$env:USERNAME"
$label = 'com.getinfinitary.infinitary.dev.work'
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$service = New-Object -ComObject Schedule.Service; $service.Connect(); $root = $service.GetFolder('\')
function Say($what, $value) {
  $line = [ordered]@{ at = [DateTime]::UtcNow.ToString('HH:mm:ss'); what = $what; value = $value } | ConvertTo-Json -Compress -Depth 6
  Write-Host $line; Add-Content -Path "$ev\observations-$Part.jsonl" -Value $line
}
function StateOf($name = $label) { try { $t = $root.GetTask($name); [ordered]@{ state = [int]$t.State; instances = $t.GetInstances(0).Count } } catch { 'not found' } }
function App($verb, $extra = '') { (& $node $probe $verb $work $me $extra 2>&1 | Where-Object { "$_" -notlike '*host-env*' } | Out-String).Trim() }
Add-Type -Namespace Lab -Name Mouse -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(int f, int x, int y, int d, int e);'
function Rest($seconds) { $end = (Get-Date).AddSeconds($seconds); while ((Get-Date) -lt $end) { [Lab.Mouse]::mouse_event(1, 2, 0, 0, 0); [Lab.Mouse]::mouse_event(1, -2, 0, 0, 0); Start-Sleep 1 } }
# Windows PowerShell adds file details to each line Get-Content reads, which would fill the observations.
function Shared($path) { try { $f = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite,Delete'); $r = New-Object IO.StreamReader $f; $r.ReadToEnd().Trim(); $r.Dispose() } catch { '' } }
function HolderId { try { $id = [int](Get-Content "$work\running.lock" -TotalCount 1); if (Get-Process -Id $id -ErrorAction SilentlyContinue) { $id } } catch {} }
function WaitHolder($not, $seconds) { $from = Get-Date; while (((Get-Date) - $from).TotalSeconds -lt $seconds) { $h = HolderId; if ($h -and $h -ne $not) { return [ordered]@{ holder = $h; after = [int]((Get-Date) - $from).TotalSeconds } }; Rest 1 }; "none in $seconds s" }
# The machine's own processes from before this script, which it never counts or ends.
$before = @(Get-Process node, powershell, stand-in -ErrorAction SilentlyContinue | ForEach-Object Id)
function Keepers { @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*-EncodedCommand*' -and $before -notcontains $_.ProcessId }) }
function SignIn { (Get-ItemProperty $key -Name $label -ErrorAction SilentlyContinue).$label }
function Runs { if (Test-Path "$work-runs.txt") { @((Shared "$work-runs.txt") -split "`n" | Where-Object { $_ }) } else { @() } }
function Seen { [ordered]@{ task = (StateOf); app = (App 'state'); signIn = [string](SignIn); keepers = (Keepers).Count; runs = (Runs) } }
function QueueIt($on) { if ($on) { Set-Content "$lab\queue-it" 1 } else { Remove-Item "$lab\queue-it" -ErrorAction SilentlyContinue } }
# Changes only the condition of the task as registered, as Windows' own cause coming or going would.
function Hold($on) {
  $x = [xml]$root.GetTask($label).Xml; $s = $x.Task.Settings
  $n = $s.ChildNodes | Where-Object Name -eq 'RunOnlyIfIdle'
  if (-not $n) { $n = $x.CreateElement('RunOnlyIfIdle', $x.Task.NamespaceURI); [void]$s.InsertAfter($n, ($s.ChildNodes | Where-Object Name -eq 'Hidden' | Select-Object -First 1)) }
  $n.InnerText = "$on".ToLower()
  try { [void]$root.RegisterTask($label, $x.OuterXml, 6, $null, $null, 3); 'registered' } catch { "$_" }
}
Say 'machine' ([ordered]@{ os = (Get-CimInstance Win32_OperatingSystem).Caption; build = [Environment]::OSVersion.Version.ToString(); session = (Get-Process -Id $PID).SessionId; sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value; enableLua = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System').EnableLUA; level = ((whoami /groups | Select-String 'Mandatory Label') -join '') })

$loads = & $node $probe state $work $me 2>&1 | Out-String
if ($loads -notlike '*nothing set up*') { Say 'the lab does not load' $loads; exit 1 }
# The installed app is a windowed program, and node.exe a console one, which Windows gives a window of its own. This copy of node is marked windowed, as the app is.
function Windowed($from, $to) { $b = [IO.File]::ReadAllBytes($from); $at = [BitConverter]::ToInt32($b, 60) + 92; $was = [BitConverter]::ToUInt16($b, $at); $b[$at] = 2; $b[$at + 1] = 0; [IO.File]::WriteAllBytes($to, $b); [ordered]@{ subsystemWas = $was; subsystemIs = 2 } }
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Diagnostics; using System.Runtime.InteropServices; using System.Text; using System.Threading;
public static class LabWindows {
  delegate bool Each(IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr w, StringBuilder s, int n);
  static readonly Dictionary<string, bool> seen = new Dictionary<string, bool>();
  static readonly List<int> before = new List<int>(); static int looks; static int all;
  static void Look() {
    int count = 0;
    EnumWindows(delegate(IntPtr w, IntPtr l) {
      if (!IsWindowVisible(w)) return true;
      count++;
      uint p; GetWindowThreadProcessId(w, out p);
      if (before.Contains((int)p)) return true;
      StringBuilder c = new StringBuilder(200); GetClassName(w, c, 200);
      string name = "ended"; try { name = Process.GetProcessById((int)p).ProcessName; } catch { }
      lock (seen) { seen[name + " " + p + " " + c] = true; }
      return true;
    }, IntPtr.Zero);
    looks++; all = count;
  }
  public static void Start(int[] known) {
    before.AddRange(known);
    Thread t = new Thread(delegate() { while (true) { try { Look(); } catch { } Thread.Sleep(50); } });
    t.IsBackground = true; t.Start();
  }
  public static string[] Seen() { lock (seen) { string[] a = new string[seen.Count]; seen.Keys.CopyTo(a, 0); return a; } }
  public static int Looks() { return looks; }
  public static int VisibleNow() { return all; }
}
'@
function Windows { [ordered]@{ ofNewProcesses = @([LabWindows]::Seen()); looks = [LabWindows]::Looks(); visibleNowInAll = [LabWindows]::VisibleNow() } }
if ($Part -eq 'keep') {
  QueueIt $true
  $env:LAB_PROGRAM = "$lab\stand-in.exe"; Say 'the stand-in is marked windowed' (Windowed $node $env:LAB_PROGRAM)
  [LabWindows]::Start([int[]]@(Get-Process | ForEach-Object Id))
  Say 'set up while Windows holds the start' (App 'set-up'); Say 'seen' (Seen)
  $h = HolderId
  Say 'windows after the set-up' (Windows)
  if ($h) { $p = Get-CimInstance Win32_Process -Filter "ProcessId=$h"; Say 'the run' ([ordered]@{ session = $p.SessionId; user = (Invoke-CimMethod -InputObject $p -MethodName GetOwner).User; program = $p.Name; window = [int](Get-Process -Id $h).MainWindowHandle }) }
  Rest 45; $h = HolderId; Stop-Process -Id $h -Force; Say 'after a crash' (WaitHolder $h 90)
  Rest 62; $h = HolderId; Say 'restart' (App 'restart'); Say 'after the restart' (WaitHolder $h 90)
  $h = HolderId; Keepers | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }; Stop-Process -Id $h -Force; Rest 3
  Say 'as after a sign-out' (Seen)
  Start-Process cmd.exe -ArgumentList ('/c "' + (SignIn) + '"') -WindowStyle Hidden
  Say 'started by the sign-in value' (WaitHolder $h 30); Rest 15; Say 'seen' (Seen)
  Rest 62; $h = HolderId; Stop-Process -Id $h -Force; Say 'after a crash after the sign-in' (WaitHolder $h 90); Say 'seen' (Seen)
  Say 'windows seen from set-up to here' (Windows)
  # The control: a console program started the plain way does open a window, and the watch sees it.
  $c = Start-Process $node -ArgumentList '-e "setTimeout(() => {}, 8000)"' -PassThru; Rest 5
  Say 'windows after a console program was started on purpose' (Windows)
}
if ($Part -eq 'return') {
  QueueIt $true
  Say 'set up while Windows holds the start' (App 'set-up'); $h = HolderId
  QueueIt $false; Say 'the cause goes' (Hold $false)
  Rest 150; Say 'two and a half minutes later' (Seen)
  Stop-Process -Id $h -Force; Say 'the run the app started ends' (WaitHolder $h 100); Rest 5; Say 'seen' (Seen)
  # A PC that worked, whose next start Windows holds back.
  $h = HolderId; Say 'the cause comes' (Hold $true); Rest 3
  Say 'restart' (App 'restart'); Say 'after the restart' (WaitHolder $h 100); Say 'seen' (Seen)
}
if ($Part -eq 'stop') {
  QueueIt $true
  Say 'set up while Windows holds the start' (App 'set-up')
  Say 'pause' (App 'pause'); Rest 75; Say 'a minute after the pause' (Seen)
  Say 'resume' (App 'resume'); Say 'after the resume' (WaitHolder 0 60)
  Say 'remove' (App 'remove'); Rest 75; Say 'a minute after the removal' ([ordered]@{ task = (StateOf); signIn = [string](SignIn); holder = (HolderId); keepers = (Keepers).Count; note = (Test-Path "$work\held-task.json"); runs = (Runs) })
  Remove-Item -Recurse -Force $work, "$work-runs.txt" -ErrorAction SilentlyContinue
  Say 'set up a program that is not there' (App 'set-up' 'missing'); Say 'seen' (Seen)
  Say 'set up again, with the program there' (App 'set-up'); Say 'seen' (WaitHolder 0 90)
  Say 'remove' (App 'remove'); Rest 5
  $fm = 'com.getinfinitary.infinitary.dev'
  Say 'first mate' (App 'first-mate'); Say 'first mate task' (StateOf $fm); Rest 65; Say 'first mate task a minute later' (StateOf $fm)
}
if ($Part -eq 'beside') {
  foreach ($verb in 'pause', 'restart', 'remove') {
    QueueIt $true
    Say 'set up while Windows holds the start' (App 'set-up'); $h = HolderId
    QueueIt $false; Say 'the cause goes' (Hold $false)
    Rest 100; Say "two runs alive, before the $verb" ([ordered]@{ holder = $h; same = ($h -eq (HolderId)); seen = (Seen) })
    Say $verb (App $verb); $end = (Get-Date).AddSeconds(30)
    while ((Get-Process -Id $h -ErrorAction SilentlyContinue) -and (Get-Date) -lt $end) { Rest 1 }
    Say "the working run ended by the $verb" (-not (Get-Process -Id $h -ErrorAction SilentlyContinue))
    if ($verb -eq 'restart') { Say 'after the restart' (WaitHolder $h 100); [void](App 'remove'); Rest 10 }
    else { Rest 75; Say "a minute after the $verb" (Seen); if ($verb -eq 'pause') { [void](App 'remove'); Rest 10 } }
    Remove-Item -Recurse -Force $work, "$work-runs.txt" -ErrorAction SilentlyContinue
  }
}
if ($Part -eq 'raised') {
  # The built-in Administrator is exempt from the rule; this copy of the lab takes that exemption away, so the same account is an administrator to it.
  $normal = $probe; $probe = "$PSScriptRoot\probe-raised.mjs"
  $text = [IO.File]::ReadAllText($normal); if (-not $text.Contains("EndsWith('-500')")) { Say 'the exemption is not there' $false; exit 1 }
  [IO.File]::WriteAllText($probe, $text.Replace("EndsWith('-500')", "EndsWith('-none')"))
  QueueIt $true
  Say 'set up by Infinitary opened as an administrator' (App 'set-up'); Rest 15
  Say 'seen' (Seen); Say 'its note' (Shared "$work\held-task.json")
  $probe = $normal
  Say 'set up again by Infinitary opened normally' (App 'set-up'); Say 'the run' (WaitHolder 0 60); Say 'seen' (Seen)
}
if ($Part -like 'update-*') {
  QueueIt $true
  Say 'set up while Windows holds the start' (App 'set-up'); $h = HolderId
  Say 'update' (App 'update' $(if ($Part -eq 'update-mute') { 'mute' } else { 'missing' }))
  Rest 30; Say 'during the trial' (Seen)
  Rest 45; Say 'after the trial' (WaitHolder $h 120); Rest 5; Say 'seen' (Seen)
}
Get-Process node, powershell, stand-in -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $PID -and $before -notcontains $_.Id } | Stop-Process -Force -ErrorAction SilentlyContinue
exit 0
