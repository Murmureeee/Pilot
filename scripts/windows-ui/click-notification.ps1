[CmdletBinding(DefaultParameterSetName = 'Click')]
param(
    [Parameter(Mandatory, ParameterSetName = 'Click')]
    [ValidatePattern('^[ -~]{8,90}$')]
    [string] $BodyMarker,

    [Parameter(ParameterSetName = 'Click')]
    [ValidateNotNullOrEmpty()]
    [string] $Title = 'Approval: expand for actions',

    [Parameter(ParameterSetName = 'Click')]
    [ValidateSet('Deny', 'Allow once')]
    [string] $ActionLabel,

    [Parameter(ParameterSetName = 'Click')]
    [ValidateRange(5, 45)]
    [int] $TimeoutSeconds = 30,

    [Parameter(ParameterSetName = 'Click')]
    [string] $ScreenshotPath,

    [Parameter(Mandatory, ParameterSetName = 'Compile')]
    [switch] $CompileOnly
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

public static class PilotNativeToastInput
{
    [StructLayout(LayoutKind.Sequential)]
    private struct Input
    {
        public uint Type;
        public InputData Data;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct InputData
    {
        [FieldOffset(0)] public MouseInput Mouse;
        [FieldOffset(0)] public KeyboardInput Keyboard;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MouseInput
    {
        public int X, Y;
        public uint Data, Flags, Time;
        public UIntPtr ExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KeyboardInput
    {
        public ushort Key, ScanCode;
        public uint Flags, Time;
        public UIntPtr ExtraInfo;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint count, Input[] input, int size);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetCursorPos(int x, int y);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);

    public static void OpenNotificationCenter()
    {
        const ushort leftWindowsKey = 0x5b;
        const ushort nKey = 0x4e;
        Send(Key(leftWindowsKey, false), Key(nKey, false),
            Key(nKey, true), Key(leftWindowsKey, true));
    }

    public static void Click(int x, int y)
    {
        IntPtr previousContext = SetThreadDpiAwarenessContext(new IntPtr(-4));
        try
        {
            if (!SetCursorPos(x, y))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "SetCursorPos failed.");
            Send(Mouse(0x0002), Mouse(0x0004));
        }
        finally
        {
            if (previousContext != IntPtr.Zero)
                SetThreadDpiAwarenessContext(previousContext);
        }
    }

    private static Input Key(ushort key, bool up)
    {
        return new Input { Type = 1, Data = new InputData { Keyboard =
            new KeyboardInput { Key = key, Flags = up ? 2u : 0u } } };
    }

    private static Input Mouse(uint flags)
    {
        return new Input { Type = 0, Data = new InputData { Mouse =
            new MouseInput { Flags = flags } } };
    }

    private static void Send(params Input[] input)
    {
        if (SendInput((uint)input.Length, input, Marshal.SizeOf(typeof(Input))) != input.Length)
            throw new Win32Exception(Marshal.GetLastWin32Error(), "SendInput did not send all events.");
    }
}
'@

if ($CompileOnly) {
    Write-Output 'Windows UI Automation assemblies loaded and native input helper compiled.'
    return
}
if ($env:GITHUB_ACTIONS -ne 'true') {
    throw 'Run the notification click only in a disposable GitHub Actions desktop.'
}

$sessionId = (Get-Process -Id $PID).SessionId
$shellNames = 'ShellExperienceHost', 'ShellHost', 'explorer', 'ApplicationFrameHost'
$desktop = [System.Windows.Automation.AutomationElement]::RootElement
$children = [System.Windows.Automation.TreeScope]::Children
$descendants = [System.Windows.Automation.TreeScope]::Descendants
$walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
$titleProperty = [System.Windows.Automation.AutomationElement]::NameProperty
$titleCondition = [System.Windows.Automation.PropertyCondition]::new($titleProperty, $Title)
$textCondition = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Text
)

function Read-ScreenshotText([string] $Path) {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $storageFile = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
    $imageStream = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
    $decoderType = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
    $bitmapType = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
    $ocrType = [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType = WindowsRuntime]
    $resultType = [Windows.Media.Ocr.OcrResult, Windows.Media.Ocr, ContentType = WindowsRuntime]
    $readMode = [Windows.Storage.FileAccessMode, Windows.Storage, ContentType = WindowsRuntime]::Read
    $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
            $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    } | Select-Object -First 1

    function Wait-Operation($Operation, [Type] $Type) {
        $task = $asTask.MakeGenericMethod($Type).Invoke($null, @($Operation))
        if (!$task.Wait(2500)) { throw 'Windows screenshot recognition timed out.' }
        $task.Result
    }

    $engine = $ocrType::TryCreateFromUserProfileLanguages()
    if (!$engine) { throw 'The runner has no Windows OCR language installed.' }
    $file = Wait-Operation ($storageFile::GetFileFromPathAsync($Path)) $storageFile
    $stream = Wait-Operation ($file.OpenAsync($readMode)) $imageStream
    try {
        $decoder = Wait-Operation ($decoderType::CreateAsync($stream)) $decoderType
        $image = Wait-Operation ($decoder.GetSoftwareBitmapAsync()) $bitmapType
        try {
            Wait-Operation ($engine.RecognizeAsync($image)) $resultType
        } finally {
            $image.Dispose()
        }
    } finally {
        $stream.Dispose()
    }
}

