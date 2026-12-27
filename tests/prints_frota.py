import subprocess, sys, time, os
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
srv = subprocess.Popen([sys.executable, "-m", "http.server", "8966", "--bind", "127.0.0.1"], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
U = "http://127.0.0.1:8966/index.html"
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2); pg = ctx.new_page(); pg.set_default_timeout(6000)
    pg.clock.install(time="2026-12-26T12:00:00"); pg.goto(U); pg.click("[data-demo]"); pg.wait_for_selector(".item")
    def shot(n): pg.evaluate("document.getElementById('toast').hidden=true"); pg.mouse.move(0, 0); pg.wait_for_timeout(150); pg.screenshot(path=f"{ROOT}/prints/{n}.jpg", type="jpeg", quality=88)
    shot("1-frota")
    pg.fill("#busca", "John Deere"); pg.click("[data-maq]"); shot("2-maquina")
    pg.click("[data-reg=abastecimento]"); pg.fill("#r-leit", "4410"); pg.fill("#r-litros", "420"); pg.fill("#r-valor", "2604"); shot("3-registrar")
    pg.click("#abas [data-tab=alertas]"); shot("4-alertas")
    ctx2 = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
    ctx2.route("**/js/config.js", lambda r: r.fulfill(content_type="application/javascript", body='window.AGRO_CONFIG={url:"http://127.0.0.1:9",anon:"x"};'))
    g = ctx2.new_page(); g.goto(U); g.wait_for_selector(".login"); g.screenshot(path=f"{ROOT}/prints/5-login.jpg", type="jpeg", quality=88)
    b.close()
srv.terminate()
