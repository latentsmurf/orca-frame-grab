// A selection operates on a frozen bitmap, never a live player.
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public static class FrameDesktop
{
    [DllImport("user32.dll")]
    private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    public static void PhysicalPixels()
    {
        // Per-monitor v2 keeps cursor coordinates, display bounds and bitmap pixels in sync.
        if (SetThreadDpiAwarenessContext(new IntPtr(-4)) == IntPtr.Zero)
            throw new InvalidOperationException("Windows could not enable physical pixel coordinates.");
    }

    public static Rectangle Selection(Point start, Point end, Rectangle limit)
    {
        return Rectangle.Intersect(limit, Rectangle.FromLTRB(Math.Min(start.X, end.X),
            Math.Min(start.Y, end.Y), Math.Max(start.X, end.X), Math.Max(start.Y, end.Y)));
    }

    private sealed class Selector : Form
    {
        private readonly Bitmap frozen;
        private Point? start;
        public Rectangle Selected;
        public Selector(Bitmap image, Rectangle bounds)
        {
            frozen = image;
            AutoScaleMode = AutoScaleMode.None;
            StartPosition = FormStartPosition.Manual;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            DoubleBuffered = true;
            Cursor = Cursors.Cross;
            Bounds = bounds;
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.DrawImageUnscaled(frozen, Point.Empty);
            using (var shade = new SolidBrush(Color.FromArgb(85, 0, 0, 0)))
                g.FillRectangle(shade, ClientRectangle);
            if (Selected.Width < 1 || Selected.Height < 1) return;
            g.DrawImage(frozen, Selected, Selected, GraphicsUnit.Pixel);
            using (var pen = new Pen(Color.Aquamarine, 2)) g.DrawRectangle(pen, Selected);
            var label = Selected.Width + " x " + Selected.Height;
            TextRenderer.DrawText(g, label, SystemFonts.MessageBoxFont, Selected.Location, Color.White, Color.Black);
        }
        protected override void OnMouseDown(MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Right) { DialogResult = DialogResult.Cancel; return; }
            if (e.Button == MouseButtons.Left) { start = e.Location; Capture = true; }
        }
        protected override void OnMouseMove(MouseEventArgs e)
        {
            if (!start.HasValue) return;
            Selected = Selection(start.Value, e.Location, ClientRectangle);
            Invalidate();
        }
        protected override void OnMouseUp(MouseEventArgs e)
        {
            if (!start.HasValue || e.Button != MouseButtons.Left) return;
            Selected = Selection(start.Value, e.Location, ClientRectangle);
            Capture = false;
            start = null;
            if (Selected.Width > 0 && Selected.Height > 0) DialogResult = DialogResult.OK;
            else Invalidate();
        }
        protected override void OnKeyDown(KeyEventArgs e)
        {
            if (e.KeyCode == Keys.Escape) DialogResult = DialogResult.Cancel;
        }
    }

    public static object Capture(bool region, string display, string file, string mode)
    {
        var screen = String.IsNullOrEmpty(display) ? Screen.FromPoint(Cursor.Position)
            : Array.Find(Screen.AllScreens, item => item.DeviceName == display);
        if (screen == null) throw new InvalidOperationException("Display disconnected. Reopen Frame Grab.");
        var bounds = region ? SystemInformation.VirtualScreen : screen.Bounds;
        using (var frozen = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format24bppRgb))
        {
            using (var g = Graphics.FromImage(frozen))
                g.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size, CopyPixelOperation.SourceCopy);
            if (!region) return Save(frozen, file, mode);
            using (var overlay = new Selector(frozen, bounds))
            {
                if (overlay.ShowDialog() != DialogResult.OK) return new { cancelled = true };
                using (var crop = frozen.Clone(overlay.Selected, PixelFormat.Format24bppRgb))
                    return Save(crop, file, mode);
            }
        }
    }

    public static void WritePng(Bitmap bitmap, string file)
    {
        using (var output = new FileStream(file, FileMode.CreateNew, FileAccess.Write))
            bitmap.Save(output, ImageFormat.Png);
    }
    private static object Save(Bitmap bitmap, string file, string mode)
    {
        WritePng(bitmap, file);
        return Transfer(bitmap, file, mode);
    }
    public static object Copy(string file, string mode)
    {
        using (var bitmap = new Bitmap(file)) return Transfer(bitmap, file, mode);
    }
    public static DataObject ClipboardPayload(Bitmap bitmap, string file, string mode)
    {
        var data = new DataObject();
        if (mode == "path") data.SetText(file, TextDataFormat.UnicodeText);
        else data.SetImage(bitmap);
        // Ask Windows to exclude this item from clipboard history and cloud sync.
        data.SetData("ExcludeClipboardContentFromMonitorProcessing", false,
            new MemoryStream(new byte[] { 1, 0, 0, 0 }));
        return data;
    }
    private static object Transfer(Bitmap bitmap, string file, string mode)
    {
        bool copied = false;
        try
        {
            Clipboard.SetDataObject(ClipboardPayload(bitmap, file, mode), true, 10, 40);
            copied = true;
        }
        catch (ExternalException) { /* A busy clipboard must not lose the saved frame. */ }
        catch (System.Threading.ThreadStateException) { /* No clipboard in this desktop session. */ }
        return new { copied, width = bitmap.Width, height = bitmap.Height, thumb = Preview(bitmap) };
    }
    public static string Thumbnail(string file)
    {
        using (var bitmap = new Bitmap(file)) return Preview(bitmap);
    }
    private static string Preview(Bitmap source)
    {
        double scale = Math.Min(1.0, Math.Min(144.0 / source.Width, 90.0 / source.Height));
        using (var thumb = new Bitmap(Math.Max(1, (int)(source.Width * scale)),
                                      Math.Max(1, (int)(source.Height * scale))))
        using (var output = new MemoryStream())
        {
            using (var g = Graphics.FromImage(thumb))
                g.DrawImage(source, 0, 0, thumb.Width, thumb.Height);
            thumb.Save(output, ImageFormat.Jpeg);
            return Convert.ToBase64String(output.ToArray());
        }
    }
}
