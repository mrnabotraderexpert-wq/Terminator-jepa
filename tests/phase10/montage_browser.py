"""Test réel Chromium du montage : python3 -m http.server 8767 --directory ui & puis python3 tests/phase10/montage_browser.py"""
from playwright.sync_api import sync_playwright
JS = """async () => {
  const { renderSlideshow } = await import('/montage.js');
  const mk = async (c) => { const k = document.createElement('canvas'); k.width = 320; k.height = 200; const g = k.getContext('2d'); g.fillStyle = c; g.fillRect(0, 0, 320, 200); return new Promise(r => k.toBlob(r, 'image/png')); };
  const wav = () => { const n = 8000, b = new ArrayBuffer(44 + n * 2), v = new DataView(b); const s = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    s(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.sin(i / 8) * 8000, true); return new Blob([b], { type: 'audio/wav' }); };
  const t = performance.now(); let last = 0;
  const blob = await renderSlideshow({ images: [await mk('#f00'), await mk('#0f0')], seconds: 1, title: 'Test', width: 320, height: 200, audio: wav(), onProgress: p => last = p });
  return { size: blob.size, type: blob.type, ms: Math.round(performance.now() - t), progress: last };
}"""
with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"]); pg = b.new_page(); pg.goto("http://localhost:8767/index.html"); pg.wait_for_timeout(500)
    r = pg.evaluate(JS); print(r); assert r["size"] > 1000 and r["type"].startswith("video/") and 1800 < r["ms"] < 5000, r; print("OK"); b.close()
