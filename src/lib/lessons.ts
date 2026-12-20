// Ported from MaxBirdN CourseRepository.kt, LessonCacheManager.kt,
// CourseViewModel.selectLesson() and ApiModels.StudentLessonItem.
// Operation names, variables, fallback order and condition direction match Android.

import { shikhoApi } from './api'

export interface TopicItem {
  id?: string | null
  title?: string | null
  name?: string | null
  description?: string | null
}

export interface LessonAttachmentItem {
  id?: string | null
  title?: string | null
  name?: string | null
  url?: string | null
  link?: string | null
  file_url?: string | null
  path?: string | null
  download_url?: string | null
  file_type?: string | null
  is_solution_sheet?: boolean | null
}

export interface TeacherItem {
  id?: string | null
  first_name?: string | null
  last_name?: string | null
  name?: string | null
  avatar?: string | null
  marketing_avatar?: string | null
  image?: string | null
  subject?: string | null
  designation?: string | null
  university_degree?: string[] | null
  marketing_points?: string[] | null
  bio?: string | null
  subjects?: string[] | null
  subjects_taken?: Array<{
    code?: string | null
    icon?: string | null
    display_bn?: string | null
  }> | null
}

export interface LiveClassDetails {
  id?: string | null
  session_id?: string | null
  recording_url?: string | null
  stream_url?: string | null
  video_url?: string | null
  url?: string | null
  playback_url?: string | null
  hls_url?: string | null
  chapter_name?: string | null
  chapter_id?: string | null
  subject_name?: string | null
  subject_id?: string | null
  is_on_going?: boolean | null
  start_time?: string | null
  end_time?: string | null
  type?: string | null
  class_type?: string | null
  topics?: TopicItem[] | null
  teacher?: TeacherItem | null
  instructor?: TeacherItem | null
  attachments?: LessonAttachmentItem[] | null
  attachment_list?: LessonAttachmentItem[] | null
  slide_url?: string | null
  is_free?: boolean | null
  is_locked?: boolean | null
  join_link?: string | null
  provider?: string | null
  hms_room_id?: string | null
  blocked_chat?: boolean | null
}

export interface StudentLessonItem {
  id: string
  title?: string | null
  content_id?: string | null
  content_type?: string | null
  access_level?: string | null
  start_time?: string | null
  end_time?: string | null
  subject_id?: string | null
  subject_name?: string | null
  subject_code?: string | null
  chapter_id?: string | null
  chapter_name?: string | null
  batch_id?: string | null
  program_id?: string | null
  color_code?: string | null
  icon?: string | null
  user_activity_state?: string | null
  class_type?: string | null
  type?: string | null
  tag?: string | null
  live_class?: LiveClassDetails | null
  model_test?: {
    result_publish_time?: string | null
    type?: string | null
    exam_category?: string | null
  } | null
  slide_url?: string | null
  attachments?: LessonAttachmentItem[] | null
  video_url?: string | null
  stream_url?: string | null
  recording_url?: string | null
  session_id?: string | null
  hw_type?: string | null
  phase_id?: string | null
  topics?: TopicItem[] | null
  is_free?: boolean | null
  is_locked?: boolean | null
}

export interface AcademicProgramLiveClassItem {
  id?: string | null
  title?: string | null
  class_type?: string | null
  playback_url?: string | null
  recording_url?: string | null
  stream_url?: string | null
  video_url?: string | null
  url?: string | null
  hls_url?: string | null
  start_time?: string | null
  end_time?: string | null
  on_going?: boolean | null
  chapter?: { id?: string | null; name?: string | null; no?: number | null } | null
  subject?: {
    code?: string | null
    color_code?: string | null
    display?: string | null
    display_bn?: string | null
    icon?: string | null
  } | null
  study_materials?: Array<{
    id?: string | null
    name?: string | null
    file_url?: string | null
  }> | null
  teacher?: TeacherItem | null
  instructor?: TeacherItem | null
  topics?: TopicItem[] | null
  create_practice_mcq?: boolean | null
  batch_ids?: string[] | null
}

export interface TopicFullItem {
  id?: string | null
  no?: string | null
  name?: string | null
  description?: string | null
  subscription_type?: string | null
  session?: { progress?: number | null } | null
  videos?: {
    data?: Array<{
      id?: string | null
      playback_url?: string | null
      video_thumbnail_url?: string[] | null
      category?: string | null
    }> | null
  } | null
  header?: {
    chapter_id?: string | null
    chapter_name?: string | null
  } | null
}

export interface MasterChapterItem {
  id: string
  name?: string | null
  chapter_name?: string | null
  no?: string | number | null
  chapter_no?: string | number | null
  all_topics_free?: boolean | null
  topics?: { meta?: { count?: number | null } | null } | null
}

const RICH_FRAGMENT = `
access_level
hw_type
start_time
subject_id
subject_name
title
end_time
icon
id
content_id
content_type
user_activity_state
batch_id
chapter_id
live_class {
  chapter_id
  chapter_name
  end_time
  is_on_going
  start_time
  subject_name
  subject_id
  id
  type
  is_free
  is_locked
}
model_test {
  result_publish_time
  type
  exam_category
}
topics {
  id
  name
  title
  description
}
color_code
phase_id
subject_code
chapter_name
program_id
class_type
type
tag
slide_url
session_id
is_free
is_locked
video_url
stream_url
recording_url
attachments {
  id
  title
  name
  url
  link
  file_url
  path
  file_type
  is_solution_sheet
}`

const MINIMAL_FRAGMENT = `
id
title
content_id
content_type
access_level
hw_type
start_time
end_time
subject_id
subject_name
batch_id
chapter_id
icon
color_code
user_activity_state`

function validUrl(value?: string | null): string | null {
  const clean = value?.trim()
  return clean && clean !== 'null' ? clean : null
}

// ApiModels.StudentLessonItem.isFree / isLocked, exact direction.
// Locked stays locked: no enrolment/lock field is ever rewritten here.
export function isLessonFree(lesson: StudentLessonItem): boolean {
  return (
    lesson.is_free === true ||
    lesson.access_level?.toLowerCase() === 'free' ||
    lesson.live_class?.is_free === true
  )
}

export function isLessonLocked(lesson: StudentLessonItem): boolean {
  return (
    lesson.is_locked === true ||
    lesson.access_level?.toLowerCase() === 'locked'
  )
}

export const lessonIsFree = isLessonFree
export const lessonIsLocked = isLessonLocked

