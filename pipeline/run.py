# Refait toutes les couches de la carte à partir des sources
import subprocess
import sys
from pathlib import Path

for step in ("download", "landcover", "region", "classes", "elevation", "rivers", "greenness", "names", "pack", "detail"):
    print(f"== {step}", flush=True)
    subprocess.run([sys.executable, str(Path(__file__).with_name(f"{step}.py"))], check=True)
