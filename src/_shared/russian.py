"""Русские имена файлов и синтаксис авторских документов. Синхронизация через tools/sync_shared.py."""
from __future__ import annotations

import re
from pathlib import Path

# BEGIN SHARED: russian
RU_NAMES = {
    "输入": "Входные материалы",
    "项目开发": "Разработка",
    "设定集": "Библия",
    "剧集": "Серии",
    "交付": "Экспорт",
    "创作者决策": "Решения",
    "审查": "Проверка",
    "剧本.md": "Сценарий.md",
    "视觉设定.md": "Визуальные настройки.md",
    "分镜.md": "Раскадровка.md",
    "图片提示词.md": "Промпты изображений.md",
    "视频提示词.md": "Промпты видео.md",
    "剪辑单.md": "Монтажный лист.md",
    "制作成果": "production"
}
RU_CANONICAL = {value: key for key, value in RU_NAMES.items()}
_RU_HEADINGS = {
    "Персонаж": "人物",
    "Образ": "造型",
    "Локация": "地点",
    "Реквизит": "道具",
    "Мизансцена": "场景站位",
    "Промпт для копирования": "可复制提示词",
    "Промпт первого кадра": "首帧提示词",
    "Промпт последнего кадра": "尾帧提示词",
    "Параметры экспорта": "交付规格",
    "Исключённые кадры": "未采用镜头",
    "Обязательно исправить": "必须改",
    "Желательно исправить": "建议改",
    "Можно улучшить": "可以更好",
    "Утраченные зацепки": "被删的强钩子"
}
_RU_FIELDS = {
    "Формат": "制作形态",
    "Эпоха": "时代背景",
    "Внешность": "外观特征",
    "Состояние": "本集状态",
    "Голос": "角色声线",
    "Имя в промпте": "提示词名称",
    "Референс голоса": "声音参考",
    "Фиксация детали": "连戏锁",
    "Пропущенные сцены": "未拍场次",
    "Источник": "来源",
    "Длительность": "时长",
    "Цель": "目的",
    "Крупность и ракурс": "景别/机位",
    "Камера": "运镜",
    "Начало": "起点",
    "Действие": "动作",
    "Конец": "终点",
    "Промпты изображений": "图片提示词项",
    "Референсы": "输入参考图",
    "В кадре": "出场设定",
    "Референс": "参考",
    "Назначение": "用途",
    "Раскадровка": "分镜",
    "Способ генерации": "生成方式",
    "Первый план": "开场画面",
    "Первый кадр": "起始帧",
    "Последний кадр": "结束帧",
    "Ход действия": "动作过程",
    "Аудиореференс": "参考音频",
    "Участники": "成员",
    "Интервал": "区间",
    "Настроение и инструменты": "情绪与乐器",
    "Реплика": "台词",
    "Звук": "声音",
    "Целевая длительность": "成片目标时长",
    "Размер и частота кадров": "画幅与帧率",
    "Громкость": "交付响度",
    "Вход": "入点",
    "Выход": "出点",
    "Обоснование": "取舍",
    "Субтитры": "字幕",
    "Время субтитров": "字幕时间",
    "Звуковой эффект": "音效",
    "Озвучка": "配音",
    "Фоновый звук": "环境声",
    "Текст на экране": "画面文字",
    "Изображение": "画面",
    "Повтор": "重放",
    "Наложение звука": "叠音",
    "Исключённые кадры": "未采用镜头",
    "Музыка": "配乐",
    "Примечание": "备注",
    "Где": "在哪",
    "Что видно": "看到了什么",
    "Почему исправить": "为什么要改",
    "Как исправить": "改成什么样",
    "Вердикт": "结论",
    "Вид проверки": "复核方式",
    "Правило": "规则",
    "Место": "位置",
    "Наблюдение": "证据",
    "Последствия": "影响",
    "Что изменить": "修改要求",
    "Область": "范围",
    "Персонажи": "人物",
    "Постоянная обстановка": "固定陈设",
    "Зерно": "颗粒",
    "Стык планов": "接镜匹配"
}
_RU_VALUES = {
    "нет": "无",
    "нет внешних референсов": "无外部参考",
    "видео по изображению": "图生视频",
    "видео по тексту": "文生视频",
    "оставить оригинал": "保留原声",
    "без звука": "静音",
    "статичная": "固定",
    "наезд": "推近",
    "отъезд": "拉远",
    "влево": "左移",
    "вправо": "右移",
    "вверх": "上移",
    "вниз": "下移"
}
_RU_OPTIONS = {
    "Порядок": "顺序",
    "Задаёт": "控制",
    "Не задаёт": "不得控制",
    "Назначение": "用途",
    "Кадры": "镜头",
    "Промпты изображений": "图片提示词项",
    "Фраза": "锁定词",
    "За кадром": "画外",
    "Причина": "理由",
    "Нужен референс": "待补参考图",
    "Состояние": "核验状态",
    "Персонаж": "角色"
}
_RU_ROLES = {
    "внешность": "外貌",
    "объект": "主体",
    "образ": "造型状态",
    "пространство": "空间布局",
    "композиция": "构图",
    "масштаб": "尺度",
    "эффект": "效果",
    "первый кадр": "起始帧",
    "последний кадр": "结束帧",
    "стиль": "风格",
    "тембр": "音色",
    "при появлении": "入画",
    "вся серия": "全集"
}