// ApiModels.LiveClassDetails.candidateStreamUrls exact: the FIRST valid
// URL only, in playback -> recording -> stream -> video -> hls -> url
// order (note hls before url here, unlike StudentLessonItem below).
// Android validity is isNotBlank && != "null" on the untrimmed value;
// the returned URL is trimmed for browser playback.
export function academicLiveClassCandidateUrls(
  item: AcademicProgramLiveClassItem | null | undefined,
): string[] {
  if (!item) return []
  const first = [
    item.playback_url,
    item.recording_url,
    item.stream_url,
    item.video_url,
    item.hls_url,
    item.url,
  ].find((url) => url?.trim() && url !== 'null')
  return first ? [first.trim()] : []
}

// LessonAttachmentItem.downloadUrl: url ?: link ?: file_url ?: path
// (null-only Elvis; empty string stops the chain, no trimming).
export function attachmentUrl(attachment: LessonAttachmentItem): string | null {
  return attachment.url ?? attachment.link ?? attachment.file_url ?? attachment.path ?? null
}

// LessonAttachmentItem.displayTitle
export function attachmentDisplayTitle(
  attachment: LessonAttachmentItem,
  language: 'bn' | 'en' = 'bn',
): string {
  return (
    attachment.title ??
    attachment.name ??
    (attachment.is_solution_sheet === true
      ? language === 'bn'
        ? 'সমাধান শিট'
        : 'Solution Sheet'
      : language === 'bn'
        ? 'লেকচার স্লাইড'
        : 'Lecture Slide')
  )
}

// TeacherItem.displayName / displayAvatar
export function teacherDisplayName(
  teacher: TeacherItem | null | undefined,
  language: 'bn' | 'en' = 'bn',
): string {
  if (!teacher) return language === 'bn' ? 'শিক্ষক' : 'Teacher'
  return (
    teacher.name ??
    ([teacher.first_name, teacher.last_name]
      .filter((part): part is string => part != null)
      .join(' ')
      .trim()
      ? [teacher.first_name, teacher.last_name]
          .filter((part): part is string => part != null)
          .join(' ')
      : language === 'bn'
        ? 'শিক্ষক'
        : 'Teacher')
  )
}

export function teacherDisplayAvatar(
  teacher: TeacherItem | null | undefined,
): string | null {
  return teacher?.marketing_avatar ?? teacher?.avatar ?? teacher?.image ?? null
}

// LiveClassDetails.lectureSlideUrl
export function liveClassLectureSlideUrl(
  liveClass: LiveClassDetails | null | undefined,
): string | null {
  if (!liveClass) return null
  const pdfLike = (attachment: LessonAttachmentItem) =>
    attachment.file_type?.toLowerCase() === 'pdf' ||
    attachmentUrl(attachment)?.toLowerCase().includes('.pdf') === true
  if (liveClass.slide_url != null) return liveClass.slide_url
  const pdfAttachment = liveClass.attachments?.find(pdfLike)
  if (pdfAttachment) return attachmentUrl(pdfAttachment)
  const pdfListed = liveClass.attachment_list?.find(pdfLike)
  if (pdfListed) return attachmentUrl(pdfListed)
  if (liveClass.attachments?.[0]) return attachmentUrl(liveClass.attachments[0])
  if (liveClass.attachment_list?.[0]) {
    return attachmentUrl(liveClass.attachment_list[0])
  }
  return null
}

// StudentLessonItem.resolvedSlideUrl
export function lessonResolvedSlideUrl(lesson: StudentLessonItem): string | null {
  const fromLive = liveClassLectureSlideUrl(lesson.live_class)
  if (fromLive != null) return fromLive
  if (lesson.slide_url != null) return lesson.slide_url
  const pdfLike = (attachment: LessonAttachmentItem) =>
    attachment.file_type?.toLowerCase() === 'pdf' ||
    attachmentUrl(attachment)?.toLowerCase().includes('.pdf') === true
  const pdfAttachment = lesson.attachments?.find(pdfLike)
  if (pdfAttachment) return attachmentUrl(pdfAttachment)
  if (lesson.attachments?.[0]) return attachmentUrl(lesson.attachments[0])
  return null
}

