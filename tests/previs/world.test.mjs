import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const entry = new URL('../../skills/short-drama-previs/scripts/world.mjs', import.meta.url)
const require = createRequire(entry)
const { chromium } = require('playwright-core')
const { buildSync } = require('esbuild')
const camera = { eye: [0, 1, 4.1], look: [0, 1, 0], mm: 36 }
const actor = { id: 'performer', kind: 'actor', p: [0, 0, 0], size: [1, 2, .2],
    height: 2, yaw: 0, visible: true, color: '#c92828' }
const mirror = { id: 'glass', kind: 'mirror', p: [0, 1, -.005], size: [1.6, 2.4, .01],
    yaw: 0, visible: true, color: '#ffffff' }
const state = { set: 'foyer', camera, background: '#242424', objects: [actor] }
const view = { ...state, camera: { ...camera, eye: [0, 1, 3] },
    objects: [mirror, { ...actor, p: [0, 0, 4] }] }
const errors = []
let browser, page

before(async () => {
    const bundle = buildSync({
        entryPoints: [fileURLToPath(entry)], bundle: true, format: 'iife',
        globalName: 'stageRenderer', write: false,
    }).outputFiles[0].text
    browser = await chromium.launch({ ...(process.env.PREVIS_CHROME ? {executablePath:process.env.PREVIS_CHROME} : {channel:'chrome'}), headless: true,
        args: ['--enable-unsafe-swiftshader'] })
    page = await browser.newPage({ offline: true })
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
    await page.setContent('<canvas width="216" height="360"></canvas>')
    await page.addScriptTag({ content: bundle })
    await page.evaluate(() => {
        window.canvas = document.querySelector('canvas')
        window.world = stageRenderer.createWorld(canvas, { width: 216, height: 360, fps: 24 })
    })
})

after(async () => {
    try {
        if (page) await page.evaluate(() => window.world?.dispose())
    } finally { await browser?.close() }
    assert.deepEqual(errors, [])
})

async function render(scene, options = { measure: true }, size) {
    return page.evaluate(({ scene, options, size }) => {
        if (size) [canvas.width, canvas.height] = size
        const seen = world.draw(scene, options)
        const surface = document.createElement('canvas')
        surface.width = canvas.width
        surface.height = canvas.height
        const copy = surface.getContext('2d')
        copy.drawImage(canvas, 0, 0)
        const data = copy.getImageData(0, 0, canvas.width, canvas.height).data
        let red = 0, hash = 0, x0 = Infinity, x1 = -1, y0 = Infinity, y1 = -1
        for (let i = 0; i < data.length; i += 4) {
            hash = Math.imul(hash ^ ((data[i] << 16) | (data[i+1] << 8) | data[i+2]), 16777619)
            if (data[i] > 120 && data[i] > 2 * Math.max(data[i+1], data[i+2])) {
                const x = (i / 4) % canvas.width, y = Math.floor(i / 4 / canvas.width)
                x0 = Math.min(x0, x); x1 = Math.max(x1, x)
                y0 = Math.min(y0, y); y1 = Math.max(y1, y)
                red++
            }
        }
        return { seen, red, hash, base: y1, area: red ? (x1 - x0 + 1) * (y1 - y0 + 1) : 0 }
    }, { scene, options, size })
}

test('grounded actor has a single rectangular silhouette, regardless of height', async () => {
    const shot = await render(state)
    assert.equal(shot.red, shot.area)
    assert.equal(shot.red, 90 * 180)
    assert.deepEqual(shot.seen.performer, {
        pixels: 16200, directPixels: 16200, reflectedPixels: 0, x: .5, y: .5,
    })
    const small = await render({ ...state, objects: [{ ...actor, height: .8 }] })
    // Below eye level, the rear top edge also projects into view.
    const height = 360 * (1 / 4 - .2 / 4.2)
    assert.equal(small.base, shot.base)
    assert.ok(small.red >= .99 * small.area)
    assert.ok(Math.abs(small.red - 90 * height) < 90)
    assert.ok(Math.abs(small.seen.performer.y - (.75 - height / 720)) < .002)
})

