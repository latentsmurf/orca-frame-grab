// Register only named shortcuts. No hooks or keyboard logging. EOF releases every held key.
using System;
using System.Runtime.InteropServices;
using System.Threading;

public static class FrameHotkey
{
    const uint WM_HOTKEY = 0x0312, WM_QUIT = 0x0012, MOD_NOREPEAT = 0x4000;
    [StructLayout(LayoutKind.Sequential)]
    struct Msg {
        public IntPtr hwnd;
        public uint message;
        public UIntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public int x, y;
        public uint reserved;
    }
    [DllImport("user32.dll", SetLastError=true)]
    static extern bool RegisterHotKey(IntPtr window, int id, uint flags, uint key);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr window, int id);
    [DllImport("user32.dll")] static extern int GetMessage(out Msg msg, IntPtr window, uint min, uint max);
    [DllImport("user32.dll")] static extern bool PeekMessage(out Msg msg, IntPtr window, uint min, uint max, uint remove);
    [DllImport("user32.dll")] static extern bool PostThreadMessage(uint id, uint msg, UIntPtr w, IntPtr l);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();

    public static void Run(string spec)
    {
        Msg msg;
        PeekMessage(out msg, IntPtr.Zero, 0, 0, 0); // Create the queue before installing the EOF guard.
        var entries = spec.Split(',');
        var held = new System.Collections.Generic.List<int>();
        try {
            for (int i = 0; i < entries.Length; ++i) {
                var fields = entries[i].Split(':');
                int id = i + 1;
                int code = 0;
                if (!RegisterHotKey(IntPtr.Zero, id, UInt32.Parse(fields[1]) | MOD_NOREPEAT, UInt32.Parse(fields[2]))) {
                    code = Marshal.GetLastWin32Error();
                    if (code == 0) code = -1;
                } else if (fields[0] == "listen") {
                    held.Add(id);
                } else if (!UnregisterHotKey(IntPtr.Zero, id)) {
                    throw new InvalidOperationException("Could not release shortcut probe.");
                }
                Console.WriteLine("KEY " + i + " " + code);
            }
            if (held.Count == 0) {
                Console.WriteLine("READY");
                return;
            }
            uint threadId = GetCurrentThreadId();
            var guard = new Thread(() => {
                try { Console.ReadLine(); }
                finally {
                    if (!PostThreadMessage(threadId, WM_QUIT, UIntPtr.Zero, IntPtr.Zero))
                        Environment.Exit(1);
                }
            });
            guard.IsBackground = true;
            guard.Start();
            Console.WriteLine("READY");
            while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0)
                if (msg.message == WM_HOTKEY && held.Contains((int)msg.wParam.ToUInt32()))
                    Console.WriteLine("GRAB " + (msg.wParam.ToUInt32() - 1));
        } finally {
            foreach (int id in held) UnregisterHotKey(IntPtr.Zero, id);
        }
    }
}
