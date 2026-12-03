"""Tests for `household init` (household/household.py): an intake started from a .env.

  python3 -I -m unittest discover -s household/tests          (Python 3.11+)
"""
import argparse
import re
import sys
import tempfile
import tomllib
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import household  # noqa: E402

ENV = """APPS_DOMAIN=home.example.net
TZ=America/New_York
MODULES=domain,opencloud
RESTIC_REPOSITORY=s3:https://s3.us-east-005.backblazeb2.com/b1/box
PORTAL_TITLE=Test home
"""
# Anything of the made-up family's that could otherwise end up on a real household's record.
EXAMPLE_FAMILY = re.compile(r"Rivera|Alex|Sam\b|Maya|Jordan|Casey|Rosa|example\.com|\(555\)|\bbento\b|2026-11-14|"
                            r"2027-11-30|tail1234a|Example (Registrar|Home Tech)")


class InitTest(unittest.TestCase):
    def init(self):
        with tempfile.TemporaryDirectory() as d:
            env, out = Path(d) / "env", Path(d) / "intake.toml"
            env.write_text(ENV)
            with open("/dev/null", "w") as quiet:
                stdout, sys.stdout = sys.stdout, quiet
                try:
                    household.cmd_init(argparse.Namespace(env=str(env), out=str(out), force=False))
                finally:
                    sys.stdout = stdout
            return out.read_text()

    def test_keeps_nothing_of_the_example_family(self):
        text = self.init()
        self.assertIsNone(EXAMPLE_FAMILY.search(text), "an example value survived init")

    def test_takes_what_the_env_says(self):
        intake = tomllib.loads(self.init())
        self.assertEqual(intake["household"]["name"], "Test home")
        self.assertEqual(intake["household"]["timezone"], "America/New_York")
        self.assertEqual(intake["network"]["domain"], "home.example.net")
        self.assertEqual((intake["backup"]["bucket"], intake["backup"]["path"]), ("b1", "box"))
        self.assertEqual(intake["setup"]["modules"], ["domain", "opencloud"])
        self.assertNotIn("people", intake)
        self.assertNotIn("succession", intake)


if __name__ == "__main__":
    unittest.main()
