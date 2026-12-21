"use strict";
/*
 * Short-drama creator desk.
 *
 * The server parses every document (GET /api/series, /api/episode,
 * /api/search); this file only lays the structures out. Markdown is the one
 * source of truth: structured views are read-only, «Править» opens the raw
 * Markdown, and a save goes through PUT /api/file with the version it was
 * opened at. Nothing here generates, renders or submits production; actions
 * become a sentence copied for the assistant.
 *
 * Every piece of project text is escaped before it reaches innerHTML, and
 * geometry is applied through the CSSOM (data-css), so the page runs under a
 * Content-Security-Policy without inline styles.
 */

const hasDocument = typeof document !== "undefined";
const $ = (selector, root) => (typeof document !== "undefined" ? (root || document).querySelector(selector) : null);
const $$ = (selector, root) => (typeof document !== "undefined" ? Array.from((root || document).querySelectorAll(selector)) : []);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const local = {
  get(key, fallback) { try { const value = localStorage.getItem(`desk.${key}`); return value == null ? fallback : JSON.parse(value); } catch (_error) { return fallback; } },
  set(key, value) { try { localStorage.setItem(`desk.${key}`, JSON.stringify(value)); } catch (_error) { /* private window */ } },
};

/* ================================================================ vocabulary */

const ROOT_ROLES = {
  inputs: "sources", "输入": "sources", "входные материалы": "sources",
  development: "project", "项目开发": "project", "разработка": "project",
  bible: "bible", "设定集": "bible", "библия": "bible",
  episodes: "episodes", "剧集": "episodes", "серии": "episodes",
};

const HIDDEN_ROOTS = new Set([
  ".short-drama", "creator-decisions", "创作者决策", "reviews", "审查", "проверка", "решения",
  "delivery", "交付", "transactions", "事务", "экспорт", "операции",
]);

const HIDDEN_FILES = new Set([
  "short-drama.json", "manifest.json", "coverage.json", "delivery-containers.jsonl",
  "screenplay-index.jsonl",
]);

// Reading order inside one group of files: what the creator wrote, then what was built from it.
const SECTION_ORDER = ["story", "project", "sources", "analysis", "cast", "visual", "storyboard", "prompts", "production", "review", "other"];

const CONTENT_META = {
  sources: { label: "Исходники" },
  analysis: { label: "Разбор оригинала" },
  project: { label: "Настройки проекта" },
  cast: { label: "Персонажи и локации" },
  story: { label: "История и сценарий" },
  prompts: { label: "Промпты" },
  visual: { label: "Визуальные решения" },
  storyboard: { label: "Раскадровка" },
  production: { label: "Материалы" },
  review: { label: "Результаты проверки" },
  other: { label: "Прочее" },
};

// Which stage owns a file travels with /api/status. Path rules stay in charge;
// this map only places what they do not recognise.
const OWNER_SECTIONS = {
  "short-drama": "project",
  "short-drama-novel-analyze": "analysis",
  "short-drama-develop": "project",
  "short-drama-write": "story",
  "short-drama-assets": "cast",
  "short-drama-image-prompts": "prompts",
  "short-drama-previs": "storyboard",
  "short-drama-storyboard": "storyboard",
  "short-drama-video-prompts": "prompts",
  "short-drama-produce": "production",
  "short-drama-edit": "production",
  "short-drama-breakdown": "project",
};

// Mirrors project_tool.py's EPISODE_ID_RE.
const EPISODE_ID = /^EP(?:[0-9]{3}|[1-9][0-9]{3,})$/;

// The eight things an episode can have, in the order the work runs.
const STAGES = [
  { key: "script", label: "Сценарий", doc: "剧本.md", name: "Сценарий" },
  { key: "settings", label: "Визуал", doc: "视觉设定.md", name: "Визуальные настройки" },
  { key: "board", label: "Раскадровка", doc: "分镜.md", name: "Раскадровка" },
  { key: "imgp", label: "Промпт фото", doc: "图片提示词.md", name: "Промпты изображений" },
  { key: "vidp", label: "Промпт видео", doc: "视频提示词.md", name: "Промпты видео" },
  { key: "cut", label: "Монтаж", doc: "剪辑单.md", name: "Монтажный лист" },
  { key: "film", label: "Видео", doc: "", name: "Видео" },
  { key: "review", label: "Проверка", doc: "", name: "Результаты проверки" },
];
const DOCUMENT_STAGES = STAGES.slice(0, 5);

// The episode workspace's views, in the stage bar's order.
const VIEWS = [
  { key: "", label: "Обзор" }, { key: "script", label: "Сценарий" }, { key: "settings", label: "Визуал" },
  { key: "board", label: "Раскадровка" }, { key: "prompts", label: "Промпты" }, { key: "film", label: "Видео" },
  { key: "review", label: "Проверка" },
];
const VIEW_DOCS = { script: "剧本.md", settings: "视觉设定.md", board: "分镜.md", film: "剪辑单.md", review: "review" };

// Ordered far to close. 中近景 is its own rung; the rhythm profile's 近景类
// is 近景、特写、大特写、细节 (the server marks each shot's `close`).
const SCALE_RUNG = { "远景": 1, "全景": 1, "中景": 2, "中近景": 3, "近景": 4, "特写": 5, "细节": 5, "大特写": 6 };

const SEVERITY_LABEL = { must: "Обязательно", should: "Рекомендуем", could: "Идея" };

const RHYTHM_FORM_LABELS = {
  motion_comic: "Анимированный комикс",
  anime_2d: "Китайская 2D-анимация",
  live_action: "Игровое кино",
  stylized_3d: "Стилизованная 3D-анимация",
  ink_wash: "Тушь и размывка",
  chibi: "Чиби",
};

function formatRhythmForm(form) {
  const raw = String(form ?? "").trim();
  if (!raw) return "";
  return RHYTHM_FORM_LABELS[raw.toLowerCase()] || raw;
}

function isEpisodeEmpty(row) {
  if (!row) return true;
  if (row.legacy) return false;
  const has = row.has || {};
  return !DOCUMENT_STAGES.some((stage) => has[stage.key]) && !has.cut && !has.film && !has.review;
}

function episodeDisplayTitle(row) {
  if (!row) return "Не начата";
  if (row.title) return row.title;
  if (row.legacy) return "Старый формат";
  return isEpisodeEmpty(row) ? "Не начата" : "Без названия";
}

function abbreviateSearchWhere(hit) {
  const raw = String(hit?.w ?? "").trim();
  if (!raw) return "";
  let m;
  if ((m = /^MOTION-(?:EP\d+-)?(\d+)$/i.exec(raw))) return `M${m[1]}`;
  if ((m = /^SHOT-(?:EP\d+-)?(\d+)$/i.exec(raw))) return `Кадр ${m[1]}`;
  if ((m = /^IMG-(?:EP\d+-)?(\d+)$/i.exec(raw))) return `Рис. ${m[1]}`;
  if ((m = /^MUSIC-(?:EP\d+-)?(\d+)$/i.exec(raw))) return `Музыка ${m[1]}`;
  if ((m = /^GROUP-(?:EP\d+-)?(\d+)$/i.exec(raw))) return `Группа ${m[1]}`;
  if (hit?.g === "镜头" && (m = /^(\d+)\b/.exec(raw))) return `Кадр ${m[1]}`;
  return ["设定", "审查"].includes(hit?.g) ? term(raw) : raw;
}

const COPYABLE_PROMPT_HEADINGS = new Set(["可复制提示词", "首帧提示词", "尾帧提示词", "Промпт для копирования", "Промпт первого кадра", "Промпт последнего кадра"]);
const IMAGE_SUFFIXES = new Set(["png", "jpg", "jpeg", "webp", "gif"]);
const VIDEO_SUFFIXES = new Set(["mp4", "webm", "mov"]);
const AUDIO_SUFFIXES = new Set(["wav", "mp3", "m4a", "aac", "flac", "opus"]);

const INTERNAL_KEY_PARTS = [
  "hash", "sha", "path", "ref", "src", "sources", "owner", "schema", "artifact",
  "authority", "lifecycle", "manifest", "checksum", "evidence", "transaction",
  "snapshot", "candidate", "reviewer", "verdict",
];
const INTERNAL_INLINE_VALUE_PATTERNS = [
  /\b[a-f0-9]{20,128}\b/gi,
  /\bshort-drama-[a-z0-9-]+\b/gi,
  /\b(?:[a-z][a-z0-9+.-]*:\/\/|file:)[^\s，。；、）》\]]*/gi,
  /(?:\.short-drama|серии|проверка|разработка|входные материалы|библия|решения|экспорт|операции|剧集|设定集|项目开发|输入|创作者决策|审查|交付|事务|episodes|bible|development|inputs|creator-decisions|reviews|delivery|transactions)[\\/][^\s，。；、）》\]]*/gi,
  /(?:^|[\s(（])(?:[/\\~]|\.\.?[/\\]|[a-z]:[/\\])[^\s，。；、）》\]]*/gi,
];
const INTERNAL_WHOLE_VALUE_PATTERNS = [
  /^(?:[^\\/]+[\\/])+(?:[^\\/]+\.(?:md|txt|jsonl?|ya?ml|mp4|mov|webm|png|jpe?g|webp))$/i,
  /^(?:[^\s\\/]+\\){2,}[^\s\\/]+$/,
];
const INTERNAL_VALUE_TOKENS = new Set([
  "absent", "in_progress", "materialized", "not_run", "pass_with_warnings",
  "not_requested", "provisional", "approve_with_notes", "not_evaluated",
  "delivered", "blocked", "candidate", "artifact", "snapshot", "transaction",
  "accepted", "rejected", "reject", "approve", "ready", "pending", "revise", "stale",
  "failed", "fail", "pass",
]);
const INTERNAL_EXACT_KEYS = new Set([
  "build_state", "validation_state", "creator_acceptance", "independent_review",
  "delivery_gate", "active_transaction", "last_action", "project_root", "project_id",
]);

const FILE_LABELS = {
  "readme.md": "О проекте", "creative-brief.md": "Творческий бриф", "story-engine.md": "Основа истории",
  "director-brief.md": "Режиссёрская экспликация", "adaptation-map.jsonl": "План адаптации", "series-arc.json": "Сюжетная арка",
  "episode-map.jsonl": "План серий", "characters.jsonl": "Персонажи", "looks.jsonl": "Образы",
  "locations.jsonl": "Локации", "location-views.jsonl": "Ракурсы", "props.jsonl": "Ключевой реквизит",
  "prop-states.jsonl": "Состояние реквизита", "episode-card.json": "Синопсис серии", "beats.jsonl": "События",
  "screenplay.md": "Сценарий", "剧本.md": "Сценарий", "视觉设定.md": "Визуальные настройки", "分镜.md": "Раскадровка",
  "图片提示词.md": "Промпты изображений", "视频提示词.md": "Промпты видео", "剪辑单.md": "Монтажный лист",
  "screenplay-index.jsonl": "Список сцен", "voice-record-sheet.jsonl": "Текст для озвучки",
  "occurrences.jsonl": "Появления в кадре", "decisions.jsonl": "Визуальные решения", "continuity.jsonl": "Непрерывность",
  "image-prompt-specs.jsonl": "План генерации изображений", "image-prompts.md": "Промпты изображений",
  "shots.jsonl": "Список кадров", "keyframes.jsonl": "Ключевые кадры", "keyframe-prompts.md": "Промпты ключевых кадров",
  "motion-specs.jsonl": "Движение камеры", "video-prompts.md": "Промпты видео",
};

// The server speaks a fixed English protocol; each known message becomes a
// sentence that also says what to do next.
const FAILURE_COPY = {
  "file changed since it was opened": "Файл изменился. Откройте его заново перед правкой.",
  "text file cannot be opened safely": "Не удалось открыть файл. Обновите страницу.",
  "text file cannot be replaced safely": "Не удалось сохранить файл. Обновите страницу.",
  "file is locked or not writable": "Файл занят или закрыт для записи. Закройте другие программы или проверьте права доступа.",
  "file is protected and read-only": "Файл защищён и доступен только для чтения.",
  "media file cannot be opened safely": "Не удалось открыть медиафайл. Обновите страницу.",
  "file type is not editable text": "Редактор не поддерживает этот тип файла.",
  "content exceeds file limit": "Слишком много текста для сохранения.",
  "file exceeds preview limit": "Текст слишком длинный для просмотра.",
  "media exceeds preview limit": "Медиафайл слишком большой для просмотра.",
  "path is not a file": "Файл не найден. Возможно, его переместили.",
  "media path is not a file": "Медиафайл не найден. Возможно, его переместили.",
  "project not found": "Проект не найден.",
  "episode not found": "Серия не найдена. Возможно, её переместили или переименовали.",
  "unknown episode": "Укажите номер серии в формате EP001.",
  "search query is too long": "Сократите поисковый запрос.",
  "project path changed during the save": "Во время сохранения путь к проекту изменился. Откройте проект заново.",
  "unsupported preview media": "Предпросмотр этого формата недоступен.",
  "request body is too large": "Слишком много данных для отправки.",
  "internal dashboard error": "Не удалось загрузить студию. Обновите страницу.",
  "invalid dashboard response": "Студия получила некорректные данные. Обновите страницу.",
};

// Переводим служебные значения только при выводе. Названия персонажей,
// реплики, промпты, ссылки и ключи в данных остаются авторскими.
const TERMS = new Map(Object.entries({
  "内": "ИНТ.", "外": "НАТ.", "内外": "ИНТ./НАТ.",
  "远景": "Дальний", "全景": "Общий", "中景": "Средний", "中近景": "По грудь",
  "近景": "Крупный", "特写": "Очень крупный", "细节": "Деталь", "大特写": "Сверхкрупный",
  "固定": "Без движения", "固定机位": "Без движения", "推近": "Наезд", "拉远": "Отъезд",
  "左移": "Влево", "右移": "Вправо", "上移": "Вверх", "下移": "Вниз",
  "起始帧": "Первый кадр", "结束帧": "Последний кадр", "首帧": "Первый кадр", "尾帧": "Последний кадр",
  "文生视频（不用参考图）": "Видео по тексту без референса", "文生视频": "Видео по тексту",
  "图生视频": "Видео по изображению", "首尾帧": "Первый и последний кадры",
  "待补参考图": "Нужен референс", "已写参考图": "Референс указан", "未写参考图": "Референс не указан",
  "连续性": "Непрерывность", "转场": "Переход", "画面文字": "Текст в кадре", "台词": "Реплики",
  "镜头": "Кадры", "剧本": "Сценарий", "剧本动作": "Действия", "分镜": "Раскадровка",
  "提示词": "Промпты", "配乐": "Музыка", "音效": "Звуки", "剪辑": "Монтаж", "审查": "Проверка",
  "设定": "Визуальные настройки", "视觉设定": "Визуальные настройки",
  "图片提示词": "Промпты изображений", "视频提示词": "Промпты видео", "剪辑单": "Монтажный лист",
  "人物": "Персонажи", "造型": "Образы", "地点": "Локации", "道具": "Реквизит",
  "本集造型": "Образ в серии", "本集状态": "Состояние в серии", "身份": "Роль",
  "角色": "Персонаж", "外观特征": "Внешность", "年龄": "Возраст", "性别": "Пол",
  "场景": "Сцена", "设备": "Техника", "制服": "Форма", "陈设": "Обстановка", "室内照明": "Освещение",
  "固定陈设": "Обстановка", "屏幕方向": "Направление в кадре", "变化": "Изменения",
  "机位侧": "Сторона камеры", "人物站位": "Позиции персонажей", "轴线": "Ось", "空间": "Пространство",
  "朝向": "Направление", "视线": "Взгляд", "方位": "Положение", "固定物": "Ориентиры",
  "必须改": "Обязательно", "建议改": "Рекомендуем", "可以更好": "Идея",
  "全集": "Вся серия", "成片": "Готовое видео", "审查意见": "Результаты проверки",
  "被删的强钩子": "Удалённые зацепки", "可以继续": "Можно продолжить",
  "需要修改": "Нужны правки", "可以继续，有建议": "Можно продолжить с учётом рекомендаций",
  "待补材料复核": "Нужны материалы для повторной проверки", "需要重做": "Нужно переделать",
  "缓推": "Медленный наезд", "缓拉": "Медленный отъезд", "跟拍": "Слежение", "摇镜": "Панорама",
}));

const term = (key) => TERMS.get(key) ?? key;
const plurals = new Intl.PluralRules("ru");
function amount(value, one, few, many) {
  const count = Number(value) || 0;
  const word = { one, few, many }[plurals.select(count)] || few;
  return `${count} ${word}`;
}
const shotsCount = (n) => amount(n, "кадр", "кадра", "кадров");
const scenesCount = (n) => amount(n, "сцена", "сцены", "сцен");
const seriesCount = (n) => amount(n, "серия", "серии", "серий");

const STAGE_ACTIONS = {
  script: "Написать сценарий", settings: "Описать визуальные настройки", board: "Сделать раскадровку",
  imgp: "Подготовить промпты изображений", vidp: "Подготовить промпты видео",
};

// В API документы по-прежнему имеют стабильные ключи. Для переходов из
// редактора и списка файлов распознаём оба варианта названия на диске.
const DOCUMENT_KEYS = new Map();
for (const stage of STAGES.filter((stage) => stage.doc)) {
  DOCUMENT_KEYS.set(stage.doc, stage.doc);
  DOCUMENT_KEYS.set(`${stage.name.toLowerCase()}.md`, stage.doc);
}
function documentKey(name) {
  const key = String(name || "").toLowerCase();
  return DOCUMENT_KEYS.get(key) || key;
}
function displayFilename(path) {
  const name = pathSegments(path).at(-1) || "";
  const doc = DOCUMENT_KEYS.get(name.toLowerCase());
  if (doc) return `${FILE_LABELS[doc]}.md`;
  return name.replace(/^(EP\d+)-审查\.md$/, "$1-Проверка.md");
}

function problemText(problem) {
  // Оставляем сведения о документе, кадре и способе восстановления.
  const text = String(problem || "");
  const raw = /^(.+?) 没有按结构读出来：([\s\S]*)。下面按原文显示。$/.exec(text);
  if (raw) {
    const doc = displayFilename(term(raw[1]));
    const detail = raw[2].replace(/场次标题格式不对（应为 [^）]+）：/, "Неверный заголовок сцены · ")
      .replace(/没有找到 .*这样的场次标题/, "Не найдены заголовки сцен")
      .replace(/没有找到 .*这样的设定条目/, "Не найдены визуальные настройки")
      .replace(/没有找到 .*这样的镜头/, "Не найдены кадры")
      .replace(/没有找到 .*这样的图片提示词条目/, "Не найдены промпты изображений")
      .replace(/没有找到 .*这样的视频提示词条目/, "Не найдены промпты видео")
      .replace(/没有读到可用的 .*$/, "Проверьте источник, вход, выход и длительность каждого фрагмента")
      .replace("格式和约定不一致", "Неверный формат");
    return `${doc} · ${detail}. Показан исходный текст.`;
  }
  return text.replace(/^视频提示词\.md：/, "Промпты видео · ")
    .replace(" 未并入复制队列（", " не входит в очередь копирования (")
    .replace("），按逐镜显示", "). Кадры показаны отдельно.")
    .replace(" 的成员在视频提示词里不相邻或顺序不对，按逐镜显示", " · нарушен порядок или соседство промптов. Кадры показаны отдельно.")
    .replace(" 的成员 ", " · ").replace(" 在分镜里没有对应镜头，按逐镜显示", " · нет совпадений в раскадровке. Кадры показаны отдельно.")
    .replace(" 标题重复，按逐镜显示", " · повторяется заголовок. Кадры показаны отдельно.")
    .replace(" 仍有待补参考图，按逐镜显示", " · нужны референсы. Кадры показаны отдельно.")
    .replace("没有成员", "нет кадров");
}


/* ================================================================ pure helpers */

function friendlyFailure(message) {
  return FAILURE_COPY[String(message || "").trim()] || String(message || "");
}

function creatorTitle(title) {
  return typeof title === "string" && title.trim() ? title.trim() : "Сериал без названия";
}

function pathSegments(path) {
  return String(path || "").split("/").filter(Boolean);
}

function ownerSection(path, ownership) {
  const owner = ownership?.[path];
  return owner ? OWNER_SECTIONS[owner] || null : null;
}

function creatorSection(path, ownership = null) {
  const parts = pathSegments(path);
  const first = parts[0] || "";
  const lowerFirst = first.toLowerCase();
  const filename = documentKey(parts.at(-1));
  if (["reviews", "审查", "проверка"].includes(lowerFirst) && /-(?:审查|проверка)\.md$/.test(filename)) return "review";
  if (!parts.length || HIDDEN_ROOTS.has(first) || HIDDEN_ROOTS.has(lowerFirst)) return null;
  if (HIDDEN_FILES.has(filename)) return null;
  if (parts.length === 1) {
    if (filename === "readme.md") return "project";
    return ownerSection(path, ownership) || "other";
  }
  const root = ROOT_ROLES[first] || ROOT_ROLES[lowerFirst];
  if (parts[1] === "source-analysis") return "analysis";
  if (root === "sources" || root === "project") return root;
  if (root === "bible") return "cast";
  if (root !== "episodes") return ownerSection(path, ownership) || "other";
  const area = (parts[2] || "").toLowerCase();
  if (["production", "制作成果", "материалы"].includes(area)) return "production";
  if (filename === "视觉设定.md") return "cast";
  if (filename === "分镜.md") return "storyboard";
  if (["图片提示词.md", "视频提示词.md"].includes(filename)) return "prompts";
  if (filename === "剧本.md") return "story";
  if (filename === "剪辑单.md") return "production";
  if (/prompts?\.(?:md|jsonl?)$/i.test(filename) || filename.includes("prompt")) return "prompts";
  if (["assets", "资产"].includes(area)) return "visual";
  if (["storyboard", "分镜"].includes(area)) return "storyboard";
  return "story";
}

function creatorProjection(value) {
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (INTERNAL_VALUE_TOKENS.has(normalized) || INTERNAL_WHOLE_VALUE_PATTERNS.some((pattern) => pattern.test(value.trim()))) return undefined;
    let cleaned = value;
    for (const pattern of INTERNAL_INLINE_VALUE_PATTERNS) cleaned = cleaned.replace(pattern, "");
    cleaned = cleaned.replace(/\s{2,}/g, " ").replace(/\s+([，。；、])/g, "$1").trim();
    return cleaned || undefined;
  }
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(creatorProjection).filter((item) => item !== undefined);
  const projected = {};
  for (const [key, raw] of Object.entries(value)) {
    const normalized = String(key)
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .toLowerCase()
      .replace(/[^a-z0-9а-яё一-鿿]+/g, "_")
      .replace(/^_+|_+$/g, "");
    const keyParts = normalized.split("_").filter(Boolean);
    if (INTERNAL_EXACT_KEYS.has(normalized) || INTERNAL_KEY_PARTS.some((part) => keyParts.includes(part))) continue;
    const child = creatorProjection(raw);
    if (child !== undefined) projected[key] = child;
  }
  return projected;
}

function valueIs(axis, wanted) {
  if (typeof axis === "string") return axis === wanted;
  return Boolean(axis && typeof axis === "object" && Number(axis[wanted]) > 0);
}