test('visibility distinguishes equal colors and respects full occlusion, lines and hidden objects', async () => {
    const shelf = { ...actor, id: 'shelf', kind: 'box', p: [0, 1, .4], size: [1.2, 2.2, .1] }
    const wire = { id: 'wire', kind: 'line', radius: .018, color: '#303030', visible: true,
        points: [[-.55, .8, .55], [.35, .9, .55], [.43, 1.6, .55]] }
    const mixed = { ...state, objects: [actor, shelf, wire, { ...shelf, id: 'extra', visible: false }] }
    const { seen } = await render(mixed)
    assert.deepEqual(Object.keys(seen).sort(), ['shelf', 'wire'])
    assert.ok(seen.wire.pixels > 160)
    assert.ok(seen.shelf.pixels > 16000)
    const hidden = await render({ ...mixed, objects: [actor, { ...wire, visible: false }] })
    assert.deepEqual(Object.keys(hidden.seen), ['performer'])
})

test('mirror reflects only the front half-space and measures its exposed surface and reflection', async () => {
    const behind = { ...actor, id: 'behind', p: [.28, 0, -1.2] }
    const { seen, red } = await render({ ...view, objects: [...view.objects, behind] })
    assert.ok(red > 4500 && red < 6000)
    assert.equal(seen.performer.directPixels, 0)
    assert.equal(seen.performer.reflectedPixels, seen.performer.pixels)
    assert.ok(Math.abs(seen.performer.pixels - red) / red < .05)
    assert.ok(seen.glass.pixels > 54000)
    assert.equal(seen.behind, undefined)
    const screen = { ...actor, kind: 'box', id: 'screen', p: [0, 1, 1],
        size: [1, 2, .1], color: '#747474' }
    const covered = await render({ ...view, objects: [...view.objects, screen] })
    assert.equal(covered.red, 0)
    assert.equal(covered.seen.performer, undefined)
    assert.ok(covered.seen.glass.pixels < seen.glass.pixels)
    const back = await render({ ...view, objects: [{ ...mirror, yaw: 180 }, view.objects[1]] })
    assert.equal(back.seen.performer, undefined)
    assert.equal(back.red, 0)
})

test('a direct subject beside its own reflection is counted separately, also for a rotated set', async () => {
    const both = { ...view, objects: [mirror, { ...actor, size: [.18, 2, .2], p: [.42, 0, 1] }] }
    const a = (await render(both)).seen.performer
    assert.ok(a.directPixels > 2000 && a.reflectedPixels > 400)
    assert.equal(a.directPixels + a.reflectedPixels, a.pixels)
    assert.ok(a.x > .7 && a.x < .95)
    const turn = ([x, y, z]) => [z, y, -x]
    const b = (await render({ ...both, camera: { ...both.camera, eye: turn(both.camera.eye) },
        objects: both.objects.map(o => ({ ...o, p: turn(o.p), yaw: 90 })) })).seen.performer
    assert.ok(Math.abs(a.x - b.x) < .01)
    assert.ok(Math.abs(a.pixels - b.pixels) < 80)
})

test('masks and overview never leak into clean frames, after cuts, resizing and seeking', async () => {
    const clean = await render(view, {})
    assert.equal(clean.hash, (await render(view)).hash)
    const overview = await render(view, { overview: true })
    assert.notEqual(overview.hash, clean.hash)
    const pan = await render({ ...view, camera: { ...view.camera, look: [1, 1, 0] } }, { overview: true })
    assert.notEqual(overview.hash, pan.hash)
    const reduced = await render({ ...state, set: 'office' }, { measure: true }, [108, 180])
    assert.ok(Math.abs(reduced.seen.performer.pixels - 4050) < 100)
    const wide = await render(state, { measure: true }, [360, 216])
    assert.equal(wide.red, 16200)
    const original = await render(view, { measure: true }, [216, 360])
    assert.equal(original.hash, clean.hash)
    assert.ok(original.seen.performer.reflectedPixels > 4500)
})

