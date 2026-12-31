// Copies the text-recognition and PDF decoder files into public/, so the browser never loads code from another site.
import { cpSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..'), mod = join(root, 'node_modules')
const copy = (from, to) => cpSync(join(mod, from), join(root, 'public/reader', to), { recursive: true })
mkdirSync(join(root, 'public/reader'), { recursive: true })
copy('tesseract.js/dist/worker.min.js', 'worker.min.js')
for (const v of ['', '-simd', '-relaxedsimd']) copy(`tesseract.js-core/tesseract-core${v}-lstm.wasm.js`, `tesseract-core${v}-lstm.wasm.js`)
copy('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'eng.traineddata.gz')
for (const f of ['jbig2.wasm', 'openjpeg.wasm', 'qcms_bg.wasm']) copy(`pdfjs-dist/wasm/${f}`, `pdf/${f}`)
