TinyASR web assets
===============

These files are taken from the TinyASR project and are used to provide
lightweight Persian speech-to-text and live microphone dictation in the browser.

Source: https://github.com/dkaraush/tinyasr
Pinned commit: 27a9038d667b49350b529dfcadb45c210f98be75
License: GPL-3.0-or-later (see LICENSE in this directory)

Files:
- tinyasr.wasm, tinyasr-relaxed.wasm
- tinyasr-mt.wasm, tinyasr-mt-relaxed.wasm
- fa.tzf.gz.part1 and fa.tzf.gz.part2 (fa.tzf.gz split into two chunks under
  Cloudflare Pages' 25 MiB static file limit; concatenating part1 and part2
  reconstructs the original fa.tzf.gz from the source repo)
- silero_vad.onnx.gz
- tinypar.tpar.gz

The unmodified files are served locally by the app and cached in the browser's
Cache API. See the upstream repository for the TinyASR source code and license.
