// Reading aloud through a speaker the person chose. Browsers can only send their own voice to the default speaker,
// so here Windows makes a sound file with the same voices, and the page plays it on the right one.
import { spawn } from "node:child_process";

export const canSpeak = process.platform === "win32";

// The words arrive through stdin, never as part of the command.
const SCRIPT = `
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
$ask = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd())) | ConvertFrom-Json
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
$s = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
$v = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $ask.voice -eq $_.DisplayName -or $ask.voice.StartsWith($_.DisplayName + ' - ') } | Select-Object -First 1
if ($v) { $s.Voice = $v }
$s.Options.SpeakingRate = $ask.rate
$as = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1
$task = $as.MakeGenericMethod([Windows.Media.SpeechSynthesis.SpeechSynthesisStream]).Invoke($null, @($s.SynthesizeTextToStreamAsync($ask.text)))
$task.Wait()
$in = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($task.Result)
$out = [Console]::OpenStandardOutput(); $in.CopyTo($out); $out.Flush()
`;

/** A WAV file of the words. */
export function speakToFile(text: string, voice: string, rate: number, signal: AbortSignal): Promise<Buffer> {
  return new Promise((done, fail) => {
    const shell = `${process.env.SYSTEMROOT ?? "C:\\Windows"}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
    const p = spawn(shell, ["-NoProfile", "-NonInteractive", "-Command", SCRIPT], { windowsHide: true, signal, timeout: 60_000, stdio: ["pipe", "pipe", "ignore"] });
    const parts: Buffer[] = [];
    p.stdout.on("data", (d) => parts.push(d));
    p.stdin.on("error", () => {}); // it stopped early, which "close" reports
    p.on("error", fail);
    p.on("close", (code) => (code === 0 && parts.length ? done(Buffer.concat(parts)) : fail(new Error("Windows couldn't read that aloud."))));
    p.stdin.end(Buffer.from(JSON.stringify({ text, voice, rate }), "utf8").toString("base64"));
  });
}
