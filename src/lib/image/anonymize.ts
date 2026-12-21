export type AnonymizeMode = 'blur' | 'pixelate'

export interface Region {
  x: number
  y: number
  width: number
  height: number
}

export function anonymizeRegions(
  source: HTMLCanvasElement,
  regions: readonly Region[],
  mode: AnonymizeMode,
  strength: number,
): HTMLCanvasElement {
  const output = document.createElement('canvas')
  output.width = source.width
  output.height = source.height
  const ctx = output.getContext('2d')
  if (!ctx) throw new Error('Canvas در دسترس نیست.')
  ctx.drawImage(source, 0, 0)

  for (const region of regions) {
    const x = Math.max(0, Math.floor(region.x))
    const y = Math.max(0, Math.floor(region.y))
    const w = Math.min(source.width - x, Math.ceil(region.width))
    const h = Math.min(source.height - y, Math.ceil(region.height))
    if (w < 1 || h < 1) continue

    if (mode === 'blur') {
      const radius = Math.max(1, strength)
      ctx.save()
      ctx.beginPath()
      ctx.rect(x, y, w, h)
      ctx.clip()
      ctx.filter = `blur(${radius}px)`
      ctx.drawImage(source, 0, 0)
      ctx.restore()
      ctx.filter = 'none'
    } else {
      const cell = Math.max(2, Math.round(strength))
      const smallW = Math.max(1, Math.ceil(w / cell))
      const smallH = Math.max(1, Math.ceil(h / cell))
      const small = document.createElement('canvas')
      small.width = smallW
      small.height = smallH
      const smallCtx = small.getContext('2d')
      if (!smallCtx) continue
      smallCtx.drawImage(source, x, y, w, h, 0, 0, smallW, smallH)
      ctx.save()
      ctx.beginPath()
      ctx.rect(x, y, w, h)
      ctx.clip()
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(small, 0, 0, smallW, smallH, x, y, w, h)
      ctx.restore()
      ctx.imageSmoothingEnabled = true
    }
  }

  return output
}

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (value) => (value ? resolve(value) : reject(new Error('ساخت فایل خروجی ممکن نشد.'))),
      'image/png',
    )
  })
}

export function triggerDownload(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  URL.revokeObjectURL(url)
}
