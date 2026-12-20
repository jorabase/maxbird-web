import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const read = (relPath) => fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8')

test('index.html and manifest.webmanifest use SVG icon only and no external logo URLs', () => {
  const html = read('index.html')
  const manifest = JSON.parse(read('public/manifest.webmanifest'))

  assert.doesNotMatch(html, /maxbird\.pages\.dev\/logo\.png/i)
  assert.doesNotMatch(html, /og-image\.png/i)
  assert.doesNotMatch(html, /icon-(?:192|512)\.png/i)
  assert.match(html, /href="\/favicon\.svg"/)
  assert.doesNotMatch(html, /Offline Library/i)

  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0)
  for (const icon of manifest.icons) {
    assert.equal(icon.type, 'image/svg+xml')
    assert.equal(icon.src, '/favicon.svg')
  }
})

test('SplashOverlay keeps exact 850ms timing and cleans up nested timeout', () => {
  const source = read('src/components/ShellFoundation.tsx')
  assert.match(source, /Math\.max\(0,\s*850\s*-\s*\(Date\.now\(\)\s*-\s*start\)\)/)
  assert.match(source, /clearTimeout\(first\)/)
  assert.match(source, /clearTimeout\(second\)/)
})

test('CSS prevents modal containing-block bug and clamps max font-weight to 700', () => {
  const css = read('src/index.css')
  assert.doesNotMatch(css, /\.page-enter-forward\s*\{[^}]*\bboth\b/)
  assert.doesNotMatch(css, /\.page-enter-back\s*\{[^}]*\bboth\b/)
  assert.match(css, /--font-weight-extrabold:\s*700;/)
  assert.match(css, /--font-weight-black:\s*700;/)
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

test('No GitHub Actions CI workflow file exists in web repo', () => {
  const ciPath = path.resolve(process.cwd(), '.github/workflows/ci.yml')
  assert.equal(fs.existsSync(ciPath), false)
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
