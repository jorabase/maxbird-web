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

export interface LibraryTtsModel {
  lang: string
  name: string
  url: string
  version: number
  sizeMb: number
}

export interface LibraryIndex {
  updatedAt: string
  r2BaseUrl: string
  classes: LibraryClassGroup[]
  ttsModels: LibraryTtsModel[]
}

export type LibraryLanguage = 'bn' | 'en'
const trText = (language: LibraryLanguage, en: string, bn: string) =>
  language === 'en' ? en : bn

function javaHashCode(value: string): number {
  let hash = 0
  for (let i = 0; i < value.length; i += 1) {
    hash = (Math.imul(31, hash) + value.charCodeAt(i)) | 0
  }
  return hash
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

// JSONObject optString/optInt/optLong/optBoolean semantics.
function optString(value: unknown, fallback = ''): string {
  if (value === null || value === undefined) return fallback
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function text(value: unknown, fallback = ''): string {
  const raw = optString(value, '')
  return raw.trim() ? raw.trim() : fallback
}

function number(value: unknown, fallback = 0): number {
  if (typeof value === 'number') return Math.trunc(value)
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim())
    if (!Number.isNaN(parsed)) return Math.trunc(parsed)
  }
  return fallback
}

function optBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    if (value.toLowerCase() === 'true') return true
    if (value.toLowerCase() === 'false') return false
  }
  return fallback
}

function inactive(value: JsonRecord): boolean {
  return 'is_active' in value && !optBoolean(value.is_active, true)
}

function resolveFullUrl(raw: string, baseUrl: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (!baseUrl) return trimmed
  return `${baseUrl.replace(/\/+$/, '')}/${trimmed.replace(/^\/+/, '')}`
}

function parseSubjects(
  subjectsValue: unknown,
  classId: string,
  classTitle: string,
  baseUrl: string,
  language: LibraryLanguage = 'bn',
): LibrarySubject[] {
  const subjects: LibrarySubject[] = []
  array(subjectsValue).forEach((subjectValue, subjectIndex) => {
    const subject = record(subjectValue)
    if (!subject || inactive(subject)) return
    const subjectId = text(subject.id, `${classId}_sub_${subjectIndex}`)
    const subjectTitle = text(subject.title) || text(subject.name, trText(language, `Subject ${subjectIndex + 1}`, `সাবজেক্ট ${subjectIndex + 1}`))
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
        text(chapter.title) || text(chapter.name, trText(language, `Chapter ${chapterNumber}`, `অধ্যায় ${chapterNumber}`))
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
          title: text(file.title) || text(file.name, trText(language, `Lesson ${fileIndex + 1}`, `পাঠ ${fileIndex + 1}`)),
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
  language: LibraryLanguage = 'bn',
): LibraryIndex {
  const root = record(rootValue) ?? {}
  const baseUrl = (
    optString(root.r2_base_url, '').trim() ||
    optString(root.base_url, '').trim() ||
    fallbackBaseUrl
  ).replace(/\/+$/, '')
  const classes: LibraryClassGroup[] = []
  const classesValue = root.classes ?? root.categories

  if (array(classesValue).length > 0) {
    array(classesValue).forEach((classValue, classIndex) => {
      const classGroup = record(classValue)
      if (!classGroup || inactive(classGroup)) return
      const classId = text(classGroup.id, `class_${classIndex}`)
      const classTitle =
        text(classGroup.title) || text(classGroup.name, trText(language, `Class ${classIndex + 1}`, `শ্রেণী ${classIndex + 1}`))
      classes.push({
        id: classId,
        title: classTitle,
        subtitle: text(classGroup.subtitle) || text(classGroup.description),
        badge: text(classGroup.badge),
        colorHex: text(classGroup.color_hex) || text(classGroup.color),
        order: number(classGroup.order, number(classGroup.sort_order, classIndex)),
        subjects: parseSubjects(classGroup.subjects, classId, classTitle, baseUrl, language),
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
        trText(language, 'All Books & Textbooks', 'সকল বই ও পাঠ্যবই')
      grouped.set(groupTitle, [...(grouped.get(groupTitle) ?? []), subject])
    }
    let groupIndex = 0
    for (const [groupTitle, subjects] of grouped) {
      const classId = `cls_${groupIndex}_${javaHashCode(groupTitle)}`
      classes.push({
        id: classId,
        title: groupTitle,
        subtitle: trText(language, 'Library Collection', 'লাইব্রেরি সংগ্রহ'),
        badge: '',
        colorHex: '',
        order: groupIndex,
        subjects: parseSubjects(subjects, classId, groupTitle, baseUrl, language),
      })
      groupIndex += 1
    }
  }

  const ttsModels: LibraryTtsModel[] = []
  const ttsRoot = record(root.tts_models)
  if (ttsRoot) {
    for (const rawKey of Object.keys(ttsRoot)) {
      const langKey = rawKey.trim().toLowerCase()
      const model = record(ttsRoot[langKey])
      if (!model) continue
      const url = resolveFullUrl(optString(model.url, ''), baseUrl)
      if (!url) continue
      ttsModels.push({
        lang: langKey,
        name: optString(
          model.name,
          langKey === 'bn'
            ? trText(language, 'Bangla Natural Voice', 'বাংলা ন্যাচারাল ভয়েস')
            : 'English Natural Voice',
        ).trim(),
        url,
        version: number(model.version, 1),
        sizeMb: Math.max(1, number(model.size_mb, 35)),
      })
    }
  }

  return {
    updatedAt: optString(root.updated_at, '').trim(),
    r2BaseUrl: baseUrl,
    classes: classes.sort((first, second) => first.order - second.order),
    ttsModels,
  }
}

const CACHE_KEY = 'maxbird_cached_library_index_json'
const BASE_KEY = 'maxbird_library_r2_base_url'

export async function fetchLibraryIndex(
  forceRefresh = false,
  language: LibraryLanguage = 'bn',
): Promise<{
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
    return { index: parseLibraryIndex(payload, baseUrl, language), offline: false }
  } catch (error) {
    const cached = localStorage.getItem(CACHE_KEY)
    if (cached) {
      return {
        index: parseLibraryIndex(
          JSON.parse(cached) as unknown,
          localStorage.getItem(BASE_KEY) ?? '',
          language,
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
