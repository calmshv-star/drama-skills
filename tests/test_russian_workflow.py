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
            self.assertTrue(any("SC009" in e for e in checker.validate_episode(episode)))

    def test_dialogue_is_counted_by_word(self) -> None:
        timing = load("short-drama-write", "duration_estimate")
        text = (EPISODE / "Сценарий.md").read_bytes()
        blocks, review = timing.parse_script_blocks(text)
        counts = timing.measure(text, blocks)
        self.assertEqual(counts["voiced_words"], 3)
        self.assertEqual(counts["on_screen_text_characters"], 4)
        self.assertFalse(review.get("issues"))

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
