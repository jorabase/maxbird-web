import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const read = (relPath) => fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8')

test('index.html and manifest use dynamic external logo.png icons and Offline Library wording', () => {
  const html = read('index.html')
  const manifest = JSON.parse(read('public/manifest.webmanifest'))

  assert.match(html, /logo\.png/i)
  assert.match(html, /apple-touch-icon[^>]*maxbird\.pages\.dev\/logo\.png/i)
  assert.match(html, /Offline Library/i)
  assert.match(html, /Plus\+Jakarta\+Sans:wght@400;600;700;800/)
  assert.ok(manifest.icons.some((i) => i.src === 'https://maxbird.pages.dev/logo.png' && i.purpose === 'any'))
  assert.ok(manifest.icons.some((i) => i.src === 'https://maxbird.pages.dev/logo.png' && i.purpose === 'maskable'))
})

test('SplashOverlay uses 450ms + skip-on-seen and cleans up nested timeout', () => {
  const source = read('src/components/ShellFoundation.tsx')
  assert.match(source, /maxbird_splash_seen/)
  assert.match(source, /\}, 450\)/)
  assert.match(source, /clearTimeout\(first\)/)
  assert.match(source, /clearTimeout\(second\)/)
})

test('CSS prevents modal containing-block bug and allows font-weight 800', () => {
  const css = read('src/index.css')
  assert.doesNotMatch(css, /\.page-enter-forward\s*\{[^}]*\bboth\b/)
  assert.doesNotMatch(css, /\.page-enter-back\s*\{[^}]*\bboth\b/)
  assert.match(css, /--font-weight-extrabold:\s*800;/)
  assert.match(css, /--font-weight-black:\s*800;/)
})

test('OneSignal web push setup stays isolated from Android push identity', () => {
  const worker = read('public/OneSignalSDKWorker.js')
  const oneSignal = read('src/lib/onesignal.ts')
  const proxy = read('functions/api/[[path]].ts')
  const headers = read('public/_headers')

  assert.match(worker, /cdn\.onesignal\.com\/sdks\/web\/v16\/OneSignalSDK\.sw\.js/)
  assert.match(oneSignal, /serviceWorkerPath:\s*'OneSignalSDKWorker\.js'/)
  assert.match(oneSignal, /serviceWorkerParam:\s*\{\s*scope:\s*'\/'\s*\}/)
  assert.match(oneSignal, /notifyButton:\s*\{\s*enable:\s*false\s*\}/)
  assert.match(oneSignal, /welcomeNotification:\s*\{\s*disable:\s*true\s*\}/)
  // Proxy must keep sync_student_push_identity un-allowlisted so web never overwrites Android
  const rpcBlock = proxy.slice(proxy.indexOf('SUPABASE_RPC_KEYS'), proxy.indexOf('SUPABASE_TABLE_QUERIES'))
  assert.doesNotMatch(rpcBlock, /^\s*sync_student_push_identity\s*:/m)
  assert.match(headers, /\/OneSignalSDKWorker\.js[\s\S]*Cache-Control:\s*no-cache/)
})

test('GitHub Actions CI workflow exists', () => {
  const ciPath = path.resolve(process.cwd(), '.github/workflows/ci.yml')
  assert.equal(fs.existsSync(ciPath), true)
})

test('Payment / commerce RPC allowlist matches Android exactly', () => {
  const courses = read('src/lib/courses.ts')
  const proxy = read('functions/api/[[path]].ts')
  const expectedRpcs = [
    'get_student_course_commerce_status',
    'request_course_purchase_access',
    'submit_course_payment_transaction',
    'start_course_free_trial',
  ]
  for (const rpc of expectedRpcs) {
    assert.match(courses, new RegExp(rpc), `courses.ts missing ${rpc}`)
    assert.match(proxy, new RegExp(rpc), `proxy missing ${rpc}`)
  }
})

test('Core modules keep strict Android logic invariants (Quiz, LiveClass, ModelTest, ChapterExam)', () => {
  const mcq = read('src/lib/mcqAnswer.ts')
  const live = read('src/lib/liveClass.ts')
  const modelTest = read('src/lib/modelTest.ts')
  const chapterExam = read('src/lib/chapterExam.ts')

  // mcqAnswer refuses guessed fallbacks
  assert.match(mcq, /normalizeToOptionIndex/)
  assert.match(mcq, /isAnswerCorrect/)
  // liveClass keeps Android is_on_going / LIVE checks
  assert.match(live, /live_class\?\.is_on_going === true/)
  assert.match(live, /isLessonLiveNow/)
  // modelTest maps CQ session fields
  assert.match(modelTest, /mapCqSession/)
  assert.match(modelTest, /original_file_info/)
  // chapterExam keeps exact Android port functions
  assert.match(chapterExam, /startPracticeQuizSession/)
  assert.match(chapterExam, /submitPracticeQuizSession/)
})

test('Modals/sheets render via ModalPortal to body (viewport-fixed)', () => {
  const portal = read('src/components/ModalPortal.tsx')
  assert.match(portal, /createPortal\(children, document\.body\)/)
  assert.match(portal, /document\.body\.style\.overflow = 'hidden'/)
  const home = read('src/pages/HomePage.tsx')
  assert.match(home, /<ModalPortal>\s*<div className="home5-sheet-backdrop"/)
  const css = read('src/index.css')
  assert.doesNotMatch(css, /\.home5\{[^}]*\bboth\b/)
  for (const f of ['src/components/SubjectFilterDialog.tsx','src/components/CourseCommercePanel.tsx','src/pages/SettingsPage.tsx','src/components/SlideViewerDialog.tsx','src/components/ModelTestPanel.tsx','src/components/PracticeQuizPanel.tsx']) {
    assert.match(read(f), /<ModalPortal>/, f)
  }
})

test('Model Test back returns to same course subjects, not chapters', () => {
  const courses = read('src/pages/CoursesPage.tsx')
  assert.match(courses, /setSelectedPhaseId\(modelTestDashboard\.phaseId\)[\s\S]*?backToSubjects\(\)/)
  assert.match(courses, /setSubjectShortcut\(kind === 'smart-notes' \? 'notes' : kind\)/)
})

test('Chapter slides bulk panel is gated and uses exact lesson resolution', () => {
  const panel = read('src/components/ChapterSlidesPanel.tsx')
  assert.match(panel, /useCanViewProfiles\(\)/)
  assert.match(panel, /if \(!canViewProfiles\) return null/)
  assert.match(panel, /resolveLesson\(lesson, chapterId, language\)/)
  assert.match(panel, /loadChapterSmartNotes/)
  assert.match(panel, /<ModalPortal>/)
  assert.match(panel, /downloadAllAsZip/)
  const courses = read('src/pages/CoursesPage.tsx')
  assert.match(courses, /<ChapterSlidesPanel/)
})
