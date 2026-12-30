# Røyktest for Troms 1000+ – kjøres i GitHub Actions (se .github/workflows/troms-1000-tests.yml)
# Lokalt: pip install playwright && playwright install chromium && python troms-1000/tests/test_app.py
import json, struct, zipfile, io, base64, time, os, sys, threading, http.server, functools, urllib.parse
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
os.chdir(HERE)
H = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
class Quiet(H.func):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8765), functools.partial(Quiet, directory=ROOT)); threading.Thread(target=srv.serve_forever, daemon=True).start()
def hd(route):
    q = urllib.parse.parse_qs(urllib.parse.urlparse(route.request.url).query); pts = json.loads(q['punkter'][0])
    route.fulfill(status=200, content_type='application/json', headers={'access-control-allow-origin': '*'}, body=json.dumps({'punkter': [{'x': x, 'y': y, 'z': 300.0, 'datakilde': 'dtm1'} for x, y in pts]}))
def sn(route):
    u = route.request.url
    body = [{'navneobjekttype': t} for t in ['Fjell', 'Topp']] if 'navneobjekttyper' in u else {'metadata': {'totaltAntallTreff': 0}, 'navn': []}
    route.fulfill(status=200, content_type='application/json', headers={'access-control-allow-origin': '*'}, body=json.dumps(body))
FAIL = []
def check(name, ok, info=""):
    print(("OK   " if ok else "FEIL ") + name + (f"  [{info}]" if info and not ok else ""))
    if not ok: FAIL.append(name)
import json, struct, zipfile, io, base64, time
# --- lag en FIT-fil: 40 punkter, de siste 20 med komprimert tidsstempel ---
def fit():
    body=b''
    body+=bytes([0x40,0,0])+struct.pack('<H',20)+bytes([4, 253,4,0x86, 0,4,0x85, 1,4,0x85, 78,4,0x86])
    body+=bytes([0x41,0,0])+struct.pack('<H',20)+bytes([3, 0,4,0x85, 1,4,0x85, 2,2,0x84])
    sc=lambda d:int(d*2**31/180)
    ts0=1135000000  # FIT-tid
    for i in range(20):
        body+=bytes([0x00])+struct.pack('<Iiii',ts0+i*30,sc(69.60+i*0.001),sc(18.90+i*0.0012),int((100+i*30+500)*5))
    last=ts0+19*30
    for i in range(20,40):
        t=last+2; last=t
        body+=bytes([0x80|(1<<5)|(t&0x1f)])+struct.pack('<iiH',sc(69.60+i*0.001),sc(18.90+i*0.0012),int((100+(40-i)*30+500)*5))
    body+=bytes([0x42,0,0])+struct.pack('<H',18)+bytes([3, 2,4,0x86, 5,1,0x00, 6,1,0x00])
    body+=bytes([0x02])+struct.pack('<IBB',ts0,2,0)
    body+=bytes([0x02])+struct.pack('<IBB',ts0+20*30,17,0)
    hdr=bytes([14,0x20])+struct.pack('<H',2100)+struct.pack('<I',len(body))+b'.FIT'+b'\0\0'
    return hdr+body+b'\0\0'
z=io.BytesIO(); zf=zipfile.ZipFile(z,'w',zipfile.ZIP_DEFLATED); zf.writestr('123_ACTIVITY.fit',fit()); zf.close(); ZIP=z.getvalue()
tokpay=base64.urlsafe_b64encode(json.dumps({"exp":int(time.time())+86400}).encode()).decode().rstrip('=')
TOK='aaa.'+tokpay+'.sig'
ACTS=[{"activityId":111,"activityName":"Tromsdalstinden","activityType":{"typeKey":"hiking"},"startTimeLocal":"2026-12-20 10:00:00","distance":8000,"elevationGain":1100,"maxElevation":1238,"startLatitude":69.60,"startLongitude":18.90},
      {"activityId":222,"activityName":"Rolig jogg","activityType":{"typeKey":"running"},"startTimeLocal":"2026-12-21 18:00:00","distance":6000,"elevationGain":40},
      {"activityId":333,"activityName":"Styrke","activityType":{"typeKey":"strength_training"},"startTimeLocal":"2026-12-22 18:00:00"},
      {"activityId":555,"activityName":"Tromsdalstinden (telefon)","activityType":{"typeKey":"hiking"},"startTimeLocal":"2026-12-20 10:04:00","distance":7000,"elevationGain":1050},
      {"activityId":666,"activityName":"Gammel topptur","activityType":{"typeKey":"backcountry_skiing"},"startTimeLocal":"2025-04-02 09:00:00","distance":9000,"elevationGain":1200},
      {"activityId":777,"activityName":"Lyngen del 1","activityType":{"typeKey":"hiking"},"startTimeLocal":"2026-12-24 09:00:00","startTimeGMT":"2026-12-24 08:00:00","distance":5000,"elevationGain":900,"elapsedDuration":7200,"startLatitude":69.6,"startLongitude":20.1,"endLatitude":69.62,"endLongitude":20.12},
      {"activityId":888,"activityName":"Lyngen del 2","activityType":{"typeKey":"hiking"},"startTimeLocal":"2026-12-24 11:30:00","startTimeGMT":"2026-12-24 10:30:00","distance":5000,"elevationGain":400,"elapsedDuration":5400,"startLatitude":69.6201,"startLongitude":20.1201,"endLatitude":69.6,"endLongitude":20.1},
      {"activityId":444,"activityName":"Topptur Kvaløya","activityType":{"typeKey":"backcountry_skiing"},"startTimeLocal":"2026-12-23 09:00:00","distance":9000,"elevationGain":900}]
calls=[]
def relay(route):
    u=route.request.url; calls.append(u.split('workers.dev')[1]+' '+(route.request.headers.get('authorization') or '')[:10])
    if u.endswith('/token'): return route.fulfill(status=200,body=TOK,headers={'access-control-allow-origin':'*'})
    if '/activities' in u:
        q=urllib.parse.parse_qs(urllib.parse.urlparse(u).query); f,t=q['startDate'][0],q['endDate'][0]
        return route.fulfill(status=200,content_type='application/json',body=json.dumps([x for x in ACTS if f<=x['startTimeLocal'][:10]<=t]),headers={'access-control-allow-origin':'*'})
    if '/download/' in u: return route.fulfill(status=200,content_type='application/zip',body=ZIP,headers={'access-control-allow-origin':'*'})
    route.fulfill(status=404,body='x')
