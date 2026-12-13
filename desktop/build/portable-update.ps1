param(
    [Parameter(Mandatory=$true)][string]$Work,
    [switch]$Recover,
    [int]$WaitForPid = 0
)

$ErrorActionPreference = 'Stop'
$Work = [IO.Path]::GetFullPath($Work).TrimEnd('\')
$parent = [IO.Path]::GetDirectoryName($Work)
Set-Location -LiteralPath $parent
$job = Get-Content -LiteralPath ([IO.Path]::Combine($Work, 'job.json')) -Encoding UTF8 -Raw | ConvertFrom-Json
$root = [IO.Path]::GetFullPath([string]$job.root)
$token = [string]$job.token
$executable = [string]$job.executable
$previous = [IO.Path]::Combine($Work, 'previous')
$stage = [IO.Path]::Combine($Work, 'stage')
$archive = [IO.Path]::Combine($Work, 'package.zip')
$ready = [IO.Path]::Combine($Work, 'ready')
$marker = 'resources/booklib-package.json'

if ($token -cnotmatch '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' -or
    [IO.Path]::GetFileName($Work) -cne ".booklib-update-$token" -or [IO.Path]::GetDirectoryName($root) -ne $parent -or
    (Get-Item -LiteralPath $Work -Force).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint) -or
    $executable -notmatch '^[^/\\:]+\.exe$') { throw 'Invalid update directory or executable.' }

function Assert-Relative([string]$Relative) {
    foreach ($part in $Relative.Split('/')) {
        if (!$part -or $part -match '[\\\x00-\x1f<>:"|?*]|[ .]$|^(CON|PRN|AUX|NUL|COM[0-9\u00B9\u00B2\u00B3]|LPT[0-9\u00B9\u00B2\u00B3]|CONIN\$|CONOUT\$)(\.|$)') {
            throw "Invalid package path: $Relative"
        }
    }
}

