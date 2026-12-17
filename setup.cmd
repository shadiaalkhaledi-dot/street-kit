@echo off
rem Street kit setup (Windows). Needs Python 3.10+, Node 18+ and Blender 4.2+ installed first (all free).
cd /d "%~dp0"
python -m pip install --user shapely pillow
cd forma
call npm install
cd ..
python run.py examples\corner.json --fast
echo.
echo If you see "done", open examples\out\scene.blend in Blender. Renders: examples\out\view-*.png
pause
