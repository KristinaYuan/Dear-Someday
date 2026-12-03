"""Check the foreground/background pairs used by the app's two themes."""
import re
from pathlib import Path

css = (Path(__file__).resolve().parents[1] / "src/styles.css").read_text()


def palette(selector):
    rules = re.search(re.escape(selector) + r" \{([^}]+)}", css).group(1)
    return dict(re.findall(r"--([\w-]+):\s*#([\da-f]+)", rules))


def luminance(color):
    if len(color) == 3:
        color = "".join(channel * 2 for channel in color)
    values = (int(color[i:i + 2], 16) / 255 for i in (0, 2, 4))
    linear = (value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4 for value in values)
    return sum(coefficient * value for coefficient, value in zip((0.2126, 0.7152, 0.0722), linear))


colors = {
    "light": palette(":root"),
    "dark": palette(":root[data-theme='dark']"),
    "system dark": palette(":root:not([data-theme='light'])"),
}
pairs = [
    *( (ink, paper) for ink in ("text", "muted", "blue-ink", "pink-readable", "error") for paper in ("surface", "background") ),
    *( (ink, paper) for ink in ("text", "muted-tint", "pink-readable", "error") for paper in ("blue-soft", "pink-soft") ),
    ("blue-ink", "blue-soft"),
    ("action-text", "action-blue"),
    ("action-text", "action-pink"),
]
for name, tokens in colors.items():
    results = []
    for foreground, background in pairs:
        dark, light = sorted(map(luminance, (tokens[foreground], tokens[background])))
        ratio = (light + 0.05) / (dark + 0.05)
        if ratio < 4.5:
            raise SystemExit(f"{name}: {foreground} on {background} falls below AA ({ratio:.2f}:1)")
        results.append(ratio)
    print(f"{name}: {len(results)} text and action pairs meet AA, minimum {min(results):.2f}:1.")
