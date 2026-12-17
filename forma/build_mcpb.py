"""Package the Forma MCP server (node_modules/forma-3d, pinned in package.json) as a Claude Desktop extension (.mcpb):
one file to double-click, then "Forma 3D" is under Settings > Extensions. Claude Desktop runs it with its own Node.

    npm install                 (in this folder: gets forma-3d 0.4.5)
    python build_mcpb.py        writes dist/forma.mcpb

A ready-made dist/forma.mcpb comes with the kit; rebuild only to change the Forma version.
"""
from __future__ import annotations

import json
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
PKG = HERE / "node_modules" / "forma-3d"
OUT = HERE / "dist" / "forma.mcpb"
ICON = HERE / "icon.png"
VERSION = "0.4.7"   # our build of forma-3d 0.4.5 (plain semver: Claude Desktop compares versions); raise it when the manifest or launcher changes

LAUNCHER = """// Forma 3D extension: go to the Output folder, then run forma-3d's stdio MCP server (written by CAD/forma/build_mcpb.py).
import fs from 'node:fs';
import os from 'node:os';
const out = process.env.FORMA_OUT || os.homedir();
try { fs.mkdirSync(out, { recursive: true }); process.chdir(out); } catch (e) {
  process.stderr.write(`Forma 3D: cannot use the output folder "${out}" (${e.message}); using ${os.homedir()}\\n`);
  process.chdir(os.homedir());
}
await import('./forma-3d/bin/forma-mcp.mjs');
"""

KEEP = ("bin/", "lib/", "wasm/", "grammar/", "package.json", "LICENSE", "README.md", "SKILL.md", "llms.txt")


def manifest(pkg_version: str) -> dict:
    m = {
        "manifest_version": "0.3",
        "name": "forma-3d",
        "display_name": "Forma 3D",
        "version": VERSION,
        "description": "Forma: headless 3D modelling engine. Claude builds watertight solids, checks them and exports GLB / OBJ / STL / STEP / PNG.",
        "long_description": f"forma-3d {pkg_version} (github.com/wrong-nebula/forma, GPL-3.0-or-later), packaged with the street kit. "
                            "Runs on this computer only.",
        "author": {"name": "wrong-nebula (Forma); packaged with the street kit"},
        "license": "GPL-3.0-or-later",
        "repository": {"type": "git", "url": "https://github.com/wrong-nebula/forma"},
        "server": {
            "type": "node",
            "entry_point": "server/launch.mjs",
            "mcp_config": {"command": "node", "args": ["${__dirname}/server/launch.mjs"],
                           "env": {"FORMA_OUT": "${user_config.out}"}},
        },
        "tools": [
            {"name": "eval", "description": "Run Forma-Pipe code (strict: rolls back anything not watertight); returns a spatial diff."},
            {"name": "inspect", "description": "Read the scene without changing it: parts, lint, contacts, language topics."},
            {"name": "tx", "description": "checkpoint / rollback / undo / reset."},
            {"name": "export", "description": "Export .glb .obj .stl .3mf .step .svg .png (and .blend with Blender)."},
        ],
        "user_config": {
            "out": {"type": "directory", "title": "Output folder",
                    "description": "Where exports land when the path is not absolute.",
                    "required": False, "default": "${DOCUMENTS}/Forma"},
        },
        "compatibility": {"platforms": ["win32", "darwin", "linux"], "runtimes": {"node": ">=18.0.0"}},
    }
    if ICON.exists():
        m["icon"] = "icon.png"
    return m


def build() -> Path:
    if not (PKG / "package.json").exists():
        sys.exit("Forma is not installed here: run `npm install` in this folder first.")
    version = json.loads((PKG / "package.json").read_text(encoding="utf-8"))["version"]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("manifest.json", json.dumps(manifest(version), indent=2))
        z.writestr("server/launch.mjs", LAUNCHER)
        for f in sorted(PKG.rglob("*")):
            rel = f.relative_to(PKG).as_posix()
            if f.is_file() and rel.startswith(KEEP):
                z.write(f, "server/forma-3d/" + rel)
        if ICON.exists():
            z.write(ICON, "icon.png")
    return OUT


if __name__ == "__main__":
    print(build())
