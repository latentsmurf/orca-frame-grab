# Windows PowerShell 5.1 entry point. Input is JSON on stdin, never executable text.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -Path (Join-Path $PSScriptRoot 'Desktop.cs') -ReferencedAssemblies System.Windows.Forms,System.Drawing
[FrameDesktop]::PhysicalPixels()
function Invoke-FrameRequest($request) {
  switch ($request.action) {
    'info' {
        $fixed = foreach ($drive in [IO.DriveInfo]::GetDrives()) {
            if ($drive.DriveType -eq 'Fixed') { $drive.Name[0].ToString() }
        }
        $displays = foreach ($screen in [Windows.Forms.Screen]::AllScreens) {
            @{ id = $screen.DeviceName; width = $screen.Bounds.Width; height = $screen.Bounds.Height; primary = $screen.Primary }
        }
        $result = @{
            pictures = [Environment]::GetFolderPath('MyPictures', 'DoNotVerify')
            drives = @($fixed)
            screens = @($displays)
        }
    }
    'region' { $result = [FrameDesktop]::Capture($true, '', $request.file, $request.mode) }
    'monitor' { $result = [FrameDesktop]::Capture($false, $request.display, $request.file, $request.mode) }
    'copy' { $result = [FrameDesktop]::Copy($request.file, $request.mode) }
    'thumbs' {
        $result = @{}
        foreach ($item in $request.items) {
            try { $result[$item.id] = [FrameDesktop]::Thumbnail($item.file) }
            catch { $result[$item.id] = '' }
        }
    }
    default { throw 'Unknown desktop action.' }
  }
  return $result
}
# Same private pipe for the session. Closing the writer stops the helper.
while ($null -ne ($line = [Console]::ReadLine())) {
    try {
        $response = Invoke-FrameRequest ($line | ConvertFrom-Json)
        [Console]::WriteLine((ConvertTo-Json -InputObject $response -Compress -Depth 4))
    } catch {
        [Console]::WriteLine((ConvertTo-Json -InputObject @{ error = $_.Exception.GetBaseException().Message } -Compress))
    }
}
