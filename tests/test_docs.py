"""The docs link to things that exist, cover every config key, and show current images."""

import importlib.util
import json
import os
import re
import subprocess
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load(*path):
    spec = importlib.util.spec_from_file_location(path[-1][:-3], os.path.join(ROOT, *path))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def read(*path):
    with open(os.path.join(ROOT, *path), encoding="utf-8") as handle:
        return handle.read()


def markdown():
    listed = subprocess.run(
        ["git", "-C", ROOT, "ls-files", "--cached", "--others", "--exclude-standard", "*.md"],
        capture_output=True,
        text=True,
        check=True,
    )
    return listed.stdout.split()


def anchors(text):
    text = re.sub(r"^```.*?^```", "", text, flags=re.S | re.M)
    heads = re.findall(r"^#+ (.*)$", text, re.M)
    return {re.sub(r"[^\w\- ]", "", head.lower()).strip().replace(" ", "-") for head in heads}


class Docs(unittest.TestCase):
    def test_links_resolve(self):
        for page in markdown():
            text = re.sub(r"^```.*?^```", "", read(page), flags=re.S | re.M)
            targets = re.findall(r"\]\(([^)<\s]+)\)", text) + re.findall(r'(?:src|srcset|href)="([^"]+)"', text)
            for target in targets:
                if re.match(r"[a-z]+:", target):
                    continue
                path, _, anchor = target.partition("#")
                full = os.path.normpath(os.path.join(os.path.dirname(page), path)) if path else page
                with self.subTest(page=page, link=target):
                    self.assertTrue(os.path.exists(os.path.join(ROOT, full)), "no such file")
                    if anchor:
                        self.assertIn(anchor, anchors(read(full)), "no such heading")

    def test_every_config_key_is_documented(self):
        config = load("scripts", "config.py")
        text = read("docs", "configuration.md")

        def missing(values, prefix=""):
            for key, value in values.items():
                # Keys of `environment` are listed without their prefix.
                names = [f"`{prefix}{key}`", f"`{prefix}{key}[]`"] + ([f"`{key}`"] if prefix == "environment." else [])
                if isinstance(value, dict) and value and "effort" not in value:
                    yield from missing(value, f"{prefix}{key}.")
                elif not any(name in text for name in names):
                    yield f"{prefix}{key}"

        self.assertEqual(list(missing(config.DEFAULTS)), [])

    def test_images_match_their_source(self):
        build = load("assets", "build.py")
        for theme, colours in build.THEMES.items():
            for name in ("banner", "flow", "dashboard"):
                with self.subTest(image=f"{name}-{theme}"):
                    drawn = getattr(build, name)(colours)
                    self.assertEqual(read("assets", f"{name}-{theme}.svg"), drawn, "run python3 assets/build.py")

    def test_changelog_has_the_current_version(self):
        version = json.loads(read(".claude-plugin", "plugin.json"))["version"]
        self.assertIn(f"\n## {version}\n", read("CHANGELOG.md"))


if __name__ == "__main__":
    unittest.main()
