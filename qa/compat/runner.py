"""Run the synthetic browser flow on one CI runner. All traffic stays on localhost."""
import functools
import http.server
import json
import os
import pathlib
import platform
import subprocess
import sys
import tempfile
import threading
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
TARGET = sys.argv[1]
URL = 'http://127.0.0.1:8765/qa/compat/'
received = threading.Event()
report = {}

class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.mjs': 'text/javascript'}
    def do_GET(self):
        if self.path == '/?nativeSave=1':
            html=(ROOT/'index.html').read_text().replace('</body>', '<script defer src="/qa/compat/test.js"></script></body>')
            raw=html.encode()
            self.send_response(200)
            self.send_header('Content-Type','text/html; charset=utf-8')
            self.send_header('Content-Length',str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return
        super().do_GET()
    def do_POST(self):
        if self.path != '/qa-result':
            return self.send_error(404)
        size = int(self.headers.get('Content-Length', 0))
        if size < 1 or size > 16384:
            return self.send_error(400)
        report.update(json.loads(self.rfile.read(size)))
        self.send_response(204)
        self.end_headers()
        received.set()

def call(*args):
    return subprocess.check_output(args, text=True).strip()

server = http.server.ThreadingHTTPServer(('127.0.0.1',8765),functools.partial(Handler,directory=ROOT))
threading.Thread(target=server.serve_forever, daemon=True).start()
profile = tempfile.mkdtemp()
if TARGET in {'iPhone','iPad'}:
    devices = json.loads(call('xcrun','simctl','list','devices','available','--json'))['devices']
    ios = [key for key in devices if '.iOS-' in key]
    def version(key):
        return tuple(int(v) for v in key.split('iOS-')[1].split('-') if v.isdigit())
    choices = [(runtime,d) for runtime in sorted(ios,key=version,reverse=True) for d in devices[runtime] if d['name'].startswith(TARGET)]
    runtime, device = choices[0]
    print('Simulator:',runtime,device['name'],flush=True)
    udid = device['udid']
    if device['state'] != 'Booted':
        call('xcrun','simctl','boot',udid)
    call('xcrun','simctl','bootstatus',udid,'-b')
    call('xcrun','simctl','openurl',udid,URL)
elif TARGET == 'Android':
    URL = 'http://127.0.0.1:8765/?nativeSave=1'
    call('adb','shell','input','keyevent','KEYCODE_WAKEUP')
    call('adb','shell','wm','dismiss-keyguard')
    print(call('adb','shell','getprop','ro.build.version.release'),flush=True)
    if not call('adb','shell','pm','path','com.android.chrome').startswith('package:'):
        raise RuntimeError('Google Chrome absent on this image')
    call('adb','reverse','tcp:8765','tcp:8765')
    call('adb','shell','am','start','-a','android.intent.action.VIEW','-d',URL,'-p','com.android.chrome')
    # Some Google images display a first-run screen. Read the UI and use the
    # visible offline / skip action. A human account is never needed.
    import re
    import xml.etree.ElementTree as ET
    for _ in range(12):
        if received.wait(2): break
        try:
            call('adb','shell','uiautomator','dump','/sdcard/kempis-window.xml')
            tree = ET.fromstring(call('adb','shell','cat','/sdcard/kempis-window.xml'))
        except (subprocess.CalledProcessError,ET.ParseError): continue
        choices = {'use without an account','skip','no thanks','accept & continue','continue without an account','got it'}
        for node in tree.iter('node'):
            if node.get('text','').strip().lower() in choices:
                x1,y1,x2,y2=map(int,re.findall(r'\d+',node.get('bounds','')))
                call('adb','shell','input','tap',str((x1+x2)//2),str((y1+y2)//2))
                break
elif TARGET == 'Safari':
    call('open','-a','Safari',URL)
elif platform.system() == 'Windows':
    roots = [pathlib.Path(os.environ[x]) for x in ('ProgramFiles','ProgramFiles(x86)','LOCALAPPDATA') if os.getenv(x)]
    relative = {'Chrome':'Google/Chrome/Application/chrome.exe','Edge':'Microsoft/Edge/Application/msedge.exe','Firefox':'Mozilla Firefox/firefox.exe'}[TARGET]
    executable = next(root/relative for root in roots if (root/relative).is_file())
    args = ['--headless','--no-remote','--profile',profile] if TARGET=='Firefox' else ['--headless=new','--no-first-run','--user-data-dir='+profile]
    subprocess.Popen([str(executable),*args,URL])
else:
    cmd = {'Brave':'brave-browser','Opera':'opera'}[TARGET]
    subprocess.Popen([cmd,'--headless=new','--no-first-run','--user-data-dir='+profile,URL])
if not received.wait(150):
    raise RuntimeError(TARGET+' did not return an E2E result')
print(json.dumps(report,ensure_ascii=False),flush=True)
if not report.get('ok'): sys.exit(1)

if TARGET == 'Android':
    import hashlib
    goal = next(f for f in report['files'] if f.get('sha256'))
    dst = '/sdcard/Download/' + goal['file']
    call('adb','forward','tcp:9222','localabstract:chrome_devtools_remote')
    subprocess.run(['node',str(ROOT/'qa/compat/android-touch.cjs')],check=True)
    labels = []
    for attempt in range(18):
        paths = call('adb', 'shell', 'ls', '/sdcard/Download')
        if goal['file'] in paths.splitlines():
            raw = subprocess.check_output(['adb','exec-out','cat',dst])
            if hashlib.sha256(raw).hexdigest() == goal['sha256']:
                print('VERIFIED ANDROID DOWNLOAD',goal['file'],len(raw),flush=True)
                break
        try:
            call('adb','shell','uiautomator','dump','/sdcard/kempis-window.xml')
            tree = ET.fromstring(call('adb','shell','cat','/sdcard/kempis-window.xml'))
        except (subprocess.CalledProcessError,ET.ParseError):
            time.sleep(1)
            continue
        labels = []
        for node in tree.iter('node'):
            label = (node.get('text','') or node.get('content-desc','')).strip().lower()
            if label: labels.append(label[:100])
            if label in {'download','download again','save','allow','continue','use without an account','no thanks','accept & continue','continue without an account','got it','skip','continue as a guest','use without account'}:
                bounds = list(map(int,re.findall(r'\d+',node.get('bounds',''))))
                if len(bounds)==4 and bounds[2]>bounds[0] and bounds[3]>bounds[1]:
                    x1,y1,x2,y2=bounds
                    call('adb','shell','input','tap',str((x1+x2)//2),str((y1+y2)//2))
                    break
        print('UI',labels[-18:],flush=True)
        time.sleep(1)
    else:
        raise AssertionError('Download not found or did not match the preview bytes. Last screen: '+str(labels[-35:]))
