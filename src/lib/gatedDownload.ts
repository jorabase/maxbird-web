// Download/share-link actions gated by server-verified can_view_profiles
// (same gate as SlideViewerDialog share and LessonPlayer video download).
// Default false; re-checked against the access gate on mount, never
// trusted from localStorage.
import { useEffect, useState } from 'react'
import { checkDeviceAccess } from './access'

export function useCanViewProfiles(): boolean {
  const [allowed, setAllowed] = useState(false)
  useEffect(() => {
    let cancelled = false
    void checkDeviceAccess()
      .then((result) => {
        if (!cancelled) setAllowed(result.can_view_profiles === true)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])
  return allowed
}

export function safeFileName(title: string, fallback: string): string {
  const name = (title || fallback).replace(/[\\/:*?"<>|]+/g, '_').trim()
  return name || fallback
}

export async function downloadUrlFile(url: string, fileName: string): Promise<void> {
  try {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const blob = await response.blob()
    triggerDownload(URL.createObjectURL(blob), fileName, true)
  } catch {
    triggerDownload(url, fileName, false)
  }
}

function triggerDownload(href: string, fileName: string, revoke: boolean) {
  const anchor = document.createElement('a')
  anchor.href = href
  anchor.download = fileName
  anchor.rel = 'noopener noreferrer'
  if (!revoke) anchor.target = '_blank'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  if (revoke) window.setTimeout(() => URL.revokeObjectURL(href), 10_000)
}

// Minimal ZIP writer (STORE, no compression) so Download All needs no
// extra dependency. PDFs are already compressed, so storing is fine.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

export async function downloadAllAsZip(
  files: Array<{ url: string; fileName: string }>,
  zipName: string,
  onProgress?: (done: number, total: number) => void,
): Promise<{ included: number; failed: number }> {
  const encoder = new TextEncoder()
  const chunks: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  let included = 0
  let failed = 0
  const usedNames = new Set<string>()
  for (const file of files) {
    try {
      const response = await fetch(file.url)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const data = new Uint8Array(await response.arrayBuffer())
      let name = file.fileName
      let suffix = 2
      while (usedNames.has(name.toLowerCase())) {
        name = file.fileName.replace(/(\.[^.]+)?$/, ` (${suffix++})$1`)
      }
      usedNames.add(name.toLowerCase())
      const nameBytes = encoder.encode(name)
      const crc = crc32(data)
      const local = new DataView(new ArrayBuffer(30))
      local.setUint32(0, 0x04034b50, true)
      local.setUint16(4, 20, true)
      local.setUint16(6, 0x0800, true) // UTF-8 names
      local.setUint32(14, crc, true)
      local.setUint32(18, data.length, true)
      local.setUint32(22, data.length, true)
      local.setUint16(26, nameBytes.length, true)
      chunks.push(new Uint8Array(local.buffer), nameBytes, data)
      const entry = new DataView(new ArrayBuffer(46))
      entry.setUint32(0, 0x02014b50, true)
      entry.setUint16(4, 20, true)
      entry.setUint16(6, 20, true)
      entry.setUint16(8, 0x0800, true)
      entry.setUint32(16, crc, true)
      entry.setUint32(20, data.length, true)
      entry.setUint32(24, data.length, true)
      entry.setUint16(28, nameBytes.length, true)
      entry.setUint32(42, offset, true)
      central.push(new Uint8Array(entry.buffer), nameBytes)
      offset += 30 + nameBytes.length + data.length
      included++
    } catch {
      failed++
    }
    onProgress?.(included + failed, files.length)
  }
  if (!included) return { included, failed }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, included, true)
  end.setUint16(10, included, true)
  end.setUint32(12, centralSize, true)
  end.setUint32(16, offset, true)
  const blob = new Blob([...chunks, ...central, new Uint8Array(end.buffer)] as BlobPart[], {
    type: 'application/zip',
  })
  triggerDownload(URL.createObjectURL(blob), zipName, true)
  return { included, failed }
}
