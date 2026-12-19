// Ported from MaxBirdN LibraryModels.kt and LibraryRepository.kt.
// The flexible classes -> subjects -> chapters -> files parser, inactive-item
// filtering, URL resolution and ordering match Android.

export interface LibraryHtmlFile {
  id: string
  chapterId: string
  classTitle: string
  subjectTitle: string
  chapterTitle: string
  title: string
  description: string
  fileUrl: string
  fileSizeBytes: number
  version: number
  order: number
}

export interface LibraryChapter {
  id: string
  subjectId: string
  chapterNumber: number
  title: string
  subtitle: string
  order: number
  files: LibraryHtmlFile[]
}

export interface LibrarySubject {
  id: string
  classId: string
  title: string
  subtitle: string
  coverUrl: string
  colorHex: string
  order: number
  chapters: LibraryChapter[]
}

export interface LibraryClassGroup {
  id: string
  title: string
  subtitle: string
  badge: string
  colorHex: string
  order: number
  subjects: LibrarySubject[]
}

export interface LibraryIndex {
  updatedAt: string
  r2BaseUrl: string
  classes: LibraryClassGroup[]
}

type JsonRecord = Record<string, unknown>

function record(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : null
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function number(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function inactive(value: JsonRecord): boolean {
  return 'is_active' in value && value.is_active !== true
}

function resolveFullUrl(raw: string, baseUrl: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (!baseUrl) return trimmed
  return `${baseUrl.replace(/\/$/, '')}/${trimmed.replace(/^\//, '')}`
}

function parseSubjects(
  subjectsValue: unknown,
  classId: string,
  classTitle: string,
  baseUrl: string,
): LibrarySubject[] {
  const subjects: LibrarySubject[] = []
  array(subjectsValue).forEach((subjectValue, subjectIndex) => {
    const subject = record(subjectValue)
    if (!subject || inactive(subject)) return
    const subjectId = text(subject.id, `${classId}_sub_${subjectIndex}`)
    const subjectTitle = text(subject.title) || text(subject.name, `Subject ${subjectIndex + 1}`)
    const chapters: LibraryChapter[] = []

    array(subject.chapters).forEach((chapterValue, chapterIndex) => {
      const chapter = record(chapterValue)
      if (!chapter || inactive(chapter)) return
      const chapterId = text(chapter.id, `${subjectId}_ch_${chapterIndex}`)
      const chapterNumber = number(
        chapter.chapter_number,
        number(chapter.chapter_no, chapterIndex + 1),
      )
      const chapterTitle =
        text(chapter.title) || text(chapter.name, `Chapter ${chapterNumber}`)
      const files: LibraryHtmlFile[] = []
      const filesValue = chapter.files ?? chapter.lessons

      array(filesValue).forEach((fileValue, fileIndex) => {
        const file = record(fileValue)
        if (!file || inactive(file)) return
        const rawUrl = text(file.file_url) || text(file.url) || text(file.html_url)
        const fileUrl = resolveFullUrl(rawUrl, baseUrl)
        if (!fileUrl) return
        files.push({
          id: text(file.id, `${chapterId}_f_${fileIndex}`),
          chapterId,
          classTitle,
          subjectTitle,
          chapterTitle,
          title: text(file.title) || text(file.name, `Lesson ${fileIndex + 1}`),
          description: text(file.description) || text(file.subtitle),
          fileUrl,
          fileSizeBytes: number(
            file.file_size_bytes,
            number(file.size_bytes, number(file.size)),
          ),
          version: Math.max(1, number(file.version, 1)),
          order: number(file.order, number(file.sort_order, fileIndex)),
        })
      })

      chapters.push({
        id: chapterId,
        subjectId,
        chapterNumber,
        title: chapterTitle,
        subtitle: text(chapter.subtitle) || text(chapter.description),
        order: number(chapter.order, number(chapter.sort_order, chapterIndex)),
        files: files.sort((first, second) => first.order - second.order),
      })
    })

    subjects.push({
      id: subjectId,
      classId,
      title: subjectTitle,
      subtitle: text(subject.subtitle) || text(subject.description),
      coverUrl: resolveFullUrl(text(subject.cover_url), baseUrl),
      colorHex: text(subject.color_hex) || text(subject.color),
      order: number(subject.order, number(subject.sort_order, subjectIndex)),
      chapters: chapters.sort((first, second) => first.order - second.order),
    })
  })
  return subjects.sort((first, second) => first.order - second.order)
}

export function parseLibraryIndex(
  rootValue: unknown,
  fallbackBaseUrl: string,
): LibraryIndex {
  const root = record(rootValue) ?? {}
  const baseUrl = (
    text(root.r2_base_url) ||
    text(root.base_url) ||
    fallbackBaseUrl
  ).replace(/\/$/, '')
  const classes: LibraryClassGroup[] = []
  const classesValue = root.classes ?? root.categories

  if (array(classesValue).length > 0) {
    array(classesValue).forEach((classValue, classIndex) => {
      const classGroup = record(classValue)
      if (!classGroup || inactive(classGroup)) return
      const classId = text(classGroup.id, `class_${classIndex}`)
      const classTitle =
        text(classGroup.title) || text(classGroup.name, `Class ${classIndex + 1}`)
      classes.push({
        id: classId,
        title: classTitle,
        subtitle: text(classGroup.subtitle) || text(classGroup.description),
        badge: text(classGroup.badge),
        colorHex: text(classGroup.color_hex) || text(classGroup.color),
        order: number(classGroup.order, number(classGroup.sort_order, classIndex)),
        subjects: parseSubjects(classGroup.subjects, classId, classTitle, baseUrl),
      })
    })
  } else if (array(root.subjects).length > 0) {
    const grouped = new Map<string, unknown[]>()
    for (const subjectValue of array(root.subjects)) {
      const subject = record(subjectValue)
      if (!subject) continue
      const groupTitle =
        text(subject.class_title) ||
        text(subject.class_name) ||
        text(subject.class_code) ||
        'All Books & Textbooks'
      grouped.set(groupTitle, [...(grouped.get(groupTitle) ?? []), subject])
    }
    let groupIndex = 0
    for (const [groupTitle, subjects] of grouped) {
      const classId = `cls_${groupIndex}_${groupTitle}`
      classes.push({
        id: classId,
        title: groupTitle,
        subtitle: 'Library Collection',
        badge: '',
        colorHex: '',
        order: groupIndex,
        subjects: parseSubjects(subjects, classId, groupTitle, baseUrl),
      })
      groupIndex += 1
    }
  }

  return {
    updatedAt: text(root.updated_at),
    r2BaseUrl: baseUrl,
    classes: classes.sort((first, second) => first.order - second.order),
  }
}

const CACHE_KEY = 'maxbird_cached_library_index_json'
const BASE_KEY = 'maxbird_library_r2_base_url'

export async function fetchLibraryIndex(forceRefresh = false): Promise<{
  index: LibraryIndex
  offline: boolean
}> {
  try {
    const response = await fetch(`/api/library/index${forceRefresh ? '?refresh=1' : ''}`, {
      headers: { Accept: 'application/json', 'X-Requested-With': 'MaxBirdWeb' },
      credentials: 'same-origin',
    })
    const payload = (await response.json().catch(() => null)) as
      | (JsonRecord & { error?: string })
      | null
    if (!response.ok || !payload) {
      throw new Error(payload?.error || `Could not load library (HTTP ${response.status})`)
    }
    const baseUrl = response.headers.get('X-Library-R2-Base-Url') ?? ''
    localStorage.setItem(CACHE_KEY, JSON.stringify(payload))
    if (baseUrl) localStorage.setItem(BASE_KEY, baseUrl)
    return { index: parseLibraryIndex(payload, baseUrl), offline: false }
  } catch (error) {
    const cached = localStorage.getItem(CACHE_KEY)
    if (cached) {
      return {
        index: parseLibraryIndex(
          JSON.parse(cached) as unknown,
          localStorage.getItem(BASE_KEY) ?? '',
        ),
        offline: true,
      }
    }
    throw error
  }
}

export async function fetchLibraryFileHtml(fileUrl: string): Promise<string> {
  const response = await fetch(
    `/api/library/file?url=${encodeURIComponent(fileUrl)}`,
    {
      headers: { Accept: 'text/html,application/xhtml+xml,*/*' },
      credentials: 'same-origin',
    },
  )
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: string } | null
    throw new Error(payload?.error || `Failed to load book (HTTP ${response.status})`)
  }
  const html = await response.text()
  if (!html.trim()) throw new Error('The HTML file is empty.')
  return html
}

export function libraryFileProxyUrl(fileUrl: string): string {
  return `/api/library/file?url=${encodeURIComponent(fileUrl)}`
}
