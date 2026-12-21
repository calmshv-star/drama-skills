// Local Cinema export. The caller owns a fresh staging directory and checks MP4 frames.
import { constants, createWriteStream } from 'node:fs'
import { lstat, mkdir, open, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'

const formats = {
  images: { max: 9, tag: 'Picture', suffixes: ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff'] },
  voices: { max: 3, tag: 'Audio', suffixes: ['.wav', '.mp3', '.ogg', '.flac', '.m4a', '.opus', '.aac'] }
}

function check(ok, message) {
  if (!ok) throw new Error(message)
}

function validateTags(id, prompt, counts) {
  check(typeof prompt === 'string' && prompt.trim() && !prompt.includes('\0'), id + ' — нужен непустой prompt')
  const labels = { picture: 'Picture', image: 'Picture', voice: 'Audio', audio: 'Audio', video: 'Video' }
  const slots = { Picture: new Set(), Audio: new Set(), Video: new Set() }
  for (const [, kind, index] of prompt.matchAll(/<\s*(Picture|Image|Voice|Audio|Video)\s*([+-]?[0-9]+)\s*>/gi)) {
    const tag = labels[kind.toLowerCase()]
    check(/^[1-9]\d*$/.test(index) && Number(index) <= counts[tag], id + ' — нет файла для <' + kind + ' ' + index + '>')
    slots[tag].add(Number(index))
  }
  for (const [tag, count] of Object.entries(counts)) {
    for (let n = 1; n <= count; n++) {
      check(slots[tag].has(n), id + ' — пропущена метка <' + tag + ' ' + n + '>')
    }
  }
}

async function localFile(base, relative) {
  check(typeof relative === 'string' && !/[\\:\u0000-\u001f]/.test(relative), 'Нужен относительный путь с разделителем /')
  const parts = relative.split('/')
  check(parts.every(p => p && !/[. ]$/.test(p)), 'Недопустимый сегмент пути в привязке')
  let path = base
  for (const part of parts.slice(0, -1)) {
    path = join(path, part)
    check((await lstat(path)).isDirectory(), 'В пути к файлу разрешены только обычные каталоги')
  }
  path = join(path, parts.at(-1))
  const stat = await lstat(path)
  check(stat.isFile() && stat.size > 0, 'Ожидался обычный непустой файл')
  return { path, stat }
}

function aspectRatio({ width, height, fps }) {
  check(fps === 24, 'Для экспорта Cinema нужны 24 кадра/с')
  check([width, height].every(x => Number.isSafeInteger(x) && x > 0), 'Нужны целые размеры кадра')
  if (width * 16 === height * 9) return '9:16'
  if (width * 9 === height * 16) return '16:9'
  if (width === height) return '1:1'
  throw new Error('Для экспорта Cinema нужен кадр 9:16, 16:9 или 1:1')
}

// Check mode reads only. Join by ID so changing binding order cannot change the edit.
export async function prepareBindings(plan, filename, selected=plan.shots) {
  const ratio = aspectRatio(plan)
  const file = resolve(filename)
  const root = dirname(file)
  check((await lstat(root)).isDirectory() && (await lstat(file)).isFile(), 'Нужен локальный файл привязок без ссылок')
  const rows = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))
  check(Array.isArray(rows) && rows.length && (rows.length === plan.shots.length || rows.length === selected.length), 'Нужна одна привязка для каждого плана')
  const byID = new Map()
  for (const row of rows) {
    check(typeof row?.id === 'string' && !byID.has(row.id), 'Пропущен или повторён id привязки')
    check(Object.keys(row).every(k => ['id', 'prompt', 'images', 'voices'].includes(k)), 'Неизвестное поле привязки')
    byID.set(row.id, row)
  }

  const expected = rows.length === plan.shots.length ? plan.shots : selected
  check(expected.every(s => byID.has(s.id)), 'ID в привязках не совпадают с монтажом')
  const media = new Map()
  const records = []
  const ids = new Set()
  for (const { id, title = id, frames } of selected) {
    check(typeof id === 'string' && /^[a-zA-Z0-9_-]{1,60}$/.test(id) && !ids.has(id.toLowerCase()),
      'Нужны уникальные переносимые имена планов')
    ids.add(id.toLowerCase())
    check(typeof title === 'string' && byID.has(id), id + ' — проверьте название и привязку')
    check(Number.isInteger(frames) && frames >= 48 && frames <= 360,
      id + ' — Cinema принимает видеореференсы от 48 до 360 кадров')
    const row = byID.get(id)
    const counts = { Video: 1 }
    const record = {
      id, title, video: 'clips/' + id + '.mp4',
      input: { prompt: row.prompt, duration: frames / 24, aspect_ratio: ratio, ref_image_size: 'match' }
    }
    for (const [kind, { max, tag, suffixes }] of Object.entries(formats)) {
      const paths = Object.hasOwn(row, kind) ? row[kind] : []
      check(Array.isArray(paths) && paths.length <= max, id + ' — ' + kind + ' должен быть массивом до ' + max + ' файлов')
      counts[tag] = paths.length
      record[kind] = []
      for (const src of paths) {
        const suffix = typeof src === 'string' ? extname(src).toLowerCase() : ''
        check(suffixes.includes(suffix), id + ' — неподдерживаемый тип файла в ' + kind)
        if (!media.has(src)) {
          const { stat } = await localFile(root, src)
          const target = 'refs/' + String(media.size + 1).padStart(4, '0') + suffix
          media.set(src, { src, target, stat })
        }
        record[kind].push(media.get(src).target)
      }
    }
    validateTags(id, row.prompt, counts)
    records.push(record)
  }
  return { records, media: [...media.values()], root }
}

export async function writeBindings({ records, media, root }, destination) {
  const out = resolve(destination)
  check((await lstat(out)).isDirectory(), 'Нужен отдельный каталог для экспорта')
  const manifest = join(out, 'h3.json')
  const names = (await readdir(out)).map(name => name.toLowerCase())
  check(!names.includes('h3.json') && !names.includes('refs'), 'Используйте новый каталог без h3.json и refs')
  for (const { video } of records) await localFile(out, video)
  await mkdir(join(out, 'refs'))
  for (const { src, target, stat } of media) {
    // A render can take minutes. Verify the opened file still matches the preflight.
    const { path } = await localFile(root, src)
    const input = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
    try {
      const current = await input.stat()
      check(current.isFile() && ['dev', 'ino', 'size', 'mtimeMs'].every(k => current[k] === stat[k]),
        'Референс изменился после проверки. Повторите экспорт.')
      await pipeline(input.createReadStream(), createWriteStream(join(out, target), { flags: 'wx' }))
    } finally {
      await input.close()
    }
  }
  await writeFile(manifest, JSON.stringify(records, null, 2) + '\n', { flag: 'wx' })
}
