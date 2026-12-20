// Ported from MaxBirdN SmartNotesRepository.kt and SmartNotesViewModel.kt.
// GraphQL operations, variables, fallback order and PDF filtering match Android.
import { shikhoApi } from './api'
import { getActiveProgramId } from './activeProgram'
import type { AcademicChapter } from './courses'
import {
  attachmentDisplayTitle,
  attachmentUrl,
  fetchAllLessonsForProgram,
  fetchChaptersBySubjectCode,
  lessonAllAttachments,
  lessonResolvedSlideUrl,
} from './lessons'

export type SmartNoteChapter = AcademicChapter

export type SmartNotesLanguage = 'bn' | 'en'
const trText = (language: SmartNotesLanguage, en: string, bn: string) =>
  language === 'en' ? en : bn

export interface TaggableResourceItem {
  id?: string | null
  title?: string | null
  icon_url?: string | null
  is_chapter_resource?: boolean | null
  is_subject_resource?: boolean | null
}

export interface SmartNoteAttachment {
  id?: string | null
  description?: string | null
  title?: string | null
  url?: string | null
}

export interface SmartNoteResource extends TaggableResourceItem {
  directAttachment?: SmartNoteAttachment
}

const QUERY_LIST_TAGGABLE_RESOURCES = `
query ListTaggableResources(
  $is_chapter_resource: Boolean,
  $is_subject_resource: Boolean,
  $subject_id: String,
  $chapter_id: String,
  $phase_id: String
) {
  listTaggableResourceType(
    is_chapter_resource: $is_chapter_resource,
    is_subject_resource: $is_subject_resource,
    subject_id: $subject_id,
    chapter_id: $chapter_id,
    phase_id: $phase_id
  ) {
    data {
      id
      title
      icon_url
      is_chapter_resource
      is_subject_resource
    }
  }
}`

const QUERY_RESOURCE_ATTACHMENTS_OF_CHAPTER = `
query ResourceAttachmentsOfChapter(
  $subject_id: String!,
  $module_id: String!,
  $phase_id: String,
  $module_name: AttachmentModuleEnum!,
  $chapter_ids: [String]!,
  $resource_type_tag_ids: [String],
  $is_subject_specific: Boolean
) {
  attachmentList(
    module_id: $module_id,
    subject_id: $subject_id,
    phase_id: $phase_id,
    module_name: $module_name,
    chapter_ids: $chapter_ids,
    resource_type_tag_ids: $resource_type_tag_ids,
    is_subject_specific: $is_subject_specific
  ) {
    data {
      id
      description
      title
      url
    }
  }
}`

async function listTaggableResources(
  variables: Record<string, unknown>,
): Promise<TaggableResourceItem[]> {
  const response = await shikhoApi.graphql<{
    listTaggableResourceType?: { data?: TaggableResourceItem[] } | null
  }>('ListTaggableResources', QUERY_LIST_TAGGABLE_RESOURCES, variables)
  if (response.errors?.length) throw new Error(response.errors[0].message || 'Resource load failed')
  return response.data?.listTaggableResourceType?.data ?? []
}

export async function listSubjectTaggableResources(
  subjectId: string,
  phaseId?: string | null,
): Promise<TaggableResourceItem[]> {
  const variables: Record<string, unknown> = {
    is_subject_resource: true,
    subject_id: subjectId,
  }
  if (phaseId?.trim()) variables.phase_id = phaseId
  try {
    const list = await listTaggableResources(variables)
    if (list.length) return list
  } catch {
    // Android falls back without phase_id.
  }
  if (phaseId?.trim()) {
    try {
      const list = await listTaggableResources({
        is_subject_resource: true,
        subject_id: subjectId,
      })
      if (list.length) return list
    } catch {
      return []
    }
  }
  return []
}