// StudentLessonItem.allAttachments
export function lessonAllAttachments(
  lesson: StudentLessonItem,
  language: 'bn' | 'en' = 'bn',
): LessonAttachmentItem[] {
  const list: LessonAttachmentItem[] = [
    ...(lesson.live_class?.attachments ?? []),
    ...(lesson.live_class?.attachment_list ?? []),
    ...(lesson.attachments ?? []),
  ]
  const directSlide = lesson.live_class?.slide_url ?? lesson.slide_url
  if (
    directSlide?.trim() &&
    !list.some((item) => attachmentUrl(item) === directSlide)
  ) {
    list.unshift({
      title: language === 'bn' ? 'লেকচার স্লাইড (PDF)' : 'Lecture Slide (PDF)',
      url: directSlide,
      file_type: 'pdf',
    })
  }
  const seen = new Set<string | null>()
  return list.filter((item) => {
    const key = attachmentUrl(item)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function lessonCandidateStreamUrls(lesson: StudentLessonItem): string[] {
  // ApiModels.candidateStreamUrls exact order.
  const direct = [
    lesson.live_class?.playback_url,
    lesson.live_class?.recording_url,
    lesson.live_class?.stream_url,
    lesson.live_class?.video_url,
    lesson.live_class?.url,
    lesson.live_class?.hls_url,
    lesson.recording_url,
    lesson.stream_url,
    lesson.video_url,
  ]
    .map((url) => validUrl(url))
    .filter((url): url is string => Boolean(url))
  return [...new Set(direct)]
}

export function isLessonExam(lesson: StudentLessonItem): boolean {
  const contentType = lesson.content_type ?? ''
  if (contentType.toLowerCase() === 'modeltest' || lesson.model_test) return true
  if (contentType.toLowerCase() === 'liveexam') return true
  if (contentType.toLowerCase() === 'liveclass') {
    return (
      lesson.live_class?.type?.toUpperCase().includes('EXAM') === true ||
      lesson.live_class?.type?.toUpperCase().includes('QUIZ') === true
    )
  }
  const title = lesson.title ?? ''
  return (
    contentType.toLowerCase() === 'quiz' ||
    contentType.toLowerCase().includes('exam') ||
    contentType.toLowerCase().includes('quiz') ||
    lesson.class_type?.toLowerCase().includes('exam') === true ||
    lesson.class_type?.toLowerCase().includes('quiz') === true ||
    lesson.type?.toLowerCase().includes('exam') === true ||
    lesson.live_class?.class_type?.toLowerCase().includes('exam') === true ||
    lesson.live_class?.type?.toUpperCase().includes('EXAM') === true ||
    lesson.live_class?.type?.toUpperCase().includes('QUIZ') === true ||
    title.toLowerCase().includes('exam') ||
    title.includes('পরীক্ষা') ||
    title.toLowerCase().includes('model test') ||
    title.toLowerCase().includes('quiz') ||
    title.includes('কুইজ')
  )
}

/**
 * Exam session id chain used everywhere an exam is opened:
 * session_id || live_class.session_id || content_id || id.
 */
export function examSessionId(lesson: StudentLessonItem): string {
  return (
    lesson.session_id?.trim() ||
    lesson.live_class?.session_id?.trim() ||
    lesson.content_id?.trim() ||
    lesson.id ||
    ''
  )
}

export function isLessonLiveClass(lesson: StudentLessonItem): boolean {
  return (
    lesson.content_type?.toLowerCase() === 'liveclass' ||
    lesson.class_type?.toLowerCase().includes('live') === true ||
    lesson.type?.toLowerCase().includes('live') === true ||
    Boolean(lesson.live_class)
  )
}

export function normalizeBengaliText(text?: string | null): string {
  if (!text?.trim()) return ''
  return text
    .replaceAll('\u09af\u09bc', '\u09df')
    .replaceAll('\u09a1\u09bc', '\u09dc')
    .replaceAll('\u09a2\u09bc', '\u09dd')
    .replace(/\s+/g, ' ')
    .trim()
}

export function cleanChapterTitle(title?: string | null): string {
  if (!title?.trim()) return ''
  const normalized = normalizeBengaliText(title)
  const withoutPrefixes = normalized
    .replace(
      /^(?:অধ্যায়|অধ্যায়|চ্যাপ্টার|Chapter|Ch|পর্ব|পার্ট|[০-৯0-9]+(?:ম|য়|র্থ|ষ্ঠ|তম)?)\s*([০-৯0-9]+)?[:.\-\s]*/i,
      '',
    )
    .trim()
  const withoutSuffixes = withoutPrefixes
    .replace(/\s*\((?:Quiz|Animated)\s*HW\)\s*$/i, '')
    .trim()
  return withoutSuffixes.length >= 2 ? withoutSuffixes : normalized
}

function extractLessonTitleChapterPrefix(title?: string | null): string {
  if (!title?.trim()) return ''
  const normalized = normalizeBengaliText(title)
  const withoutHw = normalized.replace(/\s*\((?:Quiz|Animated)\s*HW\)\s*$/i, '').trim()
  let beforeColon = withoutHw
  if (withoutHw.includes(':')) {
    const parts = withoutHw.split(':')
    const first = parts[0]?.trim() ?? ''
    beforeColon =
      first.toLowerCase().includes('class') ||
      first.toLowerCase().includes('lecture') ||
      first.includes('ক্লাস') ||
      first.includes('লেকচার')
        ? parts.slice(1).join(':').trim()
        : first
  }
  return cleanChapterTitle(beforeColon)
}

function sameId(first: string, second: string): boolean {
  if (first.toLowerCase() === second.toLowerCase()) return true
  const firstDigits = first.replace(/[^0-9]/g, '')
  const secondDigits = second.replace(/[^0-9]/g, '')
  return Boolean(firstDigits && secondDigits && firstDigits === secondDigits)
}

function includesIgnoreCase(value: string, search: string): boolean {
  return value.toLowerCase().includes(search.toLowerCase())
}

export function filterLessonsForChapter(
  lessons: StudentLessonItem[],
  candidateChapterIds: string[],
  chapterName?: string | null,
  subjectTitle?: string | null,
  otherChapterIds: string[] = [],
  otherChapterNames: string[] = [],
  programId?: string | null,
): StudentLessonItem[] {
  const cleanCandidateIds = candidateChapterIds.map((id) => id.trim()).filter(Boolean)
  const cleanOtherIds = otherChapterIds
    .map((id) => id.trim())
    .filter((id) => id && !cleanCandidateIds.includes(id))
  const rawName = normalizeBengaliText(chapterName)
  const cleanName = cleanChapterTitle(rawName)
  const cleanOtherNames = otherChapterNames
    .map((name) => cleanChapterTitle(name))
    .filter((name) => name && name.toLowerCase() !== cleanName.toLowerCase())
  const cleanSubject = normalizeBengaliText(subjectTitle)
    .replaceAll('পত্র', '')
    .replaceAll('১ম', '')
    .replaceAll('২য়', '')
    .replace(/1st/gi, '')
    .replace(/2nd/gi, '')
    .replace(/Paper/gi, '')
    .trim()
  const cleanProgramId = programId?.trim() || null

  const matched = lessons.filter((item) => {
    const itemProgramId = item.program_id?.trim() || null
    if (cleanProgramId && itemProgramId && !sameId(itemProgramId, cleanProgramId)) {
      return false
    }

    const lessonTitle = normalizeBengaliText(item.title)
    const lessonChapterName = normalizeBengaliText(item.live_class?.chapter_name)
    const lessonCleanChapterName = cleanChapterTitle(lessonChapterName)
    const lessonSubject = normalizeBengaliText(item.subject_name ?? item.live_class?.subject_name)
    const lessonChapterIds = [item.chapter_id, item.live_class?.chapter_id]
      .map((id) => id?.trim())
      .filter((id): id is string => Boolean(id))

    const directIdMatch = lessonChapterIds.some((id) =>
      cleanCandidateIds.some((candidateId) => sameId(id, candidateId)),
    )
    if (directIdMatch) return true

    const belongsToOtherChapter = lessonChapterIds.some((id) =>
      cleanOtherIds.some((otherId) => sameId(id, otherId)),
    )
    if (belongsToOtherChapter) return false

    if (
      cleanCandidateIds.length > 0 &&
      lessonChapterIds.length > 0 &&
      !isLessonExam(item)
    ) {
      return false
    }

    const subjectMatch =
      !cleanSubject ||
      !lessonSubject ||
      includesIgnoreCase(lessonSubject, cleanSubject) ||
      includesIgnoreCase(cleanSubject, lessonSubject)
    if (!subjectMatch) return false

    let matchesThisChapterName = false
    if (lessonCleanChapterName && cleanName) {
      matchesThisChapterName =
        lessonCleanChapterName.toLowerCase() === cleanName.toLowerCase() ||
        (cleanName.length >= 4 && includesIgnoreCase(lessonCleanChapterName, cleanName)) ||
        (lessonCleanChapterName.length >= 4 &&
          includesIgnoreCase(cleanName, lessonCleanChapterName))
    } else if (lessonChapterName && rawName) {
      matchesThisChapterName =
        lessonChapterName.toLowerCase() === rawName.toLowerCase() ||
        (rawName.length >= 4 && includesIgnoreCase(lessonChapterName, rawName)) ||
        (lessonChapterName.length >= 4 && includesIgnoreCase(rawName, lessonChapterName))
    }

    const matchesOtherChapterName = cleanOtherNames.some(
      (otherName) =>
        otherName.length >= 4 &&
        (includesIgnoreCase(lessonCleanChapterName, otherName) ||
          includesIgnoreCase(otherName, lessonCleanChapterName)),
    )
    if (matchesOtherChapterName && !matchesThisChapterName) return false
    if (matchesThisChapterName) return true

    if (cleanName && !lessonCleanChapterName && !lessonChapterName) {
      const titlePrefix = extractLessonTitleChapterPrefix(lessonTitle)
      if (titlePrefix && titlePrefix.toLowerCase() === cleanName.toLowerCase()) return true
      if (
        cleanName.length >= 4 &&
        (includesIgnoreCase(titlePrefix, cleanName) ||
          includesIgnoreCase(lessonTitle, cleanName))
      ) {
        const matchesOtherTitle = cleanOtherNames.some(
          (otherName) => otherName.length >= 4 && includesIgnoreCase(lessonTitle, otherName),
        )
        if (!matchesOtherTitle) return true
      }
    }
    return false
  })

  const seen = new Set<string>()
  return matched
    .filter((item) => {
      const key = item.id?.trim()
        ? item.id
        : `${item.content_id}_${item.start_time}_${item.title}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((first, second) => {
      const a = first.start_time ?? ''
      const b = second.start_time ?? ''
      return a < b ? -1 : a > b ? 1 : 0
    })
}

async function runStudentLessonsQuery(
  operationName: string,
  queryForFragment: (fragment: string) => string,
  variables: Record<string, unknown>,
): Promise<StudentLessonItem[]> {
  try {
    const response = await shikhoApi.graphql<{
      studentSpecificLessons?: { data?: StudentLessonItem[] }
    }>(operationName, queryForFragment(RICH_FRAGMENT), variables)
    const data = response.data?.studentSpecificLessons?.data
    if (data?.length) return data
  } catch {
    // Android then retries the same operation with the minimal fragment.
  }

  try {
    const response = await shikhoApi.graphql<{
      studentSpecificLessons?: { data?: StudentLessonItem[] }
    }>(operationName, queryForFragment(MINIMAL_FRAGMENT), variables)
    return response.data?.studentSpecificLessons?.data ?? []
  } catch {
    return []
  }
}

function lessonDistinctKey(item: StudentLessonItem): string {
  return item.id?.trim()
    ? item.id
    : `${item.content_id}_${item.start_time}_${item.title}`
}

function distinctLessons(lessons: StudentLessonItem[]): StudentLessonItem[] {
  const seen = new Set<string>()
  return lessons.filter((item) => {
    const key = lessonDistinctKey(item)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}


// ---------------------------------------------------------------------------
// LessonCacheManager (in-memory) + CourseRepository companion caches.
// ---------------------------------------------------------------------------
const allLessonsCache = new Map<string, StudentLessonItem>()
const lessonsCache = new Map<string, StudentLessonItem[]>()
const chaptersBySubjectCache = new Map<string, MasterChapterItem[]>()
const liveClassDetailsCache = new Map<string, AcademicProgramLiveClassItem>()
const teacherCache = new Map<string, TeacherItem>()

export function clearLessonCaches() {
  allLessonsCache.clear()
  lessonsCache.clear()
  chaptersBySubjectCache.clear()
  liveClassDetailsCache.clear()
  teacherCache.clear()
}

export function markLessonCompletedInCache(lessonId: string) {
  if (!lessonId.trim()) return
  for (const [key, item] of allLessonsCache) {
    if (
      item.id === lessonId ||
      item.content_id === lessonId ||
      item.live_class?.id === lessonId
    ) {
      allLessonsCache.set(key, { ...item, user_activity_state: 'COMPLETED' })
    }
  }
}

export function enrichLessonsWithCompletedState(
  lessons: StudentLessonItem[],
  completedIds: Set<string>,
): StudentLessonItem[] {
  if (completedIds.size === 0) return lessons
  return lessons.map((item) => {
    const isComp =
      completedIds.has(item.id) ||
      (item.content_id != null && completedIds.has(item.content_id)) ||
      (item.live_class?.id != null && completedIds.has(item.live_class.id)) ||
      item.user_activity_state?.toLowerCase() === 'completed' ||
      item.user_activity_state?.toLowerCase() === 'attended'
    return isComp && item.user_activity_state !== 'COMPLETED'
      ? { ...item, user_activity_state: 'COMPLETED' }
      : item
  })
}

function nonBlank<T extends string | null | undefined>(value: T): T | undefined {
  return value?.trim() ? value : undefined
}

export function saveLessonsToCache(
  lessons: StudentLessonItem[],
  programId?: string | null,
) {
  if (!lessons.length) return
  const cleanProg = programId?.trim() ? programId.trim() : null
  for (const item of lessons) {
    const updatedItem =
      cleanProg && !item.program_id?.trim()
        ? { ...item, program_id: cleanProg }
        : item
    const key = lessonDistinctKey(updatedItem)
    if (!key.trim()) continue
    const existing = allLessonsCache.get(key)
    allLessonsCache.set(
      key,
      existing
        ? {
            ...updatedItem,
            title: nonBlank(updatedItem.title) ?? existing.title,
            content_id: nonBlank(updatedItem.content_id) ?? existing.content_id,
            content_type:
              nonBlank(updatedItem.content_type) ?? existing.content_type,
            hw_type: nonBlank(updatedItem.hw_type) ?? existing.hw_type,
            chapter_id: nonBlank(updatedItem.chapter_id) ?? existing.chapter_id,
            subject_id: nonBlank(updatedItem.subject_id) ?? existing.subject_id,
            subject_name:
              nonBlank(updatedItem.subject_name) ?? existing.subject_name,
            start_time: nonBlank(updatedItem.start_time) ?? existing.start_time,
            end_time: nonBlank(updatedItem.end_time) ?? existing.end_time,
            live_class: updatedItem.live_class ?? existing.live_class,
            model_test: updatedItem.model_test ?? existing.model_test,
            topics: updatedItem.topics?.length
              ? updatedItem.topics
              : existing.topics,
            phase_id: nonBlank(updatedItem.phase_id) ?? existing.phase_id,
            program_id: nonBlank(updatedItem.program_id) ?? existing.program_id,
            user_activity_state:
              existing.user_activity_state?.toLowerCase() === 'completed'
                ? existing.user_activity_state
                : (nonBlank(updatedItem.user_activity_state) ??
                  existing.user_activity_state),
          }
        : updatedItem,
    )
  }
}

export function getCachedLessonById(id: string): StudentLessonItem | null {
  const clean = id.trim()
  if (!clean) return null
  const direct = allLessonsCache.get(clean)
  if (direct) return direct
  for (const item of allLessonsCache.values()) {
    if (
      item.id === clean ||
      item.content_id === clean ||
      item.session_id === clean ||
      item.live_class?.id === clean
    ) {
      return item
    }
  }
  return null
}

export function getAllCachedLessons(): StudentLessonItem[] {
  return [...allLessonsCache.values()]
}

export function findCachedLessonsForChapter(
  candidateChapterIds: string[],
  chapterName?: string | null,
  subjectTitle?: string | null,
  otherChapterIds: string[] = [],
  otherChapterNames: string[] = [],
  programId?: string | null,
): StudentLessonItem[] {
  return filterLessonsForChapter(
    getAllCachedLessons(),
    candidateChapterIds,
    chapterName,
    subjectTitle,
    otherChapterIds,
    otherChapterNames,
    programId,
  )
}

// Calendar.getInstance(Asia/Dhaka) +/- 1 year, formatted in UTC.
function lessonDateRange(): { startDate: string; endDate: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date())
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0)
  const wall = {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  }
  const toUtcIso = (year: number) => {
    // Calendar.add(YEAR): Feb 29 clamps to Feb 28 in non-leap years.
    const day = Math.min(
      wall.day,
      new Date(Date.UTC(year, wall.month, 0)).getUTCDate(),
    )
    const asUtc = Date.UTC(
      year,
      wall.month - 1,
      day,
      wall.hour,
      wall.minute,
      wall.second,
    )
    // Offset of Asia/Dhaka at that wall time (via Intl round-trip).
    const probe = new Date(asUtc)
    const probeParts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(probe)
    const pget = (type: string) =>
      Number(probeParts.find((part) => part.type === type)?.value ?? 0)
    const probeWallAsUtc = Date.UTC(
      pget('year'),
      pget('month') - 1,
      pget('day'),
      pget('hour'),
      pget('minute'),
      pget('second'),
    )
    const offsetMs = probeWallAsUtc - asUtc
    return new Date(asUtc - offsetMs)
      .toISOString()
      .replace(/\.\d{3}Z$/, 'Z')
  }
  return {
    startDate: toUtcIso(wall.year - 1),
    endDate: toUtcIso(wall.year + 1),
  }
}

export async function fetchAllLessonsForProgram(
  programId: string,
  phaseId?: string | null,
  batchId?: string | null,
): Promise<StudentLessonItem[]> {
  const cacheKey = `${programId}_${phaseId ?? ''}_${batchId ?? ''}`
  const cached = lessonsCache.get(cacheKey)
  if (cached?.length) return cached
  const { startDate, endDate } = lessonDateRange()
  const remember = (lessons: StudentLessonItem[]) => {
    lessonsCache.set(cacheKey, lessons)
    lessonsCache.set(programId, lessons)
    saveLessonsToCache(lessons, programId)
    return lessons
  }

  if (phaseId?.trim()) {
    const listPhase = await runStudentLessonsQuery(
      'GetUpcomingLessonsPhaseWise',
      (fragment) => `query GetUpcomingLessonsPhaseWise($program_id: String!, $phase_id: String!) {
        studentSpecificLessons(program_id: $program_id, phase_id: $phase_id) {
          data { ${fragment} }
        }
      }`,
      { program_id: programId, phase_id: phaseId },
    )
    const listPhaseDate = await runStudentLessonsQuery(
      'GetStudentLessonsPhaseDate',
      (fragment) =>
        `query GetStudentLessonsPhaseDate($program_id: String!, $phase_id: String!, $start_date: String!, $end_date: String!) {
          studentSpecificLessons(program_id: $program_id, phase_id: $phase_id, start_date: $start_date, end_date: $end_date) {
            data { ${fragment} }
          }
        }`,
      {
        program_id: programId,
        phase_id: phaseId,
        start_date: startDate,
        end_date: endDate,
      },
    )
    const mergedPhase = distinctLessons([...listPhaseDate, ...listPhase])
    if (mergedPhase.length) return remember(mergedPhase)
  }

  if (batchId?.trim()) {
    const listBatch = await runStudentLessonsQuery(
      'GetStudentSpecificLessonsWithBatch',
      (fragment) =>
        `query GetStudentSpecificLessonsWithBatch($program_id: String!, $batch_id: String!) {
          studentSpecificLessons(program_id: $program_id, batch_id: $batch_id) {
            data { ${fragment} }
          }
        }`,
      { program_id: programId, batch_id: batchId },
    )
    if (listBatch.length) return remember(listBatch)
  }

  const listAll = await runStudentLessonsQuery(
    'GetUpcomingLessons',
    (fragment) => `query GetUpcomingLessons($program_id: String!) {
      studentSpecificLessons(program_id: $program_id) {
        data { ${fragment} }
      }
    }`,
    { program_id: programId },
  )
  if (listAll.length) return remember(listAll)

  if (phaseId?.trim()) {
    const listPhaseDate = await runStudentLessonsQuery(
      'GetStudentLessonsPhaseDate',
      (fragment) =>
        `query GetStudentLessonsPhaseDate($program_id: String!, $phase_id: String!, $start_date: String!, $end_date: String!) {
          studentSpecificLessons(program_id: $program_id, phase_id: $phase_id, start_date: $start_date, end_date: $end_date) {
            data { ${fragment} }
          }
        }`,
      {
        program_id: programId,
        phase_id: phaseId,
        start_date: startDate,
        end_date: endDate,
      },
    )
    if (listPhaseDate.length) return remember(listPhaseDate)
  }

  const listDateOnly = await runStudentLessonsQuery(
    'GetStudentLessonsDateOnly',
    (fragment) =>
      `query GetStudentLessonsDateOnly($program_id: String!, $start_date: String!, $end_date: String!) {
        studentSpecificLessons(program_id: $program_id, start_date: $start_date, end_date: $end_date) {
          data { ${fragment} }
        }
      }`,
    { program_id: programId, start_date: startDate, end_date: endDate },
  )
  if (listDateOnly.length) return remember(listDateOnly)
  return []
}

export async function fetchLessonsWithPhase(input: {
  chapterId: string
  programId: string
  phaseId: string
  chapterName?: string | null
  batchId?: string | null
  subjectTitle?: string | null
  otherChapterIds?: string[]
  otherChapterNames?: string[]
}): Promise<StudentLessonItem[]> {
  const allLessons = await fetchAllLessonsForProgram(
    input.programId,
    input.phaseId,
    input.batchId,
  )
  if (!input.chapterId.trim() && !input.chapterName?.trim()) return allLessons
  return filterLessonsForChapter(
    allLessons,
    [input.chapterId],
    input.chapterName,
    input.subjectTitle,
    input.otherChapterIds ?? [],
    input.otherChapterNames ?? [],
    input.programId,
  )
}

export async function fetchLessonsStandard(input: {
  chapterId: string
  programId: string
  chapterName?: string | null
  batchId?: string | null
  subjectTitle?: string | null
  otherChapterIds?: string[]
  otherChapterNames?: string[]
}): Promise<StudentLessonItem[]> {
  const allLessons = await fetchAllLessonsForProgram(
    input.programId,
    null,
    input.batchId,
  )
  if (!input.chapterId.trim() && !input.chapterName?.trim()) return allLessons
  return filterLessonsForChapter(
    allLessons,
    [input.chapterId],
    input.chapterName,
    input.subjectTitle,
    input.otherChapterIds ?? [],
    input.otherChapterNames ?? [],
    input.programId,
  )
}

export async function fetchChapterLessons(input: {
  chapterId: string
  altChapterId?: string | null
  chapterName?: string | null
  subjectTitle?: string | null
  programId: string
  phaseId?: string | null
  batchId?: string | null
  // Sibling chapters of the same subject: lessons belonging to them are
  // excluded by filterLessonsForChapter (id match first, then name match).
  otherChapterIds?: string[]
  otherChapterNames?: string[]
}): Promise<StudentLessonItem[]> {
  // Android: listOfNotNull(chapterId.ifBlank { null },
  // altChapterId?.ifBlank { null }).distinct() — no trimming.
  const chapterIdsToTry = [
    input.chapterId.trim() ? input.chapterId : null,
    input.altChapterId?.trim() ? input.altChapterId : null,
  ]
    .filter((id): id is string => id != null)
    .filter((id, index, values) => values.indexOf(id) === index)

  const collected: StudentLessonItem[] = []
  if (input.programId.trim()) {
    for (const chapterId of chapterIdsToTry) {
      try {
        const programLessons = input.phaseId?.trim()
          ? await fetchLessonsWithPhase({
              chapterId,
              programId: input.programId,
              phaseId: input.phaseId,
              chapterName: input.chapterName,
              batchId: input.batchId,
              subjectTitle: input.subjectTitle,
              otherChapterIds: input.otherChapterIds,
              otherChapterNames: input.otherChapterNames,
            })
          : await fetchLessonsStandard({
              chapterId,
              programId: input.programId,
              chapterName: input.chapterName,
              batchId: input.batchId,
              subjectTitle: input.subjectTitle,
              otherChapterIds: input.otherChapterIds,
              otherChapterNames: input.otherChapterNames,
            })
        // Android unions lessons across all candidate chapter ids.
        collected.push(...programLessons)
      } catch {
        /* Android logs and tries the next candidate id */
      }
    }
  }

  const seen = new Set<string>()
  const distinct = collected.filter((item) => {
    const key = item.id?.trim() ? item.id : `${item.content_id}_${item.title}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  if (distinct.length) {
    saveLessonsToCache(distinct, input.programId)
    return distinct
  }

  const cached = findCachedLessonsForChapter(
    [input.chapterId, input.altChapterId].filter(
      (id): id is string => id != null,
    ),
    input.chapterName,
    input.subjectTitle,
    input.otherChapterIds ?? [],
    input.otherChapterNames ?? [],
    input.programId,
  )
  if (cached.length) return cached
  return []
}

async function fetchLiveClassDetailsOnce(
  liveClassId: string,
  query: string,
): Promise<AcademicProgramLiveClassItem | null> {
  try {
    const response = await shikhoApi.graphql<{
      academicProgramLiveClass?: AcademicProgramLiveClassItem
    }>('GetAcademicLiveClassDetails', query, { id: liveClassId })
    return response.data?.academicProgramLiveClass ?? null
  } catch {
    return null
  }
}

export async function fetchLiveClassDetails(
  liveClassId: string,
  forceRefresh = false,
): Promise<AcademicProgramLiveClassItem | null> {
  if (!liveClassId.trim()) return null
  if (!forceRefresh) {
    const cached = liveClassDetailsCache.get(liveClassId)
    if (cached && academicLiveClassCandidateUrls(cached).length) {
      return cached
    }
  }
  const remember = (item: AcademicProgramLiveClassItem | null) => {
    if (item && academicLiveClassCandidateUrls(item).length) {
      liveClassDetailsCache.set(liveClassId, item)
    }
    return item
  }

  const standard = await fetchLiveClassDetailsOnce(
    liveClassId,
    `query GetAcademicLiveClassDetails($id: String!) {
      academicProgramLiveClass(id: $id) {
        batch_ids
        create_practice_mcq
        chapter { id name no }
        class_type
        end_time
        id
        on_going
        playback_url
        recording_url
        stream_url
        video_url
        url
        hls_url
        start_time
        study_materials { file_url id name }
        subject { code color_code display display_bn icon }
        teacher { bio id first_name last_name name avatar marketing_avatar image subject designation marketing_points subjects university_degree }
        instructor { bio id first_name last_name name avatar marketing_avatar image subject designation marketing_points subjects university_degree }
        title
        topics { id name title description }
      }
    }`,
  )
  if (standard) return remember(standard)

  const minimal = await fetchLiveClassDetailsOnce(
    liveClassId,
    `query GetAcademicLiveClassDetails($id: String!) {
      academicProgramLiveClass(id: $id) {
        id
        title
        playback_url
        study_materials { file_url id name }
        topics { id name }
      }
    }`,
  )
  if (minimal) return remember(minimal)

  const ultraMinimal = await fetchLiveClassDetailsOnce(
    liveClassId,
    `query GetAcademicLiveClassDetails($id: String!) {
      academicProgramLiveClass(id: $id) {
        id
        playback_url
      }
    }`,
  )
  if (ultraMinimal) return remember(ultraMinimal)

  return fetchLiveClassDetailsOnce(
    liveClassId,
    `query GetAcademicLiveClassDetails($id: ID!) {
      academicProgramLiveClass(id: $id) {
        id
        playback_url
        study_materials { id name file_url }
      }
    }`,
  )
}

export async function fetchTeacherDetails(teacherId: string): Promise<TeacherItem | null> {
  if (!teacherId.trim()) return null
  const cachedTeacher = teacherCache.get(teacherId)
  if (cachedTeacher) return cachedTeacher
  const response = await shikhoApi.graphql<{ teacher?: TeacherItem }>(
    'GetTeacherDetails',
    `query GetTeacherDetails($teacher_id: String!) {
      teacher(teacher_id: $teacher_id) {
        id
        first_name
        last_name
        avatar
        marketing_avatar
        university_degree
        marketing_points
        bio
        cover_photo
        subjects_taken { code icon display_bn }
        color_code
        teacher_experience
        total_students_taught
        consumed_video_hours
      }
    }`,
    { teacher_id: teacherId },
  )
  const teacher = response.data?.teacher ?? null
  if (teacher) teacherCache.set(teacherId, teacher)
  return teacher
}

export async function fetchTopics(
  chapterId: string,
  topicIds?: string[] | null,
): Promise<TopicFullItem[]> {
  const hasTopicIds = Boolean(topicIds?.length)
  const variables: Record<string, unknown> = {}
  if (chapterId.trim()) variables.chapter_id = chapterId
  if (hasTopicIds) variables.topic_ids = topicIds

  const response = await shikhoApi.graphql<{
    topics?: { data?: TopicFullItem[] }
  }>(
    'GetTopics',
    hasTopicIds
      ? `query GetTopics($chapter_id: String, $topic_ids: [String]) {
          topics(chapter_id: $chapter_id, topic_ids: $topic_ids, filter: { limit: 150 }) {
            data {
              id
              no
              name
              description
              subscription_type
              session { progress }
              videos { data { id playback_url video_thumbnail_url category } }
              header { chapter_id chapter_name }
            }
          }
        }`
      : `query GetTopics($chapter_id: String) {
          topics(chapter_id: $chapter_id, filter: { limit: 150 }) {
            data {
              id
              no
              name
              description
              subscription_type
              session { progress }
              videos { data { id playback_url video_thumbnail_url category } }
              header { chapter_id chapter_name }
            }
          }
        }`,
    variables,
  )
  return response.data?.topics?.data ?? []
}

// CourseRepository.getChaptersBySubjectCode (GetChapters, limit 100)
export async function fetchChaptersBySubjectCode(
  subjectCode: string,
): Promise<MasterChapterItem[]> {
  const cached = chaptersBySubjectCache.get(subjectCode)
  if (cached?.length) return cached
  const response = await shikhoApi.graphql<{
    chapters?: { data?: MasterChapterItem[] }
  }>(
    'GetChapters',
    `query GetChapters($subject_code: String!) {
      chapters(subject_code: $subject_code, filter: { limit: 100 }) {
        data {
          id
          name
          no
          all_topics_free
          topics { meta { count } }
        }
      }
    }`,
    { subject_code: subjectCode },
  )
  const list = response.data?.chapters?.data ?? []
  if (list.length) chaptersBySubjectCache.set(subjectCode, list)
  return list
}

export function topicHasValidVideo(topic: TopicFullItem): boolean {
  return Boolean(
    topic.videos?.data?.length &&
      topic.videos.data.some((video) => video.playback_url?.trim()),
  )
}

// CourseViewModel.getTopics: when no topic has a valid video and a chapter
// name is known, retry with the master chapter id matched by subject code
// + chapter name (exact or contains, either direction).
export async function fetchTopicsWithMasterRetry(input: {
  chapterId: string
  topicIds?: string[] | null
  chapterName?: string | null
  subjectCode?: string | null
  language?: 'bn' | 'en'
}): Promise<TopicFullItem[]> {
  try {
    let list = await fetchTopics(input.chapterId, input.topicIds)
    const valid = list.filter(topicHasValidVideo)
    if (!valid.length && input.chapterName?.trim() && input.subjectCode?.trim()) {
      const masterChapters = await fetchChaptersBySubjectCode(
        input.subjectCode,
      ).catch(() => [] as MasterChapterItem[])
      const wanted = input.chapterName.trim().toLowerCase()
      const matched = masterChapters.find((chapter) => {
        const effectiveName = (
          chapter.chapter_name ??
          chapter.name ??
          (input.language === 'en' ? 'Chapter' : 'অধ্যায়')
        ).trim()
        const lower = effectiveName.toLowerCase()
        return lower === wanted || lower.includes(wanted) || wanted.includes(lower)
      })
      const masterId =
        matched?.id?.trim() && matched.id !== input.chapterId
          ? matched.id
          : null
      if (masterId) {
        const retryList = await fetchTopics(masterId, input.topicIds)
        if (retryList.some(topicHasValidVideo)) list = retryList
      }
    }
    return list
  } catch {
    return []
  }
}

export interface ResolvedLesson {
  lesson: StudentLessonItem
  videoUrl: string | null
  slideUrl: string | null
  attachments: LessonAttachmentItem[]
  topicVideos: TopicFullItem[]
}

export async function resolveLesson(
  input: StudentLessonItem,
  fallbackChapterId?: string | null,
  language: 'bn' | 'en' = 'bn',
  forceRefresh = false,
): Promise<ResolvedLesson> {
  // CourseViewModel.selectLesson enrichment from LessonCacheManager.
  const cachedMatch =
    getCachedLessonById(input.id) ??
    (input.content_id ? getCachedLessonById(input.content_id) : null)
  const enriched: StudentLessonItem =
    cachedMatch && cachedMatch !== input
      ? {
          ...input,
          content_id:
            input.content_id?.trim() && input.content_id !== input.id
              ? input.content_id
              : (cachedMatch.content_id ?? input.content_id),
          content_type: nonBlank(input.content_type) ?? cachedMatch.content_type,
          chapter_id: nonBlank(input.chapter_id) ?? cachedMatch.chapter_id,
          chapter_name: nonBlank(input.chapter_name) ?? cachedMatch.chapter_name,
          subject_id: nonBlank(input.subject_id) ?? cachedMatch.subject_id,
          subject_name: nonBlank(input.subject_name) ?? cachedMatch.subject_name,
          start_time: nonBlank(input.start_time) ?? cachedMatch.start_time,
          end_time: nonBlank(input.end_time) ?? cachedMatch.end_time,
          live_class: input.live_class ?? cachedMatch.live_class,
          topics: input.topics?.length ? input.topics : cachedMatch.topics,
        }
      : input

  const candidateIds = [
    enriched.content_id,
    enriched.live_class?.id,
    enriched.id,
    enriched.session_id,
  ]
    .filter((id): id is string => Boolean(id?.trim()))
    .filter((id, index, values) => values.indexOf(id) === index)

  let liveClassData: AcademicProgramLiveClassItem | null = null
  let foundWorkingId: string | null = null
  if (candidateIds.length) {
    const results = await Promise.all(
      candidateIds.map(async (candidateId) => ({
        candidateId,
        details: await fetchLiveClassDetails(candidateId, forceRefresh),
      })),
    )
    for (const { candidateId, details } of results) {
      if (!details) continue
      if (!liveClassData) {
        liveClassData = details
        foundWorkingId = candidateId
      }
      // Break on the first candidate with any valid playback URL
      // (playback/recording/stream/video/hls/url), not playback_url alone.
      if (academicLiveClassCandidateUrls(details).length) {
        liveClassData = details
        foundWorkingId = candidateId
        break
      }
    }
  }

  const pbUrl = academicLiveClassCandidateUrls(liveClassData)[0] ?? null

  // Animated topic videos are fetched independently of stream resolution
  // (Android LessonDetailPlayerScreen), with lesson.topics falling back to
  // live_class.topics only when empty, and chapter from lesson else live.
  const fetchAnimatedTopics = async (
    source: StudentLessonItem,
  ): Promise<TopicFullItem[]> => {
    const topics = source.topics?.length
      ? source.topics
      : (source.live_class?.topics ?? [])
    const ids = topics
      .map((topic) => topic.id)
      .filter((id): id is string => Boolean(id?.trim()))
    const chapter =
      nonBlank(source.chapter_id) ??
      nonBlank(source.live_class?.chapter_id) ??
      nonBlank(fallbackChapterId) ??
      ''
    if (!ids.length || !chapter.trim()) return []
    try {
      return await fetchTopics(chapter, ids)
    } catch {
      return []
    }
  }

  // Android only synthesizes an updated lesson when liveClassData exists;
  // otherwise the enriched input stands (player uses its candidate URLs).
  if (!liveClassData) {
    return {
      lesson: enriched,
      videoUrl: lessonCandidateStreamUrls(enriched)[0] ?? null,
      slideUrl: lessonResolvedSlideUrl(enriched),
      attachments: lessonAllAttachments(enriched, language),
      topicVideos: await fetchAnimatedTopics(enriched),
    }
  }

  const newAttachments: LessonAttachmentItem[] = []
  for (const material of liveClassData.study_materials ?? []) {
    if (material.file_url?.trim()) {
      newAttachments.push({
        id: material.id,
        title:
          material.name ??
          (language === 'bn' ? 'লেকচার স্লাইড (PDF)' : 'Lecture Slide (PDF)'),
        url: material.file_url,
        file_type: 'pdf',
      })
    }
  }
  newAttachments.push(
    ...(enriched.live_class?.attachments ?? []),
    ...(enriched.live_class?.attachment_list ?? []),
    ...(enriched.attachments ?? []),
  )
  const seenUrls = new Set<string | null>()
  const distinctAttachments = newAttachments.filter((attachment) => {
    const key = attachmentUrl(attachment)
    if (seenUrls.has(key)) return false
    seenUrls.add(key)
    return true
  })

  const primarySlideUrl =
    liveClassData.study_materials?.find((material) =>
      material.file_url?.trim(),
    )?.file_url ??
    enriched.slide_url ??
    enriched.live_class?.slide_url ??
    newAttachments.find((attachment) =>
      attachmentUrl(attachment)?.toLowerCase().includes('.pdf'),
    )?.url ??
    newAttachments
      .map((attachment) => attachmentUrl(attachment))
      .find((url) => url?.toLowerCase().includes('.pdf')) ??
    null

  const subjectName =
    (language === 'bn'
      ? (liveClassData.subject?.display_bn ?? liveClassData.subject?.display)
      : (liveClassData.subject?.display ?? liveClassData.subject?.display_bn)) ??
    enriched.subject_name ??
    enriched.live_class?.subject_name
  const chapterId =
    nonBlank(enriched.chapter_id) ?? nonBlank(liveClassData.chapter?.id) ?? null
  const chapterName =
    liveClassData.chapter?.name ??
    enriched.chapter_name ??
    enriched.live_class?.chapter_name

  let lesson: StudentLessonItem = {
    ...enriched,
    title: liveClassData.title ?? enriched.title,
    slide_url: primarySlideUrl,
    subject_name: subjectName,
    chapter_name: chapterName,
    chapter_id: chapterId,
    attachments: distinctAttachments,
    topics: liveClassData.topics?.length
      ? liveClassData.topics
      : enriched.topics,
    live_class: {
      ...(enriched.live_class ?? {}),
      id: liveClassData.id ?? enriched.live_class?.id ?? foundWorkingId,
      // Keep every distinct candidate in Android order; never collapse
      // alternatives into one URL.
      playback_url:
        liveClassData.playback_url ?? enriched.live_class?.playback_url ?? pbUrl,
      recording_url:
        liveClassData.recording_url ?? enriched.live_class?.recording_url,
      stream_url: liveClassData.stream_url ?? enriched.live_class?.stream_url,
      video_url: liveClassData.video_url ?? enriched.live_class?.video_url,
      url: liveClassData.url ?? enriched.live_class?.url,
      hls_url: liveClassData.hls_url ?? enriched.live_class?.hls_url,
      slide_url: primarySlideUrl,
      attachments: distinctAttachments,
      start_time: liveClassData.start_time ?? enriched.live_class?.start_time,
      end_time: liveClassData.end_time ?? enriched.live_class?.end_time,
      chapter_id: chapterId,
      chapter_name: chapterName,
      subject_name: subjectName,
      is_on_going: liveClassData.on_going ?? enriched.live_class?.is_on_going,
      teacher:
        liveClassData.teacher ??
        liveClassData.instructor ??
        enriched.live_class?.teacher,
      instructor:
        liveClassData.instructor ?? enriched.live_class?.instructor,
      topics: liveClassData.topics?.length
        ? liveClassData.topics
        : enriched.live_class?.topics,
    },
  }
  saveLessonsToCache([lesson])

  // Teacher details only for liveClassData.teacher.id.
  const teacherId = liveClassData.teacher?.id
  if (teacherId?.trim()) {
    try {
      const fullTeacher = await fetchTeacherDetails(teacherId)
      if (fullTeacher) {
        lesson = {
          ...lesson,
          live_class: {
            ...(lesson.live_class ?? {}),
            teacher: { ...(lesson.live_class?.teacher ?? {}), ...fullTeacher,
              name: fullTeacher.name ?? lesson.live_class?.teacher?.name,
              image: fullTeacher.image ?? lesson.live_class?.teacher?.image,
              avatar: fullTeacher.avatar ?? lesson.live_class?.teacher?.avatar,
              marketing_avatar:
                fullTeacher.marketing_avatar ??
                lesson.live_class?.teacher?.marketing_avatar },
          },
        }
        saveLessonsToCache([lesson])
      }
    } catch {
      /* Android keeps the live-class teacher */
    }
  }

  const topicVideos = await fetchAnimatedTopics(lesson)

  return {
    lesson,
    videoUrl: lessonCandidateStreamUrls(lesson)[0] ?? null,
    slideUrl: lessonResolvedSlideUrl(lesson),
    attachments: lessonAllAttachments(lesson, language),
    topicVideos,
  }
}