test('overview ignores invisible remote objects and is stable after unrelated frames', async () => {
    const overview = { overview: true }
    const before = await render(state, overview)
    const distant = { ...actor, id: 'outside', visible: false, p: [40, 0, 40] }
    await render({ ...state, objects: [actor, { ...distant, visible: true }] }, overview)
    const next = await render({ ...state, objects: [actor, distant] }, overview)
    assert.equal(next.hash, before.hash)
})

test('16-bit object IDs survive a mask and adjacent mirrors do not recurse', async () => {
    const spare = Array.from({ length: 256 }, (_, i) => ({
        ...actor, id: 'off_' + i, visible: false,
    }))
    const left = { ...mirror, size: [.8, 2.4, .01], p: [-.4, 1, -.005] }
    const right = { ...left, id: 'other', p: [.4, 1, -.005] }
    const result = await render({ ...view, objects: [...spare, left, right, view.objects[1]] })
    assert.deepEqual(Object.keys(result.seen).sort(), ['glass', 'other', 'performer'])
    assert.ok(result.seen.performer.reflectedPixels > 4500)
    assert.equal(result.seen.glass.pixels, result.seen.other.pixels)
    assert.equal(result.hash, (await render(view)).hash)
})

test('overhead tracking keeps screen sides through the vertical on direct and reverse seeks', async () => {
    const { compile, sample } = await import('../../skills/short-drama-previs/scripts/timeline.mjs')
    const plan = compile({version:1,width:216,height:360,fps:24,sets:[{id:'desk',background:'#222222',
        objects:[{id:'note',kind:'box',size:[.12,.04,.12],color:'#cc3222',keys:[{at:0,p:[.3,0,0]}]}]}],
        shots:[{id:'fly',set:'desk',frames:49,camera:[
            {at:0,eye:[0,2,1],look:[0,0,0],mm:36,ease:'linear'}, {at:48,eye:[0,2,-1]}]}]})
    for (const f of [25, 24, 23, 0, 48, 23, 24, 25]) {
        const {seen} = await render(sample(plan, f))
        assert.ok(seen.note.x > .68 && seen.note.x < .79, 'horizontal continuity at '+f+': '+seen.note.x)
    }
    assert.equal((await render(state)).seen.performer.x,.5)
})

// A small hanging banner. At z = 0 this lens gives exactly 100 pixels per metre.
const banner = { id: 'banner', kind: 'cloth', color: '#24262a', visible: true, rows: [
    [[-.8, 1.8, 0], [0, 1.8, 0], [.8, 1.8, 0]],
    [[-.55, 1.1, 0], [0, 1.1, 0], [.55, 1.1, 0]],
    [[-.8, .4, 0], [0, .1, 0], [.8, .4, 0]],
] }
const hanging = { ...state, background: '#e8e4de',
    camera: { ...camera, eye: [0, 1, 3.6] }, objects: [banner] }
const pleated = { ...banner, rows: [1.7, .3].map(y =>
    [0, -.2, .12, -.2, 0].map((z, i) => [(i - 2) * .4, y, z])) }

async function readBanner() {
    return page.evaluate(() => {
        const surface = document.createElement('canvas')
        surface.width = canvas.width
        surface.height = canvas.height
        const ctx = surface.getContext('2d')
        ctx.drawImage(canvas, 0, 0)
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
        const channel = (x, y) => data[(y * canvas.width + x) * 4]
        const base = x => {
            for (let y = canvas.height - 1; y >= 0; y--) if (channel(x, y) < 120) return y + 1
            return -1
        }
        const row = y => Array.from({ length: canvas.width }, (_, x) => channel(x, y))
        return { edge: [28, 68, 108, 148, 187].map(base), left: row(170).findIndex(r => r < 120),
            tones: row(180).slice(56, 160) }
    })
}