export async function listChapterTaggableResources(input: {
  chapterId: string
  phaseId?: string | null
  subjectId?: string | null
  altChapterId?: string | null
}): Promise<TaggableResourceItem[]> {
  const candidateChapterIds = [
    input.chapterId.trim() ? input.chapterId : null,
    input.altChapterId?.trim() && input.altChapterId !== input.chapterId
      ? input.altChapterId
      : null,
  ].filter((value): value is string => Boolean(value))

  for (const chapterId of candidateChapterIds) {
    const attempts: Array<Record<string, unknown>> = []
    const withSubjectAndPhase: Record<string, unknown> = {
      is_chapter_resource: true,
      chapter_id: chapterId,
    }
    if (input.subjectId?.trim()) withSubjectAndPhase.subject_id = input.subjectId
    if (input.phaseId?.trim()) withSubjectAndPhase.phase_id = input.phaseId
    attempts.push(withSubjectAndPhase)
    if (input.phaseId?.trim()) {
      const withoutPhase: Record<string, unknown> = {
        is_chapter_resource: true,
        chapter_id: chapterId,
      }
      if (input.subjectId?.trim()) withoutPhase.subject_id = input.subjectId
      attempts.push(withoutPhase)
    }
    attempts.push({ is_chapter_resource: true, chapter_id: chapterId })

    for (const variables of attempts) {
      try {
        const list = await listTaggableResources(variables)
        if (list.length) return list
      } catch {
        // Continue Android fallback attempts.
      }
    }
  }
  return []
}

export async function getResourceAttachmentsOfChapter(input: {
  subjectId: string
  moduleId: string
  phaseId?: string | null
  chapterIds: string[]
  resourceTypeTagIds?: string[] | null
  isSubjectSpecific: boolean
}): Promise<SmartNoteAttachment[]> {
  const chapterIds = input.chapterIds.filter((id) => id.trim())
  const actualSubjectId = input.isSubjectSpecific ? input.subjectId : ''
  const baseVariables: Record<string, unknown> = {
    subject_id: actualSubjectId,
    module_id: input.moduleId,
    module_name: 'AcademicProgram',
    chapter_ids: chapterIds,
    resource_type_tag_ids: input.resourceTypeTagIds ?? [],
    is_subject_specific: input.isSubjectSpecific,
  }
  const attempts = input.phaseId?.trim()
    ? [{ ...baseVariables, phase_id: input.phaseId }, baseVariables]
    : [baseVariables]

  for (const variables of attempts) {
    try {
      const response = await shikhoApi.graphql<{
        attachmentList?: { data?: SmartNoteAttachment[] } | null
      }>('ResourceAttachmentsOfChapter', QUERY_RESOURCE_ATTACHMENTS_OF_CHAPTER, variables)
      if (response.errors?.length) throw new Error(response.errors[0].message || 'Attachment load failed')
      const list = response.data?.attachmentList?.data ?? []
      if (list.length) return list
    } catch {
      // Android falls back without phase_id.
    }
  }
  return []
}

export async function filterResourcesWithPdf(input: {
  subjectCode: string
  phaseId?: string | null
  programId: string
  chapterIds?: string[]
  isSubjectSpecific: boolean
  resources: TaggableResourceItem[]
}): Promise<TaggableResourceItem[]> {
  if (!input.resources.length) return []
  // Android mapNotNull is sequential.
  const checked: TaggableResourceItem[] = []
  for (const resource of input.resources) {
    // Android: val tagId = res.id ?: return@mapNotNull null (null only;
    // an empty-string id is still queried).
    if (resource.id == null) continue
    try {
      const attachments = await getResourceAttachmentsOfChapter({
        subjectId: input.subjectCode,
        moduleId: input.programId,
        phaseId: input.phaseId,
        chapterIds: input.chapterIds ?? [],
        resourceTypeTagIds: [resource.id],
        isSubjectSpecific: input.isSubjectSpecific,
      })
      if (attachments.some((attachment) => attachment.url?.trim())) {
        checked.push(resource)
      }
    } catch {
      // Android returns empty/null for this resource on failure.
    }
  }
  return checked
}