function axisOnly(axis, allowed) {
  if (typeof axis === "string") return allowed.includes(axis);
  if (!axis || typeof axis !== "object") return false;
  const active = Object.entries(axis).filter(([, count]) => Number(count) > 0).map(([value]) => value);
  return active.length > 0 && active.every((value) => allowed.includes(value));
}

function hasTrackedArtifactState(axis) {
  if (typeof axis === "string") return Boolean(axis.trim());
  return Boolean(axis && typeof axis === "object" && Object.values(axis).some((count) => Number(count) > 0));
}

function episodeSeriesStatus(rows) {
  const active = (Array.isArray(rows) ? rows : []).filter((row) => row && !row.legacy);
  if (!active.length) return ["В работе", "neutral"];
  const steps = active.map((row) => ({ row, next: nextFor(row) }));
  if (steps.some((item) => item.next.kind === "fix")) return ["Нужны правки", "danger"];
  if (steps.every((item) => item.next.kind === "done")) return ["Можно экспортировать", "success"];
  if (
    steps.some((item) => item.row.has?.review && reviewNeedsAttention(item.row))
    || steps.every((item) => item.next.kind === "review")
  ) return ["Ждёт подтверждения", "warning"];
  return ["В работе", "neutral"];
}

function creatorStatus(lifecycle, recovery = null, rows = null) {
  if (lifecycle && typeof lifecycle === "object") {
    const simple = lifecycle.artifact_state;
    if (hasTrackedArtifactState(simple)) {
      if (valueIs(simple, "revise")) return ["Нужны правки", "danger"];
      if (valueIs(simple, "update_needed")) return ["Нужно обновить", "warning"];
      if (valueIs(simple, "needs_confirmation")) return ["Ждёт подтверждения", "warning"];
      if (axisOnly(simple, ["approved"])) return ["Можно экспортировать", "success"];
      if (valueIs(simple, "accepted") || valueIs(simple, "approved")) return ["Принято", "success"];
      return ["В работе", "neutral"];
    }
    const hasLegacyAxes = [
      "build_state", "validation_state", "creator_acceptance", "independent_review", "delivery_gate",
    ].some((key) => lifecycle[key] !== undefined);
    if (hasLegacyAxes || recovery?.needed) {
      if (
        valueIs(lifecycle.build_state, "failed") || valueIs(lifecycle.build_state, "fail") ||
        valueIs(lifecycle.validation_state, "failed") || valueIs(lifecycle.validation_state, "fail") ||
        valueIs(lifecycle.creator_acceptance, "rejected") || valueIs(lifecycle.independent_review, "rejected") ||
        valueIs(lifecycle.independent_review, "reject") || valueIs(lifecycle.independent_review, "revise")
      ) return ["Нужны правки", "danger"];
      if (recovery?.needed) return ["Нужно обновить", "warning"];
      if (valueIs(lifecycle.build_state, "stale")) return ["Нужно обновить", "warning"];
      if (valueIs(lifecycle.creator_acceptance, "pending")) return ["Ждёт подтверждения", "warning"];
      const accepted = axisOnly(lifecycle.creator_acceptance, ["accepted"]);
      const reviewed = axisOnly(lifecycle.independent_review, ["approve", "approve_with_notes", "pass"]);
      const ready = axisOnly(lifecycle.delivery_gate, ["ready", "delivered"]);
      const built = lifecycle.build_state === undefined || axisOnly(lifecycle.build_state, ["materialized"]);
      const valid = lifecycle.validation_state === undefined || axisOnly(lifecycle.validation_state, ["pass", "pass_with_warnings"]);
      if (accepted && reviewed && ready && built && valid) return ["Можно экспортировать", "success"];
      const unfinished =
        valueIs(lifecycle.build_state, "absent") || valueIs(lifecycle.build_state, "in_progress") ||
        valueIs(lifecycle.validation_state, "not_run") || valueIs(lifecycle.independent_review, "not_requested") ||
        valueIs(lifecycle.independent_review, "provisional") || valueIs(lifecycle.delivery_gate, "not_evaluated") ||
        valueIs(lifecycle.delivery_gate, "blocked");
      if (accepted && unfinished) return ["Принято", "neutral"];
      if (accepted) return ["Принято", "success"];
      return ["В работе", "neutral"];
    }
  }
  return episodeSeriesStatus(rows);
}

function mediaKind(fileOrPath) {
  const path = typeof fileOrPath === "string" ? fileOrPath : fileOrPath?.path;
  const suffix = String(path || "").split(".").at(-1).toLowerCase();
  if (IMAGE_SUFFIXES.has(suffix)) return "image";
  if (VIDEO_SUFFIXES.has(suffix)) return "video";
  if (AUDIO_SUFFIXES.has(suffix)) return "audio";
  return "media";
}

function formatBytes(value) {
  const bytes = Number(value) || 0;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

function savedContentIsCurrent(submitted, current) {
  return submitted === current;
}

// IDs such as SHOT-EP001-001 are how the documents cite one another, so an
// unmapped name is shown as written: same case, same hyphens.
function fileLabel(path) {
  const name = pathSegments(path).at(-1) || "Документ";
  return FILE_LABELS[documentKey(name)] || displayFilename(name).replace(/\.(md|jsonl?|txt)$/i, "");
}

function episodeName(path) {
  const parts = pathSegments(path);
  const root = ROOT_ROLES[parts[0]] || ROOT_ROLES[(parts[0] || "").toLowerCase()];
  if (root === "episodes") return parts[1] || "";
  if (creatorSection(path) !== "review") return "";
  const subject = /^(.+)-(?:审查|Проверка)\.md$/i.exec(parts.at(-1))?.[1] || "";
  return EPISODE_ID.test(subject) ? subject : "";
}

function creatorEditable(file) {
  // Mirrors the server's TEXT_EXTENSIONS; the server rejects invalid JSON on save.
  return Boolean(file?.writable && /\.(md|txt|srt|ass|json|jsonl)$/i.test(file.path));
}

const fmt = (seconds) => {
  const total = Math.round(Number(seconds) || 0);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};
const pct = (share) => `${Math.round((Number(share) || 0) * 100)}%`;
const num = (value) => String(+Number(value || 0).toFixed(2));
const sceneShort = (id) => String(id || "").replace(/^.*-/, "");

/** Parse `#/EP001/board/SHOT-EP001-011?scene=…` into what to show. */
function parseRoute(hash) {
  const raw = String(hash || "").replace(/^#\/?/, "");
  const [path, query] = raw.split("?");
  const parts = path.split("/").filter(Boolean).map((part) => { try { return decodeURIComponent(part); } catch (_error) { return part; } });
  const q = new URLSearchParams(query || "");
  if (parts[0] && EPISODE_ID.test(parts[0])) return { page: "episode", ep: parts[0], view: parts[1] || "", arg: parts[2] || null, q };
  if (["files", "file", "edit"].includes(parts[0])) return { page: parts[0], ep: null, view: "", arg: null, q };
  return { page: "overview", ep: null, view: "", arg: null, q };
}

/** Куда ведёт «Назад» из редактора документа. */
function viewForPath(path) {
  const parts = pathSegments(path);
  const name = documentKey(parts.at(-1));
  const episode = episodeName(path);
  if (!episode) return "#/";
  if (/-(?:审查|проверка)\.md$/.test(name)) return `#/${episode}/review`;
  const view = { "剧本.md": "script", "视觉设定.md": "settings", "分镜.md": "board", "图片提示词.md": "prompts/image", "视频提示词.md": "prompts/video", "剪辑单.md": "film" }[name];
  return view ? `#/${episode}/${view}` : `#/${episode}`;
}

/* A fence opens with up to three spaces of indent (CommonMark), the same rule
   the checker uses; four spaces is an indented code line, not a fence. */
const FENCE_OPEN = /^[ \t]{0,3}(`{3,}|~{3,})/;
const fenceClose = (marker) => new RegExp(`^[ \\t]{0,3}${marker[0]}{${marker.length},}[ \\t]*$`);

function reviewPassed(row, review = null) {
  if (!row?.has?.review) return false;
  if (Number(row?.review?.must) > 0) return false;
  if (review && Array.isArray(review.findings) && review.findings.some((item) => item.sev === "must")) return false;
  const tone = review?.verdictTone ?? row?.reviewTone;
  if (tone !== undefined && tone !== null) return tone === "ok";
  return true;
}

function reviewNeedsAttention(row, review = null) {
  return Boolean(row?.has?.review) && !reviewPassed(row, review);
}

/** The next thing an episode needs, as a sentence to hand to the assistant. */
function nextFor(row) {
  const id = row.id;
  if (row.legacy) return { kind: "legacy", rank: 6, text: "Открыть исходники", detail: "Серия в старом формате. Доступны только исходные файлы.", ask: "", href: `#/${id}` };
  const must = row.must || [];
  if (must.length) {
    const ids = must.map((item) => item.id).join(", ");
    return {
      kind: "fix", rank: 0, text: `Обязательные правки · ${must.length}`, detail: must[0].title,
      ask: `В серии ${id} сначала внеси обязательные правки по результатам проверки (${ids}).`, href: `#/${id}/review`,
    };
  }
  if (row.has.review && row.reviewTone === "bad") {
    const redo = row.reviewKind === "redo";
    return {
      kind: "fix", rank: 0,
      text: redo ? "Переделать серию" : "Внести правки",
      detail: term(row.reviewLabel) || (redo ? "Нужно переделать" : "Нужны правки"),
      ask: redo ? `Переделай серию ${id} по итогам проверки.` : `Исправь серию ${id} по замечаниям из проверки.`,
      href: `#/${id}/review`,
    };
  }
  const skipImgp = Boolean(row.has.vidp || row.has.cut || row.has.film);
  const started = DOCUMENT_STAGES.some((stage) => row.has[stage.key]) || skipImgp;
  const missing = DOCUMENT_STAGES.find((stage) => !row.has[stage.key] && !(stage.key === "imgp" && skipImgp));
  if (missing) {
    return {
      kind: started ? "write" : "start", rank: started ? 1 : 5, text: STAGE_ACTIONS[missing.key],
      ask: `Подготовь для серии ${id} файл «${missing.name}.md».`, href: `#/${id}`,
    };
  }
  if (!row.has.cut) return { kind: "cut", rank: 2, text: "Составить монтажный лист после генерации", ask: `Составь монтажный лист для серии ${id}.`, href: `#/${id}/film` };
  if (!row.has.film) return { kind: "render", rank: 3, text: "Собрать видео по монтажному листу", ask: `Собери видео серии ${id} по монтажному листу.`, href: `#/${id}/film` };
  if (!row.has.review) return { kind: "review", rank: 4, text: "Проверить серию", ask: `Проверь серию ${id}.`, href: `#/${id}` };
  if (!reviewPassed(row)) {
    const provisional = row.reviewKind === "recheck";
    return {
      kind: "review", rank: 4,
      text: provisional ? "Собрать материалы и проверить снова" : "Подтвердить результаты проверки",
      detail: term(row.reviewLabel) || "Требуется подтверждение",
      ask: provisional ? `Добавь недостающие материалы для серии ${id} и проведи повторную проверку.` : `Сверь результаты проверки серии ${id}.`,
      href: `#/${id}/review`,
    };
  }
  return { kind: "done", rank: 8, text: "Можно экспортировать", ask: `Экспортируй все производственные материалы серии ${id}.`, href: `#/${id}` };
}

/** Up to three next steps across the series: must-fix, then the first missing document, then editing. */
function seriesTodos(rows, limit = 3) {
  return rows
    .map((row, order) => ({ row, order, next: nextFor(row) }))
    .filter((item) => item.next.kind !== "done")
    .sort((a, b) => a.next.rank - b.next.rank || a.order - b.order)
    .slice(0, limit);
}

/** A gauge: is the measured value inside what the accepted profile allows? */
function rhythmChecks(metrics, profile, target) {
  const checks = [];
  if (target != null && metrics?.shots) {
    checks.push({ key: "seconds", label: "Длительность серии", value: metrics.seconds, unit: " с", rule: "Цель", goal: target, ok: null });
  }
  if (profile?.target_avg_shot_seconds != null && metrics?.avg != null) {
    checks.push({ key: "avg", label: "Средний кадр", value: metrics.avg, unit: " с", rule: "Цель", goal: profile.target_avg_shot_seconds, ok: null });
  }
  if (profile?.close_shot_share_min != null && metrics?.close != null) {
    checks.push({ key: "close", label: "Крупные планы", value: metrics.close, share: true, rule: "Минимум", goal: profile.close_shot_share_min, ok: metrics.close >= profile.close_shot_share_min });
  }
  if (profile?.vo_share_max != null && metrics?.vo != null) {
    checks.push({ key: "vo", label: "Закадровая речь", value: metrics.vo, share: true, rule: "Максимум", goal: profile.vo_share_max, ok: metrics.vo <= profile.vo_share_max });
  }
  return checks;
}

function rhythmProfileRows(profile) {
  if (!profile) return [];
  const rows = [];
  if (profile.form != null && profile.form !== "") rows.push(["Формат", formatRhythmForm(profile.form)]);
  if (profile.first_hook_seconds != null) rows.push(["Первая зацепка до", `${num(profile.first_hook_seconds)} с`]);
  if (profile.target_avg_shot_seconds != null) rows.push(["Средняя длина кадра", `${num(profile.target_avg_shot_seconds)} с`]);
  if (profile.close_shot_share_min != null) rows.push(["Минимум крупных планов", pct(profile.close_shot_share_min)]);
  if (profile.vo_share_max != null) rows.push(["Максимум закадровой речи", pct(profile.vo_share_max)]);
  if (profile.beat_interval_seconds_max != null) rows.push(["Макс. интервал между акцентами", `${num(profile.beat_interval_seconds_max)} с`]);
  if (profile.opposed_reversals_per_episode_min != null) rows.push(["Мин. поворотов за серию", `${profile.opposed_reversals_per_episode_min}`]);
  if (profile.end_on_peak != null) rows.push(["Финал на пике", profile.end_on_peak ? "Да" : "Нет"]);
  if (profile.reprise_previous_last_beat != null) rows.push(["Подхват финала прошлой серии", profile.reprise_previous_last_beat ? "Да" : "Нет"]);
  if (profile.first_major_payoff_by_episode != null) rows.push(["Первая развязка не позднее", `серии ${profile.first_major_payoff_by_episode}`]);
  return rows;
}

/** Subtitles the cut list quotes verbatim: the only line-to-shot link trusted. */
function lineShots(cuts) {
  const map = new Map();
  for (const cut of (cuts || []).filter((item) => item.shot)) {
    for (const sub of cut.subs) if (!map.has(squash(sub.text))) map.set(squash(sub.text), cut.shot);
    for (const text of cut.texts) for (const item of text.items) if (!map.has(squash(item))) map.set(squash(item), cut.shot);
  }
  return map;
}
const squash = (text) => String(text || "").replace(/\s/g, "");
function lineShot(map, text) {
  const key = squash(text);
  if (map.has(key)) return map.get(key);
  for (const [line, shot] of map) if (line && key.includes(line)) return shot;
  return null;
}

/* ================================================================ Markdown */

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(text, className, action) {
  const node = element("button", className, text);
  node.onclick = action;
  return node;
}

function appendInlineText(node, text) {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).filter(Boolean);
  for (const token of tokens) {
    if (token.startsWith("`") && token.endsWith("`")) node.append(element("code", "", token.slice(1, -1)));
    else if (token.startsWith("**") && token.endsWith("**")) node.append(element("strong", "", token.slice(2, -2)));
    else node.append(document.createTextNode(token));
  }
}

// What a copy button copies is the block's source text -- quote markers
// removed, lines joined by newlines -- not the rendering.
function copyablePrompt(block) {
  const wrapper = element("div", "copy-block");
  const control = button("Копировать", "copy-button", () => copyPrompt(control, block));
  control.type = "button";
  control.dataset.copyText = "";
  wrapper.append(block, control);
  return { wrapper, control };
}

async function writeClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_error) {
    const scratch = element("textarea", "clipboard-scratch");
    scratch.value = text;
    scratch.setAttribute("readonly", "");
    document.body.append(scratch);
    scratch.select();
    let copied = false;
    try { copied = document.execCommand("copy"); } catch (_ignored) { copied = false; }
    scratch.remove();
    return copied;
  }
}

async function copyPrompt(control, block) {
  const copied = await writeClipboard(control.dataset.copyText);
  control.focus({ preventScroll: true });
  if (copied) {
    control.textContent = "Скопировано";
    control.dataset.state = "copied";
    setTimeout(() => { control.textContent = "Копировать"; delete control.dataset.state; }, 1600);
    return;
  }
  const range = document.createRange();
  range.selectNodeContents(block);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
  toast("Промпт выделен. Скопируйте его с помощью ⌘/Ctrl + C.");
}

function renderMarkdown(content) {
  const normalized = String(content || "").replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
  const fragment = document.createDocumentFragment();
  let list = null;
  let listKind = null;
  let fence = null;
  // Consecutive `>` lines are one blockquote: a copyable prompt is written that way on purpose.
  let quoteNode = null;
  let copyable = false;
  let quoteCopy = null;
  // Markdown comments hold creator notes; closed ones are dropped, an
  // unterminated one is rendered verbatim rather than eating the document.
  let comment = null;
  const closeList = () => { list = null; listKind = null; };
  const closeQuote = () => { quoteNode = null; quoteCopy = null; };
  const paragraph = (text) => {
    const node = element("p");
    appendInlineText(node, text);
    fragment.append(node);
  };
  const appendQuoteLine = (text) => {
    if (quoteNode) quoteNode.append(element("br"));
    else {
      quoteNode = element("blockquote");
      if (copyable) {
        const { wrapper, control } = copyablePrompt(quoteNode);
        quoteCopy = { control, lines: [] };
        fragment.append(wrapper);
      } else {
        fragment.append(quoteNode);
      }
    }
    appendInlineText(quoteNode, text);
    if (quoteCopy) {
      quoteCopy.lines.push(text);
      quoteCopy.control.dataset.copyText = quoteCopy.lines.join("\n");
    }
  };
  const codeBlock = (lines) => {
    const pre = element("pre", "code-block");
    pre.append(element("code", "", lines.join("\n")));
    if (!copyable) { fragment.append(pre); return; }
    const { wrapper, control } = copyablePrompt(pre);
    control.dataset.copyText = lines.join("\n");
    fragment.append(wrapper);
  };
  for (let line of normalized.split("\n")) {
    if (fence !== null) {
      if (fence.closeRe.test(line)) { codeBlock(fence.lines); fence = null; } else fence.lines.push(line);
      continue;
    }
    if (comment !== null) {
      const closeAt = line.indexOf("-->");
      if (closeAt === -1) { comment.push(line); continue; }
      comment = null;
      line = line.slice(closeAt + 3);
      if (!line.trim()) { closeQuote(); continue; }
    }
    const fenceOpen = FENCE_OPEN.exec(line);
    if (fenceOpen) {
      closeList();
      closeQuote();
      fence = { closeRe: fenceClose(fenceOpen[1]), lines: [] };
      continue;
    }
    if (copyable) {
      const copyQuote = /^>\s?(.*)$/.exec(line);
      if (copyQuote) {
        closeList();
        appendQuoteLine(copyQuote[1]);
        continue;
      }
    }
    let stripped = line;
    for (let previous = null; previous !== stripped;) {
      previous = stripped;
      stripped = stripped.replace(/<!--[\s\S]*?-->/g, "");
    }
    const openAt = stripped.indexOf("<!--");
    if (openAt !== -1) {
      closeList();
      closeQuote();
      const before = stripped.slice(0, openAt);
      if (before.trim()) paragraph(before);
      comment = [stripped.slice(openAt)];
      continue;
    }
    if (stripped !== line) {
      if (!stripped.trim()) { if (!quoteCopy) closeQuote(); continue; }
      line = stripped;
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      closeList();
      closeQuote();
      const node = element(`h${heading[1].length}`);
      appendInlineText(node, heading[2]);
      fragment.append(node);
      copyable = COPYABLE_PROMPT_HEADINGS.has(heading[2].trim());
      continue;
    }
    const bullet = /^[-*]\s+(.+)$/.exec(line);
    const ordered = /^\d+[.)]\s+(.+)$/.exec(line);
    if (bullet || ordered) {
      closeQuote();
      const kind = bullet ? "ul" : "ol";
      if (!list || listKind !== kind) { list = element(kind); listKind = kind; fragment.append(list); }
      const node = element("li");
      appendInlineText(node, (bullet || ordered)[1]);
      list.append(node);
      continue;
    }
    closeList();
    if (!line.trim()) { if (!quoteCopy) closeQuote(); continue; }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      appendQuoteLine(quote[1]);
      continue;
    }
    closeQuote();
    paragraph(line);
  }
  if (comment !== null) for (const line of comment) paragraph(line);
  if (fence !== null && fence.lines.length) codeBlock(fence.lines);
  return fragment;
}

// A half-written file must still preview: one truncated record from an
// interrupted agent run should not hide every valid record around it.
function readJsonLines(content) {
  return String(content || "").replace(/^\ufeff/, "").replace(/\r\n?/g, "\n").split("\n").map((line, index) => ({ line: index + 1, text: line.trim() })).filter((row) => row.text).map((row) => {
    try { return { line: row.line, record: JSON.parse(row.text) }; }
    catch (error) { return { line: row.line, error: error.message, text: row.text }; }
  });
}

function friendlyKey(key) {
  const labels = {
    id: "Номер", name: "Имя", title: "Заголовок", description: "Описание", summary: "Кратко",
    character: "Персонаж", character_id: "Номер персонажа", location: "Локация", location_id: "Номер локации",
    dialogue: "Реплика", action: "Действие", prompt: "Промпт", role: "Роль", type: "Тип",
    episode_id: "Серия", scene_id: "Сцена", shot_id: "Кадр", beat_id: "Событие",
    objective: "Цель", conflict: "Конфликт", turn: "Поворот", emotion: "Эмоция", relationship: "Отношения",
    costume: "Костюм", prop: "Реквизит", props: "Реквизит", lighting: "Свет", camera: "Камера",
    composition: "Композиция", duration: "Длительность", start_boundary: "Начало кадра", end_boundary: "Конец кадра",
    boundary_role: "Позиция в кадре", continuity_state: "Непрерывность", notes: "Заметки", value: "Содержание",
  };
  const normalized = String(key).toLowerCase().replace(/-/g, "_");
  if (labels[normalized]) return labels[normalized];
  if (/[一-鿿]/.test(String(key))) return String(key).replace(/[_-]/g, " ");
  return String(key).replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim() || "Дополнительно";
}

function appendStructuredValue(node, value) {
  if (Array.isArray(value)) {
    if (!value.length) { node.textContent = "—"; return; }
    const list = element("ul");
    for (const item of value) { const row = element("li"); appendStructuredValue(row, item); list.append(row); }
    node.append(list);
    return;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value);
    if (!entries.length) { node.textContent = "—"; return; }
    const list = element("dl");
    for (const [key, child] of entries) {
      const detail = element("dd");
      appendStructuredValue(detail, child);
      list.append(element("dt", "", friendlyKey(key)), detail);
    }
    node.append(list);
    return;
  }
  node.textContent = value === null || value === "" ? "—" : String(value);
}

