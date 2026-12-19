# Frame Grab for Orca

**Windows 11 only · Orca Desktop 1.4.313 or later**

Press **Alt+Shift+G**, drag around a detail on your screen and paste it into a chat with **Ctrl+V**. Frame Grab also saves a PNG, so you can reuse the picture after the clipboard changes. For one whole monitor, press **Alt+Shift+M**.

![Frame Grab showing both capture buttons, the Windows shortcut selectors and two sample grabs](assets/capture.png)

## Install and take your first screenshot

1. In **Settings → Plugins**, find **Frame Grab** by **latentsmurf** in the community catalog. Check the publisher and review [the access it needs](#access-and-privacy) before you install and enable it.
2. Open the camera tab in the right sidebar. If the tab strip is full, choose **More → Frame Grab**. You can also click **Frame Grab** in the status bar or run **Frame Grab: Open capture panel and settings** from the command palette.
3. Leave **Copy image** selected. With Orca focused, try one of the shortcuts below or click a button.
4. Wait for **Copied**. Click an image-capable chat draft and press **Ctrl+V**. Check the preview before sending. Frame Grab never sends a message.

| Capture | Shortcut in Orca | Sidebar button |
| --- | --- | --- |
| A rectangle | **Alt+Shift+G** | **Grab region** |
| One display | **Alt+Shift+M** uses the monitor under the pointer | Pick a display in the list and click **Grab monitor** |

A region grab freezes the desktop in memory. Drag in any direction and release to save just the rectangle. **Esc** or a right-click cancels. To switch windows first, check **Wait 3 seconds to switch apps** before clicking a capture button.

## Change the shortcuts

**Inside Orca**, open **Settings → Shortcuts → Plugins** and search for **Frame Grab**. Click a shortcut and press the replacement keys. **Esc** cancels. Check the result under **Orca shortcuts** in the sidebar. If a terminal receives a keystroke first, click the sidebar button instead.

**Across Windows**, shortcuts start off. Choose **Windows-wide → Turn on** to use them while another app has focus. The **Region** and **Monitor** selectors each have an **auto** option that follows the first saved Orca binding when supported. Pick another combination to change just the Windows-wide shortcut. **Turn off** releases both registrations. Quitting Orca or disabling the plugin also releases them.

If Windows reports a key is taken, click the warning or **Change shortcuts**. Select a free combination or release the conflicting shortcut and click **Check again**. **Partial** means only one key registered. Windows can report registered conflicts, but it cannot tell Frame Grab which app owns the key. A Windows-wide shortcut can also override an app's local shortcut.

![The Windows-wide controls and an example of a shortcut conflict](assets/shortcuts.png)

## Files and recent grabs

- The default folder is **Pictures → Frame Grabs**. To change it, expand **Save folder & video folders**, enter a full local folder path in **Save PNGs in** and click **Save folders**. Leave the field blank to use the default. Use a local fixed drive without links or junctions.
- **Copy path** at the top makes new grabs copy the full filename. A remote agent may have no access to that path. Switch back to **Copy image** to paste pictures.
- **Recent grabs** tracks the last 12 files. Click a thumbnail to copy the image or its **Copy path** button for the filename. If the clipboard was busy, use these controls to retry. Moved or changed files can disappear from the gallery. Older PNGs stay on disk.
- **Delete permanently removes that PNG in one click.** It leaves the clipboard and copies you already pasted elsewhere alone.

## Extract a frame from a video

Screen capture works without video tools. For video files, supply **FFmpeg** on your PATH. **ffprobe** enables the time slider. Restart Orca after adding the tools.

1. In **Save folder & video folders**, enter up to eight local video folders, one per line. Click **Save folders**. The plugin starts with no video folders selected.
2. Expand **Video frame** and select an MP4, MOV or WebM. Refresh to rescan. The list includes up to 80 recent files from those folders and their subfolders.
3. Scrub or enter a time such as `00:12.500`. Without ffprobe, type the time. Click **Grab full-size frame**. The small preview is a JPEG, and the saved PNG uses the decoded frame's dimensions.

Protected playback can appear blank in screen captures. Pause fast motion before selecting a region. Video output uses 8-bit RGB, so HDR colors can differ. If a scan reports partial results, choose more specific folders.

## Access and privacy

Frame Grab is a free, independent community plugin. Review the [worker](src/worker.mjs) and [Windows helpers](native) before approving it.

- **`trusted-worker`** runs Node with your Windows user account's access. The worker can run programs and read or write files. It starts Windows PowerShell 5.1 to compile the included C# source, capture pixels, write PNGs, set the clipboard and check or register shortcuts. Local policy must allow these operations. It uses the Orca CLI to open its panel and runs local FFmpeg tools for video.
- **`storage:own`** is the only Orca capability requested. It saves preferences, shortcut selections and recent file records, including local paths. The PNGs live in your save folder. This capability does not limit the worker's operating system access.
- The worker checks Orca's saved keybindings file for changes every three seconds and reads its two command bindings. It never edits that file. It tests shortcut availability even with Windows-wide mode off and releases those probes immediately.
- Frame Grab has no account, analytics or network service. It does not read the clipboard, record general keystrokes or access your chats. It asks Windows to exclude copies from clipboard history and cloud sync. Other clipboard managers and folder sync services may still copy sensitive material. Review the image and path before sharing.

## Remove Frame Grab

In **Settings → Plugins**, open **Frame Grab** and choose **Uninstall**. Disable it first if you only want to stop the shortcuts. Saved PNGs remain in your chosen folder. Remove unwanted images there yourself.

## Check the source

Run these checks on Windows from a clean checkout. The native tests build in-memory clipboard payloads. The video test generates temporary clips and requires Node.js, FFmpeg and ffprobe. The layout test uses Python with Playwright and Chromium already installed. The tests use synthetic inputs and never take a desktop screenshot, register live shortcuts or write to the system clipboard.

```powershell
orca plugin validate . --json
orca plugin check . --json
orca plugin inspect . --json
orca plugin test . --json
powershell.exe -NoProfile -NonInteractive -STA -File test/windows.ps1
node test/smoke.mjs
py -3.12 -B test/layout.py
```

## Author and license

Created by [latentsmurf](https://github.com/latentsmurf). Copyright (c) 2026 latentsmurf. Released under the [MIT License](LICENSE). FFmpeg and Windows components are separate prerequisites and are not distributed with this plugin.

See the [changelog](CHANGELOG.md) for release notes.
