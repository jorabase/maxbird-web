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

/**
 * PdfViewerContent remoteCandidateUrl: the slide url itself when it is
 * http(s), otherwise initialRemoteUrl when that is http(s), else null.
 * (Order matters: it decides both downloadId and the bookmark url.)
 */
export function slideRemoteCandidateUrl(
  slideUrl: string,
  initialRemoteUrl?: string | null,
): string | null {
  if (/^https?:\/\//i.test(slideUrl)) return slideUrl
  if (initialRemoteUrl && /^https?:\/\//i.test(initialRemoteUrl)) {
    return initialRemoteUrl
  }
  return null
}

/** JumpToPageDialog input filter: Bengali digits normalize to Latin, all
 *  other characters are dropped. */
export function normalizePageInput(value: string): string {
  const bengali = '০১২৩৪৫৬৭৮৯'
  let normalized = ''
  for (const char of value) {
    const index = bengali.indexOf(char)
    if (index >= 0) normalized += String(index)
    else if (char >= '0' && char <= '9') normalized += char
  }
  return normalized
}