function structuredCard(value, index) {
  const card = element("article", "structured-card");
  const projected = creatorProjection(value);
  if (projected === undefined || projected === null || typeof projected !== "object") {
    card.append(element("p", "", projected === undefined ? "Пока здесь пусто" : String(projected)));
    return card;
  }
  if (index !== null) card.append(element("span", "record-number", `Запись ${index + 1}`));
  const list = element("dl");
  for (const [key, raw] of Object.entries(projected)) {
    const isComplex = Array.isArray(raw) || (raw && typeof raw === "object") || String(raw ?? "").length > 48;
    const item = element("div", isComplex ? "sc-item wide" : "sc-item");
    const detail = element("dd");
    appendStructuredValue(detail, raw);
    item.append(element("dt", "", friendlyKey(key)), detail);
    list.append(item);
  }
  if (!list.childNodes.length) {
    const item = element("div", "sc-item wide");
    item.append(element("dt", "", "Содержание"), element("dd", "", "Пока здесь пусто"));
    list.append(item);
  }
  card.append(list);
  return card;
}

function renderDocument(path, content) {
  const host = element("div", "doc");
  try {
    if (/\.md$/i.test(path)) host.append(renderMarkdown(content));
    else if (/\.json$/i.test(path)) host.append(structuredCard(JSON.parse(content), null));
    else if (/\.jsonl$/i.test(path)) {
      readJsonLines(content)
        .filter((row) => !(row.record && typeof row.record === "object" && row.record.record_type === "sources"))
        .forEach((row, index) => host.append(row.error
          ? element("p", "preview-warning", `Запись ${row.line} не завершена. Просмотр недоступен.`)
          : structuredCard(row.record, index)));
    } else host.append(element("pre", "", content));
  } catch (_error) {
    host.replaceChildren(element("p", "preview-warning", "Запись не завершена. Просмотр недоступен."));
  }
  return host;
}

/* ================================================================ icons */

const IC = {
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  left: '<path d="m14.5 6-6 6 6 6"/>', right: '<path d="m9.5 6 6 6-6 6"/>', down: '<path d="m6 9.5 6 6 6-6"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>', check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>',
  edit: '<path d="M4.5 19.5h4l10-10a2.1 2.1 0 0 0-4-4l-10 10v4Z"/><path d="m13.5 6.5 4 4"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M2.5 12h2M19.5 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z"/>',
  play: '<path d="M8 5.5v13l10.5-6.5L8 5.5Z"/>',
  voice: '<path d="M12 4.5a3 3 0 0 0-3 3v4a3 3 0 0 0 6 0v-4a3 3 0 0 0-3-3Z"/><path d="M6 11.5a6 6 0 0 0 12 0M12 17.5v2.5"/>',
  sfx: '<path d="M5 13v-2M9 16V8M13 19V5M17 16V8M21 13v-2"/>',
  text: '<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="M8 10h8M8 14h5"/>',
  lock: '<rect x="5.5" y="10.5" width="13" height="9" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  alert: '<path d="M12 4 2.8 19.5h18.4L12 4Z"/><path d="M12 10v4.5M12 17.2v.3"/>',
  film: '<rect x="4.5" y="3.5" width="15" height="17" rx="2"/><path d="M4.5 8h15M4.5 16h15M9 3.5v4.5M15 3.5v4.5M9 16v4.5M15 16v4.5"/>',
  place: '<path d="M12 20.5s-6-5.2-6-10a6 6 0 0 1 12 0c0 4.8-6 10-6 10Z"/><circle cx="12" cy="10.5" r="2.2"/>',
  prop: '<path d="M7 7.5h10l-1 12H8l-1-12Z"/><path d="M9.5 7.5V5.5h5v2"/>',
  person: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5c1.2-3.4 3.9-5 7-5s5.8 1.6 7 5"/>',
  list: '<path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  doc: '<path d="M7 3.5h7l4 4v13H7z"/><path d="M14 3.5v4h4M9.5 12h6M9.5 15.5h6"/>',
  media: '<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="m10 9.5 4.5 2.5-4.5 2.5z"/>',
};
const icon = (name, cls = "i") => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${IC[name] || ""}</svg>`;
const fillIcon = (name) => icon(name, "i fill");
const ZENSTORY_MARK_SVG = '<svg class="zs-logo-mark" viewBox="0 0 32 32" width="26" height="26" fill="none" aria-hidden="true"><g fill="currentColor"><path d="M4.5 8.4c4.6-.9 8.5.4 11.8 4.2-4.4-.3-8.2 1.2-11.7 4.4l-.1-8.6Z"/><path d="M16.3 12.6c3.7-1.8 7.6-2.5 11.2-2.5v13.8c-3.7-.7-7.8.2-11.7 3.2 1.6-5.8 1.7-10.6.5-14.5Z"/><path d="M16.3 12.6c-3.5 2.7-6.5 6.2-8.2 11.3 2.7-2.2 5.5-3.3 8.5-3.2 1.8.1 3.4.7 4.9 1.8-1.5-3.7-3.1-7-5.2-9.9Z"/></g><path class="zs-logo-star" d="M24.5 2.7c.7 2.7 1.8 3.8 4.5 4.5-2.7.7-3.8 1.8-4.5 4.5-.7-2.7-1.8-3.8-4.5-4.5 2.7-.7 3.8-1.8 4.5-4.5Z"/></svg>';
const STAGE_VIEW = {
  script: "script",
  settings: "settings",
  board: "board",
  imgp: "prompts/image",
  vidp: "prompts/video",
  cut: "film",
  film: "film",
  review: "review",
};

/* ================================================================ state */

const S = {
  apiBase: "",
  projects: [],
  project: null,
  series: null,
  tree: null,
  status: null,
  episodes: new Map(),
  revision: null,
  pollTimer: null,
  refreshInFlight: false,
  syncHintTimer: null,
  blockingOpen: false,
  theme: local.get("theme", "auto"),
  layout: local.get("layout", "cards"),
  reviewFilter: "all",
  copied: new Set(),
  edit: null,
  lastHash: "",
  projectSequence: 0,
  renderSequence: 0,
  pendingLine: null,
  palette: { sel: 0, items: [], scope: "ep", timer: null, sequence: 0 },
};

async function api(path, options) {
  const requestPath = S.apiBase && path.startsWith("/api/") ? `${S.apiBase}${path}` : path;
  const response = await fetch(requestPath, options);
  let data;
  try { data = await response.json(); } catch (_error) { throw new Error("invalid dashboard response"); }
  if (!response.ok) {
    const error = new Error((data && data.error) || `HTTP ${response.status}`);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

async function establishSession() {
  const raw = location.hash.startsWith("#") ? location.hash.slice(1) : "";
  const token = raw && !raw.startsWith("/") ? raw : "";
  const storageKey = "shortDramaApiBase";
  if (!token) {
    try { S.apiBase = sessionStorage.getItem(storageKey) || ""; } catch (_error) { S.apiBase = ""; }
    return;
  }
  const response = await fetch("/api/session", { method: "POST", headers: { "X-Short-Drama-Token": token } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  if (typeof data.apiBase !== "string" || !data.apiBase.startsWith("/_short_drama/")) throw new Error("Некорректные данные локального сеанса");
  S.apiBase = data.apiBase;
  try { sessionStorage.setItem(storageKey, S.apiBase); } catch (_error) { /* private window */ }
  history.replaceState(null, "", `${location.pathname}${location.search}#/`);
}

const query = (params) => new URLSearchParams(params).toString();
const mediaUrl = (path) => `${S.apiBase}/api/media/content?${query({ project: S.project, path })}`;

function flatten(nodes, out = []) {
  for (const node of nodes || []) {
    if (node.type === "directory") flatten(node.children, out);
    else out.push(node);
  }
  return out;
}

async function loadProject(id) {
  const sequence = ++S.projectSequence;
  const [series, tree] = await Promise.all([
    api(`/api/series?${query({ project: id })}`),
    api(`/api/tree?${query({ project: id })}`),
  ]);
  if (sequence !== S.projectSequence) return false;
  S.project = id;
  S.series = series;
  S.tree = tree;
  S.files = flatten(tree.tree);
  S.episodes = new Map();
  S.revision = null;
  S.status = null;
  S.copied = new Set(local.get(`copied.${id}`, []));
  local.set("project", id);
  if (hasTrackedArtifactState(series?.lifecycle?.artifact_state)) {
    const status = await api(`/api/status?${query({ project: id })}`).catch(() => null);
    if (sequence !== S.projectSequence || S.project !== id) return false;
    S.status = status;
  }
  return true;
}

async function loadEpisode(ep) {
  if (S.episodes.has(ep)) return S.episodes.get(ep);
  const projectId = S.project;
  const episodesMap = S.episodes;
  // A save or project switch may swap S.episodes / S.project while this request is in flight;
  // never populate a newer cache with stale data.
  const data = await api(`/api/episode?${query({ project: projectId, ep })}`);
  if (S.project === projectId && S.episodes === episodesMap) {
    episodesMap.set(ep, data);
  }
  return data;
}

async function refreshProject() {
  const projectId = S.project;
  const sequence = S.projectSequence;
  if (!projectId) return false;
  const [series, tree] = await Promise.all([
    api(`/api/series?${query({ project: projectId })}`),
    api(`/api/tree?${query({ project: projectId })}`),
  ]);
  if (S.project !== projectId || sequence !== S.projectSequence) return false;
  S.series = series;
  S.tree = tree;
  S.files = flatten(tree.tree);
  S.episodes = new Map();
  return true;
}

async function fetchRevision(filePath = null) {
  if (!S.project) return null;
  const params = { project: S.project };
  if (filePath) params.path = filePath;
  return api(`/api/revision?${query(params)}`);
}

async function seedRevision() {
  const projectId = S.project;
  if (!projectId) return;
  try {
    const route = parseRoute(location.hash);
    const rev = await fetchRevision(route.page === "edit" && S.edit?.path ? S.edit.path : null);
    if (S.project === projectId && rev) S.revision = rev;
  } catch (_error) { /* ignore transient revision errors */ }
}

function showSyncHint(label = "Обновлено") {
  const hint = $("#syncHint");
  if (!hint) return;
  hint.textContent = label;
  hint.classList.add("show");
  clearTimeout(S.syncHintTimer);
  S.syncHintTimer = setTimeout(() => {
    const node = $("#syncHint");
    if (node) node.classList.remove("show");
  }, 1500);
}

/* ================================================================ chrome */

const rowById = (id) => S.series?.episodes.find((row) => row.id === id) || null;
const target = () => S.series?.format?.target_seconds_per_episode || null;
const isDark = () => S.theme === "dark" || (S.theme === "auto" && typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches);

function applyTheme() {
  if (S.theme === "auto") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.dataset.theme = S.theme;
}

function renderTop(route) {
  const rows = S.series?.episodes || [];
  // A raw document or its editor still sits inside its episode.
  const crumbEp = route.ep || episodeName(route.q.get("path") || "");
  const row = crumbEp ? rowById(crumbEp) : null;
  const index = row ? rows.indexOf(row) : -1;
  const title = creatorTitle(S.series?.title);
  const project = S.projects.length > 1
    ? `<select id="projectSelect" aria-label="Выбор сериала">${S.projects.map((item) => `<option value="${esc(item.id)}" ${item.id === S.project ? "selected" : ""}>«${esc(creatorTitle(item.title))}»</option>`).join("")}</select>`
    : `<span class="t">«${esc(title)}»</span>`;
  const viewKey = route.page === "episode" ? route.view : "";
  $("#topbar").innerHTML = `
    <a class="zs-brand" href="#/" aria-label="К сериалу">${ZENSTORY_MARK_SVG}</a>
    <nav class="crumbs" aria-label="Навигация">
      ${S.projects.length > 1 ? `<span class="crumb proj">${project}</span>` : `<a class="crumb proj" href="#/">${project}</a>`}
      ${row ? `<span class="crumb-sep hide-s">/</span>
        <button class="crumb" id="epMenuBtn" type="button" aria-haspopup="true"><span class="t mono">${esc(row.id)}</span><span class="s">${esc(episodeDisplayTitle(row))}</span>${icon("down")}</button>
        <button class="step-btn" type="button" data-go="#/${esc(rows[index - 1]?.id || "")}/${esc(viewKey)}" ${index > 0 ? "" : "disabled"} aria-label="Предыдущая серия">${icon("left")}</button>
        <button class="step-btn" type="button" data-go="#/${esc(rows[index + 1]?.id || "")}/${esc(viewKey)}" ${index >= 0 && index < rows.length - 1 ? "" : "disabled"} aria-label="Следующая серия">${icon("right")}</button>` : ""}
    </nav>
    <span class="spacer"></span>
    <div class="topbar-right">
      <span class="sync-hint" id="syncHint" role="status" aria-live="polite">Обновлено</span>
      <button class="search-trigger" type="button" data-act="search" aria-label="Поиск">${icon("search")}<span>Поиск…</span><kbd>⌘K</kbd></button>
      <button class="icon-btn theme-btn" type="button" data-act="theme" aria-label="${isDark() ? "Светлая тема" : "Тёмная тема"}">${icon(isDark() ? "sun" : "moon")}</button>
    </div>`;
  const bar = $("#stagebar");
  bar.hidden = !(route.page === "episode" && row) || Boolean(row?.legacy);
  document.body.classList.toggle("has-stagebar", !bar.hidden);
  if (bar.hidden) { bar.innerHTML = ""; return; }
  const E = S.episodes.get(row.id);
  const meta = stageMeta(row, E);
  const dot = (key) => {
    if (!key) return "";
    const state = stageState(row, key);
    return `<i class="dot ${state}" aria-hidden="true"></i>`;
  };
  const isOffMeta = (val) => val === "Нет" || val === "Без монтажа";
  bar.innerHTML = VIEWS.map((view) => `<a class="tab" data-stage="${view.key || "home"}" href="#/${esc(row.id)}${view.key ? `/${view.key}` : ""}" ${route.view === view.key ? 'aria-current="page"' : ""}>${dot(view.key)}<span class="lbl">${view.label}</span>${meta[view.key] ? `<span class="meta${isOffMeta(meta[view.key]) ? " off" : ""}">${esc(meta[view.key])}</span>` : ""}</a>`).join("");
  const current = $(".tab[aria-current]", bar);
  if (current) bar.scrollLeft = Math.max(0, current.offsetLeft - bar.clientWidth / 2 + current.clientWidth / 2);
}

function stageState(row, key) {
  if (key === "review") return !row.has.review ? "" : reviewPassed(row) ? "on" : "warn";
  if (key === "prompts") return row.has.imgp && row.has.vidp ? "on" : "";
  if (key === "film") return row.has.film ? "on" : "";
  return row.has[key] ? "on" : "";
}

function stageMeta(row, E) {
  const findings = row.review.must + row.review.should + row.review.could;
  const prompts = E
    ? videoCopyUnits(row, E).length
      + keyframeCopyUnits(E.board?.shots).length
      + (E.imagePrompts?.length || 0)
      + (E.musicPrompts?.length || 0)
    : null;
  return {
    "": "",
    script: row.has.script ? (E?.script ? scenesCount(E.script.scenes.length) : "Готово") : "Нет",
    settings: row.has.settings ? (E?.settings ? String(E.settings.items.length) : "Готово") : "Нет",
    board: row.has.board ? shotsCount(row.shots || 0) : "Нет",
    prompts: (row.has.imgp || row.has.vidp || (prompts != null && prompts > 0)) ? (prompts != null ? String(prompts) : "Готово") : "Нет",
    film: row.has.film ? fmt(row.cutSeconds || row.seconds) : row.has.cut ? "Без рендера" : "Без монтажа",
    review: row.has.review ? (findings ? String(findings) : "Готово") : "Нет",
  };
}

function episodeMenu(anchor) {
  closeMenus();
  const route = parseRoute(location.hash);
  const menu = document.createElement("div");
  menu.className = "menu";
  menu.id = "epMenu";
  menu.innerHTML = (S.series?.episodes || []).map((row) => `<a href="#/${esc(row.id)}/${esc(route.view)}" ${row.id === route.ep ? 'aria-current="true"' : ""}><span class="menu-id">${esc(row.id)}</span><span class="menu-t">${esc(episodeDisplayTitle(row))}</span>${pips(row)}</a>`).join("");
  const box = anchor.getBoundingClientRect();
  menu.dataset.css = `left:${Math.max(8, Math.min(box.left, innerWidth - 300))}px;top:${box.bottom + 6}px`;
  document.body.append(menu);
  applyCss(menu.parentNode);
}
const closeMenus = () => $$(".menu").forEach((menu) => menu.remove());

function pips(row) {
  return `<span class="pips" aria-hidden="true">${STAGES.map((stage) => `<i class="${stage.key === "review" ? (!row.has.review ? "" : reviewPassed(row) ? "on" : "warn") : row.has[stage.key] ? "on" : ""}"></i>`).join("")}</span>`;
}

/* ================================================================ shared bits */

function copyButton(text, key, label = "Копировать") {
  const done = key && S.copied.has(key);
  return `<button class="btn sm ${done ? "done" : ""}" type="button" data-copy="${esc(text)}" ${key ? `data-key="${esc(key)}"` : ""}>${icon(done ? "check" : "copy")}${done ? "Скопировано" : label}</button>`;
}
function askButton(ask, primary = true, label = "Для ассистента") {
  if (!ask) return "";
  return `<button class="btn sm ${primary ? "primary" : ""}" type="button" data-copy="${esc(ask)}" data-copy-label="Скопировано. Вставьте запрос в чат.">${icon("copy")}${label}</button>`;
}
/** Distance from a target value, stated without judging it: the profile gives the target, not a tolerance. */
function gapText(value, goal) {
  const d = Math.round((value - goal) * 10) / 10;
  return d === 0 ? "По плану" : `${d > 0 ? "дольше на" : "короче на"} ${num(Math.abs(d))} с`;
}
const gap = (value, goal) => `<span class="status">${esc(gapText(value, goal))}</span>`;
function statusMark(ok, words = ["В норме", "Проверить"]) {
  return `<span class="status ${ok ? "ok" : "warn"}">${icon(ok ? "check" : "alert")}${ok ? words[0] : words[1]}</span>`;
}
function problemNotices(E) {
  return (E.problems || []).map((problem) => `<div class="notice" role="note">${icon("alert")}<span>${esc(problemText(problem))}</span></div>`).join("");
}
function editButton(path, at = "", label = "Править", cls = "btn") {
  if (!path) return "";
  const back = (typeof location !== "undefined" && location.hash) || "#/";
  return `<a class="${cls}" href="#/edit?${esc(query({ path, ...(at ? { at } : {}), back }))}">${icon("edit")}${label}</a>`;
}
function missingView(row, what) {
  const stage = { script: "Сценарий", settings: "Визуальные настройки", board: "Раскадровка", prompts: "Промпты", film: "Монтажный лист", review: "Результаты проверки" }[what];
  const ask = what === "review" ? `Проверь серию ${row.id}.` : what === "prompts" ? `Подготовь промпты изображений и видео для серии ${row.id}.` : `Подготовь для серии ${row.id} файл «${stage}.md».`;
  return `<div class="wrap"><div class="empty"><h3>${stage} · ${esc(row.id)}</h3><p>${esc(ask)}</p><button class="btn primary" type="button" data-copy="${esc(ask)}" data-copy-label="Скопировано. Вставьте запрос в чат.">${icon("copy")}Копировать запрос</button></div></div>`;
}
function rawFallback(E, path, heading) {
  return `<div class="wrap"><div class="head"><div><h2>${esc(heading)}</h2><div class="sub">Исходный текст</div></div><div class="actions">${editButton(path)}</div></div>${problemNotices(E)}<div data-raw="${esc(path)}"><div class="loading">Загрузка текста…</div></div></div>`;
}

function placeholderSVG(shot) {
  // A framing diagram: how much of a person this shot size shows.
  const sizes = { "远景": [0.22, 0.62], "全景": [0.42, 0.52], "中景": [0.9, 0.62], "中近景": [1.35, 0.72], "近景": [1.9, 0.82], "特写": [3.2, 1.02], "大特写": [5.4, 1.35] };
  const size = sizes[shot.scale];
  let figure;
  if (!size) {
    figure = shot.scale === "细节"
      ? '<rect class="ph-fig" x="27" y="62" width="36" height="36" rx="6" stroke-width="1.5"/><circle class="ph-dot" cx="45" cy="80" r="6"/>'
      : '<text x="45" y="84" text-anchor="middle" font-size="22">?</text>';
  } else {
    const [zoom, y] = size;
    figure = `<g class="ph-fig" transform="translate(45 ${(160 * y * 0.5 + 18).toFixed(1)}) scale(${zoom})" stroke-width="${(1.4 / zoom).toFixed(3)}"><circle cx="0" cy="-26" r="11"/><path d="M-24 22c0-17 10-30 24-30s24 13 24 30v60h-48z"/></g>`;
  }
  return `<svg class="ph" viewBox="0 0 90 160" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect class="ph-bg" width="90" height="160"/>${figure}<text x="45" y="150" text-anchor="middle" font-size="9">${esc(term(shot.scale) || "Нет плана")}</text></svg>`;
}

/* ================================================================ episode context */

/** Движение камеры на стоп-кадре из монтажного листа. */
const moveLabel = (cut) => (!cut.move || cut.move.kind === "固定" ? "Без движения" : cut.move.rate != null ? `${term(cut.move.kind)} ${cut.move.rate}%/с` : `${term(cut.move.kind)} ${cut.move.amount}%`);

function context(E) {
  const shots = E.board?.shots || [];
  const cuts = E.cutlist?.cuts || [];
  const clipByShot = {};
  for (const cut of cuts) {
    if (!E.media.clips[cut.id]) continue;
    const targets = Array.isArray(cut.group_shots) && cut.group_shots.length ? cut.group_shots : cut.shot ? [cut.shot] : [];
    for (const shotId of targets) if (!clipByShot[shotId]) clipByShot[shotId] = { path: E.media.clips[cut.id], cut };
  }
  const promptByShot = Object.fromEntries((E.videoPrompts || []).map((prompt) => [prompt.shot, prompt]));
  return {
    E,
    shots,
    shot: Object.fromEntries(shots.map((shot) => [shot.id, shot])),
    total: shots.reduce((sum, shot) => sum + shot.sec, 0),
    cuts,
    cutTotal: E.cutlist?.seconds || 0,
    scenes: E.script?.scenes || [],
    findings: E.review?.findings || [],
    profile: S.series?.rhythm || null,
    target: target(),
    clipByShot,
    promptByShot,
    lines: lineShots(cuts),
    frame: (shot) => E.media.frames[shot.id] || null,
  };
}
const findingsFor = (C, id) => C.findings.filter((finding) => finding.targets.includes(id));
const placeOf = (C, sceneId) => C.scenes.find((scene) => scene.id === sceneId)?.place || "";

function startFrameState(C, shot) {
  const frame = C.frame(shot);
  const slot = (shot.refs || []).find((item) => item.kind === "REF" && item.use === "起始帧") || null;
  if (frame) return { state: "bound_ok", frame, slot, missingPath: "" };
  if (slot) return { state: "bound_missing", frame: null, slot, missingPath: slot.path || "" };
  return { state: "unbound", frame: null, slot: null, missingPath: "" };
}

