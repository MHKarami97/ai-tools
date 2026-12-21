import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export type PdfPageProgress = (page: number, total: number) => void

function normalizeExtractedText(raw: string): string {
  return raw
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export async function extractPdfText(file: File, onProgress?: PdfPageProgress): Promise<string> {
  const data = new Uint8Array(await file.arrayBuffer())
  const loadingTask = pdfjs.getDocument({ data })
  const doc = await loadingTask.promise
  try {
    const pages: string[] = []
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      onProgress?.(pageNumber, doc.numPages)
      const page = await doc.getPage(pageNumber)
      const content = await page.getTextContent()
      let text = ''
      for (const item of content.items) {
        if (!('str' in item)) continue
        text += item.str
        text += item.hasEOL ? '\n' : ' '
      }
      pages.push(normalizeExtractedText(text))
      page.cleanup()
    }
    return pages.join('\n\n').trim()
  } finally {
    await loadingTask.destroy()
  }
}

export interface RenderedPdfPage {
  pageNumber: number
  totalPages: number
  blob: Blob
}

export async function renderPdfPages(
  file: File,
  options: { maxPages: number; maxSide: number },
  onPage: (page: RenderedPdfPage) => Promise<void>,
): Promise<void> {
  const data = new Uint8Array(await file.arrayBuffer())
  const loadingTask = pdfjs.getDocument({ data })
  const doc = await loadingTask.promise
  try {
    const totalPages = Math.min(doc.numPages, options.maxPages)
    for (let pageNumber = 1; pageNumber <= totalPages; pageNumber++) {
      const page = await doc.getPage(pageNumber)
      const base = page.getViewport({ scale: 1 })
      const scale = Math.min(options.maxSide / Math.max(base.width, base.height), 3)
      const viewport = page.getViewport({ scale })
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.floor(viewport.width))
      canvas.height = Math.max(1, Math.floor(viewport.height))
      const context = canvas.getContext('2d')
      if (!context) throw new Error('ساخت بوم برای نمایش صفحه PDF ممکن نشد.')
      await page.render({ canvas, canvasContext: context, viewport }).promise
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      page.cleanup()
      if (!blob) throw new Error('تبدیل صفحه PDF به تصویر ممکن نشد.')
      await onPage({ pageNumber, totalPages, blob })
    }
  } finally {
    await loadingTask.destroy()
  }
}

export interface PdfRenderSession {
  readonly numPages: number
  /** Renders one page on demand so callers can page through a big document. */
  renderPage(pageNumber: number, maxSide: number): Promise<HTMLCanvasElement>
  destroy(): Promise<void>
}

/** Opens a PDF once and renders its pages one at a time on demand. */
export async function openPdf(file: Blob): Promise<PdfRenderSession> {
  const data = new Uint8Array(await file.arrayBuffer())
  const loadingTask = pdfjs.getDocument({ data })
  const doc = await loadingTask.promise
  return {
    numPages: doc.numPages,
    async renderPage(pageNumber, maxSide) {
      const page = await doc.getPage(pageNumber)
      try {
        const base = page.getViewport({ scale: 1 })
        const scale = Math.min(maxSide / Math.max(base.width, base.height), 3)
        const viewport = page.getViewport({ scale })
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.floor(viewport.width))
        canvas.height = Math.max(1, Math.floor(viewport.height))
        const context = canvas.getContext('2d')
        if (!context) throw new Error('امکان رندر صفحه PDF وجود ندارد.')
        await page.render({ canvas, canvasContext: context, viewport }).promise
        return canvas
      } finally {
        page.cleanup()
      }
    },
    async destroy() {
      await loadingTask.destroy()
    },
  }
}
