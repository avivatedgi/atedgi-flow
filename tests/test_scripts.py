"""Tests for the plugin's scripts: python3 -m unittest discover tests"""

import json
import os
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def run(script, *args):
    return subprocess.run(
        [sys.executable, os.path.join(ROOT, "scripts", script), *args], capture_output=True, text=True, check=False
    )


def write(folder, name, text):
    os.makedirs(os.path.join(folder, ".atedgi-flow"), exist_ok=True)
    with open(os.path.join(folder, ".atedgi-flow", name), "w", encoding="utf-8") as handle:
        handle.write(text)


class Config(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.repo = os.path.join(self.folder.name, "repo")
        os.makedirs(self.repo)

    def tearDown(self):
        self.folder.cleanup()

    def load(self, folder=None):
        done = run("config.py", folder or self.repo)
        self.assertEqual(done.returncode, 0, done.stderr)
        return json.loads(done.stdout)

    def errors(self, text):
        write(self.repo, "config.yaml", text)
        done = run("config.py", self.repo)
        self.assertEqual(done.returncode, 1, done.stdout)
        return done.stderr

    def test_template_and_examples_are_valid(self):
        with open(os.path.join(ROOT, "templates", "config.yaml"), encoding="utf-8") as handle:
            write(self.repo, "config.yaml", handle.read())
        self.load()
        for name in os.listdir(os.path.join(ROOT, "examples")):
            done = run("config.py", os.path.join(ROOT, "examples", name))
            self.assertEqual(done.returncode, 0, done.stderr)
            self.assertNotIn("placeholder", done.stderr)

    def test_missing_config_points_to_setup(self):
        done = run("config.py", self.repo)
        self.assertEqual(done.returncode, 1)
        self.assertIn("/atedgi-flow:setup", done.stderr)

    def test_personal_file_overrides_key_by_key(self):
        write(self.repo, "config.yaml", "version: 1\nmodels: { planner: sonnet, tester: sonnet, database: opus }\n")
        write(self.repo, "config.local.yaml", "models: { planner: opus }\n")
        write(self.repo, "tester.md", "note")
        config = self.load()
        self.assertEqual(config["models"]["planner"], "opus")
        self.assertEqual(config["models"]["tester"], "sonnet")
        self.assertEqual(config["models"]["database"], "opus")
        self.assertEqual(config["review"]["max_rounds"], 3)
        self.assertEqual(list(config["notes"]), ["tester"])

    def test_worktree_reads_what_it_lacks_from_the_main_checkout(self):
        git = ["git", "-C", self.repo, "-c", "user.name=t", "-c", "user.email=t@example.com"]
        subprocess.run([*git, "init", "-q"], check=True)
        subprocess.run([*git, "commit", "-q", "--allow-empty", "-m", "x"], check=True)
        worktree = os.path.join(self.folder.name, "tree")
        subprocess.run([*git, "worktree", "add", "-q", "-b", "b", worktree], check=True)
        write(self.repo, "config.yaml", "base_branch: develop\n")
        write(self.repo, "config.local.yaml", "pr: { draft: true }\n")
        config = self.load(worktree)
        self.assertEqual(config["base_branch"], "develop")
        self.assertTrue(config["pr"]["draft"])

    def test_mistakes_are_named(self):
        self.assertIn("enviroment: unknown key", self.errors("enviroment: { kind: none }\n"))
        self.assertIn("environment.status", self.errors("environment: { kind: preview }\n"))
        self.assertIn("environment.start", self.errors("environment: { kind: local }\n"))
        self.assertIn("`plan` is always required", self.errors("approvals: [qa]\n"))
        self.assertIn("never put a password", self.errors("qa: { users: [{ name: a, password: b }] }\n"))
        self.assertIn("`run` is missing", self.errors("checks: [{ name: a }]\n"))
        self.assertIn("models.planner", self.errors("models: { planner: { model: opus, effort: huge } }\n"))
        self.assertIn("steps.qa: expected true or false", self.errors("steps: { qa: 'no' }\n"))
        self.assertIn("not valid YAML", self.errors("a: [\n"))
        self.assertIn("reads version 1", self.errors("version: 2\n"))

    def test_unknown_placeholder_warns_and_shell_braces_do_not(self):
        write(self.repo, "config.yaml", "checks: [{ name: a, run: 'x {prr} ${HOME} {pr}' }]\n")
        done = run("config.py", self.repo)
        self.assertEqual(done.returncode, 0)
        self.assertIn("{prr}", done.stderr)
        self.assertEqual(done.stderr.count("placeholder"), 1)


class State(unittest.TestCase):
    def test_run_directory_ignores_itself_in_git(self):
        with tempfile.TemporaryDirectory() as repo:
            subprocess.run(["git", "init", "-q", repo], check=True)
            where = os.path.join(repo, ".atedgi-flow", "runs", "x")
            self.assertEqual(run("state.py", where, "set", "change=x", "skip=[]", "qa.cap=5").returncode, 0)
            self.assertEqual(run("state.py", where, "get", "qa.cap").stdout.strip(), "5")
            status = subprocess.run(
                ["git", "-C", repo, "status", "--porcelain"], capture_output=True, text=True, check=True
            )
            self.assertEqual(status.stdout, "")


class Screenshots(unittest.TestCase):
    def test_dry_run_names_the_branch(self):
        with tempfile.TemporaryDirectory() as folder:
            open(os.path.join(folder, "A1-x.png"), "wb").close()
            script = os.path.join(ROOT, "scripts", "publish-screenshots.sh")
            args = [script, "--pr", "7", "--dir", folder, "--dry-run"]
            first = subprocess.run(args, capture_output=True, text=True, check=True)
            self.assertIn("branch: atedgi-flow-screenshots-pr7", first.stdout)
            named = subprocess.run([*args, "--branch", "qa/shots"], capture_output=True, text=True, check=True)
            self.assertIn("branch: qa/shots", named.stdout)


if __name__ == "__main__":
    unittest.main()
