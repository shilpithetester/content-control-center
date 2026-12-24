# Windows built-in speech (System.Speech.Synthesis) for media/studio.
#   -Mode list  -ResultFile <out.json>                 : writes the installed voices as JSON
#   -Mode speak -JobFile <job.json> -ResultFile <out.json> : speaks each item to its WAV file and writes
#                                                          the word events (character position, audio position)
# job.json: {"voice":"Microsoft David Desktop","rate":0,"sample_rate":22050,"items":[{"id":"S1","text":"...","out":"C:/.../S1.wav"}]}
param(
  [Parameter(Mandatory=$true)][ValidateSet('list','speak')][string]$Mode,
  [string]$JobFile,
  [Parameter(Mandatory=$true)][string]$ResultFile
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech

# Events are collected in C#: SpeakProgress may be raised on a thread-pool thread, where a PowerShell
# script block cannot run safely.
Add-Type -ReferencedAssemblies System.Speech -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Threading;
using System.Speech.Synthesis;
using System.Speech.AudioFormat;
public static class StudioSpeaker {
  public static string[] Speak(string voice, int rate, int sampleRate, string text, string outFile) {
    var events = new List<string>();
    using (var s = new SpeechSynthesizer()) {
      s.SelectVoice(voice);
      s.Rate = rate;
      s.SetOutputToWaveFile(outFile, new SpeechAudioFormatInfo(sampleRate, AudioBitsPerSample.Sixteen, AudioChannel.Mono));
      var done = new ManualResetEvent(false);
      Exception error = null;
      s.SpeakProgress += (o, e) => { lock (events) { events.Add(e.CharacterPosition + "\t" + e.CharacterCount + "\t" + (long)Math.Round(e.AudioPosition.TotalMilliseconds)); } };
      s.SpeakCompleted += (o, e) => { error = e.Error; done.Set(); };
      s.SpeakAsync(text);
      if (!done.WaitOne(TimeSpan.FromMinutes(10))) throw new TimeoutException("Speech timed out");
      if (error != null) throw error;
      // Let any event still queued on the thread pool arrive before reading the list.
      int last = -1;
      while (true) { Thread.Sleep(80); lock (events) { if (events.Count == last) break; last = events.Count; } }
      s.SetOutputToNull();
    }
    lock (events) { return events.ToArray(); }
  }
}
'@

$utf8 = New-Object System.Text.UTF8Encoding($false)
if ($Mode -eq 'list') {
  $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $voices = @($s.GetInstalledVoices() | ForEach-Object {
    [pscustomobject]@{ name = $_.VoiceInfo.Name; culture = $_.VoiceInfo.Culture.Name; gender = [string]$_.VoiceInfo.Gender; age = [string]$_.VoiceInfo.Age; enabled = [bool]$_.Enabled }
  })
  $s.Dispose()
  [IO.File]::WriteAllText($ResultFile, (ConvertTo-Json -InputObject $voices -Depth 4), $utf8)
  exit 0
}

$job = [IO.File]::ReadAllText($JobFile, [Text.Encoding]::UTF8) | ConvertFrom-Json
$results = @(foreach ($item in $job.items) {
  $lines = [StudioSpeaker]::Speak([string]$job.voice, [int]$job.rate, [int]$job.sample_rate, [string]$item.text, [string]$item.out)
  $events = @(foreach ($l in $lines) { $p = $l.Split("`t"); [pscustomobject]@{ char_pos = [int]$p[0]; char_len = [int]$p[1]; audio_ms = [long]$p[2] } })
  [pscustomobject]@{ id = [string]$item.id; out = [string]$item.out; events = $events }
})
[IO.File]::WriteAllText($ResultFile, (ConvertTo-Json -InputObject $results -Depth 6), $utf8)
