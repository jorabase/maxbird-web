// Exact port of utils/AvatarUtils.kt formatAvatarUrl.
// Web adaptation: content:// and file:// are device-local Android URIs a
// browser cannot load, so they fall back to the seeded DiceBear avatar
// instead of a broken image. Every other branch matches Android exactly.
export function formatAvatarUrl(url?: string | null, nameSeed?: string | null): string {
  const seed =
    (nameSeed ?? 'Student').trim().replace(/[^\p{L}\p{N}]/gu, '') || 'Student'
  if (!url?.trim() || url.trim().toLowerCase() === 'null') {
    return `https://api.dicebear.com/7.x/adventurer/png?seed=${seed}`
  }
  let clean = url.trim()
  if (/^http:\/\//i.test(clean)) clean = `https://${clean.slice(7)}`
  const lower = clean.toLowerCase()
  if (lower.startsWith('https://') || lower.startsWith('data:')) return clean
  if (lower.startsWith('content://') || lower.startsWith('file://')) {
    return `https://api.dicebear.com/7.x/adventurer/png?seed=${seed}`
  }
  if (clean.startsWith('//')) return `https:${clean}`
  if (lower.startsWith('www.')) return `https://${clean}`
  if (
    lower.includes('cloudinary.com') ||
    lower.includes('shikho.com') ||
    lower.includes('.com/') ||
    lower.includes('.net/') ||
    lower.includes('.org/') ||
    lower.includes('.io/')
  ) {
    return `https://${clean}`
  }
  if (lower.startsWith('profile/') || lower.startsWith('/profile/')) {
    const path = clean.replace(/^\//, '')
    return `https://res.cloudinary.com/cross-border-education-technologies-pte-ltd/image/upload/${path}`
  }
  if (clean.startsWith('/')) return `https://cdn.shikho.com${clean}`
  if (lower.startsWith('avatar_') || lower.startsWith('preset_') || clean.length < 15) {
    switch (lower) {
      case 'avatar_1': case '1': case 'felix':
        return 'https://api.dicebear.com/7.x/adventurer/png?seed=Felix'
      case 'avatar_2': case '2': case 'aneka':
        return 'https://api.dicebear.com/7.x/adventurer/png?seed=Aneka'
      case 'avatar_3': case '3': case 'sam':
        return 'https://api.dicebear.com/7.x/adventurer/png?seed=Sam'
      case 'avatar_4': case '4': case 'milo':
        return 'https://api.dicebear.com/7.x/adventurer/png?seed=Milo'
      case 'avatar_5': case '5': case 'zoe':
        return 'https://api.dicebear.com/7.x/adventurer/png?seed=Zoe'
      case 'avatar_6': case '6': case 'robot':
        return 'https://api.dicebear.com/7.x/bottts/png?seed=StudentRobot'
      default:
        return `https://api.dicebear.com/7.x/adventurer/png?seed=${clean}`
    }
  }
  return `https://cdn.shikho.com/${clean}`
}
