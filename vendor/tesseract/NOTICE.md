# OCR Components

- Tesseract.js 6.0.1 browser bundle and worker: Apache-2.0. See `LICENSE.tesseract-js.md`.
- Tesseract.js-core 6.1.2 SIMD LSTM WebAssembly runtime: Apache-2.0. See `LICENSE.tesseract-core.txt`.
- English `eng.traineddata.gz`, 4.0.0 best-int model from `@tesseract.js-data/eng` 1.0.0: MIT. See `LICENSE.eng.txt`.

The bundled English model is fetched and processed by the browser on the user's device. OCR output, not the image bytes, is sent to the local translation endpoint.
