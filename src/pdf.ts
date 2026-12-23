import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
GlobalWorkerOptions.workerSrc = worker
export function loadPdf(source: any) {
  const base =
    location.origin + (import.meta.env.MODE === 'web' ? import.meta.env.BASE_URL + 'pdf/' : '/api/pdf/')
  return getDocument({
    ...source,
    cMapUrl: base + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: base + 'standard_fonts/',
    wasmUrl: base + 'wasm/',
    isEvalSupported: false,
  })
}
export function pdfError(e) {
  return e.name === 'PasswordException'
    ? 'PDF 已加密，请先解除密码保护。'
    : 'PDF 损坏或内容无法读取，请检查文件后重试。'
}
