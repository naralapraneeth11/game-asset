# Game Audio Converter

The tool behind `/wav-to-ogg` and `/mp3-to-ogg`. It turns a batch of sounds into
real Ogg Vorbis files and can bring every file to one loudness, so a folder of
effects or music plays evenly in a game.

`GameAudioConverter` takes `{ input: "wav" | "mp3" }`. That prop changes the
drop-zone copy, and it decides whether Match volume starts on (WAV page) or off
(MP3 page). Both pages accept WAV, MP3, OGG, Opus, AAC, M4A, FLAC and AIFF.

## Pieces

- `loudness.ts` is pure and has tests:
  - BS.1770-4 K-weighting for any sample rate, using libebur128's bilinear
    re-derivation.
  - Momentary max and gated integrated loudness, with 5.1/7.1 channel weights.
  - Oversampled true peak: 4× at 48 kHz and up to 8× at low rates, using a
    32-tap Kaiser-windowed sinc.
  - The level planner and a look-ahead true-peak limiter.
- `engine/analyze.ts` and `engine/analyze.worker.ts` measure each file as it is
  added. The browser decodes it with `decodeAudioData` at the file's own rate,
  so measuring needs no engine download. A worker measures the samples.
  - Files this browser can't decode, or files over 100 MiB, are measured during
    conversion instead.
- `engine/audio.worker.ts` owns one FFmpeg instance (`@ffmpeg/ffmpeg` 0.12.15,
  core assets at `/tools/video-editor/vendor`) and converts files one at a time.
  The `libvorbis` encoder is checked at load.
- `audio-kit/ogg.ts` reuses the same worker for OGG export in the Sound Effect
  Generator and the Audio Trimmer. Those tools convert with matching off.

## Match volume

1. FFmpeg decodes the trimmed range to 32-bit float. It uses the output's
   channel count and sample rate, so the measurement describes what will be
   encoded.
2. The sound is measured. Sound effects use the loudest 400 ms window, with
   the sound surrounded by silence as a meter hears it. Music and ambience use
   gated integrated loudness. A sound shorter than one 400 ms block counts as
   that one block.
3. Gain moves it to the target, capped at +40 dB. Peaks that would pass the
   ceiling are handled one of two ways:
   - **Limit:** a look-ahead limiter catches them. At each frame its gain is at
     or below what that frame needs, and a true-peak check repeats until the
     peak sits at the ceiling. The search then nudges the gain until the result
     reads the target.
     - Each extra dB of gain must still buy a quarter dB of loudness. When it
       doesn't (short, spiky sounds), the search settles on the cleaner,
       quieter result.
     - Limiting is capped at 12 dB, and the result says how far under the
       target the sound landed.
   - **Turn down:** the gain is lowered until the peaks fit. There is no
     limiting, and the shortfall is reported.
4. The result is encoded, decoded again and measured. When Vorbis raised the
   peaks over the ceiling, or shifted loudness by more than 0.2 dB, the sound
   is leveled again with that correction. This happens at most twice.
5. Each result reports the measured numbers of the encoded file.

The meter was checked against FFmpeg's `ebur128` filter during development:

- Integrated and momentary loudness agree within 0.1 LU on sines, pink and
  brown noise, chirps, gated material and 5.1, at 22.05, 44.1 and 48 kHz.
- True peak agrees within 0.1 dB, and reads closer to the truth on a
  quarter-rate sine.

The unit tests cover:

- EBU Tech 3341 cases 1 and 3.
- The BS.1770 48 kHz coefficients.
- The 997 Hz −3.01 LUFS reference.
- Inter-sample peaks.
- The planner, the limiter and the leveling search.

## Boundaries

- Input is capped at 256 MiB, output at 128 MiB, retained results at 256 MiB
  and the queue at 20 files.
- Match volume handles up to 10 minutes per sound, because it holds the
  decoded samples in memory.
- The same trim, sample rate, channels and quality apply to every file in a
  batch.
- Only the first audio track is exported. Metadata and chapters are removed.
- Nothing is uploaded or stored. Previews and downloads use temporary object
  URLs.
- Cancelling terminates FFmpeg's nested worker and then the owner worker; the
  next conversion starts a fresh one.
- Vorbis is lossy, and converting an MP3 can't restore what it lost. Loop
  metadata isn't carried over, and Ogg preview support varies by browser.

FFmpeg's license obligations apply to its bundled codec build; keep the video
tool's license notices.
