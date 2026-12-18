import { strict as assert } from 'node:assert'
import { readFileSync, readdirSync } from 'node:fs'

const read = file => readFileSync(file, 'utf8')
const legal = name => read('dist/legal/' + name + '.txt')
assert.equal(legal('LICENSE'), read('LICENSE'))
assert.match(legal('LICENSE'), /Copyright \(c\) 2026 norio/)
assert.equal(legal('CREDITS'), read('CREDITS.md'))
assert.equal(legal('MEDIAPIPE-NOTICE'), read('node_modules/@mediapipe/tasks-vision/NOTICE'))
for (const name of Object.keys(JSON.parse(read('package.json')).dependencies)) {
  assert.ok(legal('THIRD-PARTY').includes(name + '@'), 'Missing notice for ' + name)
}
for (const name of ['gputex','zstddec']) {
  assert.ok(legal('THIRD-PARTY').includes(read('licenses/'+name+'.txt')))
}
assert.match(read('dist/index.html'), /href=".\/credits.html"/)
for (const file of ['LICENSE','CREDITS','THIRD-PARTY','MEDIAPIPE-NOTICE']) {
  assert.ok(read('dist/credits.html').includes('./legal/' + file + '.txt'))
}
assert.ok(!readdirSync('dist',{recursive:true}).some(path => path.endsWith('.task')))
const avatar = readFileSync('dist/AvatarSample_L.vrm')
const meta = JSON.parse(avatar.toString('utf8', 20, 20 + avatar.readUInt32LE(12))).extensions.VRMC_vrm.meta
assert.equal(meta.name, 'AvatarSample_L')
assert.equal(meta.allowRedistribution, true)
assert.equal(meta.licenseUrl, 'https://vrm.dev/licenses/1.0/')
console.log('Verified credits, notices, avatar metadata and absence of bundled tracking models.')