async function getChapterLessonAttachments(input: {
  programId: string
  phaseId?: string | null
  chapterId: string
  altChapterId?: string | null
  language?: SmartNotesLanguage
}): Promise<SmartNoteAttachment[]> {
  const language = input.language ?? 'bn'
  try {
    const allLessons = await fetchAllLessonsForProgram(input.programId, input.phaseId)
    const chapterLessons = allLessons.filter(
      (lesson) =>
        lesson.chapter_id === input.chapterId ||
        (input.altChapterId && lesson.chapter_id === input.altChapterId),
    )
    const attachments: SmartNoteAttachment[] = []
    for (const lesson of chapterLessons) {
      const slideUrl = lessonResolvedSlideUrl(lesson)
      if (slideUrl?.trim()) {
        attachments.push({
          id: lesson.id?.trim() ? lesson.id : crypto.randomUUID(),
          title:
            lesson.title ??
            trText(language, 'Lecture Slide & Notes', 'লেকচার স্লাইড ও নোট'),
          description: trText(
            language,
            'Class notes & lecture slides',
            'ক্লাস নোট ও লেকচার স্লাইড',
          ),
          url: slideUrl,
        })
      }
      for (const attachment of lessonAllAttachments(lesson, language)) {
        const url = attachmentUrl(attachment)
        if (url?.trim()) {
          const displayTitle = attachmentDisplayTitle(attachment, language)
          attachments.push({
            id: attachment.id ?? crypto.randomUUID(),
            title: displayTitle.trim()
              ? displayTitle
              : (lesson.title ?? trText(language, 'Lecture Sheet', 'লেকচার শিট')),
            description: trText(language, 'Lecture resource', 'লেকচার রিসোর্স'),
            url,
          })
        }
      }
    }
    return attachments.filter(
      (attachment, index, values) =>
        values.findIndex((candidate) => candidate.url === attachment.url) === index,
    )
  } catch {
    return []
  }
}

/**
 * SmartNotesRepository.getSubjectChapters, exact fallback order:
 * PhaseWiseChapters (phase + program) -> AcademicProgramChapters
 * (program) -> GetChapters (subject code) -> subject hierarchy.
 * Android wraps the whole chain in one try/catch: a transport failure
 * aborts the remaining fallbacks and yields an empty list, while a
 * GraphQL errors payload (data == null) just yields empty and the next
 * fallback runs. That is why these two queries are issued raw here
 * instead of via courses.ts helpers, which throw on GraphQL errors.
 */
export async function getSmartNoteSubjectChapters(input: {
  programId: string
  phaseId?: string | null
  subjectCode: string
  subjectTitle?: string
}): Promise<SmartNoteChapter[]> {
  try {
    if (input.phaseId?.trim() && input.programId.trim()) {
      const response = await shikhoApi.graphql<{
        listAcademicProgramChapters?: { data?: SmartNoteChapter[] }
      }>(
        'PhaseWiseChapters',
        `query PhaseWiseChapters($program_id: String!, $phase_id: String!, $subject_id: String!) {
          listAcademicProgramChapters(program_id: $program_id, phase_id: $phase_id, subject_id: $subject_id, show_chapter_progress_bar: true) {
            data {
              id
              batch_id
              chapter_id
              chapter_name
              chapter_no
              program_id
              status
              subject_icon
              class_counter
              exam_counter
              chapters_progress_percentage
            }
          }
        }`,
        {
          program_id: input.programId,
          phase_id: input.phaseId,
          subject_id: input.subjectCode,
        },
      )
      const list = response.data?.listAcademicProgramChapters?.data ?? []
      if (list.length) return list
    }
    if (input.programId.trim()) {
      const response = await shikhoApi.graphql<{
        listAcademicProgramChapters?: { data?: SmartNoteChapter[] }
      }>(
        'AcademicProgramChapters',
        `query AcademicProgramChapters($program_id: String!, $subject_id: String!) {
          listAcademicProgramChapters(program_id: $program_id, subject_id: $subject_id, show_chapter_progress_bar: true) {
            data {
              id
              chapter_id
              chapter_name
              chapter_no
              status
              class_counter
              exam_counter
              chapters_progress_percentage
            }
          }
        }`,
        { program_id: input.programId, subject_id: input.subjectCode },
      )
      const list = response.data?.listAcademicProgramChapters?.data ?? []
      if (list.length) return list
    }
    const byCode = await fetchChaptersBySubjectCode(input.subjectCode)
    if (byCode.length) return byCode
    return fetchFallbackHierarchyChapters(input.subjectCode, input.subjectTitle ?? '')
  } catch {
    return []
  }
}

interface HierarchySubject {
  chapters?: Array<{
    id: string
    name?: string | null
    no?: string | number | null
    should_render?: boolean | null
    total_active_questions?: number | null
  }> | null
  should_render?: boolean | null
  display_bn?: string | null
  display?: string | null
  code?: string | null
  icon?: string | null
  color_code?: string | null
  total_active_questions?: number | null
}

/**
 * CourseRepository.fetchFallbackHierarchyChapters as SmartNotes calls it:
 * no user class/group is passed, so class defaults to HSC and group to
 * None; attempts are (HSC, None), Science, Humanities, BusinessStudies,
 * then (HSC, None) again, de-duplicated. Subject match: code
 * (ignore-case), then display_bn equals the subject title, then
 * display_bn contains / is contained by the title (ignore-case).
 */
