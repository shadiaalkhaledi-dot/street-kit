#!/bin/sh
# Street kit setup (Mac / Linux). Needs Python 3.10+, Node 18+ and Blender 4.2+ installed first (all free).
cd "$(dirname "$0")"
python3 -m pip install --user shapely pillow
(cd forma && npm install)
python3 run.py examples/corner.json --fast
