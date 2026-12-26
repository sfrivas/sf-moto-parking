"""Package the tested Vite build for Cloudflare Pages dashboard uploads."""

from hashlib import sha256
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

root = Path(__file__).resolve().parents[1]
dist = root / "dist"
archive = root / "sf-moto-parking-pages.zip"
files = sorted(path for path in dist.rglob("*") if path.is_file())
if not (dist / "index.html").is_file() or not (dist / "parking.json").is_file():
    raise SystemExit("Missing build output. Run npm run package:pages.")
if len(files) > 1000 or any(p.stat().st_size > 25 * 1024**2 for p in files):
    raise SystemExit("Build exceeds the Cloudflare Pages drag-and-drop limits.")

with ZipFile(archive, "w") as output:
    for path in files:
        # Stable timestamps and permissions keep identical builds reproducible.
        info = ZipInfo(path.relative_to(dist).as_posix())
        info.external_attr = 0o100644 << 16
        output.writestr(info, path.read_bytes(), compress_type=ZIP_DEFLATED)

checksum = sha256(archive.read_bytes()).hexdigest()
archive.with_suffix(".zip.sha256").write_text(f"{checksum}  {archive.name}\n")
print(f"{archive.name} ({len(files)} files) SHA-256 {checksum}")