test('curved cloth reaches its anchors exactly and interpolates both edges smoothly', async () => {
    const frame = await render(hanging)
    assert.deepEqual(Object.keys(frame.seen), ['banner'])
    assert.ok(frame.seen.banner.pixels > 18000)
    const { edge, left, tones } = await readBanner()
    // The hem passes through all three knots, bending below the straight
    // chord (255) on the way to its center, with no wireframe on flat fabric.
    for (const [i, y] of [240, 259, 270, 259, 240].entries())
        assert.ok(Math.abs(edge[i] - y) <= 1, 'hem at ' + i + ': ' + edge[i])
    assert.ok(Math.abs(left - 53) <= 1)
    assert.ok(Math.max(...tones) - Math.min(...tones) <= 1)
})

test('dark pleats are smoothly shaded, visible from both sides and share a single mask', async () => {
    const scene = { ...hanging, objects: [pleated] }
    for (const distance of [3.6, -3.6]) {
        const shot = { ...scene, camera: { ...camera, eye: [0, 1, distance] } }
        const { seen, hash } = await render(shot)
        assert.deepEqual(Object.keys(seen), ['banner'])
        assert.ok(seen.banner.directPixels > 18000)
        const { tones } = await readBanner()
        assert.ok(Math.max(...tones) - Math.min(...tones) >= 12)
        assert.ok(Math.max(...tones) < 90)
        assert.ok(tones.slice(1).every((v, i) => Math.abs(v - tones[i]) < 10))
        assert.equal((await render(shot, {})).hash, hash)
    }
})

test('cloth moves through frustum and mirror without stale bounds or stale grid sizes', async () => {
    const offset = (dx, dz) => ({ ...pleated,
        rows: pleated.rows.map(row => row.map(([x, y, z]) => [x + dx, y, z + dz])) })
    const front = { ...hanging, objects: [pleated] }
    const first = await render(front)
    const overhead = await render(front, { overview: true })
    const out = { ...front, objects: [offset(50, 0)] }
    assert.equal((await render(out)).seen.banner, undefined)
    await render(out, { overview: true })
    assert.equal((await render(front, { overview: true })).hash, overhead.hash)
    assert.deepEqual(await render(front), first)
    assert.equal((await render({ ...front, objects: [{ ...pleated, visible: false }] })).seen.banner, undefined)
    const reflected = await render({ ...view, objects: [mirror, offset(0, 4)] })
    assert.equal(reflected.seen.banner.directPixels, 0)
    assert.ok(reflected.seen.banner.reflectedPixels > 4300)
    const square = { ...banner, rows: banner.rows.filter((_, i) => i !== 1)
        .map(row => row.filter((_, i) => i !== 1)) }
    const flat = await render({ ...hanging, objects: [square] })
    assert.equal(flat.seen.banner.pixels, 160 * 140)
    await render(hanging)
    assert.deepEqual(await render(front), first)
})

test('a moving lower corner remains joined to a separately measured cord', async () => {
    for (const x of [-.5, .2, -.15, -.5]) {
        const knot = [x, .4, 0]
        const sheet = { ...banner, rows: [
            [[-.2, 1.65, 0], [.65, 1.65, 0]],
            [[-.1, .9, .06], [.65, .9, 0]],
            [knot, [.65, .35, 0]],
        ] }
        const cord = { id: 'cord', kind: 'line', color: '#181818', radius: .018, visible: true,
            points: [[-.9, .4, 0], knot] }
        const { seen } = await render({ ...hanging, objects: [sheet, cord] })
        assert.ok(seen.banner.directPixels > 4500 && seen.cord.directPixels > 100)
        const joined = await page.evaluate(x => {
            const surface = document.createElement('canvas')
            surface.width = canvas.width
            surface.height = canvas.height
            const ctx = surface.getContext('2d')
            ctx.drawImage(canvas, 0, 0)
            const strip = ctx.getImageData(108 + 100*x - 4, 239, 8, 1).data
            return strip.every((value, i) => i % 4 === 3 || value < 120)
        }, x)
        assert.ok(joined)
    }
})