function thumb(C, shot, withSeconds = true) {
  const sf = startFrameState(C, shot);
  const clip = C.clipByShot[shot.id];
  const missing = sf.state === "bound_missing";
  return `<div class="thumb${missing ? " thumb-missing" : ""}">${sf.frame ? `<img src="${esc(mediaUrl(sf.frame))}" alt="${esc(shot.title)} · Начальный кадр" loading="lazy">` : placeholderSVG(shot)}${missing ? `<span class="missing-badge" title="${esc(`Нет начального кадра · ${sf.missingPath}`)}">${icon("alert")}Нет файла</span>` : ""}${clip ? `<span class="clip" title="Материал готов">${fillIcon("play")}</span>` : ""}${withSeconds ? `<span class="sec">${esc(num(shot.sec))} с</span>` : ""}</div>`;
}

/* ================================================================ overview */

function aspectLabel(ratio) {
  const r = String(ratio || "").trim();
  if (!r) return "";
  const match = /^(\d+(?:\.\d+)?)\s*[:：/]\s*(\d+(?:\.\d+)?)$/.exec(r);
  if (!match) return `Формат ${r}`;
  const w = Number(match[1]);
  const h = Number(match[2]);
  if (!(w > 0 && h > 0)) return `Формат ${r}`;
  if (w < h) return `Вертикально ${r}`;
  if (w > h) return `Горизонтально ${r}`;
  return `Квадрат ${r}`;
}

function viewOverview() {
  const series = S.series;
  const rows = series.episodes;
  const count = series.format.episode_count || rows.length;
  const perEpisode = target();
  const [statusLabel] = creatorStatus(series.lifecycle, null, rows);
  const withStage = (key) => rows.filter((row) => row.has[key]).length;
  const cut = rows.filter((row) => row.has.film || row.has.cut).reduce((sum, row) => sum + (row.cutSeconds || 0), 0);
  const whole = perEpisode ? count * perEpisode : 0;
  const todos = seriesTodos(rows);
  const meta = [aspectLabel(series.format.aspect_ratio), seriesCount(count), perEpisode ? `по ${perEpisode} с` : ""].filter(Boolean);
  const kpi = (label, value, of, unit) => `<div class="kpi"><div class="k">${label}</div><div class="v">${value}<small>/ ${of} ${unit}</small></div><div class="bar"><i data-css="width:${of ? Math.min(100, (value / of) * 100) : 0}%"></i></div></div>`;
  const profile = series.rhythm;
  const projectFiles = (S.files || []).filter((file) => !episodeName(file.path) && creatorSection(file.path, S.status?.ownership));
  return `<div class="wrap" data-view="overview">
  <section class="hero">
    <div class="hero-t">
      <div class="eyebrow">Сериал · ${esc(statusLabel)}</div>
      <h1>«${esc(creatorTitle(series.title))}»</h1>
      <div class="meta">${meta.map((item) => `<span>${esc(item)}</span>`).join("")}</div>
      <div class="kpis">
        ${kpi("Сценарий", withStage("script"), count, "сер.")}
        ${kpi("Раскадровка", withStage("board"), count, "сер.")}
        ${kpi("Видео", withStage("film"), count, "сер.")}
        <div class="kpi"><div class="k">Смонтировано</div><div class="v">${fmt(cut)}${whole ? `<small>/ ${fmt(whole)}</small>` : ""}</div><div class="bar"><i data-css="width:${whole ? Math.min(100, (cut / whole) * 100) : 0}%"></i></div></div>
      </div>
    </div>
    <div class="card next${todos.some((item) => item.next.kind === "fix") ? " has-must" : ""}" id="nextSteps">
      <div class="eyebrow">Следующие шаги</div>
      ${todos.length ? todos.map((item, i) => `<div class="todo" data-ep="${esc(item.row.id)}"><span class="num ${i ? "soft" : ""}">${i + 1}</span><div><div class="t"><span class="mono">${esc(item.row.id)}</span> · ${esc(item.next.text)}</div><div class="d">${esc(todoDetail(item.row, item.next))}</div></div>
        <div class="acts">${askButton(item.next.ask, i === 0)}<a class="btn sm ghost" href="${esc(item.next.href)}">Открыть</a></div></div>`).join("") : `<div class="todo"><span class="num">✓</span><div><div class="t">${rows.length ? "Все серии готовы" : "Пока нет серий"}</div><div class="d">${rows.length ? "Попросите ассистента экспортировать их в чате." : "Попросите ассистента создать первую серию в чате."}</div></div></div>`}
    </div>
  </section>

  <div class="section-t"><h3>Готовность серий</h3><span class="n">${rows.length}</span></div>
  ${rows.length ? `<div class="scroll-fade matrix-shell"><div class="card matrix-wrap" data-scroll-fade><table class="matrix">
    <thead>
      <tr><th>Серия</th><th>Название</th>${STAGES.map((stage) => `<th class="c">${stage.label}</th>`).join("")}<th>Время / цель</th><th>Дальше</th></tr>
    </thead>
    <tbody>${rows.map((row) => {
      const next = nextFor(row);
      const dur = row.cutSeconds || row.seconds;
      const dim = isEpisodeEmpty(row);
      return `<tr data-go="#/${esc(row.id)}" data-episode="${esc(row.id)}" class="${dim ? "dim" : ""}"><td class="ep"><a href="#/${esc(row.id)}">${esc(row.id)}</a></td><td class="ttl">${esc(episodeDisplayTitle(row))}</td>
      ${STAGES.map((stage) => { const warn = stage.key === "review" && reviewNeedsAttention(row); const on = row.has[stage.key]; const warnNote = row.review.must ? " · есть обязательные правки" : ` · ${term(row.reviewLabel) || "проверка не пройдена"}`;
        const titleText = `${stage.label}${warn ? esc(warnNote) : on ? " · готово" : " · пока пусто"}`;
        const inner = `${warn ? icon("alert") : on ? icon("check") : ""}<span class="sr-only">${titleText}</span>`;
        const pip = (on || warn) && STAGE_VIEW[stage.key]
          ? `<a class="pip ${warn ? "warn" : "on"}" title="${titleText}" href="#/${esc(row.id)}/${STAGE_VIEW[stage.key]}" data-stage="${stage.key}" data-on="${on ? 1 : 0}">${inner}</a>`
          : `<span class="pip" title="${titleText}" data-stage="${stage.key}" data-on="${on ? 1 : 0}">${inner}</span>`;
        return `<td><div class="cell">${pip}</div></td>`; }).join("")}
      <td>${dur ? `<div class="dur"><span class="mono">${fmt(dur)}</span>${perEpisode ? `<span class="bar"><i data-css="width:${Math.min(100, (dur / (perEpisode * 1.25)) * 100)}%"></i><span class="tgt" data-css="left:80%"></span></span>` : ""}</div>` : '<span class="muted">—</span>'}</td>
      <td class="nextcell">${dim ? '<span class="muted">Не начата</span>' : next.kind === "fix" ? `<b>${esc(next.text)}</b>` : esc(next.text)}</td></tr>`; }).join("")}</tbody>
  </table></div></div>
  <div class="ep-cards">${rows.map((row) => { const next = nextFor(row); const dur = row.cutSeconds || row.seconds;
    return `<a class="card ep-card" href="#/${esc(row.id)}" data-episode="${esc(row.id)}"><div class="r1"><span class="ep">${esc(row.id)}</span><span class="ttl">${esc(episodeDisplayTitle(row))}</span>${row.review.must ? `<span class="revdot">${icon("alert")}Обязательно · ${row.review.must}</span>` : reviewNeedsAttention(row) ? `<span class="revdot">${icon("alert")}${esc(term(row.reviewLabel) || "Перепроверить")}</span>` : ""}</div>
    <div class="segs" aria-hidden="true">${STAGES.map((stage) => `<i class="${stage.key === "review" ? (!row.has.review ? "" : reviewPassed(row) ? "on" : "warn") : row.has[stage.key] ? "on" : ""}"></i>`).join("")}</div>
    <div class="r3"><span>${STAGES.filter((stage) => row.has[stage.key]).length}/8 · ${dur ? fmt(dur) : "—"}</span><span>${esc(next.kind === "done" ? "Можно экспортировать" : next.text)}</span></div></a>`; }).join("")}</div>` : `<div class="empty"><h3>Пока нет серий</h3></div>`}

  <div class="twocol">
    <div><div class="section-t"><h3>Параметры ритма</h3>${profile ? "" : '<span class="n">Не заданы</span>'}</div>
      ${(() => { const pRows = rhythmProfileRows(profile); return pRows.length ? `<div class="card profile">${pRows.map(([key, value]) => `<div class="row"><span class="k">${key}</span><span class="v">${esc(value)}</span></div>`).join("")}</div>`
      : `<div class="empty"><p>Параметры ритма ещё не заданы</p>${askButton("Предложи параметры ритма для этого сериала. Запиши их в проект после моего подтверждения.", false, "Для ассистента")}</div>`; })()}</div>
    <div><div class="section-t"><h3>Персонажи</h3></div>
      ${series.cast.length ? `<div class="card cast">${series.cast.map((person) => `<a class="person" href="#/${esc(person.ep)}/settings/${encodeURIComponent(settingKey("人物", person.name))}"><span class="tile">${esc(person.name[0] || "?")}</span><div><div class="pn">${esc(person.name)}</div><div class="pd">${esc(person.desc)}</div><div class="pd">${esc(person.ep)} · ${shotsCount(person.shots)}</div></div></a>`).join("")}</div>` : '<div class="empty"><p>Персонажей пока нет</p></div>'}</div>
  </div>

  ${projectFiles.length ? `<div class="section-t"><h3>Файлы проекта</h3><span class="n">${projectFiles.length}</span><a class="more" href="#/files">Все файлы →</a></div>
  <div class="card files-list">${projectFiles.slice(0, 8).map(fileRow).join("")}</div>` : ""}
</div>`;
}

function todoDetail(row, next) {
  if (next.kind === "fix" || next.kind === "legacy" || (next.kind === "review" && next.detail)) return next.detail || "";
  const done = DOCUMENT_STAGES.filter((stage) => row.has[stage.key]).map((stage) => stage.label);
  return done.length ? `Готово · ${done.join(", ")}` : "Документов пока нет";
}

function fileRow(file) {
  const kind = file.type === "media" ? "media" : "doc";
  const section = CONTENT_META[creatorSection(file.path, S.status?.ownership)]?.label || "";
  return `<a class="file-row" href="#/file?${esc(query({ path: file.path }))}">${icon(kind)}<span><div class="fn">${esc(fileLabel(file.path))}</div><div class="fk">${esc([episodeName(file.path), section].filter(Boolean).join(" · "))}</div></span><span class="muted small">${file.type === "media" ? esc(formatBytes(file.size)) : ""}</span></a>`;
}

/* ================================================================ episode home */

function viewEpisode(row, E) {
  const C = context(E);
  const next = nextFor(row);
  const counts = { must: 0, should: 0, could: 0 };
  C.findings.forEach((finding) => counts[finding.sev]++);
  const spoken = C.scenes.flatMap((scene) => scene.blocks).filter((block) => block.k === "line").length;
  const kfCount = keyframeCopyUnits(C.shots).length;
  const facts = {
    script: E.script ? `${scenesCount(C.scenes.length)} · ${amount(spoken, "реплика", "реплики", "реплик")}${E.metrics.vo != null ? ` · за кадром ${pct(E.metrics.vo)}` : ""}` : "Открыть текст",
    settings: E.settings ? `${amount(E.settings.items.length, "элемент", "элемента", "элементов")}${E.settings.era.period ? ` · эпоха · ${E.settings.era.period}` : ""}` : "Открыть текст",
    board: E.board ? `${shotsCount(C.shots.length)} · ${num(C.total)} с${E.metrics.avg != null ? ` · в среднем ${num(E.metrics.avg)} с` : ""}` : "Открыть текст",
    prompts: `Изображения ${E.imagePrompts?.length ?? "—"}${kfCount ? ` · ключевые кадры ${kfCount}` : ""} · видео ${E.videoPrompts ? videoCopyUnits(row, E).length : "—"}${E.musicPrompts?.length ? ` · музыка ${E.musicPrompts.length}` : ""}`,
    film: E.cutlist ? `${amount(C.cuts.length, "фрагмент", "фрагмента", "фрагментов")} · ${fmt(C.cutTotal)}${E.media.film ? " · видео готово" : " · без рендера"}` : E.media.film ? "Видео готово" : "Открыть текст",
    review: E.review ? `${term(E.review.verdict) || "Готово"} · обязательно ${counts.must} · рекомендуем ${counts.should} · идеи ${counts.could}` : "Открыть текст",
  };
  const docRows = [
    ["script", "Сценарий", row.has.script, "Сценарий.md"],
    ["settings", "Визуальные настройки", row.has.settings, "Визуальные настройки.md"],
    ["board", "Раскадровка", row.has.board, "Раскадровка.md"],
    ["prompts", "Промпты", row.has.imgp || row.has.vidp, row.has.imgp && row.has.vidp ? "Промпты изображений.md · Промпты видео.md" : row.has.imgp ? "Промпты изображений.md" : "Промпты видео.md"],
    ["film", "Монтаж и видео", row.has.cut || row.has.film, "Монтажный лист.md"],
    ["review", "Проверка", row.has.review, "Результаты проверки"],
  ];
  const checks = rhythmChecks(E.metrics, C.profile, C.target);
  const others = (S.files || []).filter((file) => episodeName(file.path) === row.id && !isStageDocument(file.path));
  const still = C.shots.map((shot) => C.frame(shot)).find(Boolean);
  const poster = E.media.film
    ? `<div class="poster"><video src="${esc(mediaUrl(E.media.film))}#t=0.5" ${still ? `poster="${esc(mediaUrl(still))}"` : ""} preload="metadata" muted playsinline aria-label="Видео серии"></video><a class="btn primary play" href="#/${esc(row.id)}/film">${fillIcon("play")}Смотреть ${fmt(C.cutTotal || 0)}</a></div>`
    : C.shots.find((shot) => C.frame(shot))
      ? `<div class="poster"><img src="${esc(mediaUrl(C.frame(C.shots.find((shot) => C.frame(shot)))))}" alt="Первый кадр"><a class="btn play" href="#/${esc(row.id)}/film">Видео пока нет</a></div>`
      : `<div class="poster empty-poster"><span class="ph-note">Видео пока нет</span></div>`;
  return `<div class="wrap" data-view="episode"><div class="ephome">
    <div>${poster}</div>
    <div>
      <div class="head"><div><div class="eyebrow">${esc(row.id)}</div><h2 class="serif">${esc(row.title || "Без названия")}</h2><div class="sub">${[C.scenes.length ? `${scenesCount(C.scenes.length)}` : "", C.shots.length ? `${shotsCount(C.shots.length)}` : "", C.shots.length ? `${num(C.total)} с${C.target != null ? ` (план ${C.target} с)` : ""}` : ""].filter(Boolean).join(" · ") || "Текста пока нет"}</div></div></div>
      ${problemNotices(E)}
      ${next.kind !== "done" ? `<div class="card next${next.kind === "fix" ? " has-must" : ""}"><div class="todo"><span class="num">!</span><div><div class="t">${esc(next.text)}</div><div class="d">${esc(todoDetail(row, next))}</div></div>
        <div class="acts">${askButton(next.ask)}${next.href !== `#/${row.id}` ? `<a class="btn sm ghost" href="${esc(next.href)}">Открыть</a>` : ""}</div></div></div>` : ""}
      ${checks.length ? `<div class="section-t"><h3>Ритм серии</h3></div><div class="gauges">${checks.map((check) => gauge(check, C)).join("")}</div>` : ""}
      <div class="section-t"><h3>Документы серии</h3></div>
      <div class="card pipeline">${docRows.map(([key, name, present]) => {
        const revWarn = key === "review" && (counts.must > 0 || !reviewPassed(row, E.review));
        return present
          ? `<a class="pl-row" href="#/${esc(row.id)}/${key}"><span class="pip ${revWarn ? "warn" : "on"}">${revWarn ? icon("alert") : icon("check")}</span><span class="nm">${name}</span><span class="fx">${esc(facts[key])}</span><span class="go">${icon("right")}</span></a>`
          : `<a class="pl-row" href="#/${esc(row.id)}/${key}"><span class="pip"></span><span class="nm">${name}</span><span class="fx muted">Пока пусто</span><span class="go">${icon("right")}</span></a>`;
      }).join("")}</div>
      ${others.length ? `<div class="section-t"><h3>Другие файлы серии</h3><span class="n">${others.length}</span></div><div class="card files-list">${others.map(fileRow).join("")}</div>` : ""}
    </div></div></div>`;
}

function isStageDocument(path) {
  const parts = pathSegments(path);
  return parts.length === 3 && DOCUMENT_KEYS.has(parts[2].toLowerCase()) || /-(?:审查|проверка)\.md$/i.test(parts.at(-1) || "");
}

function viewLegacyEpisode(row) {
  const files = (S.files || []).filter((file) => episodeName(file.path) === row.id && creatorSection(file.path));
  return `<div class="wrap" data-view="episode"><div class="head"><div><div class="eyebrow">${esc(row.id)}</div><h2 class="serif">${esc(row.title || row.id)}</h2><div class="sub">Серия в старом формате. Доступны исходные файлы.</div></div></div>
    <div class="card files-list">${files.map(fileRow).join("") || '<p class="muted small">Нет доступных файлов.</p>'}</div></div>`;
}

function gauge(check, C) {
  const share = Boolean(check.share);
  const value = share ? pct(check.value) : num(check.value);
  const goal = share ? pct(check.goal) : `${num(check.goal)} с`;
  let max, fill, zone, tick, foot = "";
  if (check.key === "seconds") {
    max = check.goal * 1.3; fill = check.value / max; zone = [check.goal * 0.9 / max, check.goal * 1.1 / max]; tick = check.goal / max;
  } else if (check.key === "avg") {
    max = Math.max(check.goal * 2, check.value * 1.2); fill = check.value / max; zone = [(check.goal - 0.5) / max, (check.goal + 0.5) / max]; tick = check.goal / max;
  } else if (check.key === "close") {
    fill = check.value; zone = [check.goal, 1]; tick = check.goal;
    foot = `${C.E.metrics.closeCount || 0}/${shotsCount(C.shots.length)}${C.E.metrics.unsized > 0 ? ` · без крупности — ${C.E.metrics.unsized}` : ""}`;
  } else {
    fill = check.value; zone = [0, check.goal]; tick = check.goal;
  }
  const clamp = (x) => Math.max(0, Math.min(100, x * 100));
  return `<div class="card gauge" data-gauge="${check.key}" ${check.ok == null ? "" : ` data-ok="${check.ok ? 1 : 0}"`}><div class="k"><span>${check.label}</span>${check.ok == null ? gap(check.value, check.goal) : statusMark(check.ok)}</div>
    <div class="v">${value}<small>${share ? "" : "с · "}${check.rule} ${goal}</small></div>
    <div class="bullet" role="img" aria-label="${esc(`${check.label} ${value}, ${check.rule} ${goal}`)}"><span class="zone" data-css="left:${clamp(zone[0])}%;width:${clamp(zone[1]) - clamp(zone[0])}%"></span><span class="fill" data-css="width:${clamp(fill)}%"></span><span class="tick" data-css="left:${clamp(tick)}%"></span></div>
    ${foot ? `<div class="foot">${esc(foot)}</div>` : ""}</div>`;
}

/* ================================================================ script */

function viewScript(row, E, arg) {
  if (!row.has.script) return missingView(row, "script");
  if (!E.script) return rawFallback(E, E.docs["剧本.md"], "Сценарий");
  const C = context(E);
  const speakers = {};
  for (const block of C.scenes.flatMap((scene) => scene.blocks)) if (block.k === "line") speakers[block.who] = (speakers[block.who] || 0) + 1;
  const most = Math.max(1, ...Object.values(speakers));
  const shotsIn = (id) => C.shots.filter((shot) => shot.scene === id);
  const mark = (text) => {
    const shot = lineShot(C.lines, text);
    return shot ? `<a class="shotref" href="#/${esc(row.id)}/board/${esc(shot)}" title="В кадре ${esc(sceneShort(shot))}">${icon("film")}${esc(sceneShort(shot))}</a>` : "";
  };
  const block = (b) => {
    if (b.k === "action") return `<p class="blk action">${esc(b.text)}</p>`;
    if (b.k === "line") return `<div class="dlg ${b.tag === "VO" ? "vo" : ""}" data-line="${esc(b.text)}"><div class="who">${esc(b.who)}${b.tag ? `<span class="tag ${b.tag.toLowerCase()}">${b.tag === "VO" ? "Закадровый голос" : "Вне кадра"}</span>` : ""}${mark(b.text)}</div>${b.paren ? `<div class="paren">(${esc(b.paren)})</div>` : ""}<div class="said">${esc(b.text)}</div></div>`;
    if (b.tag === "画面文字") return `<div class="onscreen" data-line="${esc(b.text)}"><span class="lab">Текст в кадре</span>${esc(b.text)}${mark(b.text)}</div>`;
    return `<div class="sfx" data-line="${esc(b.text)}"><span class="tag">${esc(b.tag === "SFX" ? "Звук" : term(b.tag))}</span><span>${esc(b.text)}</span></div>`;
  };
  const sceneFindings = C.findings.filter((finding) => finding.targets.some((id) => /SC\d+$/.test(id)));
  return `<div class="wrap" data-view="script">${problemNotices(E)}<div class="script">
    <aside class="rail left"><div><h4>Сцены</h4>${C.scenes.map((scene) => { const shots = shotsIn(scene.id);
      return `<a class="scene-link" href="#/${esc(row.id)}/script/${esc(scene.id)}" ${arg === scene.id ? 'aria-current="true"' : ""}><div class="id">${esc(sceneShort(scene.id))}</div><div class="pl">${esc(scene.place)}</div><div class="m">${esc(term(scene.space))} · ${esc(scene.time)}${shots.length ? ` · ${shotsCount(shots.length)} · ${num(shots.reduce((sum, shot) => sum + shot.sec, 0))} с` : ""}</div></a>`; }).join("")}</div>
    </aside>
    <article class="page" aria-label="Сценарий">
      <div class="page-bar"><span class="actions">${editButton(E.docs["剧本.md"], "", "Править", "btn sm ghost")}</span></div>
      <h1>${esc(E.script.title || row.title || row.id)}</h1>
      ${C.scenes.map((scene) => `<div class="slug" id="${esc(scene.id)}"><span class="id">${esc(sceneShort(scene.id))}</span><span class="pl">${esc(term(scene.space))} · ${esc(scene.place)} · ${esc(scene.time)}</span>${shotsIn(scene.id).length ? `<a class="go btn sm ghost" href="#/${esc(row.id)}/board?scene=${esc(scene.id)}">${shotsCount(shotsIn(scene.id).length)} ${icon("right")}</a>` : ""}</div>${scene.blocks.map(block).join("")}`).join("")}
    </article>
    <aside class="rail right">
      <div><h4>Реплики</h4><div class="card speakers">${Object.entries(speakers).sort((a, b) => b[1] - a[1]).map(([who, n]) => `<div class="spk"><span>${esc(who)}</span><span class="bar"><i data-css="width:${(n / most) * 100}%"></i></span><span class="c">${n}</span></div>`).join("") || '<span class="muted small">Нет реплик</span>'}</div></div>
      ${C.profile?.vo_share_max != null && E.metrics.vo != null ? `<div><h4>Доля закадровой речи</h4>${gauge(rhythmChecks(E.metrics, C.profile, null).find((check) => check.key === "vo"), C)}</div>` : ""}
      ${sceneFindings.length ? `<div><h4>Замечания</h4>${sceneFindings.map((finding) => `<a class="card rail-card" href="#/${esc(row.id)}/review/${esc(finding.id)}"><span class="tag ${finding.sev}">${SEVERITY_LABEL[finding.sev]}</span><div class="t">${esc(finding.title)}</div></a>`).join("")}</div>` : ""}
    </aside></div></div>`;
}

