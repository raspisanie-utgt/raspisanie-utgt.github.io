"""Combine independent nightly-check artifacts; never infer success from missing reports."""
import re
import shutil
import sys
from pathlib import Path


def collect(parts, out, unit, ocr, browser, download):
    parts, out = Path(parts), Path(out)
    # A fresh directory avoids stale reports from an earlier run.
    out.mkdir(parents=True, exist_ok=False)
    problems = []
    for name in ("unit", "ocr", "browser"):
        source = parts / name
        if source.is_symlink() or not source.is_dir():
            problems.append(f"artifact_{name}")
            continue
        for path in sorted(source.rglob("*")):
            if path.is_symlink():
                problems.append(f"symlink_{name}")
                continue
            if not path.is_file():
                continue
            target = out / path.relative_to(source)
            if target.exists() or any(p.is_file() for p in target.parents if p != out):
                problems.append(f"collision_{name}")
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, target)
    # Read each mandatory report from its own job, not from arbitrary files
    # that another job could have produced.
    def read_report(path):
        if path.parent.is_symlink() or path.is_symlink() or not path.is_file():
            return ""
        return path.read_text(encoding="utf-8")

    browser_summary = read_report(parts / "browser" / "svodka.txt")
    unit_summary = read_report(parts / "unit" / "00_testy.txt")
    ocr_summary = read_report(parts / "ocr" / "ocr-summary.txt")
    unit_lines = re.findall(r"^ИТОГ: проблем (\d+)\s*$", unit_summary, re.MULTILINE)
    ocr_lines = re.findall(r"^01_ocr_targeted\s+проблем:\s*(\d+)\s*$", ocr_summary, re.MULTILINE)
    lines = [browser_summary.strip()]
    if len(unit_lines) == 1:
        lines.append(f"00_testy проблем: {unit_lines[0]}")
    else:
        problems.append("invalid_unit_report")
    if len(ocr_lines) == 1:
        lines.append(f"01_ocr_targeted проблем: {ocr_lines[0]}")
    else:
        problems.append("invalid_ocr_report")
    for name, result in zip(("unit", "ocr", "browser", "download"), (unit, ocr, browser, download)):
        lines.append(f"job_{name} проблем: {int(result != 'success')}")
    for name in sorted(set(problems)):
        lines.append(f"{name} проблем: 1")
    (out / "svodka.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    collect(*sys.argv[1:])