function Find-ToastBody {
    $shell = @(Get-Process -Name $shellNames -ErrorAction SilentlyContinue |
        Where-Object SessionId -eq $sessionId)
    $shellIds = @($shell.Id)
    $shellWindows = 0
    $visibleTitles = 0
    $points = [System.Collections.Generic.List[System.Windows.Point]]::new()

    foreach ($window in $desktop.FindAll($children, [System.Windows.Automation.Condition]::TrueCondition)) {
        try {
            if ($window.Current.ProcessId -notin $shellIds) {
                continue
            }
            $shellWindows++
            if ($ActionLabel) {
                $actionCondition = [System.Windows.Automation.PropertyCondition]::new(
                    [System.Windows.Automation.AutomationElement]::NameProperty, $ActionLabel)
                foreach ($button in $window.FindAll($descendants, $actionCondition)) {
                    if ($button.Current.IsOffscreen -or $button.Current.ControlType -ne [System.Windows.Automation.ControlType]::Button) { continue }
                    $region = $walker.GetParent($button)
                    for ($depth = 0; $region -and $depth -lt 8 -and !$region.Equals($window); $depth++) {
                        $rect = $region.Current.BoundingRectangle
                        if ($rect.Width -gt 700 -or $rect.Height -gt 360) { break }
                        $names = @($region.Current.Name) + @($region.FindAll($descendants, $textCondition) | ForEach-Object { $_.Current.Name })
                        $text = $names -join ' '
                        if ($text.Contains($BodyMarker) -and $text.Contains($Title)) {
                            $point = [System.Windows.Point]::new()
                            if ($button.TryGetClickablePoint([ref] $point) -and !$points.Contains($point)) { $points.Add($point) }
                            break
                        }
                        $region = $walker.GetParent($region)
                    }
                }
                continue
            }
            # The notification center may expose the full card as one accessible name.
            foreach ($node in $window.FindAll($descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
                $name = $node.Current.Name
                if ($node.Current.IsOffscreen -or !$name.Contains($Title) -or !$name.Contains($BodyMarker)) {
                    continue
                }
                $bounds = $node.Current.BoundingRectangle
                if ($bounds.Width -le 0 -or $bounds.Width -gt 700 -or $bounds.Height -le 0 -or $bounds.Height -gt 180) {
                    continue
                }
                $point = [System.Windows.Point]::new(
                    [Math]::Round($bounds.Left + $bounds.Width * 0.35),
                    [Math]::Round($bounds.Top + $bounds.Height * 0.5)
                )
                $hit = [System.Windows.Automation.AutomationElement]::FromPoint($point)
                while ($hit -and !$hit.Equals($window)) {
                    if ($hit.Equals($node)) {
                        if (!$points.Contains($point)) { $points.Add($point) }
                        break
                    }
                    if ($hit.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button) { break }
                    $hit = $walker.GetParent($hit)
                }
            }
            foreach ($titleNode in $window.FindAll($descendants, $titleCondition)) {
                if ($titleNode.Current.IsOffscreen) {
                    continue
                }
                $visibleTitles++
                $titleBounds = $titleNode.Current.BoundingRectangle
                if ($titleBounds.Width -le 0 -or $titleBounds.Height -le 0) {
                    continue
                }

                # Limit the search to nearby text in the same toast card.
                $region = $walker.GetParent($titleNode)
                for ($depth = 0; $region -and $depth -lt 5 -and !$region.Equals($window); $depth++) {
                    $regionBounds = $region.Current.BoundingRectangle
                    if ($regionBounds.Width -le 0 -or $regionBounds.Width -gt 1200 -or
                        $regionBounds.Height -le 0 -or $regionBounds.Height -gt 500) {
                        break
                    }
                    $markerFound = $false
                    foreach ($body in $region.FindAll($descendants, $textCondition)) {
                        if ($body.Current.IsOffscreen -or
                            $body.Current.Name.IndexOf($BodyMarker, [StringComparison]::OrdinalIgnoreCase) -lt 0) {
                            continue
                        }
                        $bounds = $body.Current.BoundingRectangle
                        if ($bounds.Width -le 0 -or $bounds.Height -le 0 -or
                            $bounds.Top -lt ($titleBounds.Top - 4) -or
                            $bounds.Top -gt ($titleBounds.Bottom + 150) -or
                            [Math]::Abs($bounds.Left - $titleBounds.Left) -gt 110) {
                            continue
                        }
                        $markerFound = $true
                        $point = [System.Windows.Point]::new(
                            [Math]::Round($bounds.Left + $bounds.Width / 2),
                            [Math]::Round($bounds.Top + $bounds.Height / 2)
                        )
                        $hit = [System.Windows.Automation.AutomationElement]::FromPoint($point)
                        # Require the body at the actual click coordinate rather than an unrelated action.
                        if ($hit -and $hit.Current.ProcessId -in $shellIds -and
                            $hit.Current.Name.IndexOf($BodyMarker, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
                            !$points.Contains($point)) {
                            $points.Add($point)
                        }
                    }
                    if ($markerFound) {
                        break
                    }
                    $region = $walker.GetParent($region)
                }
            }
        }
        catch [System.Windows.Automation.ElementNotAvailableException] {
            # Toasts can time out while Windows UI Automation is reading them.
            continue
        }
    }
    [PSCustomObject]@{
        Points = $points.ToArray()
        VisibleTitles = $visibleTitles
        ShellWindows = $shellWindows
        Shell = (($shell | Select-Object -ExpandProperty Name -Unique) -join ',')
    }
}

$popupSeconds = [Math]::Min(8, [Math]::Floor($TimeoutSeconds / 2))
$phases = [ordered]@{ Popup = $popupSeconds; NotificationCenter = $TimeoutSeconds - $popupSeconds }
foreach ($phase in $phases.GetEnumerator()) {
    if (!$phase.Value) {
        continue
    }
    if ($phase.Key -eq 'NotificationCenter') {
        [PilotNativeToastInput]::OpenNotificationCenter()
    }
    $until = [Diagnostics.Stopwatch]::StartNew()
    do {
        $result = Find-ToastBody
        if ($result.Points.Length -gt 1) {
            throw 'More than one visible toast matched the same title and unique marker.'
        }
        if ($result.Points.Length -eq 1) {
            $point = $result.Points[0]
            [PilotNativeToastInput]::Click($point.X, $point.Y)
            Write-Output "Clicked the Windows toast target '$ActionLabel' using $($phase.Key)."
            return
        }
        Start-Sleep -Milliseconds 180
    } while ($until.Elapsed.TotalSeconds -lt $phase.Value)
    Write-Output "$($phase.Key) probe. Session $sessionId. Shell processes $($result.Shell). Shell windows $($result.ShellWindows). Visible title matches $($result.VisibleTitles)."
}
$pushServices = @(Get-Service -Name 'WpnService', 'WpnUserService*' -ErrorAction SilentlyContinue)
$pushStates = ($pushServices | ForEach-Object { [string] $_.Status }) -join ','
try {
    $registered = @(Get-StartApps | Where-Object AppID -eq 'dev.pilot.app').Count
    $toastManager = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
    $notifierSetting = $toastManager::CreateToastNotifier('dev.pilot.app').Setting
    $pilotToasts = @($toastManager::History.GetHistory('dev.pilot.app'))
    $fixtures = @($pilotToasts | Where-Object { $_.Content.GetXml().Contains($BodyMarker) })
    $fixtureToasts = $fixtures.Count
    Write-Output "Pilot Start entries $registered. Toast setting $notifierSetting. Native history matches $fixtureToasts of $($pilotToasts.Count)."
} catch {
    Write-Output "Windows native toast history query failed with $($_.Exception.GetType().Name)."
}
if ($ScreenshotPath) {
    Add-Type -AssemblyName System.Drawing, System.Windows.Forms
    $screen = [Windows.Forms.Screen]::PrimaryScreen.Bounds
    function Save-Desktop([string] $Path) {
        $bitmap = [Drawing.Bitmap]::new($screen.Width, $screen.Height)
        $graphics = [Drawing.Graphics]::FromImage($bitmap)
        try {
            $graphics.CopyFromScreen($screen.Location, [Drawing.Point]::Empty, $screen.Size)
            $bitmap.Save($Path, [Drawing.Imaging.ImageFormat]::Png)
        } finally {
            $graphics.Dispose()
            $bitmap.Dispose()
        }
    }
    Save-Desktop $ScreenshotPath
    for ($attempt = 0; $fixtureToasts -eq 1 -and $attempt -lt 2; $attempt++) {
        try {
            if ($ActionLabel -and !$fixtures[0].Content.SelectSingleNode("//action[@content='$ActionLabel']")) {
                throw "Windows did not receive the $ActionLabel action."
            }
            $lines = (Read-ScreenshotText $ScreenshotPath).Lines
            # WinRT confirms the full message, while screen OCR locates its unique suffix.
            $titleSuffix = ($Title -split ' ', 2)[-1]
            $markerSuffix = ($BodyMarker -split ' ')[-1]
            $titleLines = @($lines | Where-Object { $_.Text.Trim().EndsWith($titleSuffix) })
            $markerLines = @($lines | Where-Object {
                ($_.Text.ToLowerInvariant() -replace '\s' -replace 'o', '0' -replace '[il]', '1').EndsWith($markerSuffix)
            })
            if ($titleLines.Count -eq 1 -and $markerLines.Count -eq 1) {
                $titleBounds = ($titleLines[0].Words | Select-Object -First 1).BoundingRect
                $markerBounds = ($markerLines[0].Words | Select-Object -First 1).BoundingRect
                if ([Math]::Abs($titleBounds.Left - $markerBounds.Left) -le 10 -and
                    $markerBounds.Top -gt $titleBounds.Top -and $markerBounds.Top -le ($titleBounds.Bottom + 36) -and
                    $markerBounds.Left -gt ($screen.Width / 2)) {
                    if ($ActionLabel) {
                        $words = @($lines | ForEach-Object { $_.Words } | Where-Object {
                            $_.Text -eq ($ActionLabel -split ' ')[0] -and
                            $_.BoundingRect.Top -gt $markerBounds.Bottom -and
                            $_.BoundingRect.Top -lt ($markerBounds.Bottom + 130) -and
                            $_.BoundingRect.Left -gt ($markerBounds.Left - 20) -and
                            $_.BoundingRect.Left -lt ($markerBounds.Left + 400)
                        })
                        if (!$words.Count -and !$attempt) {
                            [PilotNativeToastInput]::Click(($screen.X + $titleBounds.Left + 55), ($screen.Y + $titleBounds.Top - 30))
                            Start-Sleep -Milliseconds 700
                            Save-Desktop $ScreenshotPath
                            continue
                        }
                        if ($words.Count -ne 1) { throw "Expected exactly one $ActionLabel button on the fixture notification." }
                        $markerBounds = $words[0].BoundingRect
                    }
                    [PilotNativeToastInput]::Click(
                        ($screen.X + $markerBounds.Left + $markerBounds.Width / 2),
                        ($screen.Y + $markerBounds.Top + $markerBounds.Height / 2)
                    )
                    Start-Sleep -Milliseconds 500
                    Save-Desktop $ScreenshotPath.Replace('.png', '-after.png')
                    $retained = @($toastManager::History.GetHistory('dev.pilot.app') | Where-Object {
                        $_.Content.GetXml().Contains($BodyMarker)
                    }).Count
                    Write-Output "Windows native history still contains $retained matched entries after clicking."
                    Write-Output 'Clicked the Windows notification center toast identified by its visible title and marker.'
                    return
                }
            }
            Write-Output "Screenshot matches. Title $($titleLines.Count), marker $($markerLines.Count)."
            break
        } catch {
            Write-Output "Windows screenshot recognition failed with $($_.Exception.Message)."
            break
        }
    }
}
throw "Could not find a clickable Pilot toast body with the requested title and marker. Windows push service states $pushStates."