/* ================================================================ storyboard */

function stripHTML(C, row, selected, keep) {
  let cursor = 0;
  const bars = C.shots.map((shot) => {
    const rung = SCALE_RUNG[shot.scale];
    const on = !keep || keep(shot);
    const tip = `${shot.title} · ${num(shot.sec)} с · ${term(shot.scale) || "Крупность не указана"}`;
    cursor += shot.sec;
    return `<button class="sb ${rung ? `s${rung}` : "unsized"} ${selected === shot.id ? "sel" : ""} ${on ? "" : "dim"}" type="button" data-css="flex-grow:${Math.max(0.2, shot.sec)}" data-shot="${esc(shot.id)}" data-tip-b="${esc(shot.n)}" data-tip="${esc(tip)}" aria-label="${esc(`${shot.n} ${tip}`)}">${shot.close ? '<span class="cl"></span>' : ""}${esc(String(Number(shot.n) || shot.n))}</button>`;
  }).join("");
  const total = C.total || 1;
  const scenes = [];
  let acc = 0;
  let last = null;
  for (const shot of C.shots) { if (shot.scene !== last) { scenes.push([shot.scene, acc]); last = shot.scene; } acc += shot.sec; }
  const ticks = [];
  const step = total > 120 ? 20 : 10;
  for (let x = 0; x <= total + 0.001; x += step) ticks.push(`<span data-css="left:${(x / total) * 100}%">${x} с</span>`);
  const goal = C.target;
  return `<div class="strip"><div class="strip-scenes">${scenes.map(([id, x], i) => `<span data-css="left:${(x / total) * 100}%;width:${(((scenes[i + 1]?.[1] ?? total) - x) / total) * 100}%">${esc(sceneShort(id) || "Без сцены")}<em> ${esc(placeOf(C, id))}</em></span>`).join("")}</div>
    <div class="strip-bars">${bars}</div>
    ${goal && goal <= total ? `<div class="strip-target" data-css="left:${(goal / total) * 100}%"><b>Цель ${goal} с</b></div>` : ""}
    <div class="strip-axis">${ticks.join("")}</div></div>`;
}

function soundFlags(C, shot) {
  const cut = C.cuts.find((item) => item.shot === shot.id || (Array.isArray(item.group_shots) && item.group_shots.includes(shot.id)));
  const flags = [];
  if (cut?.subs.length) flags.push(`<span class="flag" title="Есть реплики">${icon("voice")}Речь</span>`);
  if (shot.hasScreenText || cut?.texts.length) flags.push(`<span class="flag" title="Есть текст в кадре">${icon("text")}Текст</span>`);
  if (cut?.sfx.length) flags.push(`<span class="flag" title="Есть звуковые эффекты">${icon("sfx")}Звук</span>`);
  return flags.join("");
}

/** 场景站位: the staging a scene's shots inherit, shown as written. */
function blockingRows(block) {
  return `<dl class="blocking-dl">${block.rows.map(([key, value]) => `<dt>${esc(term(key))}</dt><dd>${esc(value)}</dd>`).join("")}</dl>`;
}

function blockingHTML(blocks) {
  if (!blocks.length) return "";
  const summaryItems = blocks.map((block) => `${sceneShort(block.scene)}${block.place ? ` ${block.place}` : ""}`).join(" / ");
  return `<details class="blocking-disclosure card" id="boardBlockingDetails"${S.blockingOpen ? " open" : ""}>
    <summary class="blocking-summary">
      <span class="blocking-title">Мизансцена</span>
      <span class="blocking-meta">${scenesCount(blocks.length)} · ${esc(summaryItems)}</span>
      <span class="blocking-chevron" aria-hidden="true">${icon("right")}</span>
    </summary>
    <div class="blocking" id="boardBlocking">${blocks.map((block) => `<section class="card blocking-card" data-scene="${esc(block.scene)}"><h3>Мизансцена · ${esc(sceneShort(block.scene))}${block.place ? ` ${esc(block.place)}` : ""}</h3>${blockingRows(block)}</section>`).join("")}</div>
  </details>`;
}

function viewBoard(row, E, arg, q) {
  if (!row.has.board) return missingView(row, "board");
  if (!E.board) return rawFallback(E, E.docs["分镜.md"], "Раскадровка");
  const C = context(E);
  const sceneFilter = q.get("scene") || null;
  const entityFilter = q.get("entity") || null;
  const parsedEntity = parseSettingKey(entityFilter);
  const keep = (shot) => (!sceneFilter || shot.scene === sceneFilter) && (!entityFilter || shot.basis.some((entry) => entry.name === parsedEntity.name && (!parsedEntity.cat || entry.cat === parsedEntity.cat)));
  const list = C.shots.filter(keep);
  const note = sceneFilter ? `Сцена ${sceneShort(sceneFilter)}` : entityFilter ? `В кадре «${parsedEntity.cat ? `${term(parsedEntity.cat)} · ${parsedEntity.name}` : parsedEntity.name}»` : "";
  const M = E.metrics;
  const P = C.profile;
  const metric = (label, value, rule, ok) => `<div class="gauge"><div class="k"><span>${label}</span>${ok === null ? "" : statusMark(ok, ["В норме", "Проверить"])}</div><div class="v">${value}</div><div class="rule">${esc(rule)}</div></div>`;
  const qs = location.hash.includes("?") ? `?${location.hash.split("?")[1]}` : "";
  const cards = list.map((shot) => { const found = findingsFor(C, shot.id);
    return `<article class="card shot ${arg === shot.id ? "sel" : ""}" data-shot="${esc(shot.id)}" id="c-${esc(shot.id)}" tabindex="0" aria-label="${esc(`${shot.n} ${shot.title}`)}">
      ${thumb(C, shot)}
      <div><div class="hd"><span class="no">${esc(shot.n)}</span><span class="tt">${esc(shot.title)}</span></div>
        <div class="pills"><span class="pill">${esc(term(shot.scale) || "Нет плана")}</span>${shot.moveKind ? `<span class="pill">${esc(term(shot.moveKind))}</span>` : ""}</div>
        <div class="chain"><div><b>Начало</b><span>${esc(shot.start)}</span></div><div><b>Действие</b><span>${esc(shot.action)}</span></div><div><b>Финал</b><span>${esc(shot.end)}</span></div></div>
        <div class="sndrow">${soundFlags(C, shot)}</div></div>
      ${found.length ? `<span class="rev"><span class="revdot ${found[0].sev === "must" ? "" : found[0].sev}">${icon("alert")}${found.length}</span></span>` : ""}
    </article>`; }).join("");
  const rows = list.map((shot) => {
    const sf = startFrameState(C, shot);
    const missing = sf.state === "bound_missing";
    const flags = soundFlags(C, shot);
    return `<tr data-shot="${esc(shot.id)}" class="${arg === shot.id ? "sel" : ""}"><td><div class="mini${missing ? " thumb-missing" : ""}"${missing ? ` title="${esc(`Нет начального кадра · ${sf.missingPath}`)}"` : ""}>${sf.frame ? `<img src="${esc(mediaUrl(sf.frame))}" alt="">` : placeholderSVG(shot)}</div></td><td class="mono">${esc(shot.n)}</td><td><b>${esc(shot.title)}</b></td><td class="mono col-sec">${esc(num(shot.sec))} с</td><td class="col-scale">${esc(term(shot.scale) || "—")}</td><td class="hide-m col-move">${esc(term(shot.moveKind))}</td><td class="hide-m"><div class="clamp2">${esc(shot.start)} → ${esc(shot.end)}</div></td><td class="hide-m col-sound">${flags ? `<div class="snd-flags">${flags}</div>` : ""}</td></tr>`;
  }).join("");
  return `<div class="wrap" data-view="board">
  <div class="head"><div><h2>Раскадровка</h2><div class="sub">${shotsCount(C.shots.length)} · ${num(C.total)} с${C.scenes.length ? ` · ${scenesCount(C.scenes.length)}` : ""}</div></div>
    <div class="actions"><div class="seg" role="group" aria-label="Вид"><button type="button" data-layout="cards" aria-pressed="${S.layout === "cards"}">${icon("grid")} Карточки</button><button type="button" data-layout="list" aria-pressed="${S.layout === "list"}">${icon("list")} Список</button></div>
    ${editButton(E.docs["分镜.md"], "", "Править", "btn ghost")}</div></div>
  ${problemNotices(E)}
  ${E.board.note ? `<p class="board-note" id="boardNote" title="${esc(E.board.note)}">${esc(E.board.note)}</p>` : ""}
  ${blockingHTML((E.board.blocking || []).filter((block) => !sceneFilter || block.scene === sceneFilter))}
  <div class="metrics" id="boardMetrics">
    ${metric("Длительность", `${num(C.total)}<small> с</small>`, C.target != null ? `Цель ${C.target} с · ${gapText(C.total, C.target)}` : "", null)}
    ${metric("Средний кадр", M.avg != null ? `${num(M.avg)}<small> с</small>` : "—", P?.target_avg_shot_seconds != null && M.avg != null ? `Цель ${num(P.target_avg_shot_seconds)} с · ${gapText(M.avg, P.target_avg_shot_seconds)}` : "", null)}
    ${metric("Крупные планы", M.close != null ? pct(M.close) : "—", P?.close_shot_share_min != null ? `Минимум ${pct(P.close_shot_share_min)}` : "", P?.close_shot_share_min != null && M.close != null ? M.close >= P.close_shot_share_min : null)}
    ${metric("Без крупности", `${M.unsized}`, M.unsized > 0 ? "Вне крупных планов" : "", M.unsized === 0)}
  </div>
  <section class="card strip-card"><div class="strip-head"><h3>Ритм монтажа</h3></div>${stripHTML(C, row, arg, sceneFilter || entityFilter ? keep : null)}</section>
  <div class="board-tools"><div class="pills">${[null, ...C.scenes.map((scene) => scene.id)].map((id) => `<a class="pill ${sceneFilter === id && !entityFilter ? "on" : ""}" href="#/${esc(row.id)}/board${id ? `?scene=${esc(id)}` : ""}">${id ? `${esc(sceneShort(id))} ${esc(placeOf(C, id))}` : "Все"}</a>`).join("")}</div>
    ${note ? `<span class="filter-note">Фильтр · ${esc(note)} · ${shotsCount(list.length)} <a class="pill" href="#/${esc(row.id)}/board">${icon("close")}Сбросить</a></span>` : ""}</div>
  ${list.length ? (S.layout === "cards" ? `<div class="shots">${cards}</div>` : `<div class="scroll-fade"><div class="card table-card" data-scroll-fade><table class="shot-table"><thead><tr><th></th><th>#</th><th>Название</th><th>Время</th><th>Крупность</th><th class="hide-m">Камера</th><th class="hide-m">Начало → Конец</th><th class="hide-m">Звук</th></tr></thead><tbody>${rows}</tbody></table></div></div>`) : '<div class="empty"><p>Нет кадров по этому фильтру.</p></div>'}
  <span hidden data-query="${esc(qs)}"></span>
  </div>`;
}

function renderInspector(row, E, id) {
  const host = $("#inspector");
  const C = E ? context(E) : null;
  const shot = C?.shot[id];
  if (!shot) {
    host.hidden = true;
    host.innerHTML = "";
    $("#scrim").hidden = true;
    document.body.classList.remove("with-inspector");
    return;
  }
  const index = C.shots.indexOf(shot);
  const prompt = C.promptByShot[shot.id];
  const found = findingsFor(C, shot.id);
  const clip = C.clipByShot[shot.id];
  const sf = startFrameState(C, shot);
  const frame = sf.frame;
  const startAt = C.shots.slice(0, index).reduce((sum, item) => sum + item.sec, 0);
  const cut = C.cuts.find((item) => item.shot === shot.id || (Array.isArray(item.group_shots) && item.group_shots.includes(shot.id)));
  const qs = location.hash.includes("?") ? `?${location.hash.split("?")[1]}` : "";
  let refClass = shot.refState;
  let refLabel = term(shot.refLabel);
  if (sf.state === "bound_missing") { refClass = "missing"; refLabel = "Нет начального кадра"; }
  else if (sf.state === "bound_ok") { refClass = "bound"; refLabel = "Начальный кадр готов"; }
  const mediaCaption = clip
    ? `<div class="muted small ins-media-note">${clip.cut.still ? `Стоп-кадр · ${esc(moveLabel(clip.cut))}` : "Клип"} · ${esc(clip.cut.id)}</div>`
    : sf.state === "bound_ok"
      ? '<div class="muted small ins-media-note">Начальный кадр готов</div>'
      : sf.state === "bound_missing"
        ? '<div class="small ins-media-note missing">Нет начального кадра</div>'
        : '<div class="muted small ins-media-note">Видео по тексту</div>';
  const quickPrompt = prompt?.prompt
    ? { text: prompt.prompt, key: prompt.id }
    : shot.keyframe
      ? { text: shot.keyframe, key: `kf-${shot.id}` }
      : null;
  host.hidden = false;
  document.body.classList.add("with-inspector");
  $("#scrim").hidden = !(typeof matchMedia === "function" && matchMedia("(max-width: 760px)").matches);
  host.innerHTML = `<div class="ins-head"><button class="icon-btn" type="button" data-act="close-ins" aria-label="Закрыть">${icon("close")}</button><div><div class="id">${esc(shot.id)}</div><div class="t">${esc(shot.title)}</div></div>
    <div class="nav"><button class="icon-btn" type="button" data-shot-nav="${esc(C.shots[index - 1]?.id || "")}" ${index ? "" : "disabled"} aria-label="Предыдущий кадр">${icon("left")}</button><button class="icon-btn" type="button" data-shot-nav="${esc(C.shots[index + 1]?.id || "")}" ${index < C.shots.length - 1 ? "" : "disabled"} aria-label="Следующий кадр">${icon("right")}</button></div></div>
  <div class="ins-body">
    ${found.map((finding) => `<a class="refstate ${finding.sev === "must" ? "must" : "pending"}" href="#/${esc(row.id)}/review/${esc(finding.id)}"><span class="tag ${finding.sev}">${SEVERITY_LABEL[finding.sev]}</span><span><b>${esc(finding.title)}</b><br><span class="muted">${esc(finding.fix)}</span></span></a>`).join("")}
    <div class="ins-media">
      <div>${clip?.cut.still ? `<div class="thumb"><img src="${esc(mediaUrl(clip.path))}" alt="${esc(shot.title)} Ключевой кадр"></div>` : clip ? `<div class="thumb"><video src="${esc(mediaUrl(clip.path))}#t=${num(clip.cut.in)},${num(clip.cut.out)}" ${frame ? `poster="${esc(mediaUrl(frame))}"` : ""} controls playsinline preload="metadata"></video></div>` : thumb(C, shot, false)}
        ${mediaCaption}</div>
      <div class="facts">
        <div class="fact"><div class="k">Длительность</div><div class="v">${esc(num(shot.sec))} с · старт ${fmt(startAt)}</div></div>
        <div class="fact"><div class="k">Сцена</div><div class="v">${shot.scene ? `<a href="#/${esc(row.id)}/script/${esc(shot.scene)}">${esc(sceneShort(shot.scene))} ${esc(placeOf(C, shot.scene))}</a>` : "—"}</div></div>
        <div class="fact"><div class="k">Крупность / ракурс</div><div class="v">${esc(term(shot.framing) || "—")}</div></div>
        <div class="fact"><div class="k">Камера</div><div class="v">${esc(term(shot.move) || "—")}</div></div>
      </div>
    </div>
    <div class="ins-quick">${editButton(E.docs["分镜.md"], shot.id, "Править кадр", "btn sm")}${quickPrompt ? copyButton(quickPrompt.text, quickPrompt.key, "Копировать промпт") : ""}</div>
    ${shot.purpose ? `<div class="ins-sec"><h4>Задача</h4><p class="purpose">${esc(shot.purpose)}</p></div>` : ""}
    ${(() => { const block = (E.board?.blocking || []).find((item) => item.scene === shot.scene); return block ? `<div class="ins-sec" id="insBlocking"><h4>Мизансцена</h4>${blockingRows(block)}</div>` : ""; })()}
    <div class="ins-sec"><h4>Действие</h4><div class="timeline3"><div><b>Начало</b>${esc(shot.start || "—")}</div><div class="mid"><b>В кадре</b>${esc(shot.action || "—")}</div><div><b>Конец</b>${esc(shot.end || "—")}</div></div></div>
    <div class="ins-sec"><h4>Звук</h4><p>${esc(shot.sound || "—")}</p>${cut?.subs.length ? `<div>${cut.subs.map((sub) => `<span class="subline">«${esc(sub.text)}»</span>`).join("")}</div>` : ""}</div>
    ${shot.screenText || cut?.texts.length ? `<div class="ins-sec"><h4>Текст в кадре</h4>${shot.screenText ? `<p>${esc(shot.screenText)}</p>` : ""}${(cut?.texts || []).map((text) => `<div><span class="stxt">${esc(term(text.style))} · ${esc(text.items.join(" · "))}</span></div>`).join("")}</div>` : ""}
    ${shot.basis.length ? `<div class="ins-sec"><h4>В кадре</h4><div class="pills">${shot.basis.map((entry) => `<a class="pill" href="#/${esc(row.id)}/settings/${encodeURIComponent(settingKey(entry.cat, entry.name))}" title="${esc(`Задаёт · ${entry.ctl}`)}">${icon(entry.cat === "人物" || entry.cat === "造型" ? "person" : entry.cat === "地点" ? "place" : "prop")}${esc(entry.name)}</a>`).join("")}</div></div>` : ""}
    <div class="ins-sec"><h4>Референсы</h4><div class="refstate ${refClass}">${icon(refClass === "bound" ? "check" : refClass === "pending" || refClass === "missing" ? "alert" : "text")}<div><b>${esc(refLabel)}</b>${sf.state === "bound_missing" && sf.missingPath ? `<div class="slot">Не найден файл · <span class="mono">${esc(sf.missingPath)}</span></div>` : ""}${shot.refs.map((slot) => `<div class="slot">${slot.order}. ${esc(term(slot.name))}${slot.use ? ` · ${esc(term(slot.use))}` : ""} · <span class="mono">${esc(slot.path || slot.target)}</span></div>`).join("")}</div></div>
      ${shot.imgs.length ? `<div class="pills">${shot.imgs.map((img) => `<a class="pill id" href="#/${esc(row.id)}/prompts/image?id=${esc(img.id)}" title="${esc(`${img.name} · Задаёт · ${img.ctl}`)}">${esc(img.id)}</a>`).join("")}</div>` : ""}</div>
    ${shot.keyframe ? `<div class="ins-sec"><h4>Промпт первого кадра<span class="act">${copyButton(shot.keyframe, `kf-${shot.id}`)}</span></h4><div class="prompt clamp" data-act="expand">${esc(shot.keyframe)}</div></div>` : ""}
    ${shot.closing_keyframe ? `<div class="ins-sec"><h4>Промпт последнего кадра<span class="act">${copyButton(shot.closing_keyframe, `ckf-${shot.id}`)}</span></h4><div class="prompt clamp" data-act="expand">${esc(shot.closing_keyframe)}</div></div>` : ""}
    ${prompt?.prompt ? `<div class="ins-sec"><h4>Промпт видео${prompt.mode ? ` · ${esc(term(prompt.mode))}` : ""}<span class="act">${copyButton(prompt.prompt, prompt.id)}</span></h4><div class="prompt clamp" data-act="expand">${esc(prompt.prompt)}</div></div>` : ""}
  </div>`;
  host.dataset.back = `#/${row.id}/board${qs}`;
}

/* ================================================================ settings */

const SETTING_CATEGORIES = new Set(["人物", "造型", "地点", "道具"]);

function settingKey(cat, name) {
  return cat ? `${cat}·${name}` : String(name ?? "");
}

function parseSettingKey(raw) {
  if (!raw) return { cat: null, name: "" };
  const sep = raw.indexOf("·");
  if (sep > 0) {
    const cat = raw.slice(0, sep);
    if (SETTING_CATEGORIES.has(cat)) return { cat, name: raw.slice(sep + 1) };
  }
  return { cat: null, name: raw };
}

function presence(C, item) {
  return C.shots
    .filter((shot) => shot.basis.some((entry) => entry.cat === item.cat && entry.name === item.name))
    .map((shot) => shot.id);
}

function entryLocks(item) {
  if (Array.isArray(item?.locks)) return item.locks.filter(Boolean);
  return item?.lock ? [item.lock] : [];
}

function viewSettings(row, E) {
  if (!row.has.settings) return missingView(row, "settings");
  if (!E.settings) return rawFallback(E, E.docs["视觉设定.md"], "Визуальные настройки");
  const C = context(E);
  const settings = E.settings;
  const card = (item) => {
    const seen = new Set(presence(C, item));
    const itemLocks = entryLocks(item);
    const locked = new Set(itemLocks.flatMap((lock) => lock.shots || []));
    const anchor = item.fields["外观特征"];
    const rest = Object.entries(item.fields).filter(([key]) => key !== "外观特征");
    const key = settingKey(item.cat, item.name);
    return `<article class="card asset" id="a-${esc(key)}" data-entry="${esc(item.name)}" data-cat="${esc(item.cat)}">
      <div class="asset-h"><span class="tile">${item.cat === "人物" ? esc(item.name[0]) : icon(item.cat === "地点" ? "place" : item.cat === "造型" ? "person" : "prop")}</span><div><div class="nm">${esc(item.name)}</div><div class="cat">${esc(term(item.cat))}${item.designators.length ? ` · Имя в промпте <span class="mono">${esc(item.designators.join(", "))}</span>` : ""}</div></div></div>
      ${item.overlay ? '<span class="overlay-note">Наложение при монтаже</span>' : ""}
      ${item.desc.map((line) => `<p class="desc">${esc(line)}</p>`).join("")}
      ${anchor ? `<div class="anchor"><b>Внешние признаки</b>${esc(anchor)}</div>` : ""}
      ${rest.map(([k, value]) => `<div class="field"><span class="muted">${esc(term(k))} · </span>${esc(value)}</div>`).join("")}
      ${itemLocks.map((lock) => `<div class="lock"><div class="ln">${icon("lock")}Постоянный признак «${esc(lock.name)}»</div><span class="surface">${esc(lock.surface)}</span><div class="muted small">${lockReach(C, lock)}</div></div>`).join("")}
      ${C.shots.length ? `<div class="presence"><div class="pk"><span>${shotsCount(seen.size)}</span>${seen.size ? `<a href="#/${esc(row.id)}/board?entity=${encodeURIComponent(key)}">К кадрам ${icon("right")}</a>` : ""}</div>
        <div class="pstrip" aria-hidden="true">${C.shots.map((shot) => `<i data-css="flex-grow:${Math.max(0.2, shot.sec)}" class="${seen.has(shot.id) ? (locked.has(shot.id) || locked.has("全集") ? "lk" : "on") : ""}" title="${esc(shot.n)}"></i>`).join("")}</div></div>` : ""}
    </article>`;
  };
  return `<div class="wrap" data-view="settings">
    <div class="head"><div><h2>Визуальные настройки</h2><div class="sub">${esc(term(settings.form))}</div></div><div class="actions">${editButton(E.docs["视觉设定.md"], "", "Править", "btn ghost")}</div></div>
    ${problemNotices(E)}
    ${settings.era.period || settings.era.facets.length ? `<section class="era"><div class="era-l"><div class="eyebrow">Эпоха</div><div class="p">${esc(settings.era.period)}</div></div>
      <div class="era-r">${settings.era.facets.map((facet) => `<div><div class="k">${esc(term(facet.k))}</div><div class="v">${esc(facet.v)}</div></div>`).join("")}</div></section>` : ""}
    ${["人物", "造型", "地点", "道具"].map((category) => { const items = settings.items.filter((item) => item.cat === category); if (!items.length) return "";
      return `<div class="section-t"><h3>${term(category)}</h3><span class="n">${items.length}</span></div><div class="assets">${items.map(card).join("")}</div>`; }).join("")}
  </div>`;
}

