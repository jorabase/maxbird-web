// Ported from MaxBirdN HeaderWallpaperModels.kt presets.
export const WALLPAPER_PRESETS = [
  {
    id: 'preset_cosmic',
    nameBn: 'নীহারিকা গ্যালাক্সি',
    nameEn: 'Cosmic Nebula',
    descriptionBn: 'টাচে তারাগুলো কাছাকাছি এসে নক্ষত্রজাল তৈরি করে',
    descriptionEn: 'Stars drift toward touch and weave glowing constellations',
    colors: ['#030816', '#0F2547', '#2563EB'],
    accent: '#38BDF8',
  },
  {
    id: 'preset_aurora',
    nameBn: 'নর্দার্ন অরোরা',
    nameEn: 'Arctic Aurora',
    descriptionBn: 'আঙুলের স্পর্শে অরোরার আলোর পর্দা দুলে ওঠে',
    descriptionEn: 'Silky northern light ribbons bend and flare with your touch',
    colors: ['#021419', '#064E3B', '#10B981'],
    accent: '#34D399',
  },
  {
    id: 'preset_deep_ocean',
    nameBn: 'মায়াবী সমুদ্র',
    nameEn: 'Bioluminescent Sea',
    descriptionBn: 'স্পর্শে পানির ঢেউ ও উজ্জ্বল মায়াবী আলো ছড়িয়ে পড়ে',
    descriptionEn: 'Interactive ocean ripples and glowing bioluminescent waves',
    colors: ['#020C1B', '#0A2E4D', '#0EA5E9'],
    accent: '#22D3EE',
  },
  {
    id: 'preset_firefly_forest',
    nameBn: 'জোনাকি অরণ্য',
    nameEn: 'Firefly Forest',
    descriptionBn: 'টাচ করলে সোনালী জোনাকিরা আলোর ঝাঁক হয়ে ছুটে আসে',
    descriptionEn: 'Golden fireflies softly gather and glow around your fingertip',
    colors: ['#03110E', '#063729', '#84CC16'],
    accent: '#FACC15',
  },
  {
    id: 'preset_sakura_breeze',
    nameBn: 'সাকুরা গোধূলি',
    nameEn: 'Sakura Twilight',
    descriptionBn: 'স্পর্শের হাওয়ায় গোলাপি সাকুরা পাপড়ি ভেসে বেড়ায়',
    descriptionEn: 'Touch creates a gentle twilight breeze that swirls cherry petals',
    colors: ['#1A0826', '#701A75', '#F472B6'],
    accent: '#F9A8D4',
  },
  {
    id: 'preset_cyberpunk_matrix',
    nameBn: 'সাইবার নিয়ন',
    nameEn: 'Cyber Neon',
    descriptionBn: 'টাচে নিয়ন পালস রিং ও সিন্থওয়েভ এনার্জি ছড়িয়ে পড়ে',
    descriptionEn: 'Synthwave horizon with reactive neon pulse rings on touch',
    colors: ['#090214', '#4A044E', '#EC4899'],
    accent: '#F472B6',
  },
  {
    id: 'preset_royal_velvet',
    nameBn: 'রয়েল গোল্ড',
    nameEn: 'Royal Gold',
    descriptionBn: 'অবসিডিয়ান ভেলভেটে স্পর্শে ২৪ ক্যারেট স্বর্ণালী দ্যুতি',
    descriptionEn: 'Liquid 24K gold silk with shimmering touch-reactive sparkles',
    colors: ['#0B0804', '#422006', '#D97706'],
    accent: '#FBBF24',
  },
]

export function effectiveWallpaperPreset(type: string) {
  if (type === 'preset_auto_daily') {
    const day = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Dhaka',
      weekday: 'short',
    }).format(new Date())
    const index = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(day)
    return WALLPAPER_PRESETS[Math.max(0, index) % WALLPAPER_PRESETS.length]
  }
  return WALLPAPER_PRESETS.find((preset) => preset.id === type) ?? WALLPAPER_PRESETS[0]
}

