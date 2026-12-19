// Ported from MaxBirdN CourseRepository.kt, LessonCacheManager.kt,
// CourseViewModel.selectLesson() and ApiModels.StudentLessonItem.
// Operation names, variables, fallback order and condition direction match Android.

import { shikhoApi } from './api'

export interface TopicItem {
  id?: string | null
  name?: string | null
}

export interface LessonAttachmentItem {
  id?: string | null
  title?: string | null
  name?: string | null
  url?: string | null
  file_url?: string | null
  download_url?: string | null
  file_type?: string | null
}

export interface TeacherItem {
  id?: string | null
  first_name?: string | null
  last_name?: string | null
  name?: string | null
  avatar?: string | null
  marketing_avatar?: string | null
  university_degree?: string | null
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
      video_thumbnail_url?: string | null
      category?: string | null
    }> | null
  } | null
  header?: {
    chapter_id?: string | null
    chapter_name?: string | null
  } | null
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
}
model_test {
  result_publish_time
  type
  exam_category
}
topics {
  id
  name
}
color_code
phase_id`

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

export function attachmentUrl(attachment: LessonAttachmentItem): string | null {
  return validUrl(attachment.url) ?? validUrl(attachment.file_url) ?? validUrl(attachment.download_url)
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
      const key = item.id || `${item.content_id}_${item.start_time}_${item.title}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((first, second) => (first.start_time ?? '').localeCompare(second.start_time ?? ''))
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

