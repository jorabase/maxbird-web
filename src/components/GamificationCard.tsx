import { useQuery } from '@tanstack/react-query'
import { CheckCircle2, Flame, GraduationCap, Sparkles, Trophy, Clapperboard } from 'lucide-react'
import { loadGamificationStats } from '../lib/gamification'
import { tr, usePreferences } from '../lib/preferences'

function bnDigits(value: number, language: 'bn' | 'en'): string {
  return language === 'bn' ? String(value).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]) : String(value)
}

/** Android ProfileScreen gamified hero stats + StudentGamificationManager quests.
 * XP/level/quests are computed by the same local formulas; no server points. */
export default function GamificationCard() {
  const { language } = usePreferences()
  const statsQuery = useQuery({ queryKey: ['gamification-stats'], queryFn: loadGamificationStats })
  const stats = statsQuery.data
  if (!stats) return null
  return (
    <section className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#0F172A] via-[#1E1B4B] to-[#311068] p-6 text-white shadow-2xl shadow-indigo-950/25 sm:p-8">
      <div className="absolute -right-14 -top-16 h-52 w-52 rounded-full bg-fuchsia-400/20 blur-3xl" />
      <div className="relative">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full bg-white/12 px-4 py-2 text-sm font-extrabold">
              <Trophy size={16} className="text-amber-300" />
              {tr(language, `Level ${stats.level}`, `লেভেল ${bnDigits(stats.level, language)}`)} • {tr(language, stats.rankTitle.en, stats.rankTitle.bn)}
            </p>
            <h3 className="font-display mt-4 text-3xl font-extrabold">
              {bnDigits(stats.totalXp, language)} XP
            </h3>
            <p className="mt-1 text-sm font-semibold text-white/70">
              {bnDigits(stats.currentLevelXp, language)}/{bnDigits(stats.nextLevelXpThreshold, language)} XP{' '}
              {tr(language, 'to next level', 'পরের লেভেল পর্যন্ত')}
            </p>
          </div>
          <div className="grid w-full grid-cols-3 gap-2 text-center sm:w-auto">
            <div className="min-w-0 rounded-2xl bg-white/12 px-2 py-3 backdrop-blur sm:px-4">
              <Flame className="mx-auto text-orange-400" size={20} />
              <p className="font-display mt-1 text-lg font-extrabold">
                {language === 'bn' ? `${bnDigits(stats.streakDays, language)} দিন` : `${stats.streakDays}d`}
              </p>
              <p className="text-[11px] font-bold text-white/70">{tr(language, '🔥 Streak', '🔥 স্ট্রিক')}</p>
            </div>
            <div className="min-w-0 rounded-2xl bg-white/12 px-2 py-3 backdrop-blur sm:px-4">
              <GraduationCap className="mx-auto text-emerald-400" size={20} />
              <p className="font-display mt-1 text-lg font-extrabold">{bnDigits(stats.completedLessonsCount, 'bn')}</p>
              <p className="text-[11px] font-bold text-white/70">{tr(language, '🎓 Lessons', '🎓 ক্লাস সম্পন্ন')}</p>
            </div>
            <div className="min-w-0 rounded-2xl bg-white/12 px-2 py-3 backdrop-blur sm:px-4">
              <Clapperboard className="mx-auto text-sky-400" size={20} />
              <p className="font-display mt-1 text-lg font-extrabold">{bnDigits(stats.watchedAnimatedCount, 'bn')}</p>
              <p className="text-[11px] font-bold text-white/70">{tr(language, '🎬 Animated', '🎬 অ্যানিমেশন')}</p>
            </div>
          </div>
        </div>
        <div className="mt-5 h-3 overflow-hidden rounded-full bg-white/15">
          <div
            className="h-full rounded-full bg-gradient-to-r from-amber-400 via-fuchsia-400 to-sky-400 transition-all"
            style={{ width: `${Math.round(stats.levelProgressFraction * 100)}%` }}
          />
        </div>
        <div className="mt-6 grid gap-3 md:grid-cols-3">
          {stats.dailyQuests.map((quest) => (
            <article
              className={`rounded-[1.5rem] border p-4 backdrop-blur ${quest.isCompleted ? 'border-emerald-300/40 bg-emerald-400/12' : 'border-white/12 bg-white/8'}`}
              key={quest.id}
            >
              <div className="flex items-start justify-between gap-3">
                <Sparkles className={quest.isCompleted ? 'text-emerald-300' : 'text-amber-300'} size={20} />
                <span className="rounded-full bg-white/12 px-3 py-1 text-xs font-extrabold">
                  +{bnDigits(quest.xpReward, language)} XP
                </span>
              </div>
              <h4 className="mt-3 font-extrabold leading-snug">{tr(language, quest.title.en, quest.title.bn)}</h4>
              <p className="mt-1 text-sm text-white/70">{tr(language, quest.subtitle.en, quest.subtitle.bn)}</p>
              <p className={`mt-3 inline-flex items-center gap-1.5 text-sm font-extrabold ${quest.isCompleted ? 'text-emerald-300' : 'text-white/60'}`}>
                {quest.isCompleted && <CheckCircle2 size={16} />}
                {tr(language, quest.progressText.en, quest.progressText.bn)}
              </p>
            </article>
          ))}
        </div>
      </div>
    </section>
  )
}
