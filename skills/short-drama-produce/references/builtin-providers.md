# Встроенные адаптеры генерации

Скрипт `<SKILL_DIR>/scripts/provider_adapters.py` обращается к публичным HTTP API поставщиков через стандартную библиотеку Python 3.9+. Общий протокол ввода и вывода и ограничения размера референсов см. в [спецификации адаптера](adapter-contract.md). Локальные имитации ответов для тестов остаются в каталоге тестов репозитория и в пакет навыка не входят.

> Подставь вместо `<SKILL_DIR>` путь к установленному навыку. В Windows вместо `"python3"` можно указать `"py", "-3"` или `"python"`.

## Изображения OpenAI (GPT Image)

```json
{"command": ["python3", "<SKILL_DIR>/scripts/provider_adapters.py", "openai-image"], "timeout_seconds": 600}
```

- **Обязательные переменные**. Укажи `OPENAI_API_KEY`. ID модели, например `gpt-image-2.6`, явно задай через `parameters.model` или `OPENAI_IMAGE_MODEL`. Версия в коде не закреплена. Прежняя подкоманда `"gpt-image-2"` оставлена как псевдоним для совместимости.
- **Необязательная настройка**. `OPENAI_BASE_URL` заменяет адрес HTTPS. По умолчанию используется `https://api.openai.com/v1`.
- **Задача и маршрут**. При `modality` со значением `image` один запрос выдаёт от 1 до 16 изображений одного формата (`.png`, `.jpg`/`.jpeg` или `.webp`). Скрипт задаёт `n = len(outputs)`, декодирует каждый `b64_json` и сохраняет во временный каталог. Без референсов используется `POST /images/generations`, с 1–16 изображениями — `POST /images/edits` с загрузкой через поле формы `image[]`. Приоритет у `parameters.model`, затем `OPENAI_IMAGE_MODEL`. Если отсутствуют оба значения, запрос не отправляется.
- **Параметры**. Обязателен `model`, если не задан `OPENAI_IMAGE_MODEL`. Из `width` и `height` собирается `size`, можно сразу передать `size`. Поддерживаются `quality`, `moderation` и `background` (`auto`, `opaque` либо `transparent` в зависимости от модели).

