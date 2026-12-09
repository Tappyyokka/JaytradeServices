# PDF acknowledgement verification

The isolated registration-payment integration test uses the declared test-only `pdf-parse` 2.x dependency (locked at 2.4.5) and its Node API: `new PDFParse({ data: Buffer })`, `getText()`, `getScreenshot()`, and `destroy()`. It extracts text directly from the authenticated endpoint response and asserts server-backed amounts, references, timestamp, pending language and synthetic designation. It also renders all PDF pages to PNG under `backend/.tmp-pdf-tests/` for manual inspection.

`pdf-parse` is a backend `devDependency`; install reproducibly from `backend/package-lock.json` with `npm ci --ignore-scripts`. No Python runtime, custom PDF decoder or added PDFKit installation is needed. The PDF test renders to an ignored temporary directory; the provided Python environments and rendered test documents are excluded from Git by `backend/.gitignore`.

Run database-backed tests only through the guarded runner, which verifies the configured and connected isolated database identity before fixture operations:

```powershell
node backend/tests/run_phase9b_guarded.js test
```
