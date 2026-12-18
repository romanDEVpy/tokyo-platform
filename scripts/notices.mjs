import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const read = file => readFileSync(file, 'utf8')
const packages = JSON.parse(read('package-lock.json')).packages
const notices = new Map()
for (const [path, dependency] of Object.entries(packages)) {
  if (!path || dependency.dev) continue
  const name = path.replace(/^node_modules\//, '')
  const license = read(name === 'gputex' ? 'licenses/gputex.txt' : path + '/LICENSE')
  const labels = notices.get(license) ?? []
  labels.push(name + '@' + dependency.version)
  notices.set(license, labels)
}
notices.set(read('licenses/zstddec.txt'), ['zstddec / Zstandard (bundled with Three.js)'])
const sections = [...notices].map(([license, labels]) => labels.join('\n') + '\n\n' + license)
mkdirSync('public/legal', {recursive:true})
const emit = (name, data) => writeFileSync('public/legal/' + name + '.txt', data)
emit('LICENSE', read('LICENSE'))
emit('CREDITS', read('CREDITS.md'))
emit('THIRD-PARTY', sections.join('\n\n----------------------------------------\n\n'))
emit('MEDIAPIPE-NOTICE', read('node_modules/@mediapipe/tasks-vision/NOTICE'))