async function fetchFallbackHierarchyChapters(
  subjectCode: string,
  subjectTitle: string,
): Promise<SmartNoteChapter[]> {
  const attempts = [
    { class: 'HSC', group: 'None' },
    { class: 'HSC', group: 'Science' },
    { class: 'HSC', group: 'Humanities' },
    { class: 'HSC', group: 'BusinessStudies' },
  ]
  const query = `query GetSubjectHierarchyWithQuestionCounts($class: ClassEnum, $group: StudyGroupTypeEnum) {
    subjectHierarchyWithQuestionCounts(class: $class, group: $group) {
      data {
        chapters {
          id
          name
          no
          should_render
          total_active_questions
        }
        should_render
        display_bn
        display
        code
        icon
        color_code
        total_active_questions
      }
    }
  }`
  for (const variables of attempts) {
    try {
      const response = await shikhoApi.graphql<{
        subjectHierarchyWithQuestionCounts?: { data?: HierarchySubject[] }
      }>('GetSubjectHierarchyWithQuestionCounts', query, variables)
      const subjects = response.data?.subjectHierarchyWithQuestionCounts?.data ?? []
      const title = subjectTitle.trim()
      const matched =
        subjects.find(
          (subject) => subject.code?.toLowerCase() === subjectCode.toLowerCase(),
        ) ??
        subjects.find(
          (subject) =>
            Boolean(title) &&
            subject.display_bn?.trim().toLowerCase() === title.toLowerCase(),
        ) ??
        subjects.find(
          (subject) =>
            Boolean(title) &&
            (subject.display_bn?.toLowerCase().includes(title.toLowerCase()) === true ||
              title
                .toLowerCase()
                .includes(subject.display_bn?.trim().toLowerCase() || '___')),
        )
      const chapters = (matched?.chapters ?? [])
        .filter((chapter) => chapter.should_render !== false && chapter.id.trim())
        .map((chapter) => ({
          id: chapter.id,
          chapter_id: chapter.id,
          name: chapter.name,
          no: chapter.no,
          chapter_name: chapter.name,
          chapter_no: chapter.no,
          status: 'IN_PROGRESS',
        }))
      if (chapters.length) return chapters
    } catch {
      // Android tries the next class/group attempt.
    }
  }
  return []
}

export async function loadSubjectSmartNotes(input: {
  subjectCode: string
  phaseId?: string | null
  programId: string
}): Promise<SmartNoteResource[]> {
  // Android initialize(): programId falls back to the saved active
  // program when the caller passes none (lesson entry can omit it);
  // a blank module_id made attachmentList return nothing, which
  // surfaced as "Could not load subject resources".
  const programId = input.programId.trim() ? input.programId : (getActiveProgramId() ?? '')
  const rawResources = await listSubjectTaggableResources(input.subjectCode, input.phaseId)
  const filtered = await filterResourcesWithPdf({
    subjectCode: input.subjectCode,
    phaseId: input.phaseId,
    programId,
    chapterIds: [],
    isSubjectSpecific: true,
    resources: rawResources,
  })
  if (filtered.length || !input.phaseId?.trim()) return filtered
  // A stale/other-phase id (e.g. Model Test phase) can empty the
  // attachment check even though the resources exist; Android's
  // repository falls back without phase_id, so retry the filter the
  // same way before giving up.
  return filterResourcesWithPdf({
    subjectCode: input.subjectCode,
    phaseId: null,
    programId,
    chapterIds: [],
    isSubjectSpecific: true,
    resources: rawResources,
  })
}