/** How far a continuity lock reaches, in the words its scope was written in. */
function lockReach(C, lock) {
  if (lock.shots.includes("全集")) return `Во всей серии · ${shotsCount(C.shots.length)}`;
  if (lock.scope === "入画") return C.shots.length ? `При появлении · ${shotsCount(lock.shots.length)}` : "При появлении в кадре после создания раскадровки";
  return `Закреплено · ${shotsCount(lock.shots.length)}`;
}

/* ================================================================ prompts */

/** One copy unit per generation: a delivery group stands in for its members, in sequence. */
function videoCopyUnits(row, E) {
  const groups = E.videoGroups || [];
  const groupOf = new Map(groups.flatMap((group) => group.members.map((member) => [member, group])));
  const shortId = (id) => id.replace(/^MOTION-(EP\d+-)?/, "");
  const units = [];
  const placed = new Set();
  for (const prompt of E.videoPrompts || []) {
    const group = groupOf.get(prompt.id);
    if (group && placed.has(group.id)) continue;
    if (group) {
      placed.add(group.id);
      units.push({ key: group.id, id: group.id, title: group.title, meta: [`${num(group.sec)} с · ${shotsCount(group.members.length)}`, `В группе ${group.members.map((member) => esc(shortId(member))).join(", ")}`], text: group.prompt });
      continue;
    }
    units.push({ key: prompt.id, id: prompt.id, title: prompt.title, meta: [`${num(prompt.sec)} с${prompt.mode ? ` · ${esc(term(prompt.mode))}` : ""}`, prompt.shot ? `Кадр <a href="#/${esc(row.id)}/board/${esc(prompt.shot)}">${esc(sceneShort(prompt.shot))}</a>` : ""], text: prompt.prompt });
  }
  return units;
}

function keyframeCopyUnits(shots) {
  const units = [];
  for (const shot of shots || []) {
    if (shot.keyframe) {
      units.push({ key: `kf-${shot.id}`, id: shot.id, title: shot.title, meta: [`${esc(term(shot.scale) || "Крупность не указана")} · ${num(shot.sec)} с`, "Первый кадр"], text: shot.keyframe });
    }
    if (shot.closing_keyframe) {
      units.push({ key: `ckf-${shot.id}`, id: `${shot.id}-closing`, title: shot.title, meta: [`${esc(term(shot.scale) || "Крупность не указана")} · ${num(shot.sec)} с`, "Последний кадр"], text: shot.closing_keyframe });
    }
  }
  return units;
}

function musicCopyUnits(E) {
  return (E.musicPrompts || []).map((music) => {
    const meta = [
      music.sec ? `${esc(num(music.sec))} с` : "",
      music.range ? `Интервал · ${esc(music.range)}` : "",
      music.use ? `Назначение · ${esc(music.use)}` : "",
      music.mood ? `${music.instruments ? "Настроение" : "Настроение и инструменты"} · ${esc(music.mood)}` : "",
      music.style ? `Стиль · ${esc(music.style)}` : "",
      music.instruments ? `Инструменты · ${esc(music.instruments)}` : "",
      music.tempo ? `Ритм · ${esc(music.tempo)}` : "",
      music.avoid ? `Исключить · ${esc(music.avoid)}` : "",
      music.notes ? `Заметки · ${esc(music.notes)}` : "",
    ].filter(Boolean);
    return { key: music.id, id: music.id, title: music.title, meta, text: music.prompt };
  });
}

function renderPromptCard(item, open) {
  const hasText = Boolean(item.text);
  return `<article class="card pcard ${S.copied.has(item.key) ? "copied" : ""}" id="p-${esc(item.id)}" data-key="${esc(item.key)}" data-prompt-id="${esc(item.id)}">
    <div><div class="pid">${esc(item.id)}</div><div class="pt">${esc(item.title)}</div><div class="pm">${item.meta.filter(Boolean).map((line) => `<span>${line}</span>`).join("")}</div></div>
    ${hasText ? `<div class="ptext ${open === item.id ? "" : "clamp"}" data-act="expand">${esc(item.text)}</div>` : '<div class="ptext muted">Текст промпта пока не готов</div>'}
    <div class="pact">${hasText ? copyButton(item.text, item.key) : ""}</div></article>`;
}

function viewPrompts(row, E, arg, q) {
  if (!row.has.imgp && !row.has.vidp && !row.has.board) return missingView(row, "prompts");
  const C = context(E);
  const sets = {
    video: videoCopyUnits(row, E),
    keyframe: keyframeCopyUnits(C.shots),
    image: (E.imagePrompts || []).map((prompt) => ({ key: prompt.id, id: prompt.id, title: prompt.title, meta: [esc(term(prompt.use)), `В кадрах · ${C.shots.filter((shot) => shot.imgs.some((img) => img.id === prompt.id)).length}`], text: prompt.prompt })),
  };
  const musicAll = musicCopyUnits(E);
  const tab = ["video", "keyframe", "image"].includes(arg) ? arg : (sets.video.length || musicAll.length) ? "video" : sets.keyframe.length ? "keyframe" : "image";
  const list = sets[tab].filter((item) => item.text);
  const musicUnits = tab === "video" ? musicAll : [];
  const copyable = [...list, ...musicUnits.filter((item) => item.text)];
  const done = copyable.filter((item) => S.copied.has(item.key)).length;
  const nextItem = copyable.find((item) => !S.copied.has(item.key));
  const nextLabel = nextItem ? nextItem.id.replace(/^(MOTION|SHOT|IMG|GROUP)-(EP\d+-)?/, "").replace(/^MUSIC-(EP\d+-)?/, "Музыка ") : "";
  const open = q.get("id");
  const docFor = { video: E.docs["视频提示词.md"], keyframe: E.docs["分镜.md"], image: E.docs["图片提示词.md"] }[tab];
  const unreadable = { video: row.has.vidp && !E.videoPrompts && !musicAll.length, image: row.has.imgp && !E.imagePrompts, keyframe: row.has.board && !E.board }[tab];
  const videoTabLabel = musicAll.length ? `Видео ${sets.video.length} · Музыка ${musicAll.length}` : `Видео ${sets.video.length}`;
  const hasItems = list.length > 0 || musicUnits.length > 0;
  return `<div class="wrap" data-view="prompts">
    <div class="head"><div><h2>Промпты</h2></div>
      <div class="actions"><div class="seg" role="tablist">${[["video", videoTabLabel], ["keyframe", `Ключевые кадры ${sets.keyframe.length}`], ["image", `Изображения ${sets.image.length}`]].map(([key, label]) => `<a role="tab" href="#/${esc(row.id)}/prompts/${key}" ${tab === key ? 'aria-current="page"' : ""}>${label}</a>`).join("")}</div>${editButton(docFor, "", "Править", "btn ghost")}</div></div>
    ${problemNotices(E)}
    ${unreadable ? `<div data-raw="${esc(docFor)}"><div class="loading">Загрузка текста…</div></div>` : hasItems ? `${copyable.length ? `<div class="card copybar"><span class="bar"><i data-css="width:${(done / copyable.length) * 100}%"></i></span><span class="muted" id="copyProgress">${done} / ${copyable.length}</span>
      ${nextItem ? `<button class="btn sm primary" type="button" data-copy="${esc(nextItem.text)}" data-key="${esc(nextItem.key)}" data-next="1">${icon("copy")}Следующий · <span class="mono">${esc(nextLabel)}</span></button>` : `<span class="status ok">${icon("check")}Всё скопировано</span>`}
      <button class="btn sm ghost" type="button" data-act="clear-copied" data-tab="${tab}">Сбросить метки</button></div>` : ""}
    ${list.length ? `<div class="plist">${list.map((item) => renderPromptCard(item, open)).join("")}</div>` : ""}
    ${musicUnits.length ? `<div class="section-t" id="musicPromptsSection"><h3>Музыка серии</h3><span class="n">${musicUnits.length}</span></div><div class="plist" data-prompt-group="music">${musicUnits.map((item) => renderPromptCard(item, open)).join("")}</div>` : ""}`
      : `<div class="empty"><h3>${tab === "keyframe" ? "Пока нет промптов ключевых кадров" : "Пока нет промптов"}</h3></div>`}
  </div>`;
}

/* ================================================================ film */