function Assert-Package([string]$Directory, [string]$Version) {
    if ((Get-Item -LiteralPath $Directory -Force).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) { throw 'Linked program directory.' }
    $file = [IO.Path]::Combine($Directory, $marker)
    $info = Get-Item -LiteralPath $file -Force
    if ($info.Length -gt 524288 -or $info.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) { throw 'Invalid package marker.' }
    $meta = Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($meta.kind -cne 'portable' -or $meta.arch -cne 'x64' -or $meta.version -cne $Version -or
        $meta.executable -cne $executable -or @($meta.files).Count -lt 3 -or @($meta.files).Count -gt 8192) {
        throw 'Package type, architecture or version does not match.'
    }
    $expected = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($name in $meta.files) {
        Assert-Relative $name
        if (!$expected.Add($name)) { throw 'Duplicate package file.' }
    }
    if (!$expected.Contains($marker) -or !$expected.Contains($executable) -or !$expected.Contains('resources/app.asar')) {
        throw 'Package is missing its executable or application files.'
    }
    $dirs = [Collections.Generic.Stack[string]]::new()
    $dirs.Push($Directory)
    while ($dirs.Count) {
        $current = $dirs.Pop()
        foreach ($item in Get-ChildItem -LiteralPath $current -Force) {
            if ($item.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) { throw "Link in program directory: $($item.Name)" }
            if ($item.PSIsContainer) { $dirs.Push($item.FullName); continue }
            $relative = $item.FullName.Substring($Directory.Length + 1).Replace('\', '/')
            if (!$expected.Remove($relative)) { throw "Extra file in program directory: $relative. Use manual update." }
        }
    }
    if ($expected.Count) { throw 'Program directory is incomplete.' }
    $binary = [IO.BinaryReader]::new([IO.File]::OpenRead([IO.Path]::Combine($Directory, $executable)))
    try {
        if ($binary.ReadUInt16() -ne 0x5A4D) { throw 'Executable is not a Windows program.' }
        $binary.BaseStream.Position = 0x3C
        $binary.BaseStream.Position = $binary.ReadUInt32()
        if ($binary.ReadUInt32() -ne 0x4550 -or $binary.ReadUInt16() -ne 0x8664) {
            throw 'Executable is not Windows x64.'
        }
    } finally { $binary.Dispose() }
}

function Expand-CheckedPackage {
    $zipStream = [IO.File]::OpenRead($archive)
    $sha256 = [Security.Cryptography.SHA256]::Create()
    try {
        $digest = [BitConverter]::ToString($sha256.ComputeHash($zipStream)).Replace('-', '')
        if ($zipStream.Length -ne $job.size -or $digest -ne $job.sha256) { throw 'ZIP size or SHA-256 changed after download.' }
    } finally { $sha256.Dispose(); $zipStream.Dispose() }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($archive)
    try {
        if ($zip.Entries.Count -gt 8192) { throw 'ZIP has too many entries.' }
        $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
        $total = 0L
        foreach ($entry in $zip.Entries) {
            $relative = $entry.FullName.TrimEnd('/')
            Assert-Relative $relative
            if (!$seen.Add($relative)) { throw "Duplicate ZIP entry: $relative" }
            $kind = ($entry.ExternalAttributes -shr 16) -band 0xF000
            if ($kind -notin @(0, 0x4000, 0x8000) -or ($entry.ExternalAttributes -band 0x400)) {
                throw "Unsupported ZIP entry: $relative"
            }
            $total += $entry.Length
            if ($total -gt 1GB) { throw 'Expanded ZIP exceeds the size limit.' }
        }
        $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($root))
        if ($drive.AvailableFreeSpace -lt ($total + 16MB)) { throw 'Insufficient disk space to stage the update.' }
        [void][IO.Directory]::CreateDirectory($stage)
        $buffer = New-Object byte[] (128KB)
        foreach ($entry in $zip.Entries) {
            $target = [IO.Path]::GetFullPath([IO.Path]::Combine($stage, $entry.FullName))
            if (!$target.StartsWith($stage + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'ZIP entry escapes staging.' }
            if ($entry.FullName.EndsWith('/')) { [void][IO.Directory]::CreateDirectory($target); continue }
            [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
            $inputStream = $entry.Open()
            try {
                $output = [IO.File]::Open($target, 'CreateNew', 'Write', 'None')
                try {
                    $remaining = $entry.Length
                    while (($read = $inputStream.Read($buffer, 0, $buffer.Length)) -gt 0) {
                        $remaining -= $read
                        if ($remaining -lt 0) { throw 'ZIP entry exceeds its declared size.' }
                        $output.Write($buffer, 0, $read)
                    }
                    if ($remaining -ne 0) { throw 'ZIP entry is truncated.' }
                } finally { $output.Dispose() }
            } finally { $inputStream.Dispose() }
        }
    } finally { $zip.Dispose() }
    Assert-Package $stage $job.version
}

function Move-Directory([string]$Source, [string]$Destination) {
    for ($attempt = 0; ; $attempt++) {
        try { [IO.Directory]::Move($Source, $Destination); return }
        catch [IO.IOException] {
            if ($attempt -ge 15) { throw }
            Start-Sleep -Milliseconds 200
        }
    }
}

function Has-Acknowledged {
    (Test-Path -LiteralPath $ready -PathType Leaf) -and ([IO.File]::ReadAllText($ready) -ceq $token)
}

function Start-Client([string]$Argument = '') {
    $data = [string]$job.userData
    if (!$data -or ![IO.Path]::IsPathRooted($data) -or $data.Contains('"')) { throw 'Invalid client data directory.' }
    $arguments = '"--user-data-dir=' + $data.TrimEnd('\') + '"'
    if ($Argument) { $arguments += ' ' + $Argument }
    Start-Process -FilePath ([IO.Path]::Combine($root, $executable)) -WorkingDirectory $root -ArgumentList $arguments -PassThru
}

function Report-Rollback([string]$Reason) {
    if (Test-Path -LiteralPath $previous -PathType Container) {
        Assert-Package $previous $job.previousVersion
        if (Test-Path -LiteralPath $root) {
            Move-Directory $root ([IO.Path]::Combine($Work, 'failed-' + [Guid]::NewGuid().ToString('N')))
        }
        Move-Directory $previous $root
    }
    $text = @{ reason = $Reason } | ConvertTo-Json -Compress
    [IO.File]::WriteAllText([IO.Path]::Combine($Work, 'failure.json'), $text, [Text.UTF8Encoding]::new($false))
    if (Test-Path -LiteralPath $archive -PathType Leaf) { [IO.File]::Delete($archive) }
    if (Test-Path -LiteralPath $stage -PathType Container) { [IO.Directory]::Delete($stage, $true) }
    [void](Start-Client "--booklib-update-failed=$token")
}

try {
    $lock = [IO.File]::Open([IO.Path]::Combine($Work, 'update.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
} catch [IO.IOException] {
    exit 0
}
$done = $false
$next = $null
try {
    $oldPid = if ($Recover) { $WaitForPid } else { [int]$job.pid }
    if ($oldPid -gt 0) {
        $old = Get-Process -Id $oldPid -ErrorAction SilentlyContinue
        if ($old -and ($Recover -or ($old.Path -eq [IO.Path]::Combine($root, $executable) -and
            $old.StartTime.ToUniversalTime() -lt [DateTimeOffset]::FromUnixTimeMilliseconds([long]$job.now).UtcDateTime))) {
            if (!$old.WaitForExit(60000)) {
                $done = !$Recover
                exit 1
            }
        }
    }
    if ($Recover) {
        if (Has-Acknowledged) {
            $done = $true
            [void](Start-Client)
        } else {
            Report-Rollback 'The previous update stopped before the new application confirmed startup.'
        }
    } else {
        Assert-Package $root $job.previousVersion
        Expand-CheckedPackage
        Assert-Package $root $job.previousVersion
        Move-Directory $root $previous
        Move-Directory $stage $root
        $next = Start-Client "--booklib-update-ack=$token"
        $watch = [Diagnostics.Stopwatch]::StartNew()
        while (!(Has-Acknowledged) -and !$next.HasExited -and $watch.Elapsed.TotalSeconds -lt 75) {
            Start-Sleep -Milliseconds 250
        }
        if (!(Has-Acknowledged)) { throw 'The new application did not confirm startup.' }
        $done = $true
    }
} catch {
    $reason = $_.Exception.Message
    try {
        if ($next -and !$next.HasExited) { $next.Kill(); [void]$next.WaitForExit(10000) }
        Report-Rollback $reason
    } catch {
        $text = @{ reason = $reason + ' ' + $_.Exception.Message } | ConvertTo-Json -Compress
        [IO.File]::WriteAllText([IO.Path]::Combine($Work, 'failure.json'), $text)
        Add-Type -AssemblyName System.Windows.Forms
        [void][Windows.Forms.MessageBox]::Show("Open the recovery command in [ $Work ]. $reason", 'BookLib update')
    }
    exit 1
} finally {
    $lock.Dispose()
    if ($done) {
        if (Test-Path -LiteralPath $previous) { Assert-Package $previous $job.previousVersion }
        [IO.Directory]::Delete($Work, $true)
    }
}
