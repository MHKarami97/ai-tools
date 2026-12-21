export interface ExportCell {
  row: number
  col: number
  rowSpan: number
  colSpan: number
  merged: boolean
  text: string
}

export interface ExportGrid {
  rows: number
  cols: number
  cells: readonly ExportCell[]
}

function escapeCsv(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** UTF-8 CSV with BOM so Excel opens Persian text correctly. */
export function buildCsv(grid: ExportGrid): string {
  const lines: string[] = []
  for (let row = 0; row < grid.rows; row++) {
    const fields: string[] = []
    for (let col = 0; col < grid.cols; col++) {
      const cell = grid.cells.find((item) => item.row === row && item.col === col)
      fields.push(cell && !cell.merged ? escapeCsv(cell.text ?? '') : '')
    }
    lines.push(fields.join(','))
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`
}

function columnName(index: number): string {
  let value = ''
  let current = index
  while (current >= 0) {
    value = String.fromCharCode(65 + (current % 26)) + value
    current = Math.floor(current / 26) - 1
  }
  return value
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let value = i
    for (let bit = 0; bit < 8; bit++) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[i] = value >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let value = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    value = CRC_TABLE[(value ^ bytes[i]) & 0xff] ^ (value >>> 8)
  }
  return (value ^ 0xffffffff) >>> 0
}

interface ZipEntry {
  path: string
  content: Uint8Array
}

function createZip(entries: readonly ZipEntry[]): Blob {
  const chunks: BlobPart[] = []
  const central: Uint8Array[] = []
  let offset = 0

  for (const entry of entries) {
    const name = new TextEncoder().encode(entry.path)
    const crc = crc32(entry.content)
    const local = new Uint8Array(30 + name.length)
    const localView = new DataView(local.buffer as ArrayBuffer)
    localView.setUint32(0, 0x04034b50, true)
    localView.setUint16(4, 20, true)
    localView.setUint16(6, 0x0800, true)
    localView.setUint16(8, 0, true)
    localView.setUint16(10, 0, true)
    localView.setUint16(12, 0x21, true)
    localView.setUint32(14, crc, true)
    localView.setUint32(18, entry.content.length, true)
    localView.setUint32(22, entry.content.length, true)
    localView.setUint16(26, name.length, true)
    localView.setUint16(28, 0, true)
    local.set(name, 30)
    chunks.push(local, entry.content)

    const directory = new Uint8Array(46 + name.length)
    const directoryView = new DataView(directory.buffer as ArrayBuffer)
    directoryView.setUint32(0, 0x02014b50, true)
    directoryView.setUint16(4, 20, true)
    directoryView.setUint16(6, 20, true)
    directoryView.setUint16(8, 0x0800, true)
    directoryView.setUint16(10, 0, true)
    directoryView.setUint16(12, 0, true)
    directoryView.setUint16(14, 0x21, true)
    directoryView.setUint32(16, crc, true)
    directoryView.setUint32(20, entry.content.length, true)
    directoryView.setUint32(24, entry.content.length, true)
    directoryView.setUint16(28, name.length, true)
    directoryView.setUint32(42, offset, true)
    directory.set(name, 46)
    central.push(directory)

    offset += local.length + entry.content.length
  }

  const directoryBytes = new Uint8Array(central.reduce((sum, part) => sum + part.length, 0))
  let cursor = 0
  for (const part of central) {
    directoryBytes.set(part, cursor)
    cursor += part.length
  }
  chunks.push(directoryBytes)

  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer as ArrayBuffer)
  endView.setUint32(0, 0x06054b50, true)
  endView.setUint16(8, entries.length, true)
  endView.setUint16(10, entries.length, true)
  endView.setUint32(12, directoryBytes.length, true)
  endView.setUint32(16, offset, true)
  chunks.push(end)

  return new Blob(chunks, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}

function sheetXml(grid: ExportGrid): string {
  const rows: string[] = []
  for (let row = 0; row < grid.rows; row++) {
    const cells: string[] = []
    for (let col = 0; col < grid.cols; col++) {
      const cell = grid.cells.find((item) => item.row === row && item.col === col)
      if (!cell || cell.merged) continue
      const reference = `${columnName(col)}${row + 1}`
      cells.push(
        `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell.text ?? '')}</t></is></c>`,
      )
    }
    rows.push(`<row r="${row + 1}">${cells.join('')}</row>`)
  }

  const merges: string[] = []
  for (const cell of grid.cells) {
    if (cell.merged) continue
    if (cell.colSpan > 1 || cell.rowSpan > 1) {
      const from = `${columnName(cell.col)}${cell.row + 1}`
      const to = `${columnName(cell.col + cell.colSpan - 1)}${cell.row + cell.rowSpan}`
      merges.push(`<mergeCell ref="${from}:${to}"/>`)
    }
  }

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '<sheetViews><sheetView rightToLeft="1" workbookViewId="0"/></sheetViews>',
    `<sheetData>${rows.join('')}</sheetData>`,
    merges.length ? `<mergeCells count="${merges.length}">${merges.join('')}</mergeCells>` : '',
    '</worksheet>',
  ].join('')
}

/** Dependency-free XLSX writer (stored ZIP + inline strings, RTL sheet view). */
export function buildXlsx(grid: ExportGrid, sheetName: string): Blob {
  const encoder = new TextEncoder()
  const entries: ZipEntry[] = [
    {
      path: '[Content_Types].xml',
      content: encoder.encode(
        [
          '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
          '<Default Extension="xml" ContentType="application/xml"/>',
          '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
          '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>',
          '</Types>',
        ].join(''),
      ),
    },
    {
      path: '_rels/.rels',
      content: encoder.encode(
        [
          '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
          '</Relationships>',
        ].join(''),
      ),
    },
    {
      path: 'xl/workbook.xml',
      content: encoder.encode(
        [
          '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
          '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
          `<sheets><sheet name="${escapeXml(sheetName.slice(0, 31) || 'Sheet1')}" sheetId="1" r:id="rId1"/></sheets>`,
          '</workbook>',
        ].join(''),
      ),
    },
    {
      path: 'xl/_rels/workbook.xml.rels',
      content: encoder.encode(
        [
          '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>',
          '</Relationships>',
        ].join(''),
      ),
    },
    { path: 'xl/worksheets/sheet1.xml', content: encoder.encode(sheetXml(grid)) },
  ]
  return createZip(entries)
}
