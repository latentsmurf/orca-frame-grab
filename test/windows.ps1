# Offline adapter tests using a synthetic bitmap. No form, screen read or clipboard access.
$ErrorActionPreference = 'Stop'
Add-Type -Path (Join-Path $PSScriptRoot '../native/Hotkey.cs') # compile only
Add-Type -Path (Join-Path $PSScriptRoot '../native/Desktop.cs') -ReferencedAssemblies System.Windows.Forms,System.Drawing
$bounds = [Drawing.Rectangle]::new(0, 0, 128, 64)
$box = [FrameDesktop]::Selection([Drawing.Point]::new(96, 56), [Drawing.Point]::new(16, 8), $bounds)
if ($box -ne [Drawing.Rectangle]::new(16, 8, 80, 48)) { throw 'Reverse drag failed' }
$clipped = [FrameDesktop]::Selection([Drawing.Point]::new(-2, -5), [Drawing.Point]::new(220, 121), $bounds)
if ($clipped -ne $bounds) { throw 'Out-of-bounds clip failed' }
$bitmap = [Drawing.Bitmap]::new(128,64,[Drawing.Imaging.PixelFormat]::Format24bppRgb)
$bitmap.SetPixel(16,8,[Drawing.Color]::Coral)
$crop = $bitmap.Clone($box, [Drawing.Imaging.PixelFormat]::Format24bppRgb)
$root = [IO.Directory]::CreateDirectory((Join-Path $PSScriptRoot '../.orca')).FullName
$file = Join-Path $root (([guid]::NewGuid()).ToString() + '.png')
try {
    [FrameDesktop]::WritePng($crop, $file)
    $disk = [Drawing.Bitmap]::new($file)
    try {
        if ($disk.Width -ne 80 -or $disk.Height -ne 48 -or
            $disk.GetPixel(0,0).ToArgb() -ne [Drawing.Color]::Coral.ToArgb()) { throw 'Crop pixel mismatch' }
    } finally { $disk.Dispose() }
    $picture = [FrameDesktop]::ClipboardPayload($crop, $file, 'image')
    $text = [FrameDesktop]::ClipboardPayload($crop, $file, 'path')
    if (!$picture.ContainsImage() -or $picture.GetImage().Width -ne 80) { throw 'Image missing' }
    if ($text.GetText() -ne $file -or $text.ContainsImage()) { throw 'Path missing' }
    if (!$picture.GetDataPresent('ExcludeClipboardContentFromMonitorProcessing') -or
        !$text.GetDataPresent('ExcludeClipboardContentFromMonitorProcessing')) { throw 'Sync exclusion missing' }
    Write-Output 'Reverse drag, clipping, PNG size and pixel, image/path payloads and sync exclusions passed.'
} finally {
    $crop.Dispose()
    $bitmap.Dispose()
    if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
}
