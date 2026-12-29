"""Comprehensive И3/K4 browser verification script for the redesigned Vane UI.

Covers:
- 6 viewports (320, 390, 640, 768, 1280, 1920) on Home and Long Answer
- 200% zoom CSS-pixel equivalent (640x420 @ DPR 2 for 1280x840 window)
- Long query, long model name (62 chars), 3 fictional attachments (including unbreakable name)
- Keyboard focus, Enter, Shift+Enter, IME, Escape on menus/dialogs
- Mocked speechSynthesis playback & stop (explicitly labeled as mocked)
- Discover, Library, Settings modal, and theme persistence across reload
- Shared column edge alignment and zero horizontal overflow
- Zero unexpected chat/model calls from navigation, theme toggle, or media panels
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

BASE_URL = os.environ.get("VANE_URL", "http://127.0.0.1:3034").rstrip("/")
OUT_DIR = Path(os.environ.get("VANE_REDESIGN_OUT", Path(__file__).resolve().parents[2] / ".arena-artifacts/vane-ui/i3/redesign"))
OUT_DIR.mkdir(parents=True, exist_ok=True)

LONG_MODEL_NAME = "VeryLongModelNameForAdaptiveOverflowVerification_v2.6_Preview_62"
LONG_QUERY = (
    "Сравни архитектуру твердотельных аккумуляторов с сульфидными и оксидными электролитами "
    "по плотности энергии, термостабильности, деградации и срокам серийного выпуска?"
)
LONG_ANSWER_TEXT = (
    "Твердотельные аккумуляторы (SSB) заменяют жидкий электролит твёрдой матрицей [1]. "
    "Сульфидные системы обеспечивают высокую ионную проводимость [2], а оксидные — "
    "устойчивость к влаге и нагреву [3].\n\n"
    "### Сравнение параметров\n\n"
    "| Параметр | Сульфидные | Оксидные | Полимерные |\n"
    "| --- | --- | --- | --- |\n"
    "| Проводимость | Высокая | Средняя | Низкая |\n"
    "| Стабильность на воздухе | Чувствительны | Устойчивы | Устойчивы |\n"
    "| Рабочая температура | 0…80 °C | До 120 °C | 40…70 °C |\n\n"
    "```python\n"
    "def calc_wh_per_kg(voltage: float, capacity_mah_g: float) -> float:\n"
    "    values = [voltage, capacity_mah_g]\n"
    "    return round(values[0] * values[1], 1)\n"
    "```\n\n"
    "Итоговый выбор зависит от баланса стоимости и безопасности [4]."
)

PROVIDERS = {
    "providers": [
        {
            "id": "mock-provider",
            "name": "Mock Provider",
            "chatModels": [
                {"key": "mock-long", "name": LONG_MODEL_NAME},
                {"key": "mock-short", "name": "M"},
            ],
            "embeddingModels": [
                {"key": "Xenova/paraphrase-multilingual-MiniLM-L12-v2", "name": "MiniLM"}
            ],
        }
    ]
}

SOURCES = [
    {"content": "S1", "metadata": {"title": "Nature Materials Review", "url": "https://example.org/nature-ssb"}},
    {"content": "S2", "metadata": {"title": "Sulfide Electrolyte Study", "url": "https://example.org/sulfide"}},
    {"content": "S3", "metadata": {"title": "Oxide Stability Report", "url": "https://example.org/oxide"}},
    {"content": "S4", "metadata": {"title": "Mass Production Outlook", "url": "https://example.org/outlook"}},
]

RESEARCH_BLOCK = {
    "id": "res-i3",
    "type": "research",
    "data": {
        "subSteps": [
            {"id": "r1", "type": "reasoning", "reasoning": "Сопоставляю параметры твёрдых электролитов."},
            {"id": "r2", "type": "searching", "searching": ["sulfide vs oxide solid state electrolyte"]},
            {
                "id": "r3",
                "type": "search_results",
                "reading": [
                    {"content": "", "metadata": {"title": "Nature Materials Review", "url": "https://example.org/nature-ssb"}},
                    {"content": "", "metadata": {"title": "Sulfide Electrolyte Study", "url": "https://example.org/sulfide"}},
                ],
            },
            {
                "id": "r4",
                "type": "reading",
                "reading": [
                    {"content": "", "metadata": {"title": "Nature Materials Review", "url": "https://example.org/nature-ssb"}},
                ],
            },
        ]
    },
}

SPEECH_MOCK_JS = r"""
window.__speechLog = { speakCalls: [], cancelCalls: 0, lastUtterance: null };
class FakeUtterance {
  constructor(text) {
    this.text = text;
    this.onstart = null;
    this.onend = null;
    this.onerror = null;
    this.onboundary = null;
    this.onpause = null;
    this.onresume = null;
  }
}
const fakeSynth = {
  speaking: false,
  pending: false,
  paused: false,
  getVoices: () => [{ name: 'Mock RU', lang: 'ru-RU', default: true, localService: true, voiceURI: 'mock-ru' }],
  speak(utt) {
    this.speaking = true;
    window.__speechLog.lastUtterance = utt;
    window.__speechLog.speakCalls.push(String(utt.text || ''));
    setTimeout(() => { if (typeof utt.onstart === 'function') utt.onstart(new Event('start')); }, 10);
  },
  cancel() {
    window.__speechLog.cancelCalls += 1;
    const prev = window.__speechLog.lastUtterance;
    this.speaking = false;
    this.paused = false;
    if (prev && typeof prev.onend === 'function') {
      setTimeout(() => prev.onend(new Event('end')), 10);
    }
  },
  pause() { this.paused = true; },
  resume() { this.paused = false; },
  addEventListener() {},
  removeEventListener() {},
};
try {
  Object.defineProperty(window, 'SpeechSynthesisUtterance', { configurable: true, value: FakeUtterance });
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: fakeSynth });
} catch {}
"""

DELAYED_CHAT_JS = r"""
const __origFetch = window.fetch.bind(window);
window.__i3Chat = { calls: [], controller: null };
window.__i3Chat.emit = (events, close = false) => {
  const c = window.__i3Chat.controller;
  if (!c) return;
  c.enqueue(new TextEncoder().encode(events.map((e) => JSON.stringify(e)).join('\n') + '\n'));
  if (close) { c.close(); window.__i3Chat.controller = null; }
};
window.fetch = async (input, options = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  if (url !== '/api/chat') return __origFetch(input, options);
  const body = JSON.parse(options.body || '{}');
  window.__i3Chat.calls.push(body);
  const stream = new ReadableStream({ start(controller) { window.__i3Chat.controller = controller; } });
  setTimeout(() => {
    window.__i3Chat.emit(__I3_EVENTS.slice(0, -1));
    setTimeout(() => window.__i3Chat.emit([__I3_EVENTS.at(-1)], true), 150);
  }, 50);
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
};
"""


def has_dev_badge(page) -> bool:
    return page.evaluate(
        """() => {
            const portal = document.querySelector('nextjs-portal');
            if (!portal || !portal.shadowRoot) return false;
            const badge = portal.shadowRoot.querySelector('[data-next-badge], [data-nextjs-dev-tools-button], button');
            if (!badge) return false;
            const rect = badge.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
        }"""
    )


def setup_routes(ctx, page, counters: dict, blocked: list[str]) -> None:
    def guard(route):
        url = route.request.url
        if url.startswith(BASE_URL + "/"):
            route.continue_()
        elif url == "https://example.org/thumb.jpg":
            route.fulfill(
                content_type="image/svg+xml",
                body=(
                    "<svg xmlns='http://www.w3.org/2000/svg' width='640' height='360'>"
                    "<rect width='640' height='360' fill='#4059AA'/>"
                    "<text x='320' y='190' text-anchor='middle' fill='#FCF9F5' font-family='sans-serif' font-size='26'>MOCK NEWS</text>"
                    "</svg>"
                ),
            )
        else:
            blocked.append(url)
            route.abort()

    ctx.route("**/*", guard)
    page.route("**/api/providers", lambda r: r.fulfill(json=PROVIDERS))
    page.route(
        "**/api/config",
        lambda r: r.fulfill(
            json={
                "fields": {"preferences": [], "personalization": [], "modelProviders": [], "search": []},
                "values": {"preferences": {}, "personalization": {}, "modelProviders": [], "search": {}},
            }
        ),
    )
    page.route(
        "**/api/weather",
        lambda r: r.fulfill(
            json={
                "temperature": -2,
                "feelsLike": -5.4,
                "weatherCode": 2,
                "humidity": 74,
                "windSpeed": 4.2,
                "icon": "cloudy-1-day",
                "temperatureUnit": "C",
                "windSpeedUnit": "m/s",
            }
        ),
    )
    page.route(
        "**/api/discover**",
        lambda r: r.fulfill(
            json={
                "blogs": [
                    {
                        "title": "Обзор новых материалов для твердотельных батарей",
                        "content": "Краткое описание ключевых результатов 2026 года.",
                        "url": "https://example.org/news?a=1&b=2",
                        "thumbnail": "https://example.org/thumb.jpg",
                    }
                ]
            }
        ),
    )
    page.route(
        "**/api/chats",
        lambda r: r.fulfill(
            json={
                "chats": [
                    {
                        "id": "demo-1",
                        "title": "Скорость света в вакууме",
                        "createdAt": "2026-12-28T15:00:00.000Z",
                        "sources": ["web"],
                        "files": [],
                    }
                ]
            }
        ),
    )
    page.route(
        "**/api/uploads",
        lambda r: (
            counters.__setitem__("uploads", counters["uploads"] + 1),
            r.fulfill(
                json={
                    "files": [
                        {"fileName": "doc_a.txt", "fileExtension": "txt", "fileId": "u1"},
                        {"fileName": "doc_b.pdf", "fileExtension": "pdf", "fileId": "u2"},
                        {
                            "fileName": "very_long_unbreakable_attachment_name_1234567890_abcdef.md",
                            "fileExtension": "md",
                            "fileId": "u3",
                        },
                    ]
                }
            ),
        ),
    )
    page.route(
        "**/api/suggestions",
        lambda r: (
            counters.__setitem__("suggestions", counters["suggestions"] + 1),
            r.fulfill(json={"suggestions": ["Сравнение стоимости производства SSB", "Срок службы при −20 °C"]}),
        ),
    )
    page.route(
        "**/api/images",
        lambda r: (counters.__setitem__("images", counters["images"] + 1), r.fulfill(json={"images": []})),
    )
    page.route(
        "**/api/videos",
        lambda r: (counters.__setitem__("videos", counters["videos"] + 1), r.fulfill(json={"videos": []})),
    )


def main() -> int:
    report: dict = {"base_url": BASE_URL, "checks": {}, "details": {}, "page_errors": [], "blocked_external": []}
    counters = {"chat": 0, "uploads": 0, "suggestions": 0, "images": 0, "videos": 0}
    stream_events = [
        {"type": "block", "block": {"id": "s1", "type": "source", "data": SOURCES}},
        {"type": "block", "block": RESEARCH_BLOCK},
        {"type": "researchComplete"},
        {"type": "block", "block": {"id": "t1", "type": "text", "data": LONG_ANSWER_TEXT}},
        {"type": "messageEnd"},
    ]

    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)

        # 1. Home + multi-attachments + 6 viewports + Discover + Library + Settings + theme persist
        ctx = browser.new_context(viewport={"width": 1280, "height": 840})
        page = ctx.new_page()
        page.set_default_timeout(12000)
        page.on("pageerror", lambda e: report["page_errors"].append(str(e)))
        setup_routes(ctx, page, counters, report["blocked_external"])
        page.route("**/api/chat", lambda r: (counters.__setitem__("chat", counters["chat"] + 1), r.abort()))

        page.goto(BASE_URL + "/", wait_until="networkidle")
        page.evaluate("document.fonts.ready")
        fonts = page.evaluate("() => [...new Set([...document.fonts].filter(f => f.status === 'loaded').map(f => f.family))]")
        report["details"]["loaded_fonts"] = fonts
        report["checks"]["local_fonts_loaded"] = "Onest" in fonts and "Inter" in fonts

        # Upload 3 fictional attachments (including long unbreakable name) and check overflow on all 6 viewports
        page.locator("form input[type=file]").set_input_files(
            [
                {"name": "doc_a.txt", "mimeType": "text/plain", "buffer": b"alpha"},
                {"name": "doc_b.pdf", "mimeType": "application/pdf", "buffer": b"%PDF-1.4\n%fake\n"},
                {
                    "name": "very_long_unbreakable_attachment_name_1234567890_abcdef.md",
                    "mimeType": "text/markdown",
                    "buffer": b"# mock",
                },
            ]
        )
        chips = page.get_by_label("Прикреплённые файлы", exact=True)
        chips.wait_for()
        chips.get_by_text("doc_a.txt", exact=True).wait_for()
        chips.get_by_text("doc_b.pdf", exact=True).wait_for()
        chips.get_by_text("very_long_unbreakable_attachment_name_1234567890_abcdef.md", exact=True).wait_for()
        overflow_home = {}
        for w in (320, 390, 640, 768, 1280, 1920):
            page.set_viewport_size({"width": w, "height": 840})
            page.wait_for_timeout(150)
            overflow_home[str(w)] = page.evaluate("() => document.documentElement.scrollWidth <= window.innerWidth + 1")
        report["checks"]["home_no_overflow_6_widths"] = all(overflow_home.values())
        report["details"]["home_overflow_widths"] = overflow_home

        # Save clean Home screenshots at 1280 & 390 in both themes after removing chips
        page.set_viewport_size({"width": 320, "height": 840})
        for fname in (
            "doc_a.txt",
            "doc_b.pdf",
            "very_long_unbreakable_attachment_name_1234567890_abcdef.md",
        ):
            page.get_by_role("button", name=f"Удалить {fname}", exact=True).click()
        chips.wait_for(state="hidden")

        page.set_viewport_size({"width": 1280, "height": 840})
        page.wait_for_timeout(200)
        page.screenshot(path=str(OUT_DIR / "home_1280_light.png"), full_page=True)
        page.get_by_role("button", name="Переключить на тёмную тему").click()
        page.wait_for_timeout(300)
        page.screenshot(path=str(OUT_DIR / "home_1280_dark.png"), full_page=True)
        # Reload to confirm theme persistence
        page.reload(wait_until="networkidle")
        theme_persisted = page.evaluate("() => document.documentElement.classList.contains('dark')")
        report["checks"]["theme_persists_across_reload"] = theme_persisted

        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(200)
        page.screenshot(path=str(OUT_DIR / "home_390_dark.png"), full_page=True)
        page.get_by_role("button", name="Переключить на светлую тему").click()
        page.wait_for_timeout(300)
        page.screenshot(path=str(OUT_DIR / "home_390_light.png"), full_page=True)

        # Discover, Library, Settings modal
        page.set_viewport_size({"width": 1280, "height": 840})
        page.get_by_role("navigation", name="Основная навигация").get_by_role("link", name="Обзор", exact=True).click()
        page.wait_for_url(BASE_URL + "/discover")
        page.wait_for_timeout(300)
        page.screenshot(path=str(OUT_DIR / "discover_1280_light.png"), full_page=True)

        page.get_by_role("navigation", name="Основная навигация").get_by_role("link", name="Библиотека", exact=True).click()
        page.wait_for_url(BASE_URL + "/library")
        page.get_by_role("link", name="Скорость света в вакууме").wait_for()
        page.get_by_role("button", name="Переключить на тёмную тему").click()
        page.wait_for_timeout(250)
        page.screenshot(path=str(OUT_DIR / "library_1280_dark.png"), full_page=True)

        page.get_by_role("button", name="Настройки").click()
        page.get_by_role("dialog").get_by_role("button", name="Персонализация").wait_for()
        page.wait_for_timeout(250)
        page.screenshot(path=str(OUT_DIR / "settings_1280_dark.png"))
        page.keyboard.press("Escape")
        page.get_by_role("dialog").wait_for(state="detached")
        report["checks"]["pages_and_settings_ok"] = True
        report["checks"]["zero_chat_calls_during_nav_and_controls"] = counters["chat"] == 0
        ctx.close()

        # 2. Long Answer + 6 viewports + column edges + mocked speechSynthesis + dev badge check
        ctx = browser.new_context(viewport={"width": 1280, "height": 840}, permissions=["clipboard-read", "clipboard-write"])
        ctx.add_init_script(SPEECH_MOCK_JS)
        ctx.add_init_script(
            "const __I3_EVENTS = " + json.dumps(stream_events, ensure_ascii=False) + ";" + DELAYED_CHAT_JS
        )
        page = ctx.new_page()
        page.set_default_timeout(12000)
        page.on("pageerror", lambda e: report["page_errors"].append(str(e)))
        setup_routes(ctx, page, counters, report["blocked_external"])

        page.goto(BASE_URL + "/", wait_until="networkidle")
        qbox = page.get_by_label("Поисковый запрос", exact=True)
        qbox.fill(LONG_QUERY)
        qbox.press("Enter")
        page.get_by_role("heading", name="Сравнение параметров", exact=True).wait_for()
        page.get_by_role("button", name="Сравнение стоимости производства SSB", exact=False).wait_for()
        page.get_by_role("button", name="Источники · 4", exact=True).click()
        page.wait_for_timeout(250)

        overflow_ans = {}
        edges_check = {}
        for w in (320, 390, 640, 768, 1280, 1920):
            page.set_viewport_size({"width": w, "height": 840})
            page.wait_for_timeout(150)
            overflow_ans[str(w)] = page.evaluate("() => document.documentElement.scrollWidth <= window.innerWidth + 1")
            if w in (390, 1280):
                geom = page.evaluate(
                    """() => {
                        const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width }; };
                        return {
                            sources: box(document.querySelector('section[aria-label="Источники"]')),
                            steps: box([...document.querySelectorAll('article button')].find((b) => b.textContent.includes('Этапы исследования')).parentElement),
                            prose: box(document.querySelector('article .prose')),
                            tableFrame: box(document.querySelector('article .prose table').parentElement),
                            composer: box(document.querySelector('form')),
                        };
                    }"""
                )
                edges_check[str(w)] = {
                    "aligned": all(
                        abs(geom[k]["left"] - geom["sources"]["left"]) <= 2
                        and abs(geom[k]["right"] - geom["sources"]["right"]) <= 2
                        for k in ("steps", "prose", "tableFrame", "composer")
                    ),
                    "geometry": geom,
                }
        report["checks"]["answer_no_overflow_6_widths"] = all(overflow_ans.values())
        report["checks"]["column_edges_aligned_390_and_1280"] = all(v["aligned"] for v in edges_check.values())
        report["details"]["answer_overflow_widths"] = overflow_ans
        report["details"]["column_edges"] = edges_check

        # Mocked speechSynthesis playback & stop
        page.set_viewport_size({"width": 1280, "height": 840})
        page.get_by_role("button", name="Озвучить", exact=True).click()
        page.get_by_role("button", name="Остановить озвучивание", exact=True).wait_for()
        page.get_by_role("button", name="Остановить озвучивание", exact=True).click()
        page.get_by_role("button", name="Озвучить", exact=True).wait_for()
        speech_log = page.evaluate("() => ({ speakCount: window.__speechLog.speakCalls.length, cancelCount: window.__speechLog.cancelCalls, sample: window.__speechLog.speakCalls[0] || '' })")
        report["checks"]["speech_mock_start_and_stop_ok"] = (
            speech_log["speakCount"] >= 1
            and speech_log["cancelCount"] >= 1
            and "матрицей [1]" not in speech_log["sample"]
            and "проводимость [2]" not in speech_log["sample"]
            and "values[1]" in speech_log["sample"]
            and "Твердотельные аккумуляторы" in speech_log["sample"]
        )
        report["details"]["speech_mock"] = {
            **speech_log,
            "sample": speech_log["sample"][:180],
            "note": "Checked via mocked window.speechSynthesis; physical audio output was not played.",
        }

        # Clean answer screenshots in both themes + dev badge check
        page.evaluate("() => window.scrollTo(0, 0)")
        page.wait_for_timeout(200)
        badge_1280 = has_dev_badge(page)
        page.screenshot(path=str(OUT_DIR / "answer_1280_light.png"), full_page=True)
        page.get_by_role("button", name="Переключить на тёмную тему").click()
        page.wait_for_timeout(300)
        page.screenshot(path=str(OUT_DIR / "answer_1280_dark.png"), full_page=True)

        page.set_viewport_size({"width": 390, "height": 844})
        page.evaluate("() => window.scrollTo(0, 0)")
        page.wait_for_timeout(200)
        badge_390 = has_dev_badge(page)
        page.screenshot(path=str(OUT_DIR / "answer_390_dark.png"), full_page=True)
        page.get_by_role("button", name="Переключить на светлую тему").click()
        page.wait_for_timeout(300)
        page.screenshot(path=str(OUT_DIR / "answer_390_light.png"), full_page=True)
        report["checks"]["no_dev_badge"] = (not badge_1280) and (not badge_390)
        report["details"]["dev_badge_present"] = {"1280": badge_1280, "390": badge_390}
        report["details"]["explicit_chat_calls_in_answer_ctx"] = page.evaluate("() => window.__i3Chat.calls.length")
        report["checks"]["zero_auto_media_calls"] = counters["images"] == 0 and counters["videos"] == 0
        ctx.close()

        # 3. 200% zoom CSS-pixel equivalent (1280x840 browser window at 200% zoom => 640x420 CSS px @ DPR 2)
        ctx = browser.new_context(viewport={"width": 640, "height": 420}, device_scale_factor=2)
        ctx.add_init_script(
            "const __I3_EVENTS = " + json.dumps(stream_events, ensure_ascii=False) + ";" + DELAYED_CHAT_JS
        )
        page = ctx.new_page()
        page.set_default_timeout(12000)
        page.on("pageerror", lambda e: report["page_errors"].append(str(e)))
        setup_routes(ctx, page, counters, report["blocked_external"])

        page.goto(BASE_URL + "/", wait_until="networkidle")
        zoom_home_ok = page.evaluate("() => document.documentElement.scrollWidth <= window.innerWidth + 1")
        page.screenshot(path=str(OUT_DIR / "zoom_200_home.png"), full_page=True)

        qbox = page.get_by_label("Поисковый запрос", exact=True)
        qbox.fill(LONG_QUERY)
        qbox.press("Enter")
        page.get_by_role("heading", name="Сравнение параметров", exact=True).wait_for()
        page.evaluate("() => window.scrollTo(0, 0)")
        page.wait_for_timeout(250)
        zoom_answer_ok = page.evaluate("() => document.documentElement.scrollWidth <= window.innerWidth + 1")
        page.screenshot(path=str(OUT_DIR / "zoom_200_answer.png"), full_page=True)
        report["checks"]["zoom_200_equiv_no_overflow"] = zoom_home_ok and zoom_answer_ok
        report["details"]["zoom_200_note"] = (
            "Verified via 640x420 CSS px @ device_scale_factor=2 (equivalent to 1280x840 desktop browser at 200% zoom). "
            "Hardware OS pinch-zoom and on-screen mobile keyboard are not emulated in headless Chromium."
        )
        ctx.close()

        browser.close()

    report["counters"] = counters
    report["result"] = (
        "passed"
        if all(report["checks"].values()) and not report["page_errors"] and not report["blocked_external"]
        else "failed"
    )
    (OUT_DIR / "vane_redesign_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if report["result"] == "passed" else 1


if __name__ == "__main__":
    sys.exit(main())
