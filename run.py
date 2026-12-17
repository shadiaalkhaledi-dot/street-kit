"""One command from site.json to the Blender model and renders.

    python run.py projects/mysite/site.json            full renders (Cycles)
    python run.py projects/mysite/site.json --fast     quick previews
    python run.py examples/corner.json --no-render     model only (.blend, .fbx, .glb)

Steps: streets/streets.mjs (Node) -> site3d.json, tools/make_scene.py -> scene.json, Blender -> out/.
Blender is found on the usual Windows / Mac / Linux paths, or set BLENDER=path\\to\\blender.exe.
"""
from __future__ import annotations

import glob
import os
import shutil
import subprocess
import sys
from pathlib import Path

KIT = Path(__file__).resolve().parent


def find_blender() -> str | None:
    if os.environ.get("BLENDER"):
        return os.environ["BLENDER"]
    for pat in (r"C:\Program Files\Blender Foundation\Blender*\blender.exe",
                os.path.expandvars(r"%LOCALAPPDATA%\Programs\Blender Foundation\Blender*\blender.exe"),
                r"C:\Program Files (x86)\Steam\steamapps\common\Blender\blender.exe",
                "/Applications/Blender.app/Contents/MacOS/Blender", "/usr/bin/blender", "/snap/bin/blender"):
        hits = sorted(glob.glob(pat))
        if hits:
            return hits[-1]
    return shutil.which("blender")


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    flags = [a for a in sys.argv[1:] if a.startswith("--")]
    if not args:
        print(__doc__)
        sys.exit(1)
    site = Path(args[0]).resolve()
    out = site.parent / "out"
    out.mkdir(parents=True, exist_ok=True)
    s3d, scene = out / "site3d.json", out / "scene.json"
    subprocess.run(["node", str(KIT / "streets" / "streets.mjs"), str(site), str(s3d)], check=True)
    subprocess.run([sys.executable, str(KIT / "tools" / "make_scene.py"), str(site), str(s3d), str(scene)], check=True)
    blender = find_blender()
    if not blender:
        sys.exit("Blender not found: install it from blender.org (free) or set BLENDER=path to blender.exe")
    subprocess.run([blender, "--background", "--factory-startup", "--python", str(KIT / "blender" / "build_street.py"),
                    "--", str(scene), str(out)] + flags, check=True)
    print(f"done: open {out / 'scene.blend'} in Blender; renders are {out}/view-*.png")


if __name__ == "__main__":
    main()
