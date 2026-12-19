// Ported from MaxBirdN SmartNotesRepository.kt and SmartNotesViewModel.kt.
// GraphQL operations, variables, fallback order and PDF filtering match Android.
import { shikhoApi } from './api'
import {
  attachmentDisplayTitle,
  attachmentUrl,
  fetchAllLessonsForProgram,
  lessonAllAttachments,
  lessonResolvedSlideUrl,
} from './lessons'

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
    if (!resource.id) continue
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

export async function loadSubjectSmartNotes(input: {
  subjectCode: string
  phaseId?: string | null
  programId: string
}): Promise<SmartNoteResource[]> {
  const rawResources = await listSubjectTaggableResources(input.subjectCode, input.phaseId)
  return filterResourcesWithPdf({
    subjectCode: input.subjectCode,
    phaseId: input.phaseId,
    programId: input.programId,
    chapterIds: [],
    isSubjectSpecific: true,
    resources: rawResources,
  })
}

export async function loadChapterSmartNotes(input: {
  chapterId: string
  altChapterId?: string | null
  phaseId?: string | null
  subjectCode: string
  programId: string
  language?: SmartNotesLanguage
}): Promise<SmartNoteResource[]> {
  const language = input.language ?? 'bn'
  const candidateIds = [input.chapterId, input.altChapterId].filter(
    (id): id is string => Boolean(id?.trim()),
  )
  const rawResources = await listChapterTaggableResources({
    chapterId: input.chapterId,
    phaseId: input.phaseId,
    subjectId: input.subjectCode,
    altChapterId: input.altChapterId,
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
      const id = attachment.id || crypto.randomUUID()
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
      altChapterId: input.altChapterId,
      language,
    })
  ).filter((attachment) => attachment.url?.trim())
  return lessonAttachments.map((attachment) => {
    const id = attachment.id || crypto.randomUUID()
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
  if (!input.resource.id) return []
  const chapterIds =
    input.isSubjectSpecific || !input.chapterId?.trim()
      ? []
      : [input.chapterId, input.altChapterId].filter(
          (id): id is string => Boolean(id?.trim()),
        )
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
