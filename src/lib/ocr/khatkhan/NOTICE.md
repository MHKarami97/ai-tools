# Khatkhan (vendored reader)

`khatkhan.js`, `numbers.js`, `flat.js` and `pagenum.js` in this folder are copied
unchanged from the upstream Khatkhan project so its reader can run inside this
app's web worker. The matching `*.d.ts` files describe the parts this app uses.

- Source code: https://github.com/RezaRoustaei/khatkhan (`browser/` directory)
- Model files: https://huggingface.co/RezaRoustaei/khatkhan
- Author: Reza Roustaei
- License: Apache-2.0 — full text in `LICENSE` in this folder; the detector
  (PaddleOCR PP-OCRv6 small) and the reader (fine-tuned PP-OCRv5 mobile) are
  published under the same license.

This app injects the ONNX Runtime session factory and the bidi implementation;
everything else (layout analysis, line detection, CTC decoding, Persian
normalization and the uncertainty marking) is the vendored code.