with sync_playwright() as p:
    b=p.chromium.launch(); ctx=b.new_context(viewport={'width':400,'height':860}); pg=ctx.new_page()
    errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)+' '+str(getattr(e,'stack',''))[:400])); pg.on('dialog',lambda d:d.accept(d.default_value or ''))
    pg.on('console', lambda m: errs.append('console:'+m.text) if m.type=='error' else None)
    pg.route('**/hoydedata/**',hd); pg.route('**/stedsnavn/**',sn); pg.route('**/brouter.de/**',lambda r:r.abort())
    pg.route('**/www.gstatic.com/firebasejs/**',lambda r:r.fulfill(status=200,content_type='application/javascript',body=open('fbmock.mjs').read()))
    pg.route('**open-meteo.com/**',lambda r:r.fulfill(status=200,content_type='application/json',body=json.dumps({"daily":{"weather_code":[2],"temperature_2m_max":[4.2],"temperature_2m_min":[-1],"precipitation_sum":[0.4],"wind_speed_10m_max":[6]},"hourly":{"temperature_2m":[1]*24,"wind_speed_10m":[3]*24,"weather_code":[1]*24}})))
    pg.route('**/api01.nve.no/**',lambda r:r.fulfill(status=200,content_type='application/json',body=json.dumps([{"ValidFrom":"2026-12-20T00:00","DangerLevel":"2","RegionName":"Tromsø"}])))
    pg.route('**/cache.kartverket.no/**',lambda r:r.fulfill(status=200,body=b'PNGDATA'*100,headers={'access-control-allow-origin':'*'}))
    pg.route('**/gis3.nve.no/**',lambda r:r.fulfill(status=200,body=b''))
    pg.route('**/cdnjs.cloudflare.com/**',lambda r:r.fulfill(status=200,content_type='application/javascript',body=open('lmock.js').read() if r.request.url.endswith('.js') else ''))
    pg.route('**/troms1000-garmin.troms1000.workers.dev/**',relay)
    def ki(route):
        q=urllib.parse.parse_qs(urllib.parse.urlparse(route.request.url).query)
        if float(q['ost'][0])>19.4: return route.fulfill(status=404,body='{}',headers={'access-control-allow-origin':'*'})
        route.fulfill(status=200,content_type='application/json',body=json.dumps({'kommunenavn':'Tromsø','kommunenummer':'5501'}),headers={'access-control-allow-origin':'*'})
    pg.route('**/kommuneinfo/**',ki)
    pg.goto('http://127.0.0.1:8765/index.html'); pg.wait_for_timeout(1200)
    pg.evaluate("localStorage.clear()"); pg.reload(); pg.wait_for_timeout(1500)
    v=(pg.evaluate("[typeof gmOpen, typeof sunTimes, typeof topperExtras, typeof offTiles, !!document.querySelector('link[href=\"app.css\"]'), getComputedStyle(document.querySelector('.card')).borderRadius]")); check('moduler lastet og app.css i bruk', v[:5]==['function']*4+[True] and v[5]=='18px', v)
    # sol
    v=(pg.evaluate("(()=>{const s=sunTimes('2026-12-27',69.65,18.96);return [s.sun.always, s.civ.up&&hm2(s.civ.up), s.civ.down&&hm2(s.civ.down)]})()")); check('mørketid i Tromsø, lyst midt på dagen', v[0]=='under' and '09:00'<v[1]<'10:30' and '13:00'<v[2]<'14:30', v)
    v=(pg.evaluate("sunTimes('2026-06-21',69.65,18.96).sun.always")); check('midnattssol i juni', v=='over', v)
    v=(pg.evaluate("(()=>{const s=sunTimes('2027-03-01',59.91,10.75);return [hm2(s.sun.up),hm2(s.sun.down),hm2(s.civ.down)]})()")); check('soloppgang/-nedgang Oslo 1. mars', '07:05'<v[0]<'07:30' and '17:30'<v[1]<'17:55', v)
    v=(pg.evaluate("tripLight({date:'2027-02-20',time:'13:00',durH:5,start:{lat:69.6,lon:18.9}}).replace(/<[^>]+>/g,' ')")); check('varsel når dere er nede etter mørket', 'mørkt fra' in v, v)
    v=(pg.evaluate("tripLight({date:'2027-06-20',time:'20:00',durH:5,start:{lat:69.6,lon:18.9}}).replace(/<[^>]+>/g,' ')")); check('midnattssol på turkortet', 'Midnattssol' in v, v)
    v=(pg.evaluate("[windWarn({wind:7,gust:9}), windWarn({wind:11,gust:14},'Tinden').replace(/<[^>]+>/g,' ').slice(0,60), windWarn({wind:12,gust:21}).slice(0,40)]")); check('vindvarsel 10/15 m/s', v[0]=='' and 'Mye vind' in v[1] and 'bad' in v[2], v)
    # posisjon
    v=json.loads(pg.evaluate("""(()=>{ const R=[]; let d=0; for(let i=0;i<=40;i++){ const p={lat:69.6+i*0.001,lon:18.9,ele:i<=20?100+i*40:900-(i-20)*40}; if(i) d+=C.distM(R[i-1],p); R.push({...p,d}); }
       const r=posCalc(R,{lat:69.605,lon:18.9005},'hike',new Date('2027-01-01T10:00:00')); return JSON.stringify({i:r.i,off:r.off,top:{km:+r.top.km.toFixed(2),up:r.top.up,eta:hm2(r.top.eta)},end:{km:+r.end.km.toFixed(2),up:r.end.up,down:r.end.down}}) })()"""))
    check('posisjon på ruta: nærmeste punkt og stigning igjen til toppen', v['i']==5 and v['off']<40 and v['top']['up']==600 and v['end']['down']==800, v)
    # fliser
    n=pg.evaluate("offTiles([{lat:69.6,lon:18.9},{lat:69.645,lon:18.9}]).length"); check('fliser langs 5 km rute', 300<n<1200, n)
    r=json.loads(pg.evaluate("offDownload('Test',[{lat:69.6,lon:18.9},{lat:69.61,lon:18.9}],'rT').then(r=>JSON.stringify(r))")); check('nedlasting av kart', r['n']>100 and r['fail']==0 and pg.evaluate('offMeta().length')==1, r)
    pg.click('nav.tabs button[data-tab=more]'); pg.wait_for_timeout(300); check('kortet «Kart uten dekning» i Mer', 'Test' in pg.inner_text('#offCard'))
    pg.evaluate("offDelete('rT')"); pg.wait_for_timeout(300); check('sletting av kart rydder lageret', pg.evaluate('offMeta().length')==0 and pg.evaluate("caches.open('troms1000-tiles').then(c=>c.keys()).then(k=>k.length)")==0)
    # FIT og zip direkte
    v=(pg.evaluate(f"""(async()=>{{ const b=Uint8Array.from(atob('{base64.b64encode(ZIP).decode()}'),c=>c.charCodeAt(0)); const f=await gmUnzip(b.buffer); const pts=parseFit(f[0].data);
        return [f[0].name, pts.length, pts[0].lat.toFixed(4), pts[0].lon.toFixed(4), pts[0].ele, new Date(pts[0].t).toISOString(), pts[39].ele, (pts[39].t-pts[19].t)/1000]; }})()""")); check('zip + FIT med komprimerte tidsstempler', v[1]==40 and v[2]=='69.6000' and v[4]==100 and v[7]==40, v)
    # Garmin-innboks
    pg.evaluate("""(()=>{ const S=__fs; const pts=[]; for(let k=0;k<20;k++) pts.push({lat:69.7+k*0.001,lon:19.2});
       S.set('journal/x2',{owner:'u1',ownerName:'Runar',members:['u1'],names:{u1:'Runar'},name:'Kvaløya GPX',date:'2026-12-23',time:'09:05',season:'vinter',act:{t0:Date.parse('2026-12-23T09:05:00'),p:encPoly(pts),e:[],ts:[],km:9,up:900},tops:[],photos:[]});
       S.set('journal/x1',{owner:'u1',ownerName:'Runar',members:['u1'],names:{u1:'Runar'},name:'Gammel tur',date:'2026-05-01',time:'09:00',season:'sommer',act:{p:encPoly(pts),e:[],ts:[],km:3,up:300},tops:[{n:'Litjtind',e:1010,lat:69.71,lon:19.2,first:true}],photos:[]}); })()""")
    pg.evaluate("jrnWatch()"); pg.wait_for_timeout(300)
    pg.click('nav.tabs button[data-tab=log]'); pg.wait_for_timeout(300)
    pg.click('#jrnGarmin'); pg.wait_for_timeout(500)
    check('Garmin: oppsett av nøkkel vises', 'Koble til Garmin' in pg.inner_text('#gmBody'))
    pg.fill('#gmKeyIn','x'*40); pg.click('#gmKeySave'); pg.wait_for_timeout(1500)
    g=pg.inner_text('#gmBody'); check('Garmin: del 1 og del 2 kjennes igjen', 'Del 1 – fortsetter i «Lyngen del 2»' in g and 'Legg inn som én tur' in g, g.split('aktiviteter hentet')[1][:400])
    check('Garmin: innboks filtrerer bort jogg, styrke og duplikater', '3 vises' in g and 'Tromsdalstinden' in g and 'Rolig jogg' not in g and 'telefon' not in g and 'Topptur Kvaløya' not in g, g.split('aktiviteter hentet')[1][:400])
    pg.click('#gmHideDup'); pg.wait_for_timeout(200); g=pg.inner_text('#gmBody')
    check('Garmin: duplikat mot dagboka og dobbel i Garmin merkes', 'Mulig duplikat av «Kvaløya GPX»' in g and 'Dobbel i Garmin' in g, g[:600])
    pg.click('#gmHideDup'); pg.wait_for_timeout(200)
    pg.select_option('#gmYear','2025'); pg.wait_for_timeout(800)
    check('Garmin: årsvalg henter hele året', any('startDate=2025-01-01&endDate=2025-12-31' in c for c in calls), calls[-1:])
    pg.click('[data-gd="30"]'); pg.wait_for_timeout(800)
    pg.evaluate("GM.pause=0")
    check('Garmin: nøkkel bare lokalt, token som Bearer', calls[0].startswith('/token') and 'Bearer' in calls[1], calls)
    pg.click('#gmCheck'); pg.wait_for_timeout(3000)
    check('Garmin: toppsjekk på sporene', 'Ingen topper på sporet' in pg.inner_text('#gmBody'))
    pg.click('[data-gpart="888"]'); pg.wait_for_timeout(3500)
    gm=json.loads(pg.evaluate("JSON.stringify([...__fs.values()].find(v=>v.garmin==='777')||null)"))
    check('Garmin: del 1 og 2 lagt inn som én tur', gm and gm['merged'][0]['garmin']=='888' and '888' not in pg.inner_text('#gmBody'), gm and gm.get('merged'))
    pg.click('[data-gadd="111"]'); pg.wait_for_timeout(3500)
    check('Garmin: lagt i dagboka forsvinner fra innboksen', '0 vises' in pg.inner_text('#gmBody') or 'Ingen aktiviteter passer' in pg.inner_text('#gmBody'), pg.inner_text('#gmBody').split('aktiviteter hentet')[1][:300])
    e=pg.evaluate("JSON.stringify([...__fs.entries()].filter(([k,v])=>k.startsWith('journal/')&&v.garmin).map(([k,v])=>({k,garmin:v.garmin,name:v.name,akt:v.akt,date:v.date,tops:v.tops.length})))")
    v=json.loads(e); v=[x for x in v if x['garmin']=='111']; check('Garmin: tur lagret med garmin-id og dato', len(v)==1 and v[0]['date']=='2026-12-20', v)
    lg=json.loads(pg.evaluate("JSON.stringify(([...__fs.values()].find(v=>v.garmin==='111')||{}).legs||null)"))
    check('Garmin: multisport-økter i FIT blir etapper', lg and [l['akt'] for l in lg]==['bike','hike'] and lg[1]['i0']>0, lg)
    pg.click('#gmHideDup'); pg.wait_for_timeout(200); pg.click('[data-gign="444"]'); pg.wait_for_timeout(200)
    check('Garmin: ignorer huskes', pg.evaluate("localStorage.getItem('troms1000-gmign')")=='["444"]')
    pg.click('#gmX'); pg.wait_for_timeout(200)
    # topper / årsrapport
    pg.wait_for_function("!$('run').disabled", timeout=60000)   # vent til den automatiske kontrollen er ferdig
    pg.click('[data-y=alle]'); pg.click('[data-v=topper]'); pg.wait_for_timeout(800)
    st=pg.inner_text('.tsWrap'); check('statistikk med milepæler, kart og årsrapport', 'Milepæler' in st and 'Topplista på kart' in st and 'Årsrapport' in st, st[:200]); check('kartet over Topplista tegnes', 'igjen' in pg.inner_text('.tmCap'))
    pg.click('#tmFull'); pg.wait_for_timeout(300)
    check('topplista-kart: fullskjerm og zoomknapper', pg.evaluate("document.querySelector('.tmWrap').classList.contains('full') && document.querySelector('.tmWrap').getBoundingClientRect().height>800"),
      pg.evaluate("(()=>{ const w=document.querySelectorAll('.tmWrap'); const b=$('tmFull')?.getBoundingClientRect(); const top=b?document.elementFromPoint(b.x+b.width/2,b.y+b.height/2):null; return [w.length, [...w].map(x=>x.className+' '+Math.round(x.getBoundingClientRect().height)), document.body.className, top?(top.id||top.className||top.tagName):null, innerHeight, !!$('bootErr'), window.__bootErr]; })()"))
    pg.click('#tmFull'); pg.wait_for_timeout(200)
    check('topplista-kart: lukk fullskjerm', not pg.evaluate("document.querySelector('.tmWrap').classList.contains('full')"))
    pg.click('#yrOpen'); pg.wait_for_timeout(400)
    check('årsrapporten', 'på tur' in pg.inner_text('#yrDlg') and 'Litjtind' in pg.inner_text('#yrDlg'))
    pg.click('#yrClose')
    # dagboka husker hvor langt ned du har bladd
    pg.evaluate("JRN.open=null; JRN.view='liste'; jrnRender()"); pg.set_viewport_size({'width':400,'height':420}); pg.wait_for_timeout(300)
    last=pg.locator('#jrnBody [data-j]').last; last.scroll_into_view_if_needed(); pg.wait_for_timeout(100); y0=pg.evaluate("scrollY"); last.click(); pg.wait_for_timeout(500)
    pg.click('#jBack'); pg.wait_for_timeout(400); y1=pg.evaluate("scrollY")
    check('dagbok: tilbake husker posisjonen', y0>50 and abs(y1-y0)<5, (y0,y1)); pg.set_viewport_size({'width':400,'height':860})
    # endre navn på turen
    pg.evaluate("JRN.open='x1'; jrnRender()"); pg.wait_for_timeout(400)
    pg.click('#jRename'); pg.fill('#renIn','  Gammel   tur oppå  '); pg.click('#renGo'); pg.wait_for_timeout(500)
    check('endre navn på turen', pg.evaluate("__fs.get('journal/x1').name")=='Gammel tur oppå' and 'Gammel tur oppå' in pg.inner_text('.jHeroTxt h1'), pg.evaluate("__fs.get('journal/x1').name"))
    pg.evaluate("JRN.open=null; jrnRender()")
    # turfølge: navn uten konto, og kobling senere
    pg.evaluate("JRN.open='x1'; jrnRender()"); pg.wait_for_timeout(600)
    pg.click('#jGuests'); pg.wait_for_timeout(200)
    pg.fill('#gDlg .gIn','Kari'); pg.click('#gDlg .gAddBtn'); pg.fill('#gDlg .gIn','Ola'); pg.fill('#gDlg .dIn','Luna'); pg.click('#gSave'); pg.wait_for_timeout(500)
    check('hund: lagres på turen', pg.evaluate("JSON.stringify(__fs.get('journal/x1').dogs)")=='["Luna"]', pg.evaluate("JSON.stringify(__fs.get('journal/x1').dogs)"))
    check('turfølge: navn lagres på turen', pg.evaluate("JSON.stringify(__fs.get('journal/x1').guests)")=='["Kari","Ola"]', pg.evaluate("JSON.stringify(__fs.get('journal/x1').guests)"))
    pg.evaluate("JRN.open='x1'; jrnRender()"); pg.wait_for_timeout(500)
    check('turfølge og hund vises på turen', 'med Kari, Ola' in pg.inner_text('.jHeroTxt') and 'Luna' in pg.inner_text('.jHeroTxt'), pg.inner_text('.jHeroTxt'))
    pg.evaluate("FB.groups=[{id:'g1',names:{u1:'Runar',u2:'Kari Nordmann'},members:['u1','u2']}]; JRN.open=null; JRN.view='topper'; jrnRender()"); pg.wait_for_timeout(800)
    fc=pg.inner_text('#folgeCard') if pg.locator('#folgeCard').count() else ''
    check('turfølge: kort med forslag til kobling', 'Kari' in fc and 'kanskje Kari Nordmann' in fc, fc[:200])
    pg.click('#folgeCard [data-glink]'); pg.wait_for_timeout(200)
    check('turfølge: advarsel om hva som deles', 'får se dem' in pg.inner_text('#gDlg'))
    pg.click('#gGo'); pg.wait_for_timeout(1500)
    x=pg.evaluate("JSON.stringify(__fs.get('journal/x1'))"); x=json.loads(x)
    check('turfølge: koblet til konto (members, names, guests)', 'u2' in x['members'] and x['names'].get('u2')=='Kari Nordmann' and x['guests']==['Ola'], {k:x[k] for k in ['members','names','guests']})
    # slå sammen en tur som er delt i to
    pg.evaluate("""(()=>{ const A=[],B=[]; for(let k=0;k<20;k++) A.push({lat:69.80+k*0.001,lon:19.5}); for(let k=0;k<20;k++) B.push({lat:69.8195-k*0.001,lon:19.5005});
      const t0=Date.parse('2026-11-10T10:00:00'), t1=Date.parse('2026-11-10T11:20:00');
      __fs.set('journal/m1',{owner:'u1',ownerName:'Runar',members:['u1'],names:{u1:'Runar'},name:'Del en',date:'2026-11-10',time:'10:00',akt:'hike',act:{t0,p:encPoly(A),e:A.map((_,i)=>300+i*40),ts:A.map((_,i)=>i*180),km:2.1,up:760,down:0,elapsed:3420},tops:[],photos:[],text:'Opp',guests:['Kari']});
      __fs.set('journal/m2',{owner:'u1',ownerName:'Runar',members:['u1'],names:{u1:'Runar'},name:'Del to',date:'2026-11-10',time:'11:20',akt:'bike',act:{t0:t1,p:encPoly(B),e:B.map((_,i)=>1060-i*40),ts:B.map((_,i)=>i*120),km:2.1,up:0,down:760,elapsed:2280},tops:[],photos:['ph1'],cover:'ph1',thumb:'data:image/png;base64,iVBORw0KGgo=',text:'Ned',guests:['Ola']});
      __fs.set('journal/m2/photos/ph1',{by:'u1',t:'data:image/png;base64,iVBORw0KGgo=',cap:'Utsikt'}); })()""")
    pg.evaluate("jrnWatch(); JRN.open=null; JRN.view='turer'; JRN.year='alle'"); pg.wait_for_timeout(500); pg.evaluate("jrnRender()"); pg.wait_for_timeout(300)
    mb=pg.locator('.mergeBar'); check('slå sammen: forslag i lista', mb.count()==1 and 'Del to' in mb.inner_text(), mb.count())
    mb.locator('button').click(); pg.wait_for_timeout(2500)
    m1=json.loads(pg.evaluate("JSON.stringify(__fs.get('journal/m1'))")); gone=pg.evaluate("!__fs.has('journal/m2')")
    check('slå sammen: spor, bilde, tekst og turfølge flyttet, del 2 slettet', gone and m1['act']['km']>=4 and m1['act']['up']>=700 and m1['act']['down']>=700 and m1['photos']==['ph1'] and m1['text']=='Opp\n\nNed' and m1['guests']==['Kari','Ola'] and m1['merged'][0]['name']=='Del to' and pg.evaluate("__fs.has('journal/m1/photos/ph1')"),
          {k:m1.get(k) for k in ['photos','text','guests','merged']} | {'km':m1['act']['km'],'up':m1['act']['up'],'gone':gone})
    check('etapper: sammenslåing beholder hver aktivitet', m1.get('legs') and [l['akt'] for l in m1['legs']]==['hike','bike'] and m1['legs'][1]['i0']>0 and abs(sum(l['km'] for l in m1['legs'])-m1['act']['km'])<0.5, m1.get('legs'))
    check('etapper: tempo og statistikk per aktivitet', pg.evaluate("JRN.pace.bike.all>=1 && JRN.pace.hike.trips.some(t=>t.e.id==='m1')"))
    check('slå sammen: pausen telles ikke som bevegelse', m1['act']['moving'] is not None and m1['act']['moving'] < m1['act']['elapsed'] - 600, (m1['act']['moving'], m1['act']['elapsed']))
    pg.evaluate("abroadScan()"); pg.wait_for_timeout(1500)
    check('utenfor Norge: oppdages og lagres', pg.evaluate("__fs.get('journal/m1').abroad===true && __fs.get('journal/x1').abroad===false"), pg.evaluate("[__fs.get('journal/m1').abroad, __fs.get('journal/x1').abroad]"))
    check('utenfor Norge: forsidekart fra OpenStreetMap', pg.evaluate("coverMap(JRN.list.find(x=>x.id==='m1')).includes('opentopomap') && !coverMap(JRN.list.find(x=>x.id==='x1')).includes('opentopomap')"))
    pg.evaluate("JRN.open='m1'; jrnRender()"); pg.wait_for_timeout(400)
    check('slå sammen: knapp på turen', pg.locator('#jMerge').count()==1)
    check('etapper: vises på turen', pg.locator('.legChip').count()==2 and pg.locator('#legCard .legRow').count()==2, pg.locator('.legChip').count())
    pg.select_option('#legCard [data-legakt="1"]','ski'); pg.wait_for_timeout(800)
    check('etapper: aktivitet kan endres per etappe', [l['akt'] for l in json.loads(pg.evaluate("JSON.stringify(__fs.get('journal/m1').legs)"))]==['hike','ski'])
    pg.evaluate("JRN.open='m1'; jrnRender()"); pg.wait_for_timeout(400)
    pg.click('#legCard [data-legjoin="1"]'); pg.wait_for_timeout(800)
    check('etapper: slå sammen etapper til én aktivitet', pg.evaluate("__fs.get('journal/m1').legs")==None)
    pg.evaluate("JRN.open='m1'; jrnRender()"); pg.wait_for_timeout(500)
    pg.evaluate("$('jProf')._hov=15"); pg.click('#legSplit'); pg.wait_for_timeout(200); pg.select_option('#legB','bike'); pg.click('#legGo'); pg.wait_for_timeout(800)
    lg=json.loads(pg.evaluate("JSON.stringify(__fs.get('journal/m1').legs)"))
    check('etapper: del opp her fra høydeprofilen', lg and len(lg)==2 and lg[1]['i0']==15 and lg[1]['akt']=='bike', lg)
    h=pg.evaluate("$('jMap').getBoundingClientRect().height"); check('turkartet har vanlig høyde', 200<h<300, h)
    pg.evaluate("JRN.open=null; jrnRender()")
    # turlenke: legg til en som var med uten felles gruppe
    pg.evaluate("JRN.open='x1'; jrnRender()"); pg.wait_for_timeout(400)
    pg.evaluate("navigator.share=undefined"); pg.click('#jInv'); pg.wait_for_timeout(200); pg.click('#igGo'); pg.wait_for_timeout(800)
    ji=json.loads(pg.evaluate("JSON.stringify([...__fs.entries()].filter(([k])=>k.startsWith('jinv/')).map(([k,v])=>({k,g:v.guest,t:v.trips.map(x=>x.id)})))"))
    check('turlenke: lages for turen med valgt navn', len(ji)==1 and ji[0]['t']==['x1'] and pg.evaluate("__fs.get('journal/x1').inv.code")==ji[0]['k'].split('/')[1], ji)
    pg.evaluate("""(()=>{ const pts=[]; for(let k=0;k<10;k++) pts.push({lat:69.9+k*0.001,lon:19.0});
      __fs.set('journal/j9',{owner:'u9',ownerName:'Bo',members:['u9'],names:{u9:'Bo'},name:'Bos tur',date:'2026-10-01',time:'09:00',act:{p:encPoly(pts),e:[],ts:[],km:1,up:100},tops:[],photos:[],guests:['Runar','Ola'],inv:{code:'KODE9',exp:Timestamp.fromMillis(Date.now()+864e5)}});
      __fs.set('jinv/KODE9',{owner:'u9',ownerName:'Bo',guest:'Runar',trips:[{id:'j9',name:'Bos tur',date:'2026-10-01'}],exp:Timestamp.fromMillis(Date.now()+864e5)});
      localStorage.setItem('troms1000-jinv','KODE9'); })()""".replace("Timestamp.fromMillis","FB.m.Timestamp.fromMillis"))
    pg.evaluate("jinvJoin()"); pg.wait_for_timeout(800)
    j9=json.loads(pg.evaluate("JSON.stringify(__fs.get('journal/j9'))"))
    check('turlenke: den som åpner lenken legges til', 'u1' in j9['members'] and j9['names'].get('u1') and j9['guests']==['Ola'] and j9['joinCode']=='KODE9' and pg.evaluate("localStorage.getItem('troms1000-jinv')") is None, {k:j9.get(k) for k in ['members','guests','joinCode']})
    pg.evaluate("JRN.open=null; jrnRender()")
    # presentasjon av appen med egne data (Mer)
    pg.click('nav.tabs button[data-tab=more]'); pg.wait_for_timeout(300)
    check('presentasjon: kort under Mer', pg.locator('#promoCard').count()==1)
    pg.click('#promoMake'); pg.wait_for_timeout(400)
    check('presentasjon: velg turer (forhåndsvalgt)', pg.locator('#promoDlg .promoRow').count()>=2 and pg.locator('#promoDlg .promoRow input:checked').count()>=1)
    pg.click('#promoGo'); pg.wait_for_timeout(400)
    pg.click('.privDlg button[value=ok]'); pg.wait_for_timeout(1500)
    sh=pg.evaluate("JSON.stringify([...__fs.entries()].filter(([k,v])=>k.startsWith('shares/')&&v.kind==='promo').map(([k,v])=>({k,n:v.entries.length,p:v.promo,g:v.entries.map(e=>!!e.guests)})))"); sh=json.loads(sh)
    check('presentasjon: lagret som deling med tall og kart', len(sh)==1 and sh[0]['p']['trips']>=2 and len(sh[0]['p']['map'])>10 and not any(sh[0]['g']), sh[:1] and {k:sh[0]['p'][k] for k in ['trips','tops','k1000','inList']})
    tok=sh[0]['k'].split('/')[1]
    pg.evaluate(f"jrnViewer('{tok}')"); pg.wait_for_timeout(1200)
    vt=pg.inner_text('#visView')
    check('presentasjon: visningen viser appside med egne tall', 'Troms 1000+' in vt and 'Dette kan appen' in vt and 'Turer fra dagboka' in vt and 'Slik kommer du i gang' in vt, vt[:300])
    check('presentasjon: kartet tegnes', 'kunne ikke lastes' not in pg.inner_text('#prMap'), pg.inner_text('#prMap'))
    pg.evaluate("$('visView').hidden=true; document.body.classList.remove('visOn')")
    # milepæl-varsel
    pg.evaluate("localStorage.setItem('troms1000-miles', JSON.stringify({a:0,k:0})); MILES.unshift(1); mileCheck()"); pg.wait_for_timeout(100)
    check('milepæl-varsel', pg.locator('.mlToast').count()==1)
    # ny versjon
    pg.evaluate("VER.v='gammel'; verCheck()"); pg.wait_for_timeout(500)
    check('varsel om ny versjon', pg.locator('#verBar').count()==1)
    # planlagt tur som er ført i dagboka
    pg.evaluate("""(()=>{ TRIPS.push({id:'tl1',kind:'priv',name:'Lopposkaret',date:'2026-05-01',time:'10:00',durH:2,start:{lat:69.7,lon:19.2},km:3.2,up:409});
      const e=__fs.get('journal/x1'); e.tripKey='priv:tl1'; e.plan={p:e.act.p,km:3.2,est:100}; __fs.set('journal/x1',e); jrnWatch(); CAL.m='2026-05'; CAL.sel='2026-05-01'; })()"""); pg.wait_for_timeout(600)
    pg.click('nav.tabs button[data-tab=routes]'); pg.wait_for_timeout(500)
    lt=pg.inner_text('#tripList')
    check('kalender: ført tur viser faktiske tall og plan', '✓ Ført i dagboka' in lt and 'plan 3,2 km · 409 m · 1:40' in lt and 'Åpne i dagboka' in lt and 'Kjørerute' not in lt, lt[:300])
    check('kalender: dagen merkes som ført', pg.evaluate("document.querySelector('#calGrid button[data-d=\"2026-05-01\"]').classList.contains('logged')"))
    pg.click('#tripList [data-a=jopen]'); pg.wait_for_timeout(500)
    check('kalender: åpne i dagboka', pg.evaluate("JRN.open")=='x1' and pg.evaluate("document.querySelector('nav.tabs button.on').dataset.tab")=='log')
    pg.evaluate("CAL.sel=null; CAL.m=todayYmd().slice(0,7)")
    # turkort med lys
    pg.evaluate("TRIPS.push({id:'tt',kind:'priv',name:'Kveldstur',date:'2027-01-20',time:'12:00',durH:5,start:{lat:69.6,lon:18.9},km:8,up:800}); renderTrips()"); pg.click('nav.tabs button[data-tab=routes]'); pg.wait_for_timeout(800)
    check('turkort viser mørke-varsel', 'mørkt fra' in pg.inner_text('.trip'))
    # tegn rute: sti som feiler, prøv igjen, og tid først når du er ferdig
    pg.click('nav.tabs button[data-tab=plan]'); pg.wait_for_timeout(600)
    brf={'fail':True}
    def br(route):
        if brf['fail']: return route.fulfill(status=503,body='busy')
        route.fulfill(status=200,content_type='application/json',body=json.dumps({"features":[{"geometry":{"coordinates":[[18.90,69.60],[18.905,69.603],[18.91,69.606],[18.912,69.61]]}}]}))
    pg.unroute('**/brouter.de/**'); pg.route('**/brouter.de/**',br)
    pg.evaluate("DRAW.pts=[]; DRAW.on=true; $('drawMode').value='sti'; addPt({lat:69.60,lon:18.90}); addPt({lat:69.61,lon:18.912})"); pg.wait_for_timeout(3500)
    st=pg.inner_text('#drawStat')
    check('tegn: sti som feiler merkes og kan prøves igjen', 'Fant ikke sti for 1 strekning' in st and pg.evaluate("toCtl(DRAW.pts)[1].p.snap===true && !!toCtl(DRAW.pts)[1].p.fail"), st)
    check('tegn: tid vent til ferdig', 'beregnes når du er ferdig' in st and pg.evaluate("ELEV===null"), st)
    brf['fail']=False; pg.evaluate("retrySnap(1)"); pg.wait_for_timeout(800)
    check('tegn: nytt forsøk følger stien', pg.evaluate("DRAW.pts.length")==4 and 'Fant ikke sti' not in pg.inner_text('#drawStat'), pg.evaluate("DRAW.pts.length"))
    pg.evaluate("$('drawBtn').click()"); pg.wait_for_timeout(2200)
    check('tegn: stigning og tid beregnes når blyanten slås av', pg.evaluate("!!ELEV && ELEV.pts.length>10") and 'beregnes når' not in pg.inner_text('#drawStat'))
    # arket: mini når du tegner, og «Kart + profil»
    pg.evaluate("$('drawBtn').click()"); pg.wait_for_timeout(300)
    check('ark: mini når blyanten er på', pg.evaluate("sheetState()")=='mini' and pg.is_visible('#miniLine') and not pg.is_visible('#statGrid'), pg.evaluate("sheetState()"))
    check('ark: minilinja viser tall', 'km' in pg.inner_text('#miniLine'), pg.inner_text('#miniLine'))
    pg.screenshot(path='/tmp/mini.png')
    pg.evaluate("$('drawBtn').click()"); pg.wait_for_timeout(1800)
    check('ark: tilbake til vanlig når du er ferdig', pg.evaluate("sheetState()")=='norm')
    pg.click('#miniLine') if pg.is_visible('#miniLine') else pg.evaluate("profMode(true)"); pg.wait_for_timeout(600)
    check('kart + profil: arket skjult, profil nederst', pg.evaluate("$('tab-plan').classList.contains('profMode')") and not pg.is_visible('#sheet') and pg.is_visible('#profStrip #prof'))
    bb=pg.locator('#prof').bounding_box(); pg.mouse.move(bb['x']+bb['width']*0.5, bb['y']+bb['height']/2); pg.wait_for_timeout(200)
    pi=pg.inner_text('#profInfo'); check('kart + profil: avstand, høyde og bratthet', 'km' in pi and 'moh' in pi and 'bratt' in pi, pi)
    pg.screenshot(path='/tmp/prof.png')
    pg.click('#profModeBtn'); pg.wait_for_timeout(300)
    check('kart + profil: lukkes tilbake til arket', pg.is_visible('#sheet') and not pg.evaluate("$('tab-plan').classList.contains('profMode')") and pg.evaluate("$('profBox').closest('.more')!==null"))
    check('planlegg-kart: grønn for topper gått i dagboka', pg.evaluate("baseDone({kilde:'base',lat:69.7105,lon:19.2,snr:'x',sNavn:'y'}) && !baseDone({kilde:'base',lat:69.5,lon:19.0,snr:'z',sNavn:'w'})"))
    v=pg.evaluate("""(()=>{ const lo={kilde:'base',lat:69.6,lon:19.1,estH:900,snr:1,sNavn:'Lav'}, hi={kilde:'base',lat:69.6,lon:19.1,estH:1200,snr:2,sNavn:'Høy'}; TF.h='alle'; TF.s='alle'; TF.tg='vis';
      const r=[mapVisible(lo,9), mapVisible(lo,12), mapVisible(hi,9)]; TF.h='1000'; r.push(mapVisible(lo,13)); TF.h='alle'; TF.s='gatt'; r.push(mapVisible(hi,12)); TF.s='alle'; return r; })()""")
    check('topper i kartet: under 1000 m først ved zoom, filter på høyde og status', v==[False,True,True,False,False], v)
    v=pg.evaluate("(()=>{ TF.h='alle'; const t={kilde:'base',lat:69.6,lon:19.1,estH:400,snr:9,sNavn:'Lav',approx:true}; return [mapVisible(t,11), mapVisible(t,12)]; })()")
    check('topper fra 200 m: de laveste vises først ved zoom 12', v==[False,True], v)
    pg.click('#topFilt'); pg.wait_for_timeout(200)
    check('filterknapp åpner valg', pg.is_visible('#tfPop') and pg.locator('#tfPop button[data-k]').count()==7)
    pg.click('#tfPop button[data-k=s][data-v=ikke]'); pg.wait_for_timeout(200)
    check('filter lagres og markerer knappen', pg.evaluate("TF.s==='ikke' && $('topFilt').classList.contains('on') && JSON.parse(localStorage.getItem('troms1000-topfilt')).s==='ikke'"))
    pg.click('#tfPop button[data-k=s][data-v=alle]'); pg.mouse.click(5,300); pg.wait_for_timeout(200)
    check('filter lukkes ved trykk utenfor', not pg.is_visible('#tfPop'))
    pg.evaluate("$('hereList').hidden=true; hereUpdate()")
    ht=pg.inner_text('#hereBar'); check('topper her: antall i utsnittet', 'her' in ht and 'gått' in ht, ht)
    pg.click('#hereBar'); pg.wait_for_timeout(200)
    check('topper her: liste sortert etter høyde', pg.locator('#hereList .hereRow').count()>0 and pg.evaluate("(()=>{const h=[...document.querySelectorAll('#hereList .hH')].map(x=>parseInt(x.textContent)); return h.every((x,i)=>!i||h[i-1]>=x)})()"))
    pg.click('#hereBar'); pg.wait_for_timeout(100)
    v=pg.evaluate("""(()=>{ const id='ghostX'; JRN.list.push({id, tripKey:'priv:finnes-ikke-her', date:'2026-11-05', time:'09:00', name:'Spøkelsestur', act:{km:9,up:800}, owner:FB.user?.uid, names:{}});
      CAL.m='2026-11'; CAL.sel='2026-11-05'; renderTrips(); const c=document.querySelector('#tripList .trip.logged[data-jid="ghostX"]'); const r=[!!c, c&&!c.querySelector('[data-a=open]'), !!document.querySelector('#calGrid button[data-d="2026-11-05"].logged')];
      JRN.list=JRN.list.filter(e=>e.id!==id); CAL.sel=null; CAL.m=todayYmd().slice(0,7); renderTrips(); return r; })()""")
    check('kalender: tur ført i dagboka vises selv om planen ligger på en annen enhet', v==[True,True,True], v)
    v=pg.evaluate("""(async()=>{ const id='tSky1'; TRIPS.push({id, date:'2027-02-03', time:'08:00', name:'Skytur', routeId:'rX', km:5, up:400, start:{lat:69.6,lon:19.1}, top:{lat:69.61,lon:19.12,ele:900}}); ptPut(TRIPS[TRIPS.length-1]); saveTrips();
      await new Promise(r=>setTimeout(r,100));
      const inCloud = PTSYNC.has(id); TRIPS=TRIPS.filter(x=>x.id!==id); ptDel(id); saveTrips(); await new Promise(r=>setTimeout(r,100));
      return [inCloud, !PTSYNC.has(id), !TRIPS.some(x=>x.id===id)]; })()""")
    check('private planlagte turer synkes til skyen og slettes der', v==[True,True,True], v)
    v=pg.evaluate("""(async()=>{ const S=__fs, w=ms=>new Promise(r=>setTimeout(r,ms)), poke=()=>FB.m.setDoc(FB.m.doc(FB.m.db,'tmp','x'),{a:Date.now()});
      const P=(a,b)=>encPoly([{lat:a,lon:b},{lat:a+0.01,lon:b+0.01}]);
      S.set('groups/g1',{name:'Signaldalen',owner:'u2',members:['u1','u2'],names:{u1:'Runar',u2:'Ola'}});
      S.set('groups/g1/routes/old1',{name:'Gammel felles',p:P(69.5,19.9),km:2,up:300,createdBy:'u2',createdByName:'Ola',updatedAt:'2026-01-01T10:00',trips:{t9:{date:'2027-03-01',time:'08:00',by:'u2',byName:'Ola',joins:{u2:'Ola'},start:{lat:69.5,lon:19.9},top:{lat:69.51,lon:19.91,ele:900},durH:3}}});
      S.set('routes/oth1',{name:'Olas tur',owner:'u2',ownerName:'Ola',groups:['g1'],p:P(69.6,19.9),km:3,updatedAt:'2026-02-01T10:00'});
      S.set('groups/g1/shared/route_oth1',{kind:'route',id:'oth1',by:'u2'});
      await poke(); await w(400);
      ROUTES.unshift({id:'rA',name:'Min rute',pts:[{lat:69.7,lon:19.0},{lat:69.71,lon:19.01}],km:1,up:100,groups:[]}); saveRoutes(); await w(300);
      const r=[S.has('routes/rA') && S.get('routes/rA').owner==='u1' && (S.get('routes/rA').groups||[]).length===0];
      ROUTES.find(x=>x.id==='rA').groups=['g1']; saveRoutes(); await w(400);
      r.push(S.has('groups/g1/shared/route_rA') && S.get('routes/rA').groups[0]==='g1');
      r.push(S.get('routes/old1')?.owner==='u2' && S.get('groups/g1/routes/old1')?.moved===true);
      await w(300);
      r.push(['rA','oth1','old1'].every(id=>FB.routes.some(x=>x.id===id)) && FB.routes.filter(x=>x.id==='old1').length===1);
      r.push(allTrips().some(t=>t.fid==='old1' && t.kind==='grp'));
      showTab('routes'); grpRender(); await w(100); r.push(document.querySelectorAll('#grpBody tr[data-fid]').length===3);
      ROUTES.find(x=>x.id==='rA').groups=[]; saveRoutes(); await w(400);
      r.push(!S.has('groups/g1/shared/route_rA') && !FB.routes.some(x=>x.id==='rA'));
      ROUTES=ROUTES.filter(x=>x.id!=='rA'); saveRoutes(); await w(300); r.push(!S.has('routes/rA'));
      for (const k of [...S.keys()]) if (k.startsWith('groups/g1') || k==='routes/oth1' || k==='routes/old1') S.delete(k); await poke(); await w(300); showTab('plan');
      return r; })()""")
    check('ruter i skyen, deling med gruppe og flytting av gamle grupperuter', v==[True]*8, v)
    v=pg.evaluate("""(async()=>{ const S=__fs, w=ms=>new Promise(r=>setTimeout(r,ms));
      await FB.m.setDoc(FB.m.doc(FB.m.db,'goals','gT'),{owner:'u1',ownerName:'Runar',name:'Testmål',tops:[{n:'Topp A',h:1000,lat:69.7105,lon:19.2},{n:'Topp B',h:900,lat:69.5,lon:19.0}],groups:[],pub:false,members:['u1'],names:{u1:'Runar'},prog:{},updatedAt:'2027'});
      await w(1500); const r=[S.get('goals/gT').prog?.u1?.n===1, !!document.querySelector('#goalBody [data-goal=gT]')];
      goalOpen('gT'); r.push($('goalDlg').open && $('goalDlg').textContent.includes('1 av 2')); $('goalDlg').close();
      const m=goalMatch('Foo;1234;69.6, 19.1\\nBar'); r.push(m.length===2 && m[0].lat!=null && m[1].n==='Bar');
      S.set('goals/gO',{owner:'u2',ownerName:'Ola',name:'Olas',tops:[{n:'Topp A',h:1000,lat:69.7105,lon:19.2}],groups:[],pub:true,members:['u2'],names:{u2:'Ola'},prog:{u2:{n:1,done:[0]}}});
      await goalFetch('gO'); goalOpen('gO'); r.push(!!$('glJoin') && $('goalDlg').textContent.includes('Toppliste')); $('glJoin').click(); await w(500);
      r.push(S.get('goals/gO').members.includes('u1') && S.get('goals/gO').prog.u1.n===1);
      $('goalDlg').close(); for (const k of ['goals/gT','goals/gO']) S.delete(k); delete GL.pub.gO; await FB.m.setDoc(FB.m.doc(FB.m.db,'tmp','x'),{a:1}); await w(200);
      return r; })()""")
    check('mål: fremdrift fra dagboka, toppliste og bli med i offentlig mål', v==[True]*6, v)
    v=pg.evaluate("""(async()=>{ const S=__fs, w=ms=>new Promise(r=>setTimeout(r,ms)), poke=()=>FB.m.setDoc(FB.m.doc(FB.m.db,'tmp','x'),{a:Date.now()});
      window.copyText=()=>{};
      TRIPS.push({id:'tI',date:'2027-02-10',time:'08:00',name:'Invitur',routeId:'none',km:5,up:400,start:{lat:69.6,lon:19.1},top:{lat:69.61,lon:19.12,ele:900},durH:4}); ptPut(TRIPS[TRIPS.length-1]); saveTrips(); await w(100);
      await tripInviteLink(TRIPS.find(x=>x.id==='tI')); const tok=TRIPS.find(x=>x.id==='tI').share;
      const r=[!!tok && S.get('shares/'+tok)?.kind==='trip' && S.get('shares/'+tok).trip.name==='Invitur'];
      await jrnViewer(tok); await w(100); r.push(!!$('tvJoin')); $('tvName').value='Kari'; $('tvJoin').click(); await w(500);
      r.push(Object.values(S.get('shares/'+tok).rsvp).some(x=>x.n==='Kari') && $('visView').textContent.includes('påmeldt som Kari'));
      $('visView').hidden=true; document.body.classList.remove('visOn'); delete TINV[tok]; await tinvFetch(tok); r.push(tinvNames(tok).includes('Kari'));
      TRIPS=TRIPS.filter(x=>x.id!=='tI'); ptDel('tI'); saveTrips(); localStorage.removeItem('troms1000-rsvp-'+tok);
      const P=encPoly([{lat:69.6,lon:19.1},{lat:69.62,lon:19.13}]);
      S.set('groups/g2x',{name:'Gjengen',owner:'u2',members:['u1','u2'],names:{u1:'Runar',u2:'Ola'}});
      S.set('journal/jo',{owner:'u2',ownerName:'Ola',members:['u2'],names:{u2:'Ola'},name:'Olas dagboktur',date:'2026-11-01',time:'09:00',season:'vinter',groups:['g2x'],act:{p:P,e:[100,200],km:5,up:500},tops:[],photos:[]});
      S.set('groups/g2x/shared/journal_jo',{kind:'journal',id:'jo'}); await poke(); await w(700);
      showTab('log'); JRN.open=null; JRN.view='turer'; jrnRender(); await w(100); r.push(!!document.querySelector('#jrnBody [data-gj=jo]'));
      document.querySelector('#jrnBody [data-gj=jo]').click(); await w(600); r.push($('jrnBody').textContent.includes('Delt av Ola'));
      $('jgBack').click(); await w(100);
      JRN.open='x2'; jrnRender(); await w(400); r.push(!!$('jGrp')); $('jGrp').click(); await w(100);
      document.querySelector('#delDlg .delGrps input[value=g2x]').checked=true; document.querySelector('#delDlg input[name=delMode][value=grp]').checked=true; $('delSave').click(); await w(500);
      r.push((S.get('journal/x2').groups||[])[0]==='g2x' && S.has('groups/g2x/shared/journal_x2'));
      await FB.m.updateDoc(FB.m.doc(FB.m.db,'journal','x2'),{groups:[]}); JRN.open=null;
      for (const k of [...S.keys()]) if (k.startsWith('groups/g2x') || k==='journal/jo') S.delete(k); await poke(); await w(300); showTab('plan');
      return r; })()""")
    check('turinvitasjon uten konto og dagbok delt med gruppe', v==[True]*8, v)
    # aktiviteter: topptur på ski og fjellski
    v=pg.evaluate("[AKT_ORDER.join(','), document.querySelectorAll('#aktRow .aktChip').length, guessAkt({type:'backcountry_skiing',km:10,up:1200}), guessAkt({type:'backcountry_skiing',km:20,up:300}), guessAkt({name:'Fjellski over vidda'}), guessAkt({name:'Langrenn i lysløypa'}), gmGroup('backcountry_skiing',18,250), gmGroup('backcountry_skiing',8,900), Math.round(moveTime(10,500,500,'fjell')*60), Math.round(moveTime(10,500,500,'ski')*60)]")
    check('aktiviteter: fjellski og topptur på ski', v[0]=='hike,trail,ski,fjell,xc,bike' and v[1]==6 and v[2:8]==['ski','fjell','fjell','xc','fjell','ski'] and v[8]>v[9], v)
    # sveip mellom faner og ut av en tur
    cdp=pg.context.new_cdp_session(pg); cdp.send('Emulation.setTouchEmulationEnabled',{'enabled':True,'maxTouchPoints':1})
    def swipe(x0,x1,y=500):
        cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x0,'y':y}]})
        for k in range(1,5): cdp.send('Input.dispatchTouchEvent',{'type':'touchMove','touchPoints':[{'x':x0+(x1-x0)*k/4,'y':y}]})
        cdp.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]}); pg.wait_for_timeout(400)
    pg.click('nav.tabs button[data-tab=list]'); pg.wait_for_timeout(300)
    swipe(300,120); t1=pg.evaluate("document.querySelector('nav.tabs button.on').dataset.tab")
    swipe(120,300); t2=pg.evaluate("document.querySelector('nav.tabs button.on').dataset.tab")
    check('sveip: neste og forrige fane', t1=='routes' and t2=='list', (t1,t2))
    pg.click('nav.tabs button[data-tab=log]'); pg.wait_for_timeout(300); pg.evaluate("JRN.open='x1'; jrnRender()"); pg.wait_for_timeout(400)
    swipe(100,320,300); check('sveip: mot høyre går ut av turen', pg.evaluate("JRN.open")==None and pg.evaluate("document.querySelector('nav.tabs button.on').dataset.tab")=='log', pg.evaluate("JRN.open"))
    cdp.send('Emulation.setTouchEmulationEnabled',{'enabled':False})
    # planlegg: knapper i arket og NVE-lag
    pg.click('nav.tabs button[data-tab=plan]'); pg.wait_for_timeout(800)
    check('knappene i arket', pg.evaluate("[!!document.getElementById('posBtn'), !!document.getElementById('offBtn')]")==[True,True])
    v=pg.evaluate("""(async()=>{ const S=__fs, w=ms=>new Promise(r=>setTimeout(r,ms)); localStorage.removeItem('troms1000-rv-last'); rvMode('both');
      const keep={}; for (const e of JRN.list) keep[e.id]=e.text||'';
      rvSave({pics:true, txt:true}); await w(300);
      const n0=rvList().length; showTab('log'); JRN.open=null; JRN.view='turer'; jrnRender(); await w(100);
      const r=[n0>=1, !!$('rvGo')];
      $('rvGo').click(); await w(100); r.push(!!$('rvView') && $('rvView').textContent.includes('av '+n0));
      const pic=document.querySelector('.rvPic'), card=document.querySelector('.rvCard'); r.push(!!$('rvNext') && pic.getBoundingClientRect().height<=200 && $('rvNext').getBoundingClientRect().bottom < innerHeight+600);
      const id1=localStorage.getItem('troms1000-rv-last'); $('rvTxt').value='Fin tur i godvær'; $('rvNext').click(); await w(400);
      r.push(S.get('journal/'+id1).text==='Fin tur i godvær');
      document.querySelector('[data-rm=pics]').click(); await w(100); r.push(RV.mode==='pics' && !$('rvTxt') && RV.queue.every(id=>rvMissing(JRN.list.find(e=>e.id===id)).pics));
      const jid=localStorage.getItem('troms1000-rv-last'), cv=document.createElement('canvas'); cv.width=40; cv.height=30; cv.getContext('2d').fillRect(0,0,40,30);
      const blob=await new Promise(res=>cv.toBlob(res,'image/jpeg')), dt=new DataTransfer(); dt.items.add(new File([blob],'a.jpg',{type:'image/jpeg'}));
      const inp=$('rvFiles'); inp.files=dt.files; inp.dispatchEvent(new Event('change')); await w(2500);
      r.push((S.get('journal/'+jid).photos||[]).length>0 && getComputedStyle($('upToast')||document.body).zIndex!=='2500');
      r.push(JRN.list.find(e=>e.id===jid).owner!=='u1' || !!$('rvPeople'));
      $('rvX').click(); await w(200); r.push(!$('rvView'));
      rvSave({pics:false, txt:false}); await w(300); jrnRender(); await w(100); r.push(!$('rvGo'));
      rvSave({pics:true, txt:false}); await w(300); jrnRender(); await w(100); r.push(!$('rvGo') || document.querySelector('.rvBan').textContent.includes('mangler bilder'));
      showTab('more'); rvSettings(); r.push(!!$('rvPics') && $('rvPics').checked && !$('rvTxtOn').checked);
      for (const [id,t] of Object.entries(keep)) await FB.m.updateDoc(FB.m.doc(FB.m.db,'journal',id),{text:t}).catch(()=>{});
      S.delete('prefs/u1'); await FB.m.setDoc(FB.m.doc(FB.m.db,'tmp','x'),{a:Date.now()}); await w(300); showTab('plan'); rvMode('both');
      return r; })()""")
    check('gjennomgang: kartbilde i rammen, bilder lagres, turfølge, bare bilder, varsel per type', v==[True]*12, v)
    v=pg.evaluate("""(async()=>{ const S=__fs, w=ms=>new Promise(r=>setTimeout(r,ms)), poke=()=>FB.m.setDoc(FB.m.doc(FB.m.db,'tmp','x'),{a:Date.now()}); window.copyText=()=>{};
      const r=[window.__booted===true && !$('bootErr')];
      // turvarsel
      const tr={id:'tS',kind:'priv',date:todayYmd(),time:'00:01',name:'Alenetur',routeId:'none',km:8,up:700,durH:30,start:{lat:69.6,lon:19.1},top:{lat:69.61,lon:19.12,ele:900,name:'Toppen'}};
      safeAsk(tr); await w(50); $('safePhone').value='+47 99999999'; $('safeGo').click(); await w(300);
      const sl=safeList(); r.push(sl.length===1 && S.get('shares/'+sl[0].tok)?.kind==='safety' && !!$('safeBar'));
      const tok=sl[0].tok; await jrnViewer(tok); await w(100); r.push($('visView').textContent.includes('på tur')); $('visView').hidden=true; document.body.classList.remove('visOn'); clearInterval(window.__safeT);
      $('safeOk').click(); await w(300); r.push(S.get('shares/'+tok).status==='hjemme' && !safeList().length && !$('safeBar'));
      // søk
      showTab('log'); JRN.open=null; JRN.view='turer'; const any=JRN.list[0]; JRN.q=any.name.split(' ')[0]; jrnRender(); await w(50);
      r.push(document.querySelectorAll('#jrnBody .jGrid [data-j]').length>=1 && jrnFiltered().every(e=>jrnSearchHit(e,JRN.q))); JRN.q='zzzqqq'; r.push(jrnFiltered().length===0); JRN.q=''; jrnRender();
      // værvindu
      const base=new Date(todayYmd()+'T08:00').getTime(), ser=[]; for(let h=0;h<24*7;h++){ const d=Math.floor(h/24); ser.push({time:new Date(base+h*36e5).toISOString(),data:{instant:{details:{wind_speed:d===2?2:12,air_temperature:0}},next_1_hours:{summary:{symbol_code:d===2?'clearsky_day':'rain'},details:{precipitation_amount:d===2?0:1}}}}); }
      const days=[...Array(7)].map((_,i)=>ymd(new Date(Date.now()+i*864e5))); const sc=days.map(d=>wxWindow(ser,d,{time:'08:00',durH:4})).filter(Boolean);
      r.push(sc.length>=5 && sc.indexOf(sc.reduce((a,b)=>b.score<a.score?b:a))===2);
      // mål: neste topper og forbikjøring
      await FB.m.setDoc(FB.m.doc(FB.m.db,'goals','gN'),{owner:'u2',ownerName:'Ola',name:'Nabotopper',tops:[{n:'Nær',h:800,lat:69.65,lon:19.0},{n:'Fjern',h:900,lat:70.0,lon:20.0}],groups:[],pub:true,members:['u1','u2'],names:{u1:'Runar',u2:'Ola'},prog:{u2:{n:0,done:[],at:nowIso()}},updatedAt:'2027'});
      await w(1500); localStorage.removeItem('troms1000-goalpass'); goalPassCheck();
      GPOS={lat:69.64,lon:19.0}; goalOpen('gN'); await w(100); const rows=[...document.querySelectorAll('#glNext .hN')].map(x=>x.textContent); r.push(rows[0]==='Nær');
      $('goalDlg').close();
      await FB.m.updateDoc(FB.m.doc(FB.m.db,'goals','gN'),{'prog.u2':{n:2,done:[0,1],at:nowIso()}}); await w(1200);
      r.push(!!document.querySelector('.goalToast')); document.querySelectorAll('.goalToast').forEach(x=>x.remove());
      // siden sist
      S.set('groups/gZ',{name:'Gjengen',owner:'u1',members:['u1','u2'],names:{u1:'Runar'}}); await poke(); await w(400);
      showTab('routes'); grpRender(); await w(50); r.push(!!document.querySelector('#grpBody .since') && document.querySelector('#grpBody .since').textContent.includes('Nabotopper'));
      S.delete('goals/gN'); await poke(); await w(200); GPOS=null;
      // kontrollkart i Topplista
      showTab('list'); await ctlMap(); await w(200); r.push(!$('ctlCard').hidden && !!CMAP && typeof useRes==='function' && useRes()===false);
      // private turer blir med når ruta deles
      ROUTES.unshift({id:'rZ',name:'Delbar',pts:[{lat:69.7,lon:19.0},{lat:69.71,lon:19.01}],km:1,up:100,groups:[]}); saveRoutes(); await w(300);
      TRIPS.push({id:'tZ',date:'2027-05-01',time:'09:00',name:'Delbar',routeId:'rZ',km:1,up:100,start:{lat:69.7,lon:19.0},top:{lat:69.71,lon:19.01,ele:500},durH:3}); ptPut(TRIPS[TRIPS.length-1]); saveTrips(); await w(200);
      window.confirm=()=>true; ROUTES.find(x=>x.id==='rZ').groups=['gZ']; saveRoutes(); await tripsToGroup('rZ', TRIPS.filter(t=>t.id==='tZ')); await w(400);
      r.push(!!S.get('routes/rZ')?.trips?.tZ && !TRIPS.some(t=>t.id==='tZ') && allTrips().some(t=>t.id==='tZ' && t.kind==='grp'));
      ROUTES=ROUTES.filter(x=>x.id!=='rZ'); saveRoutes(); await w(300); for (const k of [...S.keys()]) if (k.startsWith('groups/gZ')) S.delete(k); await poke(); await w(300); showTab('plan');
      return r; })()""")
    check('turvarsel, søk, værvindu, neste topp, forbikjøring, siden sist, kontrollkart, turer følger delt rute', v==[True]*12, v)
    v=pg.evaluate("(()=>{ const st=jrnPaceStats(); return [Object.values(st).every(p=>p.dn==null || (p.dn>50 && p.dn<5000)), Object.values(st).some(p=>p.dn!=null)]; })()")
    check('målt nedovertempo er realistisk', v[0], v)
    v=pg.evaluate("""(async()=>{ const S=__fs, w=ms=>new Promise(r=>setTimeout(r,ms));
      await FB.m.setDoc(FB.m.doc(FB.m.db,'prefs','u1'),{rv:{off:false,pics:true,txt:false,skip:['zz']}},{merge:true}); await w(300);
      DONE['l|Testtopp|1234']='2026-12-01'; saveDone(); await w(2200);
      const p=S.get('prefs/u1')||{}; const r=[p.tl?.done?.['l|Testtopp|1234']==='2026-12-01', (p.rv?.skip||[]).includes('zz')];
      await FB.m.setDoc(FB.m.doc(FB.m.db,'prefs','u1'),{tl:{...p.tl, links:{...(p.tl.links||{}), 'l|Fra skyen|1500':{snr:1}}}},{mergeFields:['tl']}); await w(400);
      r.push(!!LINKS['l|Fra skyen|1500'] && JSON.parse(localStorage.getItem('troms1000-links'))['l|Fra skyen|1500']!=null);
      delete DONE['l|Testtopp|1234']; delete LINKS['l|Fra skyen|1500']; saveDone(); saveLinks(); await w(2200);
      r.push(!S.get('prefs/u1').tl.done['l|Testtopp|1234'] && !S.get('prefs/u1').tl.links['l|Fra skyen|1500']);
      r.push(document.querySelector('link[rel=apple-touch-icon]')?.getAttribute('href').startsWith('icons/') && (await fetch('manifest.webmanifest')).ok && (await fetch('icons/icon-180.png')).ok);
      return r; })()""")
    check('mine data følger kontoen, og app-ikon finnes', v==[True]*5, v)
    v=pg.evaluate("""(async()=>{ const w=ms=>new Promise(r=>setTimeout(r,ms)); acctBtnRender(); const b=$('acctBtn'); const r=[!!b && b.classList.contains('in') && b.textContent.length<=2];
      const u=FB.user; FB.user=null; acctBtnRender(); r.push($('acctBtn').textContent.trim()==='Logg inn');
      loginSheet(); await w(50); r.push($('loginDlg').open && $('loginDlg').querySelectorAll('.lgPerks li').length===5);
      $('lgSkip').click(); await w(50); r.push(!$('loginDlg').open && needAuth('x','y')===false && $('loginDlg').open); $('loginDlg').close();
      localStorage.removeItem('troms1000-nudge'); loginNudge('route','Testmelding'); r.push(!!document.querySelector('.goalToast')); document.querySelectorAll('.goalToast').forEach(x=>x.remove());
      FB.user=u; acctBtnRender(); r.push($('acctBtn').classList.contains('in') && needAuth('x','y')===true);
      return r; })()""")
    check('innlogging: knapp øverst, velkomstark og påminnelse', v==[True]*6, v)
    v=pg.evaluate("""(async()=>{ const S=__fs, w=ms=>new Promise(r=>setTimeout(r,ms)); window.copyText=()=>{};
      await FB.m.setDoc(FB.m.doc(FB.m.db,'shares','tokOla'),{owner:'u2',ownerName:'Ola',kind:'trip',title:'Olas tur',exp:FB.m.Timestamp.fromMillis(Date.now()+5*864e5),trip:{name:'Olas tur',date:'2027-01-20',time:'08:30',km:9,up:800,durH:5,start:{lat:69.6,lon:19.1},top:{lat:69.62,lon:19.13,ele:900},p:encPoly([{lat:69.6,lon:19.1},{lat:69.62,lon:19.13}]),joins:['Ola']},rsvp:{}});
      await jrnViewer('tokOla'); await w(150); const r=[!!$('tvGoogle') && !!document.querySelector('.tvPerks')];
      $('tvGoogle').click(); await w(800);
      const rs=Object.values(S.get('shares/tokOla').rsvp||{}); r.push(rs.some(x=>x.uid==='u1'));
      const cp=TRIPS.find(x=>x.share==='tokOla'); r.push(!!cp && cp.invited && cp.date==='2027-01-20' && $('visView').textContent.includes('kalenderen din'));
      $('visView').hidden=true; document.body.classList.remove('visOn');
      delete TINV.tokOla; await tinvFetch('tokOla'); r.push(tinvUsers('tokOla').some(x=>x[0]==='u1') && !tinvNames('tokOla').length);
      // endret tid hos den som inviterte -> kopien oppdateres
      const d0=S.get('shares/tokOla'); S.set('shares/tokOla',{...d0, trip:{...d0.trip, time:'10:00'}}); delete TINV.tokOla; await tinvFetch('tokOla'); r.push(TRIPS.find(x=>x.share==='tokOla')?.time==='10:00');
      TRIPS=TRIPS.filter(x=>x.share!=='tokOla'); ptDel('s'+'tokOla'.slice(0,12)); saveTrips(); S.delete('shares/tokOla'); localStorage.removeItem('troms1000-rsvp-tokOla');
      return r; })()""")
    check('turinvitasjon: bli med med Google, turen i egen kalender og oppdateres', v==[True]*5, v)
    v=pg.evaluate("""(async()=>{ const w=ms=>new Promise(r=>setTimeout(r,ms)); window.copyText=()=>{}; const of=window.fetch; let body=null, n=0;
      window.fetch=async(u,o)=>{ if(String(u).includes('/cal')){ n++; body=o?.body||null; return new Response(JSON.stringify({tok:'t',url:'https://w.dev/cal/'+'a'.repeat(36)+'.ics'}),{status:200}); } return of(u,o); };
      FB.user.getIdToken=FB.user.getIdToken||(async()=>'idtok');
      TRIPS.push({id:'tC',date:'2027-03-01',time:'09:00',name:'Kalendertur',routeId:'none',km:5,up:400,durH:4,start:{lat:69.6,lon:19.1},top:{lat:69.61,lon:19.12,ele:900}}); ptPut(TRIPS[TRIPS.length-1]); saveTrips(); await w(200);
      showTab('more'); calCard(); $('calOn').click(); await w(500);
      const r=[n>=1 && String(body).includes('SUMMARY:🥾 Kalendertur') && String(body).startsWith('BEGIN:VCALENDAR'), !!document.querySelector('#calCard a[href^="webcal:"]')];
      const n0=n; calSchedule(); await w(3500); r.push(n===n0);   // ingen endring -> ingen ny opplasting
      TRIPS.find(x=>x.id==='tC').time='10:00'; ptPut(TRIPS.find(x=>x.id==='tC')); saveTrips(); await w(3500); r.push(n>n0);
      $('calOff').click ? (window.confirm=()=>true, $('calOff').click()) : 0; await w(300); r.push(!document.querySelector('#calCard a[href^="webcal:"]'));
      TRIPS=TRIPS.filter(x=>x.id!=='tC'); ptDel('tC'); saveTrips(); window.fetch=of; showTab('plan');
      return r; })()""")
    check('abonnert kalender: lenke, oppdateres ved endring, kan slås av', v==[True]*5, v)
    v=pg.evaluate("""(async()=>{ const w=ms=>new Promise(r=>setTimeout(r,ms)); window.confirm=()=>true; showTab('plan'); await w(300);
      if (DRAW.pts.length) drawReset(); await w(50); const B=document.body, r=[B.classList.contains('pm-empty')];
      $('drawNew').click(); await w(50); r.push(B.classList.contains('pm-draw') && !$('editBar').hidden);
      $('modeFri').click(); addPt({lat:69.70,lon:19.00}); await w(300); addPt({lat:69.71,lon:19.02}); await w(600);
      $('drawName').value='Modustest'; $('editDone').click(); await w(1500);
      r.push(B.classList.contains('pm-view') && !!DRAW.id && getComputedStyle($('routeSave')).display==='none' && !$('viewActs').hidden && !DRAW.on);
      const n=DRAW.pts.length; $('vaEdit').click(); await w(50); r.push(B.classList.contains('pm-draw'));
      addPt({lat:69.72,lon:19.04}); await w(400); r.push(DRAW.pts.length===n+1 && drawDirty());
      $('editCancel').click(); await w(200); r.push(B.classList.contains('pm-view') && DRAW.pts.length===n);
      const id=DRAW.id; $('vaClose').click(); await w(100); r.push(B.classList.contains('pm-empty') && !DRAW.pts.length);
      loadRoute(id); await w(300); r.push(B.classList.contains('pm-view') && !DRAW.on);
      drawReset(); ROUTES=ROUTES.filter(x=>x.id!==id); saveRoutes(); $('modeSti').click();
      return r; })()""")
    check('planlegg: tom, tegner og viser – lagre går til visning, avbryt angrer', v==[True]*8, v)
    v=pg.evaluate("""(async()=>{ const S=__fs, w=ms=>new Promise(r=>setTimeout(r,ms)); window.confirm=()=>true; window.copyText=()=>{};
      TRIPS.push({id:'tP',date:'2027-04-10',time:'09:00',name:'Avstemningstur',routeId:'none',km:6,up:500,durH:4,start:{lat:69.6,lon:19.1},top:{lat:69.61,lon:19.12,ele:900}}); ptPut(TRIPS[TRIPS.length-1]); saveTrips(); await w(200);
      await pollStart(TRIPS.find(x=>x.id==='tP')); await w(200); const tok=TRIPS.find(x=>x.id==='tP').share;
      $('pdIn').value='2027-04-11'; $('pdOk').click(); await w(500);
      const p0=S.get('shares/'+tok).poll; const r=[!!tok && p0.dates.join()==='2027-04-10,2027-04-11' && p0.votes['u'+FB.user.uid].d['2027-04-11']==='y'];
      CAL.m='2027-04'; CAL.sel='2027-04-10'; showTab('routes'); renderTrips(); await w(400);
      const box=document.querySelector('.pollBox[data-poll="'+tok+'"]'); r.push(!!box && box.querySelectorAll('[data-pv]').length===2 && box.dataset.lead==='1');
      box.querySelector('[data-pv="2027-04-10"]').click(); await w(400); r.push(S.get('shares/'+tok).poll.votes['u'+FB.user.uid].d['2027-04-10']==='y');
      // anonym via lenken
      const u=FB.user; FB.user=null; window.prompt=()=>'Kari'; localStorage.removeItem('troms1000-pollname'); await jrnViewer(tok); await w(200);
      const vb=document.querySelector('#visView .pollBox'); r.push(!!vb); vb.querySelector('[data-pv="2027-04-11"]').click(); await w(400);
      r.push(Object.values(S.get('shares/'+tok).poll.votes).some(x=>x.n==='Kari' && x.d['2027-04-11']==='y'));
      vb.querySelector('[data-palt]').click(); await w(50); $('paT2').value='Rihpovárri'; $('paOk').click(); await w(400); r.push(Object.values(S.get('shares/'+tok).poll.alts||{}).some(a=>a.text==='Rihpovárri'));
      $('visView').hidden=true; document.body.classList.remove('visOn'); FB.user=u;
      await pollFetch(tok,true); renderTrips(); await w(300); const b2=document.querySelector('.pollBox[data-poll="'+tok+'"] [data-pchoose]'); r.push(!!b2 && b2.dataset.pchoose==='2027-04-11');
      b2.click(); await w(600); r.push(S.get('shares/'+tok).poll.chosen==='2027-04-11' && TRIPS.find(x=>x.id==='tP')?.date==='2027-04-11');
      TRIPS=TRIPS.filter(x=>x.id!=='tP'); ptDel('tP'); saveTrips(); S.delete('shares/'+tok); localStorage.removeItem('troms1000-pollname'); CAL.sel=null; CAL.m=todayYmd().slice(0,7); showTab('plan');
      return r; })()""")
    check('datoavstemning: flere datoer, svar i appen og via lenke, annen tur, velg dato', v==[True]*8, v)
    # Firestore stoppet: appen lastes på nytt, og etter to ganger på kort tid kjører den uten lokal lagring
    pg.evaluate("localStorage.setItem('troms1000-fbterm', JSON.stringify([Date.now()-5*60000])); FB.m.db._terminated=true; document.dispatchEvent(new Event('visibilitychange'))")
    pg.wait_for_timeout(400); bar=pg.evaluate("document.getElementById('netBar')?.textContent||''")
    pg.wait_for_timeout(3000)
    check('stoppet lagring: laster på nytt og slår av lokal lagring etter to ganger', 'laster appen på nytt' in bar and pg.evaluate("+localStorage.getItem('troms1000-nocache') > Date.now() && FB.ok===true"), bar)
    pg.evaluate("localStorage.removeItem('troms1000-nocache'); localStorage.removeItem('troms1000-fbterm')")
    # oppstart med en delt rute lagret lokalt (rutene har groups) – sida må starte som vanlig
    pg.evaluate("""localStorage.setItem('troms1000-routes', JSON.stringify([{id:'rG',name:'Delt',pts:[{lat:69.7,lon:19.0},{lat:69.71,lon:19.01}],km:1,up:100,groups:['gX']}]))""")
    e0=len(errs); pg.reload(); pg.wait_for_timeout(2500)
    pg.wait_for_timeout(4000)
    check('Topplista er ferdig kjørt ved oppstart (lagret resultat)', pg.evaluate("RESULT.length>0 && $('resAge').textContent.includes('kontrollert')"), pg.evaluate("[RESULT.length, $('resAge').textContent]"))
    check('oppstart med delte ruter lagret lokalt', pg.evaluate("FB.ok===true") and not [e for e in errs[e0:] if 'Failed to load' not in e], errs[e0:])
    bad=[e for e in errs if 'Failed to load' not in e]; check('ingen JavaScript-feil', not bad, bad)
    b.close()
srv.shutdown()
print(f"\n{len(FAIL)} feil"); sys.exit(1 if FAIL else 0)