function highlight(text, keys) {
  const raw = String(text ?? "");
  const clean = [...new Set((keys || []).map((key) => String(key ?? "")).filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  if (!clean.length) return esc(raw);
  const re = new RegExp(clean.map((key) => key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");
  let out = "";
  let last = 0;
  for (const match of raw.matchAll(re)) {
    out += esc(raw.slice(last, match.index)) + `<mark>${esc(match[0])}</mark>`;
    last = match.index + match[0].length;
  }
  return out + esc(raw.slice(last));
}

function viewFilm(row, E, arg, q) {
  if (!row.has.cut && !row.has.film) return missingView(row, "film");
  const C = context(E);
  const CL = E.cutlist;
  const clipsTab = arg === "clips";
  const header = `<div class="head"><div><h2>Монтаж и видео</h2><div class="sub">${CL ? `${amount(C.cuts.length, "фрагмент", "фрагмента", "фрагментов")} · ${fmt(C.cutTotal)}` : "Монтажного листа пока нет"}</div></div>
      <div class="actions"><div class="seg"><a href="#/${esc(row.id)}/film" ${clipsTab ? "" : 'aria-current="page"'}>Видео</a><a href="#/${esc(row.id)}/film/clips" ${clipsTab ? 'aria-current="page"' : ""}>По кадрам</a></div>${editButton(E.docs["剪辑单.md"], "", "Править монтаж", "btn ghost")}</div></div>`;
  if (row.has.cut && !CL) return `<div class="wrap" data-view="film">${header}${problemNotices(E)}<div data-raw="${esc(E.docs["剪辑单.md"])}"><div class="loading">Загрузка текста…</div></div></div>`;
  if (clipsTab) return `<div class="wrap" data-view="film">${header}${problemNotices(E)}${clipsView(C, row)}</div>`;
  const total = C.cutTotal || 1;
  const X = (t) => `${(t / total) * 100}%`;
  const ticks = [];
  for (let t = 0; t <= total + 0.001; t += total > 90 ? 10 : 5) ticks.push(`<span data-css="left:${X(t)}">${t}</span>`);
  const kindOf = (text) => { for (const scene of C.scenes) for (const block of scene.blocks) if (block.k === "line" && squash(block.text) === squash(text)) return block.tag === "VO" ? "vo" : ""; return ""; };
  const timeline = CL ? `<div class="tl-inner" id="tl">
    <div class="tl-row"><span></span><div class="tl-ruler">${ticks.join("")}</div></div>
    <div class="tl-row"><span class="tl-lab">Видео</span><div class="tl-track">${C.cuts.map((cut, i) => `<button class="tl-cut ${i % 2 ? "b" : ""}${cut.still ? " still" : ""}" type="button" data-cut="${esc(cut.id)}" data-css="left:${X(cut.at)};width:calc(${X(cut.sec)} - 2px)" data-tip-b="${esc(cut.n)}" data-tip="${esc(`${cut.title} · ${num(cut.sec)} с${cut.still ? ` · Стоп-кадр ${moveLabel(cut)}` : ""}`)}">${esc(cut.n.slice(-2))}</button>`).join("")}</div></div>
    <div class="tl-row"><span class="tl-lab">Субтитры</span><div class="tl-track">${C.cuts.flatMap((cut) => cut.subs.map((sub) => { const s = sub.s ?? 0; const e = sub.e ?? cut.sec; return `<span class="tl-sub ${kindOf(sub.text)}" data-css="left:${X(cut.at + s)};width:${X(Math.max(0.1, e - s))}" data-tip="${esc(sub.text)}">${esc(sub.text)}</span>`; })).join("")}</div></div>
    <div class="tl-row"><span class="tl-lab">Текст</span><div class="tl-track">${C.cuts.flatMap((cut) => cut.texts.map((text) => `<span class="tl-txt" data-css="left:${X(cut.at + text.s)};width:${X(Math.max(0.1, text.e - text.s))}" data-tip-b="${esc(term(text.style))}" data-tip="${esc(text.items.join("  ·  "))}">${esc(term(text.style))}</span>`)).join("")}</div></div>
    <div class="tl-row"><span class="tl-lab">Звуки</span><div class="tl-track">${C.cuts.flatMap((cut) => cut.sfx.map((sfx) => { const name = sfx.path.split("/").at(-1); return `<span class="tl-sfx" data-css="left:${X(cut.at + sfx.s)}" data-tip="${esc(`${name} · ${num(sfx.gain)} dB`)}"></span><span class="sfx-l" data-css="left:calc(${X(cut.at + sfx.s)} + 10px)">${esc(name.replace(/\.\w+$/, ""))}</span>`; })).join("")}</div></div>
    ${C.cuts.some((cut) => cut.voices.length) ? `<div class="tl-row"><span class="tl-lab">Голос</span><div class="tl-track">${C.cuts.flatMap((cut) => cut.voices.map((voice) => { const name = voice.path.split("/").at(-1); return `<span class="tl-sfx tl-voice" data-css="left:${X(cut.at + voice.s)}" data-tip="${esc(`${name}${voice.gain ? ` · ${num(voice.gain)} dB` : ""}`)}"></span><span class="sfx-l" data-css="left:calc(${X(cut.at + voice.s)} + 10px)">${esc(name.replace(/\.\w+$/, ""))}</span>`; })).join("")}</div></div>` : ""}
    <div class="tl-head" id="playhead" data-css="left:64px"></div><div class="tl-hit" id="tlhit" aria-label="Перейти к моменту"></div></div>` : "";
  const rows = C.cuts.map((cut) => `<tr data-cut="${esc(cut.id)}" id="r-${esc(cut.id)}"><td class="mono">${esc(cut.n)}</td><td><b>${esc(cut.title)}</b><div class="muted small">${cut.still ? `<span class="pill">Стоп-кадр · ${esc(moveLabel(cut))}</span> ` : ""}${C.shot[cut.shot] ? `<a href="#/${esc(row.id)}/board/${esc(cut.shot)}">Кадр ${esc(sceneShort(cut.shot))}</a> · ` : ""}<span class="mono">${fmt(cut.at)}</span></div></td>
    <td class="mono hide-m">${cut.in.toFixed(2)}–${cut.out.toFixed(2)}</td><td class="mono">${esc(num(cut.sec))} с</td>
    <td>${cut.subs.map((sub) => `<span class="subline">${highlight(sub.text, sub.keys)}</span>`).join("") || '<span class="muted">—</span>'}${cut.texts.map((text) => `<div><span class="stxt">${esc(text.style)} · ${esc(text.items.join(" · "))}</span></div>`).join("")}</td>
    <td class="hide-m">${cut.bed?.path ? `<span class="pill id">Фон · ${esc(cut.bed.path.split("/").at(-1))}</span>` : ""}${cut.voices.map((voice) => `<span class="pill id">${icon("voice")}${esc(voice.path.split("/").at(-1))}</span>`).join("")}${cut.sfx.map((sfx) => `<span class="pill id">${icon("sfx")}${esc(sfx.path.split("/").at(-1))}</span>`).join("")}</td></tr>`).join("");
  const film = E.media.film;
  const ask = CL ? `Собери видео серии ${row.id} по монтажному листу.` : "";
  return `<div class="wrap" data-view="film">${header}${problemNotices(E)}<div class="film">
      <div class="player"><div class="frame">${film ? `<video id="film" src="${esc(mediaUrl(film))}" controls playsinline preload="metadata"></video>` : `<span class="ph-note">Видео пока нет</span>`}</div>
        ${CL ? `<div class="now"><span id="nowCut">${C.cuts[0] ? `CUT ${esc(C.cuts[0].n)} · ${esc(C.cuts[0].title)}` : ""}</span><span id="nowTime">0:00 / ${fmt(C.cutTotal)}</span></div>` : ""}
        ${film ? "" : askButton(ask, false, "Запрос на рендер")}</div>
      <div>
        ${CL ? `<div class="deliv">${[CL.target != null ? `Цель ${num(CL.target)} с` : "", CL.frame ? `${S.series.format.aspect_ratio ? `${S.series.format.aspect_ratio} · ` : ""}${CL.frame.join("×")}${CL.fps ? ` · ${num(CL.fps)} кадр/с` : ""}` : "", CL.lufs != null ? `Громкость ${num(CL.lufs)} LUFS` : "", CL.burn ? "Вшитые субтитры" : "Отдельные субтитры", CL.grain != null ? `Зерно ${num(CL.grain)}` : "", CL.shot_match ? "Согласование кадров" : ""].filter(Boolean).map((item) => `<span class="pill">${esc(item)}</span>`).join("")}</div>
        <section class="card tl">${timeline}</section>
        <div class="scroll-fade"><div class="card table-card" data-scroll-fade><table class="cuts"><thead><tr><th>№</th><th>Кадр</th><th class="hide-m">Вход–выход</th><th>Время</th><th>Субтитры и текст в кадре</th><th class="hide-m">Голос и звуки</th></tr></thead><tbody>${rows}</tbody></table></div></div>
        ${CL.unused.length ? `<p class="muted small">Не вошли · ${esc(CL.unused.join(", "))}</p>` : ""}` : '<div class="empty"><p>Нет монтажного листа</p></div>'}
      </div></div></div>`;
}

function clipsView(C, row) {
  if (!C.shots.length) return '<div class="empty"><p>Нет раскадровки</p></div>';
  return `<div class="clips">${C.shots.map((shot) => { const clip = C.clipByShot[shot.id];
    return `<a class="cliptile" href="#/${esc(row.id)}/board/${esc(shot.id)}" data-shot-tile="${esc(shot.id)}" data-has-clip="${clip ? 1 : 0}">${clip ? `<div class="thumb">${clip.cut.still ? `<img src="${esc(mediaUrl(clip.path))}" alt="${esc(shot.title)} Ключевой кадр" loading="lazy">` : `<video src="${esc(mediaUrl(clip.path))}#t=${num(clip.cut.in)}" preload="metadata" muted playsinline></video>`}<span class="sec">${esc(num(shot.sec))} с</span></div>` : `<div class="thumb">${placeholderSVG(shot)}<span class="sec">${esc(num(shot.sec))} с</span></div>`}<span class="m"><b>${esc(shot.n)}</b>${clip ? esc(shot.title) : "Ожидает генерации"}</span></a>`; }).join("")}</div>`;
}

function bindFilm(C) {
  const video = $("#film");
  const tl = $("#tl");
  if (!tl) return;
  const hit = $("#tlhit");
  const head = $("#playhead");
  const total = C.cutTotal || 1;
  // The rendered film can differ from the declared total by a few frames; scale to what plays.
  const scale = () => (video && video.duration && Number.isFinite(video.duration) ? video.duration / total : 1);
  let last = null;
  const place = (t) => {
    head.style.left = `${64 + (Math.min(total, t) / total) * (tl.clientWidth - 64)}px`;
    const cut = C.cuts.find((item) => t >= item.at && t < item.at + item.sec) || C.cuts.at(-1);
    const now = $("#nowTime");
    if (now) now.textContent = `${fmt(t)} / ${fmt(total)}`;
    if (cut && cut.id !== last) {
      last = cut.id;
      const label = $("#nowCut");
      if (label) label.textContent = `CUT ${cut.n} · ${cut.title}`;
      $$(".cuts tr.on, .tl-cut.on").forEach((node) => node.classList.remove("on"));
      document.getElementById(`r-${cut.id}`)?.classList.add("on");
      $(`.tl-cut[data-cut="${CSS.escape(cut.id)}"]`)?.classList.add("on");
      if (video && !video.paused) document.getElementById(`r-${cut.id}`)?.scrollIntoView({ block: "nearest" });
    }
  };
  const sync = () => place(video ? video.currentTime / scale() : 0);
  const seek = (t) => { if (video) { video.currentTime = t * scale(); } place(t); };
  if (video) ["timeupdate", "seeked", "loadedmetadata"].forEach((name) => video.addEventListener(name, sync));
  hit.addEventListener("click", (event) => {
    const box = hit.getBoundingClientRect();
    if (!(box.width > 0)) return;
    const t = Math.max(0, Math.min(total, ((event.clientX - box.left) / box.width) * total));
    seek(t);
  });
  $$(".cuts tr[data-cut], .tl-cut").forEach((node) => node.addEventListener("click", (event) => {
    if (event.target.closest("a")) return;
    const cut = C.cuts.find((item) => item.id === node.dataset.cut);
    if (cut) seek(cut.at + 0.01);
  }));
  const focus = parseRoute(location.hash).q.get("cut");
  const wanted = C.cuts.find((item) => item.id === focus);
  if (wanted) { seek(wanted.at + 0.01); document.getElementById(`r-${wanted.id}`)?.scrollIntoView({ block: "center" }); }
  else sync();
}

/* ================================================================ review */

function viewReview(row, E, arg) {
  if (!row.has.review) return missingView(row, "review");
  const review = E.review;
  const hooks = review?.deleted_hooks || [];
  if (!review || (!review.findings.length && !hooks.length && !review.verdict)) {
    return `<div class="wrap" data-view="review"><div class="head"><div><h2>Результаты проверки</h2><div class="sub"></div></div><div class="actions">${editButton(E.docs.review, "", "Править", "btn ghost")}</div></div>${problemNotices(E)}<div data-raw="${esc(E.docs.review)}"><div class="loading">Загрузка текста…</div></div></div>`;
  }
  const C = context(E);
  const counts = { must: 0, should: 0, could: 0 };
  review.findings.forEach((finding) => counts[finding.sev]++);
  if (arg && S.reviewFilter !== "all" && review.findings.some((finding) => finding.id === arg && finding.sev !== S.reviewFilter)) {
    S.reviewFilter = "all";
  }
  const list = review.findings.filter((finding) => S.reviewFilter === "all" || finding.sev === S.reviewFilter);
  const where = (id) => {
    if (id.startsWith("SHOT-")) return `<a class="pill id" href="#/${esc(row.id)}/board/${esc(id)}">${icon("film")}Кадр ${esc(sceneShort(id))} ${esc(C.shot[id]?.title || "")}</a>`;
    if (id.startsWith("CUT-")) return `<a class="pill id" href="#/${esc(row.id)}/film?cut=${esc(id)}">${icon("sfx")}Монтаж ${esc(sceneShort(id))}</a>`;
    return `<a class="pill id" href="#/${esc(row.id)}/script/${esc(id)}">${icon("text")}Сценарий ${esc(sceneShort(id))}</a>`;
  };
  const tone = review.verdictTone || "warn";
  const scopeText = review.scope ? review.scope.split(/[、,，]\s*/).map(term).join(" · ") : (review.independent ? "Независимая проверка" : "Самопроверка");
  const hooksHtml = hooks.length ? `<article class="card finding should" id="f-deleted-hooks"><div class="fb">
    <div class="fh"><span class="tag should">Сохранить сильные моменты</span><span class="t">Удалённые зацепки</span></div>
    <div>${hooks.map((hook) => `<p>${esc(hook)}</p>`).join("")}</div>
  </div></article>` : "";
  return `<div class="wrap" data-view="review">
    <div class="head"><div><h2>Результаты проверки</h2><div class="sub"></div></div><div class="actions">${editButton(E.docs.review, "", "Править", "btn ghost")}</div></div>
    ${problemNotices(E)}
    <section class="verdict"><span class="vv ${esc(tone)}">${icon(tone === "ok" ? "check" : "alert")}${esc(term(review.verdict) || "Проверено")}</span><span class="vm">${esc(scopeText)}</span>
      ${review.findings.length ? `<div class="seg">${[["all", `Все ${review.findings.length}`], ["must", `Обязательно ${counts.must}`], ["should", `Рекомендуем ${counts.should}`], ["could", `Идеи ${counts.could}`]].map(([key, label]) => `<button type="button" data-rf="${key}" aria-pressed="${S.reviewFilter === key}">${label}</button>`).join("")}</div>` : ""}</section>
    ${list.map((finding) => { const shots = finding.targets.filter((id) => C.shot[id]);
      return `<article class="card finding ${finding.sev}" id="f-${esc(finding.id)}"><div class="fb">
      <div class="fh"><span class="tag ${finding.sev}">${SEVERITY_LABEL[finding.sev]}</span><span class="t">${esc(finding.title)}</span><span class="rid">${esc(finding.id)}</span></div>
      <div class="fgrid"><span class="k">Где</span><div class="pills">${finding.targets.map(where).join("") || esc(finding.where || "—")}</div>
        <span class="k">Проблема</span><div>${esc(finding.evidence || "—")}</div>
        <span class="k">Влияние</span><div>${esc(finding.impact || "—")}</div>
        <span class="k">Правка</span><div class="fix">${esc(finding.fix || "—")}</div></div>
      <div class="ff"><button class="btn sm ${finding.sev === "must" ? "primary" : ""}" type="button" data-copy="${esc(`Исправь серию ${row.id} по замечанию ${finding.id} «${finding.title}». ${finding.fix}`)}" data-copy-label="Скопировано. Вставьте запрос в чат.">${icon("copy")}Копировать запрос на правку</button>
        ${shots.length ? `<span class="mini-thumbs">${shots.map((id) => `<a href="#/${esc(row.id)}/board/${esc(id)}" title="${esc(id)}">${thumb(C, C.shot[id], false)}</a>`).join("")}</span>` : ""}</div>
    </div></article>`; }).join("")}
    ${hooksHtml}
  </div>`;
}

/* ================================================================ files and editor */

function viewFiles() {
  const visible = (S.files || []).filter((file) => creatorSection(file.path, S.status?.ownership));
  const groups = new Map();
  for (const file of visible) {
    const key = episodeName(file.path) || "Сериал";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(file);
  }
  const order = [...groups.keys()].sort((a, b) => (a === "Сериал" ? -1 : b === "Сериал" ? 1 : a.localeCompare(b, "ru-RU", { numeric: true })));
  const rank = (file) => SECTION_ORDER.indexOf(creatorSection(file.path, S.status?.ownership));
  return `<div class="wrap" data-view="files"><div class="head"><div><h2>Все файлы</h2><div class="sub">${visible.length}</div></div></div>
    ${(S.tree?.warnings || []).length ? '<div class="notice">Часть файлов не удалось открыть. Здесь показаны все доступные.</div>' : ""}
    ${order.map((key) => `<div class="file-group"><h4>${esc(key)}</h4><div class="card files-list">${groups.get(key).sort((a, b) => rank(a) - rank(b) || fileLabel(a.path).localeCompare(fileLabel(b.path), "ru-RU")).map(fileRow).join("")}</div></div>`).join("") || '<div class="empty"><p>Пока нет файлов</p></div>'}
  </div>`;
}

function viewFile(q) {
  const path = q.get("path") || "";
  const file = (S.files || []).find((item) => item.path === path);
  const back = episodeName(path) ? `#/${episodeName(path)}` : "#/files";
  return `<div class="wrap" data-view="file"><div class="head"><div><div class="eyebrow">${esc([episodeName(path) || "Сериал", CONTENT_META[creatorSection(path)]?.label].filter(Boolean).join(" · "))}</div><h2>${esc(fileLabel(path))}</h2><div class="sub mono">${esc(displayFilename(path))}</div></div>
    <div class="actions"><a class="btn ghost" href="${esc(back)}">${icon("left")}Назад</a>${file && creatorEditable(file) ? editButton(path) : ""}</div></div>
    <div data-raw="${esc(path)}" data-kind="${file?.type === "media" ? "media" : "text"}"><div class="loading">Загрузка…</div></div></div>`;
}

async function fillRaw(sequence) {
  for (const host of $$("[data-raw]")) {
    const path = host.dataset.raw;
    if (!path) { host.innerHTML = '<p class="muted">Файл не найден.</p>'; continue; }
    try {
      if (host.dataset.kind === "media") {
        const info = await api(`/api/media?${query({ project: S.project, path })}`);
        if (sequence !== S.renderSequence) return;
        const box = element("div", "media-view");
        const node = document.createElement(info.kind === "video" ? "video" : info.kind === "audio" ? "audio" : "img");
        node.src = info.contentUrl;
        if (info.kind === "image") node.alt = fileLabel(path);
        else { node.controls = true; node.preload = "metadata"; if (info.kind === "video") node.playsInline = true; }
        box.append(node, element("span", "muted small", formatBytes(info.size)));
        host.replaceChildren(box);
      } else {
        const data = await api(`/api/file?${query({ project: S.project, path })}`);
        if (sequence !== S.renderSequence) return;
        host.replaceChildren(renderDocument(path, data.content));
      }
    } catch (error) {
      if (sequence !== S.renderSequence) return;
      host.innerHTML = `<div class="notice danger">${icon("alert")}<span>${esc(friendlyFailure(error.message))}</span></div>`;
    }
  }
}

function viewEdit(q) {
  const path = q.get("path") || "";
  return `<div class="wrap" data-view="edit"><div id="editNotice"></div><div class="edit-shell"><div class="editbar" id="editbar">${icon("edit")}<b class="mono">${esc(displayFilename(path))}</b>
      <span class="actions"><span class="state" id="editState">Загрузка…</span><a class="btn sm ghost" href="${esc(q.get("back") || viewForPath(path))}">Назад</a><button class="btn sm primary" type="button" id="saveButton" data-act="save" disabled>Сохранить <kbd>⌘S</kbd></button></span></div>
    <div id="editExternalBanner"></div>
    <label class="sr-only" for="editor">Оригинал</label><textarea class="editor" id="editor" spellcheck="false" disabled></textarea></div></div>`;
}

function findHeadingOffset(content, at) {
  const target = String(at || "").trim();
  if (!target) return -1;
  const text = String(content || "");
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const headingRe = new RegExp(`^##[ \\t\\u3000]+${escaped}(?=[ \\t\\u3000·\\r\\n]|$)`);
  let fence = null;
  let inComment = false;
  let offset = 0;
  for (const rawLine of text.split("\n")) {
    const lineStart = offset;
    offset += rawLine.length + 1;
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (fence !== null) {
      if (fence.test(line)) fence = null;
      continue;
    }
    let scan = line;
    if (inComment) {
      const closeAt = scan.indexOf("-->");
      if (closeAt === -1) continue;
      inComment = false;
      scan = scan.slice(closeAt + 3);
    }
    const fenceOpen = FENCE_OPEN.exec(scan);
    if (fenceOpen) {
      fence = fenceClose(fenceOpen[1]);
      continue;
    }
    let stripped = scan;
    for (let prev = null; prev !== stripped;) {
      prev = stripped;
      stripped = stripped.replace(/<!--[\s\S]*?-->/g, "");
    }
    const openAt = stripped.indexOf("<!--");
    if (openAt !== -1) {
      inComment = true;
      stripped = stripped.slice(0, openAt);
    }
    if (headingRe.test(stripped) && line.trimStart().startsWith("##")) {
      return lineStart + line.indexOf("##");
    }
  }
  return -1;
}

async function openEditor(q, sequence) {
  const path = q.get("path") || "";
  const at = q.get("at") || "";
  try {
    const data = await api(`/api/file?${query({ project: S.project, path })}`);
    if (sequence !== S.renderSequence) return;
    const editable = Boolean(data.writable);
    S.edit = {
      path,
      version: data.version,
      original: data.content,
      dirty: false,
      saving: false,
      writable: editable,
      externalVersion: null,
      dismissedVersion: null,
    };
    const editor = $("#editor");
    editor.value = data.content;
    editor.disabled = !editable;
    editor.addEventListener("input", () => setDirty(editor.value !== S.edit.original));
    setDirty(false);
    $("#editState").textContent = editable ? "Загружено" : "Только чтение";
    if (at) {
      const fullText = editor.value;
      const index = findHeadingOffset(fullText, at);
      if (index >= 0) {
        // Measure the wrapped height of everything above the heading, so the
        // shot lands at the top however long its preceding lines wrap.
        editor.value = fullText.slice(0, index);
        const above = editor.scrollHeight;
        editor.value = fullText;
        editor.focus({ preventScroll: true });
        editor.setSelectionRange(index, index);
        editor.scrollTop = Math.max(0, above - 40);
      }
    } else if (editable) editor.focus({ preventScroll: true });
  } catch (error) {
    if (sequence !== S.renderSequence) return;
    $("#editState").textContent = "";
    $("#editNotice").innerHTML = `<div class="notice danger">${icon("alert")}<span>${esc(friendlyFailure(error.message))}</span></div>`;
  }
}

function setDirty(dirty) {
  if (!S.edit) return;
  S.edit.dirty = dirty;
  const save = $("#saveButton");
  if (save) save.disabled = !S.edit.writable || S.edit.saving || !dirty;
  const state = $("#editState");
  if (state && !S.edit.saving) state.textContent = dirty ? "Есть правки" : state.textContent === "Есть правки" ? "Сохранено" : state.textContent;
  document.title = `${dirty ? "● " : ""}${document.title.replace(/^● /, "")}`;
}

function showExternalUpdateBanner(diskVersion, dirty) {
  const host = $("#editExternalBanner");
  if (!host || !S.edit) return;
  if ($('#saveError[data-conflict="1"]')) return;
  S.edit.externalVersion = diskVersion;
  const text = dirty
    ? "Файл изменился на диске. Ваши правки остались в редакторе."
    : "Файл изменился на диске";
  const loadLabel = dirty ? "Загрузить с диска" : "Загрузить новую версию";
  host.innerHTML = `<div class="external-update-banner" id="externalUpdateBanner" role="status">${icon("alert")}<span>${esc(text)}</span>
    <span class="actions"><button class="btn sm" type="button" data-act="apply-external">${esc(loadLabel)}</button><button class="btn sm ghost" type="button" data-act="dismiss-external">Скрыть</button></span></div>`;
}

function hideExternalUpdateBanner() {
  const host = $("#editExternalBanner");
  if (host) host.innerHTML = "";
}

async function reloadEditorFromDisk({ preserveScroll = true, silentLabel = "" } = {}) {
  const edit = S.edit;
  const editor = $("#editor");
  if (!edit || !editor) return false;
  const savedScrollTop = preserveScroll ? editor.scrollTop : 0;
  try {
    const data = await api(`/api/file?${query({ project: S.project, path: edit.path })}`);
    if (S.edit !== edit) return false;
    edit.version = data.version;
    edit.original = data.content;
    edit.externalVersion = null;
    edit.dismissedVersion = null;
    edit.writable = Boolean(data.writable);
    editor.value = data.content;
    editor.disabled = !edit.writable;
    if (preserveScroll) editor.scrollTop = savedScrollTop;
    setDirty(false);
    hideExternalUpdateBanner();
    const notice = $("#editNotice");
    if (notice) notice.innerHTML = "";
    const state = $("#editState");
    if (state) state.textContent = silentLabel || (edit.writable ? "Загружено" : "Только чтение");
    return true;
  } catch (error) {
    if (S.edit === edit) toast(friendlyFailure(error.message));
    return false;
  }
}

async function save({ force = false } = {}) {
  const edit = S.edit;
  if (!edit || (!edit.dirty && !force) || edit.saving || !edit.writable) return;
  const editor = $("#editor");
  const content = editor.value;
  edit.saving = true;
  setDirty(true);
  $("#editState").textContent = "Сохранение…";
  try {
    const body = force
      ? { content, expectedVersion: edit.version, force: true }
      : { content, expectedVersion: edit.version };
    const result = await api(`/api/file?${query({ project: S.project, path: edit.path })}`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (S.edit !== edit) return;
    // Structured views must never show the text from before this save.
    S.episodes = new Map();
    edit.version = result.version;
    edit.original = content;
    edit.externalVersion = null;
    edit.dismissedVersion = null;
    edit.saving = false;
    $("#editNotice").innerHTML = "";
    hideExternalUpdateBanner();
    $("#editState").textContent = `Сохранено · ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    setDirty(!savedContentIsCurrent(content, editor.value));
    toast(force ? "Файл перезаписан. Страница обновлена." : "Файл сохранён. Страница обновлена.");
    try { await refreshProject(); await seedRevision(); } catch (_error) { toast("Файл сохранён. Не удалось обновить страницу. Повторите попытку позже."); }
  } catch (error) {
    if (S.edit !== edit) return;
    edit.saving = false;
    setDirty(true);
    $("#editState").textContent = "Не сохранено";
    const conflict = error.status === 409;
    if (conflict) {
      hideExternalUpdateBanner();
      const lines = error.data?.lines;
      const diskInfo = typeof lines === "number" ? ` (строк на диске — ${lines})` : "";
      $("#editNotice").innerHTML = `<div class="conflict-card" id="saveError" data-conflict="1" role="alert">
        <div class="conflict-title">${icon("alert")}<span>На диске более новая версия документа</span></div>
        <div class="conflict-body">Файл изменён вне студии${esc(diskInfo)}. Ваши правки остались в редакторе.</div>
        <div class="conflict-actions">
          <button class="btn sm ghost" type="button" data-act="copy-draft">${icon("copy")}Копировать мои правки</button>
          <span class="conflict-spacer"></span>
          <button class="btn sm" type="button" data-act="reload-latest">Загрузить с диска</button>
          <button class="btn sm danger" type="button" data-act="force-save">Заменить моей версией</button>
        </div>
      </div>`;
    } else {
      $("#editNotice").innerHTML = `<div class="notice danger" id="saveError" data-conflict="0">${icon("alert")}<span>${esc(friendlyFailure(error.message))}</span></div>`;
    }
  }
}

/* ================================================================ search */

function openPalette(initial = "") {
  const host = $("#palette");
  const route = parseRoute(location.hash);
  S.palette.scope = route.ep ? "ep" : "series";
  S.palette.ep = route.ep;
  host.hidden = false;
  host.innerHTML = `<div class="pal"><div class="pal-in">${icon("search")}<input id="palq" placeholder="Реплики, кадры, образы, промпты, замечания…" autocomplete="off" aria-label="Поиск"><kbd>esc</kbd></div>
    <div class="pal-scope">${route.ep ? `<button class="pill ${S.palette.scope === "ep" ? "on" : ""}" type="button" data-scope="ep">Серия ${esc(route.ep)}</button>` : ""}<button class="pill ${S.palette.scope === "series" ? "on" : ""}" type="button" data-scope="series">Сериал</button></div>
    <div class="pal-res" id="palres" role="listbox"></div></div>`;
  const input = $("#palq");
  input.value = initial;
  input.focus();
  input.addEventListener("input", () => { S.palette.sel = 0; scheduleSearch(); });
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      S.palette.sel = Math.max(0, Math.min(S.palette.items.length - 1, S.palette.sel + (event.key === "ArrowDown" ? 1 : -1)));
      paintResults(input.value, true);
    }
    if (event.key === "Enter" && S.palette.items[S.palette.sel]) pick(S.palette.items[S.palette.sel]);
  });
  scheduleSearch(0);
}

function scheduleSearch(delay = 140) {
  clearTimeout(S.palette.timer);
  S.palette.timer = setTimeout(runSearch, delay);
}

async function runSearch() {
  const input = $("#palq");
  if (!input) return;
  const text = input.value.trim();
  const sequence = ++S.palette.sequence;
  if (!text) { S.palette.items = []; paintResults(""); return; }
  try {
    const params = { project: S.project, q: text, scope: S.palette.scope };
    if (S.palette.scope === "ep" && S.palette.ep) params.ep = S.palette.ep;
    const data = await api(`/api/search?${query(params)}`);
    if (sequence !== S.palette.sequence) return;
    S.palette.items = data.hits;
    paintResults(text);
  } catch (error) {
    if (sequence !== S.palette.sequence) return;
    $("#palres").innerHTML = `<div class="pal-empty">${esc(friendlyFailure(error.message))}</div>`;
  }
}

function snippet(hit) {
  const text = hit.snippet;
  const at = hit.at;
  if (at < 0) return esc(text);
  return `${hit.clipped ? "…" : ""}${esc(text.slice(0, at))}<mark>${esc(text.slice(at, at + hit.len))}</mark>${esc(text.slice(at + hit.len))}`;
}

function paintResults(text, keepScroll = false) {
  const host = $("#palres");
  if (!host) return;
  if (!text) {
    host.innerHTML = '<div class="pal-hint">Введите реплику, номер кадра, имя, промпт или замечание</div>';
    return;
  }
  const hits = S.palette.items;
  if (!hits.length) { host.innerHTML = `<div class="pal-empty">Нет результатов по запросу «${esc(text)}»</div>`; return; }
  const groups = [...new Set(hits.map((hit) => hit.g))];
  host.innerHTML = groups.map((group) => `<div class="pal-g">${esc(term(group))}</div>${hits.map((hit, index) => ({ hit, index })).filter((item) => item.hit.g === group).map(({ hit, index }) => {
    const inTitle = hit.field !== "x";
    const whereHtml = hit.field === "w" ? snippet(hit) : esc(abbreviateSearchWhere(hit));
    return `<div class="pal-item" role="option" data-i="${index}" aria-selected="${index === S.palette.sel}"><span class="w" title="${esc(hit.w)}">${S.palette.scope === "series" ? `${esc(hit.ep)} · ` : ""}${whereHtml}</span><span class="x">${hit.field === "t" ? snippet(hit) : esc(hit.t)}${inTitle ? "" : `<span class="sn">${snippet(hit)}</span>`}</span></div>`;
  }).join("")}`).join("");
  $$(".pal-item", host).forEach((node) => node.addEventListener("click", () => pick(S.palette.items[Number(node.dataset.i)])));
  const selected = $('.pal-item[aria-selected="true"]', host);
  if (keepScroll && selected) selected.scrollIntoView({ block: "nearest" });
}

function hitHref(hit) {
  const base = `#/${hit.ep}`;
  if (hit.view === "board") return `${base}/board/${hit.arg}`;
  if (hit.view === "script") return `${base}/script/${hit.arg}`;
  if (hit.view === "settings") return `${base}/settings/${encodeURIComponent(settingKey(hit.w, hit.arg))}`;
  if (hit.view === "prompts") return `${base}/prompts/${hit.arg}?id=${encodeURIComponent(hit.id)}`;
  if (hit.view === "review") return `${base}/review/${hit.arg}`;
  if (hit.view === "film") return `${base}/film?cut=${encodeURIComponent(hit.cut || "")}`;
  return base;
}

function pick(hit) {
  closePalette();
  S.pendingLine = hit.line || null;
  go(hitHref(hit));
}
const closePalette = () => { const host = $("#palette"); host.hidden = true; host.innerHTML = ""; };

/* ================================================================ render */

function applyCss(root) {
  // Geometry goes through the CSSOM, which the page's CSP allows; inline style attributes it does not.
  for (const node of $$("[data-css]", root)) {
    node.style.cssText = node.dataset.css;
    node.removeAttribute("data-css");
  }
}

function updateScrollFades() {
  if (!hasDocument) return;
  for (const scroller of $$("[data-scroll-fade]")) {
    const shell = scroller.closest(".scroll-fade");
    if (!shell) continue;
    const more = scroller.scrollWidth > scroller.clientWidth + 2
      && scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 2;
    shell.classList.toggle("has-scroll-right", more);
  }
}

function bindScrollFades(root) {
  if (!hasDocument) return;
  for (const scroller of $$("[data-scroll-fade]", root)) {
    scroller.addEventListener("scroll", updateScrollFades, { passive: true });
  }
  updateScrollFades();
}

function captureViewFocus() {
  if (!hasDocument) return null;
  const active = document.activeElement;
  if (!active || active === document.body || active === document.documentElement) return null;
  const palette = $("#palette");
  if (palette && !palette.hidden && palette.contains(active)) return null;
  const inView = $("#view")?.contains(active);
  const inInspector = $("#inspector")?.contains(active);
  if (!inView && !inInspector) return null;
  const rootSel = inInspector ? "#inspector" : "#view";
  if (active.id) return { rootSel, selector: `#${CSS.escape(active.id)}` };
  if (active.dataset?.shot) return { rootSel, selector: `[data-shot="${CSS.escape(active.dataset.shot)}"]` };
  if (active.dataset?.key) return { rootSel, selector: `[data-key="${CSS.escape(active.dataset.key)}"]` };
  if (active.dataset?.act) return { rootSel, selector: `[data-act="${CSS.escape(active.dataset.act)}"]` };
  if (active.dataset?.rf) return { rootSel, selector: `[data-rf="${CSS.escape(active.dataset.rf)}"]` };
  if (active.dataset?.layout) return { rootSel, selector: `[data-layout="${CSS.escape(active.dataset.layout)}"]` };
  const href = active.getAttribute?.("href");
  if (href) {
    const cls = active.classList?.contains("scene-link") ? "a.scene-link" : "a";
    return { rootSel, selector: `${cls}[href="${CSS.escape(href)}"]` };
  }
  return null;
}

function restoreViewFocus(saved) {
  if (!saved || !hasDocument) return;
  const palette = $("#palette");
  if (palette && !palette.hidden && palette.contains(document.activeElement)) return;
  const root = $(saved.rootSel);
  if (!root) return;
  const target = $(saved.selector, root);
  if (target && typeof target.focus === "function") target.focus({ preventScroll: true });
}

function bindBoardBlocking() {
  const details = $("#boardBlockingDetails");
  if (!details) return;
  details.addEventListener("toggle", () => { S.blockingOpen = details.open; });
}

function go(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

function showError(message) {
  $("#view").innerHTML = `<div class="wrap"><div class="notice danger" id="notices">${icon("alert")}<span>${esc(message)}</span></div></div>`;
  $("#view").dataset.state = "error";
}

async function render({ silent = false } = {}) {
  const sequence = ++S.renderSequence;
  const route = parseRoute(location.hash);
  if (!silent) closeMenus();
  if (!S.series) return;
  const view = $("#view");
  if (route.page !== "edit") S.edit = null;
  const savedScrollX = silent ? window.scrollX : 0;
  const savedScrollY = silent ? window.scrollY : 0;
  const savedInsScrollTop = silent ? ($("#inspector .ins-body")?.scrollTop ?? null) : null;
  const savedFocus = silent ? captureViewFocus() : null;
  const blockingDetails = $("#boardBlockingDetails");
  if (silent && blockingDetails) S.blockingOpen = blockingDetails.open;
  if (!silent) view.dataset.state = "loading";
  let E = null;
  const row = route.ep ? rowById(route.ep) : null;
  if (route.page === "episode" && row) {
    if (!S.episodes.has(row.id)) {
      if (!silent) {
        renderTop(route);
        view.innerHTML = '<div class="loading">Загрузка серии…</div>';
      }
    }
    try { E = await loadEpisode(row.id); }
    catch (error) { if (sequence === S.renderSequence && !silent) showError(friendlyFailure(error.message)); return; }
    if (sequence !== S.renderSequence) return;
  }
  renderTop(route);
  let html;
  if (route.page === "files") html = viewFiles();
  else if (route.page === "file") html = viewFile(route.q);
  else if (route.page === "edit") html = viewEdit(route.q);
  else if (route.page === "episode" && !row) html = `<div class="wrap"><div class="empty"><h3>Серия ${esc(route.ep)} не найдена</h3><p>Возможно, её переместили или переименовали.</p><a class="btn" href="#/">К сериалу</a></div></div>`;
  else if (route.page === "episode" && row.legacy) html = viewLegacyEpisode(row);
  else if (route.page === "episode") {
    const args = [row, E, route.arg, route.q];
    switch (route.view) {
      case "script": html = viewScript(...args); break;
      case "settings": html = viewSettings(...args); break;
      case "board": html = viewBoard(...args); break;
      case "prompts": html = viewPrompts(...args); break;
      case "film": html = viewFilm(...args); break;
      case "review": html = viewReview(...args); break;
      default: html = viewEpisode(...args);
    }
  } else html = viewOverview();
  view.innerHTML = html;
  applyCss(view);
  applyCss($("#topbar"));
  bindBoardBlocking();
  bindScrollFades(view);
  const viewLabel = VIEWS.find((item) => item.key === route.view)?.label || "";
  document.title = `${route.ep ? `${route.ep} ${viewLabel} · ` : ""}«${creatorTitle(S.series.title)}» · Студия сериалов`;
  renderInspector(row, E, route.page === "episode" && route.view === "board" ? route.arg : null);
  applyCss($("#inspector"));
  if (route.page === "episode" && route.view === "film" && E) bindFilm(context(E));
  if (route.page === "edit") await openEditor(route.q, sequence);
  if (sequence !== S.renderSequence) return;
  view.dataset.route = location.hash || "#/";
  view.dataset.state = "ready";
  if (silent) {
    window.scrollTo(savedScrollX, savedScrollY);
    if (savedInsScrollTop !== null) {
      const insBody = $("#inspector .ins-body");
      if (insBody) insBody.scrollTop = savedInsScrollTop;
    }
    restoreViewFocus(savedFocus);
  } else {
    afterRender(route);
  }
  await fillRaw(sequence);
}

function afterRender(route) {
  let node = null;
  if (route.view === "script" && route.arg) node = document.getElementById(route.arg);
  if (route.view === "board" && route.arg) node = document.getElementById(`c-${route.arg}`);
  if (route.view === "settings" && route.arg) {
    node = document.getElementById(`a-${route.arg}`) || $(`.asset[data-entry="${CSS.escape(route.arg)}"]`);
  }
  if (route.view === "review" && route.arg) node = document.getElementById(`f-${route.arg}`);
  if (route.view === "prompts" && route.q.get("id")) node = document.getElementById(`p-${route.q.get("id")}`);
  if (S.pendingLine) {
    const line = $$("[data-line]").find((item) => item.dataset.line === S.pendingLine);
    if (line) { node = line; line.classList.add("hl"); }
    S.pendingLine = null;
  }
  if (node) {
    const target = node;
    requestAnimationFrame(() => {
      target.scrollIntoView({ block: route.view === "board" ? "nearest" : "start" });
      if (!target.classList.contains("hl")) { target.classList.add("flash"); setTimeout(() => target.classList.remove("flash"), 1300); }
    });
  } else if (!(route.view === "board" && route.arg) && route.page !== "edit") scrollTo(0, 0);
}

function toast(message) {
  const host = $("#toast");
  host.textContent = message;
  host.classList.add("show");
  clearTimeout(host.hideTimer);
  host.hideTimer = setTimeout(() => host.classList.remove("show"), 2400);
}

/* ================================================================ events */

async function onClick(event) {
  const node = event.target;
  if (!node.closest("#epMenu") && !node.closest("#epMenuBtn")) closeMenus();
  if (node.closest("#epMenuBtn")) { episodeMenu(node.closest("#epMenuBtn")); return; }
  if (node.id === "palette") { closePalette(); return; }
  if (node.id === "scrim") { go($("#inspector").dataset.back || location.hash.split("/SHOT-")[0]); return; }
  const scope = node.closest("[data-scope]");
  if (scope) { S.palette.scope = scope.dataset.scope; $$(".pal-scope .pill").forEach((pill) => pill.classList.toggle("on", pill === scope)); S.palette.sel = 0; scheduleSearch(0); return; }
  const copy = node.closest("[data-copy]");
  if (copy) {
    const copied = await writeClipboard(copy.dataset.copy);
    if (copy.dataset.key) {
      S.copied.add(copy.dataset.key);
      local.set(`copied.${S.project}`, [...S.copied]);
    }
    toast(copied ? (copy.dataset.copyLabel || `Скопировано · ${amount(copy.dataset.copy.length, "символ", "символа", "символов")}`) : "Браузер заблокировал буфер обмена. Выделите текст и скопируйте вручную.");
    if (copy.dataset.key) {
      const route = parseRoute(location.hash);
      const next = copy.dataset.next ? copy.dataset.key : null;
      await render();
      if (next) {
        const domId = next.startsWith("ckf-") ? `${next.slice(4)}-closing` : next.replace(/^kf-/, "");
        document.getElementById(`p-${domId}`)?.scrollIntoView({ block: "center" });
      }
      if (route.view !== "prompts") $(`#inspector [data-key="${CSS.escape(copy.dataset.key)}"]`)?.focus();
    }
    return;
  }
  const jump = node.closest("[data-go]");
  if (jump && jump.dataset.go && !jump.disabled && !node.closest("a")) { go(jump.dataset.go); return; }
  const nav = node.closest("[data-shot-nav]");
  if (nav && nav.dataset.shotNav) { go(shotHref(nav.dataset.shotNav)); return; }
  const action = node.closest("[data-act]")?.dataset.act;
  if (action === "search") { openPalette(); return; }
  if (action === "theme") { S.theme = isDark() ? "light" : "dark"; local.set("theme", S.theme); applyTheme(); renderTop(parseRoute(location.hash)); return; }
  if (action === "save") { save(); return; }
  if (action === "force-save") { save({ force: true }); return; }
  if (action === "close-ins") { go($("#inspector").dataset.back); return; }
  if (action === "copy-draft") { const ok = await writeClipboard($("#editor").value); toast(ok ? "Правки скопированы" : "Браузер заблокировал буфер обмена. Выделите текст и скопируйте вручную."); return; }
  if (action === "reload-latest") {
    if (!confirm("При загрузке с диска несохранённые правки будут потеряны. Продолжить?")) return;
    await reloadEditorFromDisk({ preserveScroll: true });
    return;
  }
  if (action === "apply-external") {
    if (S.edit?.dirty && !confirm("При загрузке с диска несохранённые правки будут потеряны. Продолжить?")) return;
    const ok = await reloadEditorFromDisk({ preserveScroll: true, silentLabel: "Загружена последняя версия с диска" });
    if (ok) showSyncHint("Обновлено");
    return;
  }
  if (action === "dismiss-external") {
    if (S.edit) S.edit.dismissedVersion = S.edit.externalVersion;
    hideExternalUpdateBanner();
    return;
  }
  if (action === "clear-copied") {
    const tab = node.closest("[data-act]").dataset.tab;
    const keys = new Set($$(".pcard").map((card) => card.dataset.key));
    for (const key of [...S.copied]) if (keys.has(key)) S.copied.delete(key);
    local.set(`copied.${S.project}`, [...S.copied]);
    if (tab) render();
    return;
  }
  if (action === "expand") { node.closest("[data-act]").classList.toggle("clamp"); return; }
  const layout = node.closest("[data-layout]");
  if (layout) { S.layout = layout.dataset.layout; local.set("layout", S.layout); render(); return; }
  const filter = node.closest("[data-rf]");
  if (filter) {
    S.reviewFilter = filter.dataset.rf;
    const route = parseRoute(location.hash);
    if (route.view === "review" && route.arg && typeof history !== "undefined" && typeof history.replaceState === "function") {
      history.replaceState(null, "", `#/${route.ep}/review`);
      S.lastHash = location.hash;
    }
    render();
    return;
  }
  const shot = node.closest("[data-shot]");
  if (shot && shot.dataset.shot && !node.closest("a") && !node.closest("video")) go(shotHref(shot.dataset.shot));
}

function shotHref(id) {
  const route = parseRoute(location.hash);
  const qs = location.hash.includes("?") ? `?${location.hash.split("?")[1]}` : "";
  return `#/${route.ep}/board/${id}${qs}`;
}

function onKey(event) {
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "");
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); openPalette(); return; }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") { if (S.edit) { event.preventDefault(); save(); } return; }
  if (event.key === "Escape") {
    if (!$("#palette").hidden) { closePalette(); return; }
    if (!$("#inspector").hidden) { go($("#inspector").dataset.back); return; }
  }
  if (event.key === "/" && !typing && $("#palette").hidden) { event.preventDefault(); openPalette(); return; }
  const route = parseRoute(location.hash);
  if (!typing && !event.metaKey && !event.ctrlKey && !event.altKey && $("#palette").hidden && (event.key === "[" || event.key === "]")) {
    const rows = S.series?.episodes || [];
    const ep = route.ep || episodeName(route.q.get("path") || "");
    const idx = ep ? rows.findIndex((item) => item.id === ep) : -1;
    if (idx >= 0) {
      const nextRow = rows[idx + (event.key === "]" ? 1 : -1)];
      if (nextRow) {
        event.preventDefault();
        const viewSuffix = route.page === "episode" && route.view ? `/${route.view}` : "";
        go(`#/${nextRow.id}${viewSuffix}`);
        return;
      }
    }
  }
  if (route.view === "board" && route.arg && !typing && $("#palette").hidden && ["ArrowRight", "ArrowLeft", "j", "k"].includes(event.key)) {
    const E = S.episodes.get(route.ep);
    const shots = E?.board?.shots || [];
    const index = shots.findIndex((shot) => shot.id === route.arg);
    const next = shots[index + (event.key === "ArrowRight" || event.key === "j" ? 1 : -1)];
    if (next) go(shotHref(next.id));
  }
  if (event.key === "Enter" && event.target.classList?.contains("shot")) event.target.click();
}

function onDblClick(event) {
  const page = event.target.closest?.('[data-view="script"] .page');
  if (!page) return;
  if (event.target.closest("a, button, input, textarea, .page-bar")) return;
  const sel = typeof getSelection === "function" ? String(getSelection() || "").trim() : "";
  if (sel.length > 30) return;
  const route = parseRoute(location.hash);
  if (route.page !== "episode" || route.view !== "script" || !route.ep) return;
  const E = S.episodes.get(route.ep);
  const path = E?.docs?.["剧本.md"];
  if (!path) return;
  let at = "";
  let cursor = event.target.closest(".slug, .blk, .dlg, .onscreen, .sfx");
  while (cursor && cursor.parentElement === page) {
    if (cursor.classList.contains("slug") && cursor.id) { at = cursor.id; break; }
    cursor = cursor.previousElementSibling;
  }
  const back = location.hash || `#/${route.ep}/script`;
  go(`#/edit?${query({ path, ...(at ? { at } : {}), back })}`);
}

function onHover(event) {
  const node = event.target.closest?.("[data-tip]");
  const tip = $("#tip");
  if (!node) { tip.hidden = true; return; }
  tip.replaceChildren();
  if (node.dataset.tipB) tip.append(element("b", "", node.dataset.tipB));
  tip.append(document.createTextNode(node.dataset.tip));
  tip.hidden = false;
  const box = node.getBoundingClientRect();
  tip.style.left = `${Math.min(innerWidth - tip.offsetWidth - 8, Math.max(8, box.left + box.width / 2 - tip.offsetWidth / 2))}px`;
  tip.style.top = `${Math.max(8, box.top - tip.offsetHeight - 8)}px`;
}

function onHashChange() {
  if (S.edit?.dirty && !confirm("Выйти без сохранения правок?")) {
    history.replaceState(null, "", S.lastHash);
    return;
  }
  S.lastHash = location.hash;
  render();
}

async function selectProject(id) {
  if (S.edit?.dirty && !confirm("Выйти без сохранения правок?")) { render(); return; }
  S.edit = null;
  $("#view").dataset.state = "loading";
  try {
    const loaded = await loadProject(id);
    if (!loaded) return;
    await seedRevision();
    if (location.hash !== "#/") { S.lastHash = "#/"; history.replaceState(null, "", "#/"); }
    render();
  } catch (error) {
    showError(friendlyFailure(error.message));
  }
}

async function boot() {
  applyTheme();
  try {
    await establishSession();
    const data = await api("/api/projects");
    if (!data || !Array.isArray(data.projects)) throw new Error("invalid dashboard response");
    S.projects = data.projects;
    if (!S.projects.length) { $("#topbar").innerHTML = `<a class="zs-brand" href="#/" aria-label="Студия сериалов">${ZENSTORY_MARK_SVG}</a>`; showError("Нет доступных проектов."); return; }
    const remembered = local.get("project", null);
    const id = S.projects.some((project) => project.id === remembered) ? remembered : S.projects[0].id;
    const loaded = await loadProject(id);
    if (!loaded) return;
    await seedRevision();
    S.lastHash = location.hash;
    await render();
    startPolling();
  } catch (error) {
    showError(friendlyFailure(error.message));
  }
}

function startPolling() {
  if (!hasDocument || S.pollTimer) return;
  if (document.visibilityState === "hidden") return;
  S.pollTimer = setInterval(() => {
    if (document.visibilityState === "visible") refreshOnReturn();
  }, 3000);
}

function stopPolling() {
  if (!S.pollTimer) return;
  clearInterval(S.pollTimer);
  S.pollTimer = null;
}

function diffChangedEpisodes(prevEps, nextEps) {
  const changed = new Set();
  const keys = new Set([...Object.keys(prevEps || {}), ...Object.keys(nextEps || {})]);
  for (const key of keys) {
    if ((prevEps || {})[key] !== (nextEps || {})[key]) changed.add(key);
  }
  return changed;
}

/** Documents are written in the conversation, not here: poll lightweight revision fingerprints and update silently in place. */
async function refreshOnReturn() {
  if (!S.project || S.refreshInFlight) return;
  if (hasDocument && document.visibilityState === "hidden") return;
  const projectId = S.project;
  const sequence = S.projectSequence;
  const route = parseRoute(location.hash);
  const editPath = route.page === "edit" && S.edit?.path ? S.edit.path : null;
  S.refreshInFlight = true;
  try {
    const rev = await fetchRevision(editPath);
    if (!rev || S.project !== projectId || sequence !== S.projectSequence) return;
    if (!S.revision) {
      S.revision = rev;
      return;
    }
    const prev = S.revision;
    const projectSame = prev.projectRevision === rev.projectRevision && prev.filesRevision === rev.filesRevision;
    const editFileChanged = Boolean(editPath && rev.fileVersion && S.edit && rev.fileVersion !== S.edit.version);
    if (projectSame && !editFileChanged) return;

    const changedEps = diffChangedEpisodes(prev.episodes, rev.episodes);
    S.revision = rev;

    // Editor 4-state sync: never drop focus, move caret, or overwrite unsaved drafts.
    if (route.page === "edit") {
      if (editFileChanged && S.edit && rev.fileVersion !== S.edit.dismissedVersion) {
        const editor = $("#editor");
        const focused = Boolean(editor && document.activeElement === editor);
        if (!S.edit.dirty && !focused) {
          const reloaded = await reloadEditorFromDisk({ preserveScroll: true, silentLabel: "Обновлено с диска" });
          if (reloaded) showSyncHint("Обновлено с диска");
        } else if (!$('#saveError[data-conflict="1"]')) {
          showExternalUpdateBanner(rev.fileVersion, Boolean(S.edit.dirty));
        }
      }
      // Keep background series/tree metadata fresh without touching editor DOM.
      if (!projectSame) {
        try {
          const [series, tree] = await Promise.all([
            api(`/api/series?${query({ project: projectId })}`),
            api(`/api/tree?${query({ project: projectId })}`),
          ]);
          if (S.project === projectId && sequence === S.projectSequence) {
            S.series = series;
            S.tree = tree;
            S.files = flatten(tree.tree);
            for (const ep of changedEps) S.episodes.delete(ep);
          }
        } catch (_error) { /* non-fatal background metadata sync */ }
      }
      return;
    }

    const prevSeries = S.series;
    const currentEp = route.page === "episode" ? route.ep : null;
    const currentEpChanged = Boolean(currentEp && changedEps.has(currentEp));
    const currentRowBefore = currentEp ? rowById(currentEp) : null;
    const prevMetaJson = JSON.stringify({
      title: prevSeries?.title,
      format: prevSeries?.format,
      rhythm: prevSeries?.rhythm,
    });

    // Background fetch everything needed BEFORE touching any DOM.
    const fetches = [
      api(`/api/series?${query({ project: projectId })}`),
      api(`/api/tree?${query({ project: projectId })}`),
    ];
    if (currentEp && currentEpChanged) {
      fetches.push(api(`/api/episode?${query({ project: projectId, ep: currentEp })}`).catch(() => null));
    }
    const [series, tree, freshEp] = await Promise.all(fetches);
    if (S.project !== projectId || sequence !== S.projectSequence) return;
    // If the user navigated while requests were in flight, let the new route render cleanly.
    const activeRoute = parseRoute(location.hash);
    if (activeRoute.page !== route.page || activeRoute.ep !== route.ep || activeRoute.view !== route.view) {
      S.series = series;
      S.tree = tree;
      S.files = flatten(tree.tree);
      for (const ep of changedEps) S.episodes.delete(ep);
      if (currentEp && freshEp) S.episodes.set(currentEp, freshEp);
      return;
    }

    S.series = series;
    S.tree = tree;
    S.files = flatten(tree.tree);
    for (const ep of changedEps) S.episodes.delete(ep);
    if (currentEp && freshEp) S.episodes.set(currentEp, freshEp);

    if (route.page === "episode" && currentEp) {
      const currentRowAfter = rowById(currentEp);
      const nextMetaJson = JSON.stringify({
        title: series?.title,
        format: series?.format,
        rhythm: series?.rhythm,
      });
      const rowChanged = JSON.stringify(currentRowBefore) !== JSON.stringify(currentRowAfter);
      if (!currentEpChanged && !rowChanged && prevMetaJson === nextMetaJson) {
        // Unrelated episode changed: zero DOM mutation on the active episode view.
        showSyncHint("Обновлено");
        return;
      }
      await render({ silent: true });
      showSyncHint("Обновлено");
      return;
    }

    if (route.page === "file") {
      const filePath = route.q.get("path") || "";
      const host = $("[data-raw]");
      if (filePath && host && host.dataset.kind !== "media") {
        try {
          const savedScrollX = window.scrollX;
          const savedScrollY = window.scrollY;
          const data = await api(`/api/file?${query({ project: projectId, path: filePath })}`);
          if (S.project !== projectId || sequence !== S.projectSequence) return;
          host.replaceChildren(renderDocument(filePath, data.content));
          window.scrollTo(savedScrollX, savedScrollY);
          showSyncHint("Обновлено");
        } catch (_error) { /* ignore transient file read error */ }
      }
      return;
    }

    // Overview or files view.
    await render({ silent: true });
    showSyncHint("Обновлено");
  } catch (_error) {
    /* keep existing view intact on transient network failure */
  } finally {
    S.refreshInFlight = false;
  }
}

function start() {
  document.addEventListener("click", (event) => { onClick(event); });
  document.addEventListener("dblclick", onDblClick);
  document.addEventListener("keydown", onKey);
  document.addEventListener("mouseover", onHover);
  document.addEventListener("change", (event) => { if (event.target.id === "projectSelect") selectProject(event.target.value); });
  addEventListener("hashchange", onHashChange);
  addEventListener("resize", updateScrollFades);
  addEventListener("focus", () => { if (document.visibilityState === "visible") refreshOnReturn(); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      startPolling();
      refreshOnReturn();
    } else {
      stopPolling();
    }
  });
  addEventListener("beforeunload", (event) => { if (S.edit?.dirty) { event.preventDefault(); event.returnValue = ""; } });
  if (typeof matchMedia === "function") matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (S.theme === "auto") renderTop(parseRoute(location.hash)); });
  boot();
}

if (hasDocument && typeof window !== "undefined" && !window.__DESK_NO_START__) start();
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    S,
    abbreviateSearchWhere,
    aspectLabel,
    context,
    creatorEditable,
    creatorProjection,
    creatorSection,
    creatorStatus,
    creatorTitle,
    diffChangedEpisodes,
    entryLocks,
    episodeDisplayTitle,
    episodeName,
    fileLabel,
    findHeadingOffset,
    formatBytes,
    formatRhythmForm,
    friendlyFailure,
    friendlyKey,
    highlight,
    hitHref,
    isEpisodeEmpty,
    keyframeCopyUnits,
    lineShot,
    lineShots,
    loadEpisode,
    loadProject,
    mediaKind,
    musicCopyUnits,
    nextFor,
    parseRoute,
    parseSettingKey,
    pips,
    presence,
    readJsonLines,
    refreshOnReturn,
    refreshProject,
    renderMarkdown,
    reviewNeedsAttention,
    reviewPassed,
    rhythmChecks,
    rhythmProfileRows,
    savedContentIsCurrent,
    seriesTodos,
    settingKey,
    stageMeta,
    stageState,
    startFrameState,
    viewBoard,
    viewEdit,
    viewEpisode,
    viewFilm,
    viewForPath,
    viewOverview,
    viewPrompts,
    viewReview,
    viewSettings,
    bindFilm,
    OWNER_SECTIONS,
    SECTION_ORDER,
  };
}
