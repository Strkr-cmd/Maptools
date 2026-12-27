# Tester service workeren: appen åpnes fra lageret, virker uten nett, og sier fra om ny versjon.
import json, os, sys, shutil
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'test_app.py')).read().split("with sync_playwright() as p:")[0]
exec(src)
VER = os.path.join(ROOT, 'version.json'); orig = open(VER).read()
try:
    with sync_playwright() as p:
        b = p.chromium.launch(); ctx = b.new_context(viewport={'width': 400, 'height': 860}); pg = ctx.new_page()
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        ctx.route('**/hoydedata/**', hd); ctx.route('**/stedsnavn/**', sn)
        ctx.route('**/www.gstatic.com/firebasejs/**', lambda r: r.fulfill(status=200, content_type='application/javascript', body=open('fbmock.mjs').read()))
        ctx.route('**/cdnjs.cloudflare.com/**', lambda r: r.fulfill(status=200, content_type='application/javascript', body=open('lmock.js').read() if r.request.url.endswith('.js') else ''))
        ctx.route('**/fonts.googleapis.com/**', lambda r: r.abort()); ctx.route('**/cache.kartverket.no/**', lambda r: r.abort())
        pg.add_init_script("window.__swTest=true")
        pg.goto('http://127.0.0.1:8765/index.html'); pg.wait_for_timeout(2500); pg.reload(); pg.wait_for_timeout(1500)
        check('sw: siden styres av service workeren', pg.evaluate("!!navigator.serviceWorker.controller"))
        ctx.set_offline(True); pg.reload(); pg.wait_for_timeout(1500)
        check('sw: appen åpner uten nett', pg.locator('nav.tabs button').count() == 5)
        ctx.set_offline(False)
        json.dump({'v': 'testversjon'}, open(VER, 'w')); pg.reload(); pg.wait_for_timeout(2500)
        check('sw: varsel om ny versjon', pg.locator('#verBar').count() == 1)
        pg.click('#verBar'); pg.wait_for_timeout(2000)
        check('sw: etter oppdatering kjører ny versjon uten varsel', pg.locator('#verBar').count() == 0 and pg.evaluate("window.__appV") == 'testversjon')
        check('sw: ingen JavaScript-feil', not errs, errs)
        b.close()
finally:
    open(VER, 'w').write(orig); srv.shutdown()
print(f"\n{len(FAIL)} feil"); sys.exit(1 if FAIL else 0)