export async function loadChapterSmartNotes(input: {
  chapterId: string
  altChapterId?: string | null
  chapterName?: string | null
  subjectTitle?: string
  phaseId?: string | null
  subjectCode: string
  programId: string
  language?: SmartNotesLanguage
}): Promise<SmartNoteResource[]> {
  const language = input.language ?? 'bn'
  // SmartNotesViewModel.loadChapterResources: when no alt id is supplied,
  // discover it from the subject chapter list, matching by id, chapter_id
  // or chapter name (ignore-case); the alt is whichever of id/chapter_id
  // was not the requested chapterId.
  let altChapterId = input.altChapterId?.trim() ? input.altChapterId : null
  if (!altChapterId && input.chapterId.trim() && input.subjectCode.trim()) {
    const chapters = await getSmartNoteSubjectChapters({
      programId: input.programId,
      phaseId: input.phaseId,
      subjectCode: input.subjectCode,
      subjectTitle: input.subjectTitle ?? '',
    })
    const matched = chapters.find(
      (chapter) =>
        chapter.id === input.chapterId ||
        chapter.chapter_id === input.chapterId ||
        (Boolean(input.chapterName?.trim()) &&
          ((chapter.chapter_name ??
            chapter.name ??
            trText(language, 'Chapter', 'অধ্যায়')).toLowerCase() ===
            input.chapterName?.trim().toLowerCase() ||
            chapter.chapter_name?.toLowerCase() ===
              input.chapterName?.trim().toLowerCase() ||
            chapter.name?.toLowerCase() ===
              input.chapterName?.trim().toLowerCase())),
    )
    altChapterId = matched
      ? matched.id === input.chapterId
        ? (matched.chapter_id ?? null)
        : matched.id
      : null
  }
  // Android candidateIds keeps the alt even when it equals chapterId.
  const candidateIds = [input.chapterId, altChapterId].filter(
    (id): id is string => Boolean(id?.trim()),
  )
  const rawResources = await listChapterTaggableResources({
    chapterId: input.chapterId,
    phaseId: input.phaseId,
    subjectId: input.subjectCode,
    altChapterId,
  })
  const validTagResources = rawResources.length
    ? await filterResourcesWithPdf({
        subjectCode: input.subjectCode,
        phaseId: input.phaseId,
        programId: input.programId,
        chapterIds: candidateIds,
        isSubjectSpecific: false,
        resources: rawResources,
      })
    : []
  if (validTagResources.length) return validTagResources

  const directAttachments = (
    await getResourceAttachmentsOfChapter({
      subjectId: input.subjectCode,
      moduleId: input.programId,
      phaseId: input.phaseId,
      chapterIds: candidateIds,
      resourceTypeTagIds: null,
      isSubjectSpecific: false,
    })
  ).filter((attachment) => attachment.url?.trim())
  if (directAttachments.length) {
    return directAttachments.map((attachment) => {
      const id = attachment.id ?? crypto.randomUUID()
      return {
        id,
        title: attachment.title ?? trText(language, 'Chapter e-Book / Notes', 'অধ্যায় ই-বুক / নোট'),
        icon_url: 'https://cdn.shikho.com/resources/icons/ebook.svg',
        is_chapter_resource: true,
        is_subject_resource: false,
        directAttachment: { ...attachment, id },
      }
    })
  }

  if (!input.programId.trim()) return []
  const lessonAttachments = (
    await getChapterLessonAttachments({
      programId: input.programId,
      phaseId: input.phaseId,
      chapterId: input.chapterId,
      altChapterId,
      language,
    })
  ).filter((attachment) => attachment.url?.trim())
  return lessonAttachments.map((attachment) => {
    const id = attachment.id ?? crypto.randomUUID()
    return {
      id,
      title: attachment.title ?? trText(language, 'Lecture Sheet & Slides', 'লেকচার শিট ও স্লাইড'),
      icon_url: 'https://cdn.shikho.com/resources/icons/ebook.svg',
      is_chapter_resource: true,
      is_subject_resource: false,
      directAttachment: { ...attachment, id },
    }
  })
}

export async function openSmartNoteAttachments(input: {
  resource: SmartNoteResource
  programId: string
  phaseId?: string | null
  subjectCode: string
  chapterId?: string | null
  altChapterId?: string | null
  isSubjectSpecific: boolean
}): Promise<SmartNoteAttachment[]> {
  if (input.resource.directAttachment?.url != null) return [input.resource.directAttachment]
  if (input.resource.id == null) return []
  const chapterIds =
    input.isSubjectSpecific || !input.chapterId?.trim()
      ? []
      : [
          input.chapterId,
          input.altChapterId?.trim() && input.altChapterId !== input.chapterId
            ? input.altChapterId
            : null,
        ].filter((id): id is string => Boolean(id?.trim()))
  return (
    await getResourceAttachmentsOfChapter({
      subjectId: input.subjectCode,
      moduleId: input.programId,
      phaseId: input.phaseId,
      chapterIds,
      resourceTypeTagIds: [input.resource.id],
      isSubjectSpecific: input.isSubjectSpecific,
    })
  ).filter((attachment) => attachment.url?.trim())
}