Официальные справки по [созданию](https://developers.openai.com/api/reference/resources/images/methods/generate) и [редактированию](https://developers.openai.com/api/reference/resources/images/methods/edit) изображений.

## Seedance

```json
{"command": ["python3", "<SKILL_DIR>/scripts/provider_adapters.py", "seedance"], "timeout_seconds": 3600}
```

- **Обязательные переменные**. `ARK_API_KEY` и `SEEDANCE_MODEL` — ID доступной модели или точки подключения Endpoint.
- **Необязательные переменные**. `SEEDANCE_BASE_URL` по умолчанию равен `https://ark.cn-beijing.volces.com/api/v3`, `SEEDANCE_POLL_INTERVAL` — `5` секунд, `SEEDANCE_TIMEOUT_SECONDS` — `1800` секунд. Для конкретной точки подключения можно сузить список пропорций и длительностей через `SEEDANCE_ALLOWED_RATIOS`, `SEEDANCE_MIN_DURATION` и `SEEDANCE_MAX_DURATION`. Обе границы в секундах задавай вместе. Без настроек действуют `16:9,4:3,1:1,3:4,9:16,21:9,adaptive` и `1–30` секунд.
- **Задача и мультимодальные референсы**. `modality` равен `video`, результат — один `.mp4`. Необязательны `duration` (`duration: -1` для автоматического выбора длины или сохранения исходной длины в `edit` версии 2.5), `ratio`, `generate_audio` и `omni_reference_task_type` (`reference|edit|extend|auto`). Без явного `reference_roles` разрешены `first_frame` и `last_frame` (по одному), `reference_image`, `reference_video` и `reference_audio`. Если промпт не перечисляет все слоты `@图片N`, `@视频N` и `@音频N`, скрипт допишет область применения материалов. Полное описание не дублируется. После отправки скрипт опрашивает `GET /contents/generations/tasks/{id}` и скачивает результат по `content.video_url`.

[Официальная справка по генерации видео Volcengine](https://www.volcengine.com/docs/82379/1520757).

## Видео MiniMax H3

```json
{"command": ["python3", "<SKILL_DIR>/scripts/provider_adapters.py", "minimax-h3"], "timeout_seconds": 3600}
```

- **Обязательные переменные**. `MINIMAX_API_KEY` и `MINIMAX_VIDEO_MODEL` с ID доступной аккаунту модели.
- **Необязательные переменные**. `MINIMAX_VIDEO_BASE_URL` по умолчанию указывает на международный адрес `https://api.minimax.io/v2`. Для китайского аккаунта замени домен на `api.minimaxi.com`, сохранив `/v2`. `MINIMAX_VIDEO_POLL_INTERVAL` по умолчанию равен `5` секундам, `MINIMAX_VIDEO_TIMEOUT_SECONDS` — `1800` секундам. Ограничения конкретной модели задают `MINIMAX_VIDEO_ALLOWED_RESOLUTIONS` (совместим с `MINIMAX_VIDEO_RESOLUTIONS`), `MINIMAX_VIDEO_ALLOWED_RATIOS` (совместим с `MINIMAX_VIDEO_RATIOS`), `MINIMAX_VIDEO_MIN_DURATION` и `MINIMAX_VIDEO_MAX_DURATION`. Встроенные диапазоны — `480P,768P,2K`, `adaptive,1:1,3:4,4:3,9:16,16:9,21:9` и `1–30` секунд.
- **Параметры и мультимодальный `content`**. Используй `modality` со значением `video`. Результат — один `.mp4` с возможностью одновременной генерации звука. Обязательны `duration` и `resolution`. Для видео только по тексту явно укажи `ratio`, значение `adaptive` здесь не подходит. Без явного `reference_roles` есть два взаимоисключающих режима — `first_frame` / `last_frame` или полный набор референсов, где `reference_image` ≤ 9, `reference_video` ≤ 3, `reference_audio` ≤ 3. Для `MiniMax-H3-Max` и `MiniMax-H3-Max-Turbo` можно передать `prompt_expansion_mode` (`disabled`, `balanced` или `quality`). Значение без изменения попадёт в `extra.prompt_expansion_mode`. По умолчанию `balanced` расширяет промпт. Для дословных реплик передай `disabled`. Другие модели отклонят этот параметр. Промпт ограничен 7000 символами. При наличии родной структуры `retention_analysis:` или явного перечисления всех слотов вроде `<Picture N>` скрипт не дописывает блок референсов. После `POST {base}/video_generation` он опрашивает `GET {base}/query/video_generation/{task_id}` и загружает ролик.

[Официальная справка по видеогенерации MiniMax](https://platform.minimax.io/docs/api-reference/video-generation-v2-create).

## Музыка MiniMax

```json
{"command": ["python3", "<SKILL_DIR>/scripts/provider_adapters.py", "minimax-music"], "timeout_seconds": 600}
```

- **Переменные**. Обязателен `MINIMAX_API_KEY`. ID модели задай в `parameters.model` или `MINIMAX_MUSIC_MODEL`. Версия в коде не фиксирована. Необязательный `MINIMAX_BASE_URL` заменяет HTTPS-адрес `https://api.minimax.io/v1`. Для Китая используй домен `api.minimaxi.com` с путём `/v1`.
- **Задача и вызов**. `modality` равен `music`, результат — один `.mp3` или `.wav` согласно `format`. В `prompt` опиши стиль, инструменты и настроение. Обязательна модель. Сначала читается `parameters.model`, затем `MINIMAX_MUSIC_MODEL`. Если нет обоих значений, запрос не отправляется. Дополнительно поддерживаются `lyrics`, `is_instrumental`, `sample_rate`, `bitrate` и `format`. Автоправка `lyrics_optimizer` выключена. Для песни передай окончательный текст `lyrics`, для инструментальной музыки опусти его. Адаптер вызывает `POST /music_generation` с `output_format: "hex"` и декодирует `data.audio`.

[Официальная справка по созданию музыки MiniMax](https://platform.minimax.io/docs/api-reference/music-generation).

## Речь MiniMax

```json
{"command": ["python3", "<SKILL_DIR>/scripts/provider_adapters.py", "minimax-speech"], "timeout_seconds": 600}
```

- **Переменные**. Обязателен `MINIMAX_API_KEY`. Необязательный `MINIMAX_BASE_URL` заменяет HTTPS-адрес `https://api.minimax.io/v1`. Для китайского аккаунта выбери `api.minimaxi.com` с тем же путём `/v1`.
- **Задача и вызов**. `modality` равен `tts`, результат — один `.mp3` или `.wav` согласно `format`. В `prompt` помести только дословную реплику. Обязательны `model` и готовый `voice_id` из настроек персонажа, записанных `short-drama-assets` в `Визуальные настройки.md`. Необязательны `emotion` (`happy`, `sad`, `angry`, `fearful`, `disgusted`, `surprised`, `neutral`), `speed`, `vol`, `pitch`, `sample_rate`, `bitrate` и `format`. Встроенный адаптер вызывает `POST /t2a_v2` с готовым `voice_id`. Для привязки тембра по загруженной записи выбери видеоадаптер с `reference_audio` или собственный речевой адаптер.

[Официальная справка по синтезу речи MiniMax](https://platform.minimax.io/docs/api-reference/speech-t2a-http).

## Китайские и международные адреса MiniMax

Стандартные настройки относятся к международному сайту (`.minimax.io`). Для музыки и речи `MINIMAX_BASE_URL` равен `https://api.minimax.io/v1`, для видео `MINIMAX_VIDEO_BASE_URL` равен `https://api.minimax.io/v2`.

Если аккаунт и ключ API относятся к **китайскому сайту**, в обеих переменных замени `api.minimax.io` на `api.minimaxi.com`. Сохрани HTTPS и соответствующий путь. Ключи двух площадок не смешивай.

- `MINIMAX_BASE_URL` — узел `api.minimaxi.com` с путём `/v1`.
- `MINIMAX_VIDEO_BASE_URL` — узел `api.minimaxi.com` с путём `/v2`.

## План выноса адаптеров в отдельный пакет в v2.0

- **v1.x, текущая версия**. `provider_adapters.py` входит в навык и обходится без сторонних зависимостей. `production_tool.py` отдаёт приоритет настройкам `reference_roles` и `audio_capable` в конфигурации. Возможности можно задать независимо от имени файла `provider_adapters.py`.
- **v2.0, план**. Из-за частых изменений API и моделей HTTP-адаптеры поставщиков планируется выпускать отдельно как `drama-providers`. В ядре сохранятся стабильный протокол `production_tool.py`, подтверждение, продолжение прерванной работы и аудит.
- **Безопасность внешнего пакета**. Для `drama-providers` **закрепи точную версию**, например `drama-providers==X.Y.Z`, или укажи проверенный локальный скрипт. **Запрещено** запускать удалённый пакет с плавающей версией в окружении с действующим ключом платного API.