function distinctLessons(lessons: StudentLessonItem[]): StudentLessonItem[] {
  const seen = new Set<string>()
  return lessons.filter((item) => {
    const key = item.id || `${item.content_id}_${item.start_time}_${item.title}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export async function fetchAllLessonsForProgram(
  programId: string,
  phaseId?: string | null,
  batchId?: string | null,
): Promise<StudentLessonItem[]> {
  const now = new Date()
  const start = new Date(now)
  start.setFullYear(start.getFullYear() - 1)
  const end = new Date(now)
  end.setFullYear(end.getFullYear() + 1)
  const startDate = start.toISOString().replace(/\.\d{3}Z$/, 'Z')
  const endDate = end.toISOString().replace(/\.\d{3}Z$/, 'Z')

  const withProgram = (lessons: StudentLessonItem[]) =>
    lessons.map((lesson) => ({
      ...lesson,
      program_id: lesson.program_id?.trim() ? lesson.program_id : programId,
    }))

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
    if (mergedPhase.length) return withProgram(mergedPhase)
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
    if (listBatch.length) return withProgram(listBatch)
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
  if (listAll.length) return withProgram(listAll)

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
    if (listPhaseDate.length) return withProgram(listPhaseDate)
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
  return withProgram(listDateOnly)
}

export async function fetchChapterLessons(input: {
  chapterId: string
  altChapterId?: string | null
  chapterName?: string | null
  subjectTitle?: string | null
  programId: string
  phaseId?: string | null
  batchId?: string | null
  otherChapterIds?: string[]
  otherChapterNames?: string[]
}): Promise<StudentLessonItem[]> {
  const chapterIdsToTry = [input.chapterId, input.altChapterId]
    .map((id) => id?.trim())
    .filter((id): id is string => Boolean(id))
    .filter((id, index, values) => values.indexOf(id) === index)

  const allLessons = await fetchAllLessonsForProgram(
    input.programId,
    input.phaseId,
    input.batchId,
  )

  for (const chapterId of chapterIdsToTry) {
    const filtered = filterLessonsForChapter(
      allLessons,
      [chapterId],
      input.chapterName,
      input.subjectTitle,
      input.otherChapterIds,
      input.otherChapterNames,
      input.programId,
    )
    if (filtered.length) return distinctLessons(filtered)
  }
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
): Promise<AcademicProgramLiveClassItem | null> {
  if (!liveClassId.trim()) return null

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
        start_time
        study_materials { file_url id name }
        subject { code color_code display display_bn icon }
        teacher { bio id marketing_avatar marketing_points name subjects university_degree }
        title
        topics { id name }
      }
    }`,
  )
  if (standard) return standard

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
  if (minimal) return minimal

  const ultraMinimal = await fetchLiveClassDetailsOnce(
    liveClassId,
    `query GetAcademicLiveClassDetails($id: String!) {
      academicProgramLiveClass(id: $id) {
        id
        playback_url
      }
    }`,
  )
  if (ultraMinimal) return ultraMinimal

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
  return response.data?.teacher ?? null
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
): Promise<ResolvedLesson> {
  const candidateIds = [
    input.content_id,
    input.live_class?.id,
    input.id,
    input.session_id,
  ]
    .map((id) => id?.trim())
    .filter((id): id is string => Boolean(id))
    .filter((id, index, values) => values.indexOf(id) === index)

  let liveClassData: AcademicProgramLiveClassItem | null = null
  let foundWorkingId: string | null = null
  if (candidateIds.length) {
    const results = await Promise.all(
      candidateIds.map(async (candidateId) => ({
        candidateId,
        details: await fetchLiveClassDetails(candidateId),
      })),
    )
    for (const { candidateId, details } of results) {
      if (!details) continue
      if (!liveClassData) {
        liveClassData = details
        foundWorkingId = candidateId
      }
      if (validUrl(details.playback_url)) {
        liveClassData = details
        foundWorkingId = candidateId
        break
      }
    }
  }

  const playbackUrl =
    validUrl(liveClassData?.playback_url) ??
    validUrl(liveClassData?.recording_url) ??
    validUrl(liveClassData?.stream_url) ??
    validUrl(liveClassData?.video_url) ??
    validUrl(liveClassData?.url) ??
    validUrl(liveClassData?.hls_url) ??
    lessonCandidateStreamUrls(input)[0] ??
    null

  const attachments: LessonAttachmentItem[] = []
  for (const material of liveClassData?.study_materials ?? []) {
    if (validUrl(material.file_url)) {
      attachments.push({
        id: material.id,
        title: material.name || 'Lecture Slide (PDF)',
        url: material.file_url,
        file_type: 'pdf',
      })
    }
  }
  attachments.push(...(input.attachments ?? []))
  const distinctAttachments = attachments.filter((attachment, index, values) => {
    const url = attachmentUrl(attachment)
    return !url || values.findIndex((item) => attachmentUrl(item) === url) === index
  })

  const slideUrl =
    liveClassData?.study_materials
      ?.map((material) => validUrl(material.file_url))
      .find((url): url is string => Boolean(url)) ??
    validUrl(input.slide_url) ??
    validUrl(input.live_class?.slide_url) ??
    distinctAttachments
      .map((attachment) => attachmentUrl(attachment))
      .find((url) => url?.toLowerCase().includes('.pdf')) ??
    null

  const subjectName =
    liveClassData?.subject?.display_bn ??
    liveClassData?.subject?.display ??
    input.subject_name ??
    input.live_class?.subject_name
  const chapterId =
    validUrl(input.chapter_id) ??
    validUrl(liveClassData?.chapter?.id) ??
    input.chapter_id
  const chapterName =
    liveClassData?.chapter?.name ?? input.chapter_name ?? input.live_class?.chapter_name

  let teacher = liveClassData?.teacher ?? liveClassData?.instructor ?? input.live_class?.teacher
  if (teacher?.id) {
    try {
      teacher = (await fetchTeacherDetails(teacher.id)) ?? teacher
    } catch {
      // Android keeps the teacher already returned by live-class details.
    }
  }

  const lesson: StudentLessonItem = {
    ...input,
    title: liveClassData?.title ?? input.title,
    slide_url: slideUrl,
    subject_name: subjectName,
    chapter_name: chapterName,
    chapter_id: chapterId,
    attachments: distinctAttachments,
    topics: liveClassData?.topics?.length ? liveClassData.topics : input.topics,
    live_class: {
      ...(input.live_class ?? {}),
      id: liveClassData?.id ?? input.live_class?.id ?? foundWorkingId,
      playback_url: playbackUrl ?? input.live_class?.playback_url,
      recording_url: playbackUrl ?? input.live_class?.recording_url,
      stream_url: playbackUrl ?? input.live_class?.stream_url,
      video_url: playbackUrl ?? input.live_class?.video_url,
      slide_url: slideUrl,
      attachments: distinctAttachments,
      start_time: liveClassData?.start_time ?? input.live_class?.start_time,
      end_time: liveClassData?.end_time ?? input.live_class?.end_time,
      chapter_id: chapterId,
      chapter_name: chapterName,
      subject_name: subjectName,
      is_on_going: liveClassData?.on_going ?? input.live_class?.is_on_going,
      teacher,
      topics: liveClassData?.topics?.length
        ? liveClassData.topics
        : input.live_class?.topics,
    },
  }

  const topicIds = (lesson.topics ?? lesson.live_class?.topics ?? [])
    .map((topic) => topic.id?.trim())
    .filter((id): id is string => Boolean(id))
  const topicChapterId = lesson.chapter_id?.trim() || fallbackChapterId?.trim() || ''
  let topicVideos: TopicFullItem[] = []
  if (topicIds.length && topicChapterId) {
    try {
      topicVideos = await fetchTopics(topicChapterId, topicIds)
    } catch {
      topicVideos = []
    }
  }

  return {
    lesson,
    videoUrl: playbackUrl,
    slideUrl,
    attachments: distinctAttachments,
    topicVideos,
  }
}
