# Local OCR third-party notices

YoraitoWork bundles local OCR assets so OCR works without a cloud service.

- **tesseract.js** 6.0.1 — Apache License 2.0.
- **tesseract.js-core** 6.1.2 — Apache License 2.0.
- **@tesseract.js-data/eng** 1.0.0 — MIT; English traineddata packaged for offline OCR.

The packaged finance sidecar copies these packages and their runtime dependencies into `finance-mcp/node_modules`. The language data never leaves the computer. No cloud OCR is used unless a future connector is explicitly enabled.
