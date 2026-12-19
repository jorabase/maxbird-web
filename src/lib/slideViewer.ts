// SlideViewerDialog.kt downloadId derivation, shared by the viewer and
// panels that save the same note outside it.

/** Java String.hashCode(), for Android's downloadId derivation. */
function javaHashCode(value: string): number {
  let hash = 0
  for (let i = 0; i < value.length; i += 1) {
    hash = (Math.imul(31, hash) + value.charCodeAt(i)) | 0
  }
  return hash
}

/** SlideViewerDialog downloadId: pdf_<urlHash>_<titleHash>, '-' -> 'n'. */
export function slideDownloadId(url: string, title: string): string {
  return `pdf_${javaHashCode(url)}_${javaHashCode(title)}`.replaceAll('-', 'n')
}

/** Local/no-remote downloadId: pdf_local_<urlHash>_<titleHash>. */
export function slideLocalDownloadId(url: string, title: string): string {
  return `pdf_local_${javaHashCode(url)}_${javaHashCode(title)}`.replaceAll(
    '-',
    'n',
  )
}
