// Evidence-based port of MaxBirdN utils/McqAnswerUtils.kt.
// Android's final guessed-answer fallbacks are intentionally omitted: when
// there is no direct/server/solution evidence, resolveCorrectOptionIndex
// returns null instead of inventing a correct answer.

export const BENGALI_LETTERS = ['ক', 'খ', 'গ', 'ঘ']
export const ENGLISH_LETTERS = ['A', 'B', 'C', 'D']

export function normalizeToOptionIndex(input?: string | null): number | null {
  if (!input?.trim()) return null
  const raw = input.trim()
  const clean = raw
    .replace(/^[\s*#_(\[{<`'"“‘]+|[\s*#_)\]}>`'"”’.।:\-–—\u0983\uFF1A]+$/g, '')
    .trim()
    .toUpperCase()
  const map: Record<string, number> = {
    A: 0, 'ক': 0, '1': 0, '১': 0, OPTION_A: 0, OPTION_1: 0, OPTION_0: 0,
    'OPTION A': 0, 'OPTION 1': 0, 'OPTION 0': 0, '0': 0,
    B: 1, 'খ': 1, '2': 1, '২': 1, OPTION_B: 1, OPTION_2: 1, 'OPTION B': 1, 'OPTION 2': 1,
    C: 2, 'গ': 2, '3': 2, '৩': 2, OPTION_C: 2, OPTION_3: 2, 'OPTION C': 2, 'OPTION 3': 2,
    D: 3, 'ঘ': 3, '4': 3, '৪': 3, OPTION_D: 3, OPTION_4: 3, 'OPTION D': 3, 'OPTION 4': 3,
  }
  if (clean in map) return map[clean]
  const match = raw.match(/(?:^|[\s(\[{<`'"“‘*_])([A-Da-dক-ঘ1-4১-৪])(?:[\s)\]}>`'"”’.।:\-–—\u0983\uFF1A*_]|$)/)
  return match ? (map[match[1].toUpperCase()] ?? null) : null
}

export function indexToBengaliLetter(index?: number | null): string {
  if (index == null || index < 0) return ''
  return BENGALI_LETTERS[index] ?? String(index + 1)
}

export function indexToEnglishLetter(index?: number | null): string {
  if (index == null || index < 0) return ''
  return ENGLISH_LETTERS[index] ?? String.fromCharCode(65 + index)
}

export function toBengaliLetter(input?: string | null): string {
  const index = normalizeToOptionIndex(input)
  return index != null ? indexToBengaliLetter(index) : (input?.trim() ?? '')
}

export function toEnglishLetter(input?: string | null): string {
  const index = normalizeToOptionIndex(input)
  return index != null ? indexToEnglishLetter(index) : (input?.trim() ?? '')
}

export function isAnswerCorrect(givenAns?: string | null, correctAns?: string | null): boolean {
  if (!givenAns?.trim() || !correctAns?.trim()) return false
  if (givenAns.trim().toLowerCase() === correctAns.trim().toLowerCase()) return true
  const givenIndex = normalizeToOptionIndex(givenAns)
  const correctIndex = normalizeToOptionIndex(correctAns)
  return givenIndex != null && correctIndex != null && givenIndex === correctIndex
}

export function cleanOptionText(description?: string | null): string {
  if (!description?.trim()) return ''
  const trimmed = description.trim()
  if (/^(https?:\/\/|!\[|<img)/i.test(trimmed)) return trimmed
  return (
    trimmed
      .replace(/^(?:[\(（\[{]\s*[A-Da-dক-ঘ1-4১-৪]\s*[\)）\]}][\s.।:\-–—]*|[A-Da-dক-ঘ1-4১-৪]\s*[.।:\)）\]}\-–—]\s+)/, '')
      .trim() || trimmed
  )
}

function sanitizeText(input: string): string {
  return input.replace(/<[^>]*>/g, ' ').replace(/[*_`#~]/g, '').replace(/\u00a0/g, ' ').trim()
}

export function extractCorrectIndexFromSolution(
  solutionText?: string | null,
  optionsDescriptions?: Array<string | null | undefined> | null,
): number | null {
  if (!solutionText?.trim()) return null
  const clean = sanitizeText(solutionText)
  const patterns = [
    /(?:সুতরাং|অতএব|তাই|কাজেই)?\s*(?:সঠিক|নির্ণেয়|প্রকৃত|আসল)?\s*(?:উত্তর|বিকল্প|অপশন|চয়েস)(?:টি)?(?:\s*(?:হলো|হল|হচ্ছে|হবে|দাঁড়ায়))?\s*[:\u0983\uFF1A=–—.\-]?\s*[\(（\[{<‘'"“]?\s*([A-Da-dক-ঘ1-4১-৪])\s*[\)）\]}>’'"”]?/gi,
    /(?:^|\n|\.\s+|;\s+|।\s+)(?:উত্তর|Ans(?:wer)?|Option)\s*[:\u0983\uFF1A=–—.\-]?\s*[\(（\[{<‘'"“]?\s*([A-Da-dক-ঘ1-4১-৪])\s*[\)）\]}>’'"”]?/gi,
    /[\(（\[{<‘'"“]?\s*([A-Da-dক-ঘ1-4১-৪])\s*[\)）\]}>’'"”]?(?:\s*(?:নং|নম্বর|নম্বরটি|অপশনটি|বিকল্পটি))?\s*(?:হলো|হল|হচ্ছে|হবে)?\s*(?:সঠিক|is\s*correct|is\s*the\s*correct)/gi,
    /\b(?:Ans(?:wer)?|Correct\s*Answer|Correct\s*Option)\s*(?:is)?\s*[:\u0983\uFF1A=–—.\-]?\s*[\(（\[{<‘'"“]?\s*([A-Da-dক-ঘ1-4১-৪])\s*[\)）\]}>’'"”]?/gi,
    /\bOption\s*[\(（\[{<‘'"“]?\s*([A-Da-dক-ঘ1-4১-৪])\s*[\)）\]}>’'"”]?\s*(?:is\s*correct|সঠিক)/gi,
    /[\(（\[{<‘'"“]\s*([A-Da-dক-ঘ1-4১-৪])\s*[\)）\]}>’'"”]\s*[.।\s]*$/gi,
  ]
  for (const pattern of patterns) {
    const matches = [...clean.matchAll(pattern)]
    if (matches.length) {
      const index = normalizeToOptionIndex(matches[matches.length - 1][1])
      if (index != null) return index
    }
  }
  if (optionsDescriptions?.length) {
    const prefix = /(?:সঠিক\s*উত্তর(?:টি)?(?:\s*(?:হলো|হল|হচ্ছে|হবে))?|উত্তর|নির্ণেয়\s*উত্তর)\s*[:\u0983\uFF1A=–—.\-]?\s*(.+)/gi
    const prefixMatches = [...clean.matchAll(prefix)]
    if (prefixMatches.length) {
      const remainder = prefixMatches[prefixMatches.length - 1][1].trim().toLowerCase()
      for (let index = 0; index < optionsDescriptions.length; index += 1) {
        const description = optionsDescriptions[index]
        if (!description?.trim()) continue
        const cleanDescription = sanitizeText(cleanOptionText(description))
        if (cleanDescription.length >= 2 && remainder.includes(cleanDescription.toLowerCase())) return index
      }
    }
    // Android: one match wins; multiple matches take the one occurring
    // closest to the conclusion (greatest lastIndexOf).
    const matching = optionsDescriptions
      .map((description, index) => {
        if (!description?.trim()) return null
        const cleanDescription = sanitizeText(cleanOptionText(description))
        if (cleanDescription.length < 2) return null
        const lastPos = clean.toLowerCase().lastIndexOf(cleanDescription.toLowerCase())
        return lastPos >= 0 ? { index, lastPos } : null
      })
      .filter((item): item is { index: number; lastPos: number } => item != null)
    if (matching.length === 1) return matching[0].index
    if (matching.length > 1) {
      return matching.reduce((best, item) => (item.lastPos > best.lastPos ? item : best)).index
    }
  }
  return null
}

export function resolveCorrectOptionIndex(input: {
  directCorrectOption?: string | null
  ansCorrectOption?: string | null
  solutionText?: string | null
  optionsDescriptions?: Array<string | null | undefined> | null
  userSelectedOptionIndex?: number | null
  isUserMarkedCorrectByServer?: boolean | null
}): number | null {
  const direct = normalizeToOptionIndex(input.directCorrectOption)
  if (direct != null) return direct
  const answer = normalizeToOptionIndex(input.ansCorrectOption)
  if (answer != null) return answer
  if (
    input.isUserMarkedCorrectByServer === true &&
    input.userSelectedOptionIndex != null &&
    input.userSelectedOptionIndex >= 0 &&
    input.userSelectedOptionIndex <= 3
  ) {
    return input.userSelectedOptionIndex
  }
  const extracted = extractCorrectIndexFromSolution(input.solutionText, input.optionsDescriptions)
  // Android priority 4 guard: never return the user's option when the
  // server explicitly marked it wrong.
  if (
    extracted != null &&
    !(input.isUserMarkedCorrectByServer === false && extracted === input.userSelectedOptionIndex)
  ) {
    return extracted
  }
  return null
}