_RU_SPACES = {"ИНТ": "内", "НАТ": "外", "ИНТ/НАТ": "内外"}
_RU_TAGS = {"Экран": "画面文字", "Текст на экране": "画面文字",
            "Непрерывность": "连续性", "Переход": "转场"}
_RU_FIELD = re.compile(r"^([ \t]*[-+*][ \t]+[*_]*)([^:：\n*_]+?)(\s+\d+)?([*_]*\s*)[:：](.*)$")
_RU_SCENE = re.compile(r"^(##\s+\S*SC\d+[\s·]+)(ИНТ/НАТ|ИНТ|НАТ)\.?(?=\s*·)")
_RU_HEADING = re.compile(r"^(#{2,3}\s+)([^·\n]+?)(\s*·.*|\s*)$")
_RU_CAST = re.compile(r"^(\s*(?:[-*+] +)?)Персонажи\s*[:：]")
_RU_SUBFIELD = re.compile(
    r"(?P<sep>[(（;；·])\s*(?P<name>" + "|".join(map(re.escape, _RU_OPTIONS)) + r")\s*[:：]\s*"
)
_RU_ITEM = re.compile(r"(Персонаж|Локация|Образ|Реквизит)\s*«([^»]+)»")


def ru_path(episode: Path, name: str) -> Path:
    """Выбрать имя в формате этой серии, не переключая язык по содержимому."""
    if episode.parent.name == "Серии":
        name = RU_NAMES.get(name, name)
    return episode / name


def _ru_option(match: re.Match[str]) -> str:
    sep = {"(": "（", ";": "；"}.get(match["sep"], match["sep"])
    return sep + _RU_OPTIONS[match["name"]] + "："


def _ru_reference(value: str) -> str:
    value = re.sub(r"^нет\s*\(видео по тексту\)$", "无（文生视频）", value, flags=re.I)
    value = re.sub(r"^нет\s*(?=\(Нужен референс)", "无", value, flags=re.I)
    value = _RU_SUBFIELD.sub(_ru_option, value)
    value = re.sub(r"\s+（理由：", "（理由：", value)
    value = re.sub(r"(?<=[）)])\.$", "", value)
    value = re.sub(r"[ \t]*·锁定词：", "· 锁定词：", value)
    value = re.sub(r"\s*；画外：", "；画外：", value)
    value = re.sub(r"（([^（）()]*)\)", r"（\1）", value)
    value = re.sub(r"(用途|镜头)：([^；）]+)", lambda m: m[1] + "：" + _RU_ROLES.get(m[2].strip().casefold(), m[2]), value)
    value = value.replace("«", "《").replace("»", "》")
    value = re.sub(r"《视觉设定\.md》\s*·\s*", "《视觉设定.md》·", value)
    value = re.sub(r"([」》])\s+（", r"\1（", value)
    return re.sub(r"）[;；]\s*(?=人物|造型|道具|地点|IMG-)", "）；", value)


_RU_STYLES = {
    "Титр": "字卡", "Карточка": "卡片", "Метка": "角标", "Система": "系统面板", "Задание": "任务面板"
}


