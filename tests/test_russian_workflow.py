"""Проверки русской серии на границах между навыками."""
import importlib.util
import tempfile
import unittest
from pathlib import Path
from types import ModuleType


ROOT = Path(__file__).resolve().parents[1]
EPISODE = ROOT / "examples/ru/Серии/EP001"


def load(skill: str, script: str) -> ModuleType:
    path = ROOT / "skills" / skill / "scripts" / (script + ".py")
    spec = importlib.util.spec_from_file_location("ru_" + script, path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class RussianWorkflowTests(unittest.TestCase):
    def test_new_episode_reports_gaps_in_the_project_language(self) -> None:
        tool = load("short-drama", "project_tool")
        with tempfile.TemporaryDirectory() as work:
            root = Path(work)
            tool.initialize_project(root, title="Проверка", language="ru-RU", aspect_ratio="9:16")
            result = tool.scaffold_episode(root, episode="EP002")
            self.assertEqual(len(result["gaps"]), 4)
            self.assertIn("EP002-SC001 ИНТ", result["gaps"][0]["message"])
            for gap in result["gaps"]:
                self.assertIn(gap["document"], result["created_files"])
                self.assertNotRegex(gap["message"], "[一-鿿]")
            self.assertGreaterEqual(len(result["checker_errors"]), 3)
            for problem in result["checker_errors"]:
                self.assertNotRegex(problem, "[一-鿿]")

    def test_scaffold_and_export_preserve_user_text(self) -> None:
        tool = load("short-drama", "project_tool")
        with tempfile.TemporaryDirectory() as work:
            root = Path(work) / "Проект"
            tool.initialize_project(root, title="Встречный ветер", language="ru-RU", aspect_ratio="9:16")
            tool.scaffold_episode(root, episode="EP001")
            episode = root / "Серии" / "EP001"
            path = episode / "Сценарий.md"
            self.assertTrue(path.is_file())
            path.write_bytes((EPISODE / path.name).read_bytes())
            saved = path.read_bytes()
            status = tool.scaffold_episode(root, episode="EP001")
            self.assertEqual(status["created_files"], [])
            self.assertEqual(path.read_bytes(), saved)
            target = Path(work) / "Экспорт"
            exported, missing = tool._export_episode(episode, target, include_media=False)
            self.assertFalse(missing)
            self.assertEqual(len(exported), 5)
            self.assertEqual((target / path.name).read_bytes(), saved)

    def test_checked_example_and_broken_link(self) -> None:
        checker = load("short-drama", "creator_markdown_check")
        self.assertEqual(checker.validate_episode(EPISODE), [])
        with tempfile.TemporaryDirectory() as work:
            episode = Path(work) / "Серии" / "EP001"
            episode.mkdir(parents=True)
            for path in EPISODE.glob("*.md"):
                data = path.read_text(encoding="utf-8")
                if path.name == "Раскадровка.md":
                    data = data.replace("EP001-SC001", "EP001-SC009")
                (episode / path.name).write_text(data, encoding="utf-8")
            problems = checker.validate_episode(episode)
            self.assertTrue(any("SC009" in e for e in problems))
            self.assertIn("Сценарий.md", " ".join(problems))
            self.assertNotRegex(" ".join(problems), "[一-鿿]")

    def test_dialogue_is_counted_by_word(self) -> None:
        timing = load("short-drama-write", "duration_estimate")
        text = (EPISODE / "Сценарий.md").read_bytes()
        blocks, review = timing.parse_script_blocks(text)
        counts = timing.measure(text, blocks)
        self.assertEqual(counts["voiced_words"], 3)
        self.assertEqual(counts["on_screen_text_characters"], 4)
        self.assertFalse(review.get("issues"))

    def test_russian_coverage_and_delivery_files(self) -> None:
        views = load("short-drama", "creator_views")
        self.assertEqual(views.shot_scales("средний план, наезд до крупного плана"), ["中景", "近景"])
        self.assertEqual(views.shot_scales("общий план, затем сверхкрупный"), ["全景", "大特写"])
        self.assertEqual(views.shot_scales("деталь руки"), ["细节"])
        self.assertEqual(views.shot_scales("по грудь"), ["中近景"])
        editing = load("short-drama-edit", "edit_tool")
        directory = editing._output_directory(EPISODE)
        self.assertEqual(editing._output_path(directory, "叠层.props.json").name, "Наложение.props.json")
        self.assertEqual(editing._output_path(directory, "字幕.srt").name, "Субтитры.srt")

    def test_russian_edit_plan_from_cli(self) -> None:
        import json
        import subprocess
        import sys

        script = ROOT / "skills/short-drama-edit/scripts/edit_tool.py"
        proc = subprocess.run(
            [sys.executable, "-B", str(script), "check", str(EPISODE), "--project-root",
             str(EPISODE.parents[1]), "--plan-only"],
            capture_output=True, encoding="utf-8", check=True,
        )
        report = json.loads(proc.stdout)
        self.assertEqual(report["findings"], [])
        self.assertEqual(report["Длительность монтажа"], 4)
        self.assertIn("001.mp4", report["Предупреждения"][0])
        self.assertNotRegex(proc.stdout, "[一-鿿]")

    def test_delivery_options_in_russian(self) -> None:
        editing = load("short-drama-edit", "edit_tool")
        with tempfile.TemporaryDirectory() as work:
            listing = Path(work) / "Монтажный лист.md"
            body = (EPISODE / listing.name).read_text(encoding="utf-8").replace("4s", "1мин30с")
            body = body.replace("24fps", "24кадр\n- Стык планов: нет\n- Зерно: нет")
            listing.write_text(body, encoding="utf-8")
            delivery, _, _ = editing.parse_cut_list(listing)
            self.assertEqual(delivery.target_seconds, 90)
            self.assertEqual(delivery.fps, 24)
            self.assertFalse(delivery.shot_match)
            self.assertIsNone(delivery.grain)

    def test_edit_list(self) -> None:
        editing = load("short-drama-edit", "edit_tool")
        _, cuts, _ = editing.parse_cut_list(EPISODE / "Монтажный лист.md")
        self.assertEqual([cut.cut_id for cut in cuts], ["CUT-EP001-001"])

    def test_prompt_body_is_preserved(self) -> None:
        produce = load("short-drama-produce", "production_tool")
        path = EPISODE / "Промпты видео.md"
        source = path.relative_to(EPISODE.parents[1]).as_posix()
        doc = produce._read_project_markdown_text(EPISODE.parents[1], source)
        section = produce._markdown_section(doc, "MOTION-EP001-001")
        prompt = produce._copyable_prompt(section)
        self.assertEqual(prompt, path.read_text(encoding="utf-8").split("> ", 1)[1].strip())

    def test_dashboard_and_media_paths(self) -> None:
        tool = load("short-drama", "project_tool")
        dashboard = load("short-drama", "dashboard_server")
        with tempfile.TemporaryDirectory() as work:
            root = Path(work) / "Проект"
            tool.initialize_project(root, title="Встречный ветер", language="ru", aspect_ratio="9:16")
            folder = root / "Серии/EP001"
            folder.mkdir()
            for path in EPISODE.glob("*.md"):
                (folder / path.name).write_bytes(path.read_bytes())
            film = folder / "production/Монтаж/Серия.mp4"
            film.parent.mkdir(parents=True)
            film.write_bytes(b"fixture")
            store = dashboard.ProjectStore(root, tool)
            self.addCleanup(store.close)
            project_id = store.discover()[0][0]["id"]
            parsed = store.episode(project_id, "EP001")
            self.assertEqual(len(parsed["board"]["shots"]), 1)
            self.assertIn("Серии/EP001/Раскадровка.md", parsed["docs"].values())
            self.assertTrue(parsed["media"]["film"])
            self.assertTrue(store.series(project_id)["episodes"][0]["has"]["film"])

    def test_book_and_episode_headings(self) -> None:
        novel = load("short-drama-novel-analyze", "novel_index")
        headings, _ = novel.find_heading_lines(
            ["## Глава 1. Ветер", "Я перечитываю главу 2.", "Глава II — Письмо", "Глава 3–5"]
        )
        self.assertEqual([(h["unit"], h["number"]) for h in headings], [("Глава", 1), ("Глава", 2)])
        intake = load("short-drama-develop", "episode_intake")
        self.assertEqual(intake._heading_number_from_text("## Серия 5. Волна"), 5)
        self.assertIsNone(intake._heading_number_from_text("Серии 2–5"))
        self.assertIsNone(intake._heading_number_from_text("Эпизод 3-SC002"))

    def test_voice_reference_and_capitalized_frame_role(self) -> None:
        checker = load("short-drama", "creator_markdown_check")
        with tempfile.TemporaryDirectory() as work:
            root = Path(work)
            media = root / "Входные материалы"
            media.mkdir()
            (media / "голос.wav").write_bytes(b"fixture")
            (media / "план.png").write_bytes(b"fixture")
            folder = root / "Серии/EP001"
            folder.mkdir(parents=True)
            for path in EPISODE.glob("*.md"):
                data = path.read_text(encoding="utf-8")
                if path.name == "Визуальные настройки.md":
                    data = data.replace(
                        "чуть хриплый.", "чуть хриплый.\n- Референс голоса: Входные материалы/голос.wav "
                        "(Назначение: тембр; Задаёт: высота голоса; Не задаёт: эмоция; Состояние: проверено)",
                    )
                elif path.name == "Промпты видео.md":
                    data = data.replace(
                        "Референсы: нет", "Референсы: нет\n- Аудиореференс: REF-VOICE-01 (Порядок: 1) · "
                        "Входные материалы/голос.wav«Озвучка» (Назначение: тембр; Персонаж: Лада; "
                        "Задаёт: тембр; Не задаёт: актёрская игра)",
                    )
                elif path.name == "Раскадровка.md":
                    data = data.replace(
                        "Референсы: нет", "Референсы: REF-PLANE (Порядок: 1) · "
                        "Входные материалы/план.png«Старт» (Назначение: Первый кадр; "
                        "Задаёт: лицо; Не задаёт: жест)",
                    )
                (folder / path.name).write_text(data, encoding="utf-8")
            self.assertEqual(checker.validate_episode(folder), [])
            (media / "голос.wav").unlink()
            self.assertTrue(any("голос.wav" in error for error in checker.validate_episode(folder)))

    def test_omissions_and_multiple_image_entries(self) -> None:
        checker = load("short-drama", "creator_markdown_check")
        with tempfile.TemporaryDirectory() as work:
            folder = Path(work) / "Серии/EP001"
            folder.mkdir(parents=True)
            for path in EPISODE.glob("*.md"):
                data = path.read_text(encoding="utf-8")
                if path.name == "Сценарий.md":
                    data += "\n## EP001-SC002 ИНТ · Комната · День\n\nЛада подходит к окну.\n"
                elif path.name == "Промпты изображений.md":
                    data += data.split("\n", 1)[1].replace("IMG-PLANE", "IMG-SHEET").replace("Самолётик", "Лада")
                elif path.name == "Раскадровка.md":
                    data = data.replace("## SHOT-", "- Пропущенные сцены: EP001-SC002 (Причина: пауза)\n\n## SHOT-")
                    data = data.replace(
                        "Промпты изображений: нет",
                        "Промпты изображений: IMG-PLANE«Самолётик» (Задаёт: цвет крыльев); "
                        "IMG-SHEET«Лада» (Задаёт: внешность).",
                    )
                (folder / path.name).write_text(data, encoding="utf-8")
            self.assertEqual(checker.validate_episode(folder), [])

    def test_reference_and_lock_contracts(self) -> None:
        checker = load("short-drama", "creator_markdown_check")
        for slot, location, parser, role in (
            ("PLAN-HALL", "IMG-HALL", checker.PLAN_RE, "空间布局"),
            ("REF-LOOK", "Входные материалы/лицо.png", checker.REF_RE, "外貌"),
        ):
            purpose = "пространство" if slot.startswith("PLAN") else "внешность"
            text = (f"- Референсы: {slot} (Порядок: 1) · {location}«Образец» "
                    f"(Назначение: {purpose}; Задаёт: цвет; Не задаёт: поза)")
            doc = checker.ru_document(text, "Раскадровка.md")
            ref = checker.canonical_slot_punctuation(doc.split("：", 1)[1])
            parsed = parser.fullmatch(ref)
            self.assertIsNotNone(parsed)
            self.assertIn(role, parsed.groups())
        lock = checker.ru_document(
            "- Фиксация детали: LOCK-SUIT«Костюм» (Кадры: при появлении; "
            "Промпты изображений: IMG-SUIT) · Фраза: жёлтая ветровка", "Визуальные настройки.md"
        )
        self.assertIsNotNone(checker.LOCK_RE.fullmatch(lock))

    def test_review_and_overlay_fields(self) -> None:
        views = load("short-drama", "creator_views")
        review = views.check.ru_document(
            "# EP001\n- Вердикт: REVISE\n- Вид проверки: Независимая проверка\n\n## Blocker · REV-001 · Неверная ось\n"
            "- Место: SHOT-EP001-001\n- Наблюдение: Руки поменялись.\n"
            "- Последствия: Жест прерывается.\n- Что изменить: Вернуть исходный ракурс.\n",
            "EP001-Проверка.md",
        )
        parsed = views.parse_review(review)
        self.assertTrue(parsed["independent"])
        self.assertEqual(parsed["verdictKind"], "revise")
        self.assertEqual(parsed["findings"][0]["targets"], ["SHOT-EP001-001"])
        self.assertEqual(parsed["findings"][0]["evidence"], "Руки поменялись.")
        editing = load("short-drama-edit", "edit_tool")
        with tempfile.TemporaryDirectory() as work:
            listing = Path(work) / "Монтажный лист.md"
            listing.write_text(
                (EPISODE / listing.name).read_text(encoding="utf-8")
                + "- Текст на экране: 0.1-1.0 Титр 07:10\n- Камера: статичная\n",
                encoding="utf-8",
            )
            # Движение камеры относится только к неподвижным изображениям.
            with self.assertRaises(editing.EditError):
                editing.parse_cut_list(listing)
            listing.write_text(listing.read_text(encoding="utf-8").split("- Камера:")[0], encoding="utf-8")
            self.assertTrue(editing.parse_cut_list(listing)[1])

    def test_ru_default_and_model_override(self) -> None:
        tool = load("short-drama", "project_tool")
        for override in (None, "en"):
            with tempfile.TemporaryDirectory() as work:
                kwargs = {"prompt_language": override} if override else {}
                result = tool.initialize_project(
                    Path(work), title="Серия", language="ru-RU", aspect_ratio="9:16", **kwargs
                )
                self.assertEqual(result["project"]["format"]["prompt_language"], override or "ru-RU")

    def test_editing_template_and_picture_controls(self) -> None:
        editing = load("short-drama-edit", "edit_tool")
        template = ROOT / "skills/short-drama-edit/assets/Монтажный-лист.md"
        with tempfile.TemporaryDirectory() as work:
            listing = Path(work) / "Монтажный лист.md"
            data = template.read_text(encoding="utf-8")
            data = data.replace("- Вход: 0.60", "- Изображение: Яркость +0.06; Температура -6\n- Вход: 0.60")
            listing.write_text(data, encoding="utf-8")
            _, cuts, notes = editing.parse_cut_list(listing)
            self.assertEqual(len(cuts), 3)
            self.assertFalse(editing._malformed_unused(notes))
