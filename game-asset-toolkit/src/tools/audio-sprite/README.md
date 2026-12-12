# Audio Sprite Maker

`/audio-sprite-maker` packs many sounds into one audio file and writes the map
web game libraries read: Howler.js, Phaser 3 and PixiJS Sound.

## How it works

- `sprite.ts` is pure and has tests.
  - `layoutSprite` mixes every sound to the sprite's channel count. It trims
    silence below −60 dB (keeping 5 ms, and never on loops), then lays the
    sounds end to end with a gap after each.
  - Every sound starts on a whole millisecond, so Howler's millisecond map is
    exact.
  - `howlerJson`, `phaserJson` and `pixiJson` write the three map formats.
  - `measureLag` finds where a sound really starts in decoded audio. It
    searches every sample within ±30 ms; a steady tone matches one cycle later
    too, so near-equal peaks go to the smallest shift.
- Sounds are decoded in the browser at the sprite's sample rate. Formats the
  browser can't read (AIFF in Chrome) go through the FFmpeg worker's new
  `decode` request.
- With Match volume on, each sound is leveled with the WAV to OGG page's
  meter first: effects by their loudest 400 ms, loops by their whole length.
- The sprite is written as 16-bit WAV and encoded by the shared FFmpeg worker
  to Ogg Vorbis and/or MP3. MP3 is the worker's new `format: "mp3"`: LAME VBR,
  with Vorbis quality 5 mapped to about V4.
- After encoding, the page decodes each file in the browser and measures every
  sound's real start, then reports the worst offset per format. In Chromium
  both OGG and MP3 land within 0.1 ms; the LAME header lets the decoder drop
  MP3's encoder delay.

## Limits

Up to 200 sounds and 10 minutes per sprite. The page is cross-origin isolated
(like WAV to OGG), so FFmpeg can use threads.
