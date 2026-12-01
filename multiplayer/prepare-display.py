"""Fill missing v0.111 display files from the fork's pinned game data."""
import importlib.util
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
PYCLI = ROOT / "sts2-pycli"
DATA = ROOT / "sts2-rs/crates/sts2-workbench/data/game"
VERSION = DATA / "v0.111.0"


def fill(source, target):
    if not target.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)


def main():
    VERSION.mkdir(exist_ok=True)
    for name in ("asset_manifest.json", "creature_scales.json"):
        fill(DATA / name, VERSION / name)

    for language in ("eng", "zhs"):
        table = f"localization_{language}"
        source = PYCLI / f"{table}_v0.111.0"
        for file in (DATA / table).iterdir():
            if (source / file.name).is_file():
                fill(source / file.name, VERSION / table / file.name)

    script = PYCLI / "scripts/bundle_workbench_data.py"
    spec = importlib.util.spec_from_file_location("bundle", script)
    bundle = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(bundle)
    with tempfile.TemporaryDirectory() as directory:
        temp = Path(directory)
        chinese = temp / "localization_zhs"
        bundle._write_zh_set(PYCLI / "localization_zhs_v0.111.0", chinese, temp)
        for file in chinese.iterdir():
            fill(file, VERSION / chinese.name / file.name)

    cards = VERSION / "wiki_cards.json"
    if not cards.exists():
        metadata = subprocess.check_output([
            "cargo", "run", "--quiet", "--locked", "--offline", "--manifest-path",
            str(HERE / "engine/Cargo.toml"), "--example", "card_display",
        ])
        if not any(c["loc_key"] == "BASH" and c["type"] == "Attack" for c in json.loads(metadata)):
            raise ValueError("card definitions are missing the starting attack BASH")
        cards.write_bytes(metadata)


if __name__ == "__main__":
    main()