def _ru_edit_option(label: str, value: str) -> str:
    if label in {"接镜匹配", "颗粒"} and value.casefold() == "нет":
        return "无"
    if label == "画幅与帧率":
        return re.sub(r"(?<=\d)\s*(?:кадр(?:а|ов)?(?:/с)?|к/с)\b", "fps", value, flags=re.I)
    if label == "画面":
        if value.casefold() == "без коррекции":
            return "不校"
        if value.casefold() == "нет":
            return "无"
        keys = {"Яркость": "亮度", "Насыщенность": "饱和", "Температура": "色温"}
        return re.sub(r"\b(Яркость|Насыщенность|Температура)\b", lambda m: keys[m[1]], value)
    if label == "画面文字":
        value = re.sub(r"\(Отсчёт:\s*продолжить\)$", "(倒计时:接续)", value)
        value = value.replace("(Отсчёт:", "(倒计时:")
        for rare, code in (("легендарный", "传说"), ("эпический", "史诗"), ("редкий", "稀有")):
            value = value.replace("(" + rare + ")", "(" + code + ")")
        return re.sub(
            r"^([\d.]+\s*[-–—~]\s*[\d.]+\s+)(Титр|Карточка|Метка|Система|Задание)(?=\s)",
            lambda m: m[1] + _RU_STYLES[m[2]], value,
        )
    if label == "运镜":
        value = value.replace("%/с", "%/秒")
        return re.sub(r"^(наезд|отъезд|вправо|влево|вверх|вниз)(?=\s|\d)",
                      lambda m: _RU_VALUES[m[1].casefold()], value, flags=re.I)
    if label in {"音效", "配音", "环境声", "配乐", "声音"}:
        value = re.sub(r"^([0-9.]+ +)нет$", r"\1无", value)
        value = re.sub(r"^оставить оригинал(?=$|\s|[;(])", "保留原声", value, flags=re.I)
        value = re.sub(r"([(;；])\s*Усиление\s*:", r"\1增益:", value, flags=re.I)
        value = re.sub(r"([(;；])\s*Начало\s*:", r"\1起点:", value, flags=re.I)
        return re.sub(r"([(;；])\s*Наложение звука(?=[);；])", r"\1叠音", value, flags=re.I)
    if label == "字幕":
        return re.sub(r"\s*\(Акцент:\s*([^()]+)\)$", r"（重点：\1）", value, flags=re.I)
    if label in {"未采用镜头", "未拍场次"}:
        return re.sub(r"\s*\(Причина:\s*([^()]+)\)", r"（理由：\1）", value)
    return value


def _ru_line(line: str, *, script: bool) -> str:
    if line.startswith("##"):
        if script:
            return _RU_SCENE.sub(lambda m: m[1] + _RU_SPACES[m[2]], line)
        heading = _RU_HEADING.match(line)
        if heading:
            return heading[1] + _RU_HEADINGS.get(heading[2], heading[2]) + heading[3]
    if script:
        if line.startswith("["):
            return re.sub(r"^\[([^]]+)\]", lambda m: "[" + _RU_TAGS.get(m[1], m[1]) + "]", line)
        return _RU_CAST.sub(r"\1人物：", line)
    field = _RU_FIELD.match(line)
    if not field or field[2] not in _RU_FIELDS:
        return line
    label = _RU_FIELDS[field[2]]
    value = field[5].lstrip()
    if label in {"参考", "输入参考图", "出场设定", "图片提示词项", "参考音频", "提示词名称",
                 "生成方式", "声音", "运镜", "环境声", "字幕", "配乐", "配音", "连戏锁"}:
        value = _RU_VALUES.get(value.casefold(), value)
    if label == "声音参考":
        value = re.sub(r"\s+（用途：", "（用途：", _ru_reference(value))
    if label == "出场设定":
        value = value.replace("«Визуальные настройки.md»", "《视觉设定.md》")
        value = _RU_ITEM.sub(lambda m: _RU_HEADINGS[m[1]] + "「" + m[2] + "」", value)
    if label in {"参考", "输入参考图", "出场设定", "图片提示词项", "参考音频", "连戏锁", "未拍场次"}:
        value = _ru_reference(value)
    if label in {"时长", "成片目标时长"}:
        value = re.sub(r"(?<=\d)\s*мин(?:ут[аы]?|\.)?(?=\s*(?:\d|$))", "min", value, flags=re.I)
        value = re.sub(r"(?<=\d)\s*с(?:ек(?:унд[аыу]?|\.)?)?$", "s", value, flags=re.I)
    value = _ru_edit_option(label, value)
    return field[1] + label + (field[3] or "") + field[4] + "：" + value


def ru_document(text: str, name: str) -> str:
    """Разобрать служебные поля в памяти. Реплики и цитаты промптов остаются авторскими."""
    if name == "Монтажный-лист.md":
        name = "Монтажный лист.md"
    if name not in RU_CANONICAL and not name.endswith("-Проверка.md"):
        return text
    script = name == "Сценарий.md"
    lines = text.split("\n")
    fence = ""
    for index, line in enumerate(lines):
        trimmed = line.lstrip()
        if fence:
            if trimmed.startswith(fence) and not trimmed.rstrip().strip(fence[0]):
                fence = ""
            continue
        opening = re.match(r"[~]{3,}|[\x60]{3,}", trimmed)
        if opening:
            fence = opening[0]
        elif not trimmed.startswith(">"):
            lines[index] = _ru_line(line, script=script)
    return "\n".join(lines)
# END SHARED: russian
