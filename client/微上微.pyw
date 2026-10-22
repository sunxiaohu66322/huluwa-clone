"""微上微 · 客户端窗口（双击运行，不弹黑框）

    F:\\pyenvs\\douyin\\Scripts\\pythonw.exe "D:\\huluwa_clone\\client\\微上微.pyw"

形态与「上货台」「本地服务控制中心」一致：原生桌面窗口，不开浏览器标签页。
底座：Python + pywebview（WebView2）。页面仍是 127.0.0.1:18802 那份 UI，
      另外在窗口右上角注入一条常驻状态条（连接状态 / 端口 / 日志），
      不必再靠猜"连没连上"。

启动逻辑：
  1) 18802 已在监听 → 直接开窗口（不重复起 node）
  2) 没在监听    → 后台起 node app.js（无黑框），最长等 40 秒
  3) 单实例互斥量，第二次双击只提示已在运行

日志：D:\\huluwa_clone\\logs\\client.log
"""
from __future__ import annotations

import ctypes
import json
import os
import socket
import subprocess
import sys
import threading
import time
import traceback
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(r"D:\huluwa_clone")
LOG = ROOT / "logs" / "client.log"
PORT = int(os.environ.get("WSW_PORT", "18802"))
URL = f"http://127.0.0.1:{PORT}/"
APP_TITLE = "微上微 · 采集助手"
MUTEX_NAME = "Local\\WeiShangWei.Client"

CREATE_NO_WINDOW = 0x08000000
_MUTEX = None


# ---------------- 基础 ----------------
def say(msg: str) -> None:
    try:
        LOG.parent.mkdir(parents=True, exist_ok=True)
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {msg}\n")
    except Exception:
        pass


def single_instance() -> bool:
    global _MUTEX
    try:
        k32 = ctypes.windll.kernel32
        _MUTEX = k32.CreateMutexW(None, False, MUTEX_NAME)
        return k32.GetLastError() != 183
    except Exception:
        return True


def port_open(port: int = PORT, host: str = "127.0.0.1", timeout: float = 0.4) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(timeout)
        return s.connect_ex((host, port)) == 0


def http_ok(url: str, timeout: float = 6.0) -> bool:
    """6 秒而不是 1.5 秒：/api/status 要扫微信进程、读注册表、扫组件目录，
    实测经常超过 1.5 秒 —— 超时就被当成"服务掉了"，看门狗于是反复误启。"""
    try:
        with urlopen(url, timeout=timeout) as r:
            return r.status == 200
    except Exception:
        return False


def find_node() -> str:
    for p in (r"C:\Program Files\nodejs\node.exe", r"C:\Program Files (x86)\nodejs\node.exe"):
        if Path(p).exists():
            return p
    return "node"


def ensure_server() -> tuple[bool, str]:
    """保证 18802 有服务在听。返回 (ok, 说明)"""
    if port_open() and http_ok(URL + "api/status"):
        say("18802 已在监听，直接复用")
        return True, "已复用现有服务"

    say("18802 没在听 → 后台启动 node server.js")
    node = find_node()
    try:
        subprocess.Popen(
            [node, "server.js"],
            cwd=str(ROOT),
            creationflags=CREATE_NO_WINDOW,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            close_fds=True,
        )
    except Exception as e:
        say(f"启动 node 失败: {e}")
        return False, f"启动失败：{e}"

    deadline = time.time() + 40
    while time.time() < deadline:
        if port_open() and http_ok(URL + "api/status"):
            say("服务已就绪")
            return True, "服务已启动"
        time.sleep(0.6)
    say("等服务超时 40s")
    return False, "服务启动超时（40 秒）"


def crash(text: str) -> None:
    say("CRASH:\n" + text)
    try:
        ctypes.windll.user32.MessageBoxW(
            None,
            "启动失败，错误已写到：\nD:\\huluwa_clone\\logs\\client.log\n\n" + text[-1000:],
            "微上微 · 启动失败",
            0x10,
        )
    except Exception:
        pass


# ---------------- 注入的状态条 ----------------
# 纯 JS，同源轮询 /api/status 与 /api/engine/logs，不依赖页面原有布局。
INJECT_JS = r"""
(function () {
  if (document.getElementById('wsw-hud')) return;

  const css = document.createElement('style');
  css.textContent = `
  #wsw-hud{position:fixed;top:8px;right:10px;z-index:2147483000;font:12px/1.5 "Microsoft YaHei",sans-serif;
    background:rgba(20,22,28,.92);color:#e6e8ee;border:1px solid #2d3240;border-radius:10px;
    box-shadow:0 6px 22px rgba(0,0,0,.35);min-width:236px;overflow:hidden;backdrop-filter:blur(6px)}
  #wsw-hud .h{display:flex;align-items:center;gap:6px;padding:7px 10px;background:rgba(255,255,255,.04);
    cursor:move;user-select:none}
  #wsw-hud .dot{width:8px;height:8px;border-radius:50%;background:#888;flex:0 0 auto}
  #wsw-hud .dot.ok{background:#28c76f;box-shadow:0 0 8px #28c76f}
  #wsw-hud .dot.warn{background:#ff9f43;box-shadow:0 0 8px #ff9f43}
  #wsw-hud .dot.bad{background:#ea5455;box-shadow:0 0 8px #ea5455}
  #wsw-hud .t{font-weight:700;letter-spacing:.5px}
  #wsw-hud .b{padding:8px 10px;display:none}
  #wsw-hud.on .b{display:block}
  #wsw-hud .row{display:flex;justify-content:space-between;gap:10px;padding:1px 0}
  #wsw-hud .k{color:#98a0b3}
  #wsw-hud .v{font-weight:600}
  #wsw-hud .err{color:#ea5455;word-break:break-all}
  #wsw-hud .logs{margin-top:6px;border-top:1px solid #2d3240;padding-top:6px;max-height:150px;overflow:auto;
    font:11px/1.45 Consolas,monospace;color:#9aa4b8;white-space:pre-wrap}
  #wsw-hud .btn{all:unset;cursor:pointer;padding:2px 7px;border:1px solid #3a4152;border-radius:6px;
    font-size:11px;color:#cfd6e6}
  #wsw-hud .btn:hover{background:#2a3040}
  `;
  document.documentElement.appendChild(css);

  const box = document.createElement('div');
  box.id = 'wsw-hud';
  box.innerHTML = `
    <div class="h">
      <span class="dot" id="wsw-dot"></span>
      <span class="t">微上微</span>
      <span id="wsw-brief" style="flex:1;color:#98a0b3">读取中…</span>
      <button class="btn" id="wsw-toggle">详情</button>
    </div>
    <div class="b">
      <div class="row"><span class="k">采集引擎</span><span class="v" id="wsw-engine">-</span></div>
      <div class="row"><span class="k">已接入小程序</span><span class="v" id="wsw-att">-</span></div>
      <div class="row"><span class="k">页面上下文</span><span class="v" id="wsw-ctx">-</span></div>
      <div class="row"><span class="k">9421/9422/62000</span><span class="v" id="wsw-ports">-</span></div>
      <div class="row"><span class="k">曾连上过</span><span class="v" id="wsw-ever">-</span></div>
      <div id="wsw-errw" style="display:none;margin-top:4px">
        <div class="k">最后错误</div><div class="err" id="wsw-err"></div>
      </div>
      <div class="row" style="margin-top:6px;justify-content:flex-end;gap:6px">
        <button class="btn" id="wsw-start">启动引擎</button>
        <button class="btn" id="wsw-restart">重启</button>
        <button class="btn" id="wsw-logs">日志</button>
      </div>
      <div class="logs" id="wsw-logbox" style="display:none"></div>
    </div>`;
  document.body.appendChild(box);

  box.querySelector('#wsw-toggle').onclick = () => box.classList.toggle('on');
  const api = (p, o) => fetch(p, Object.assign({ headers: { 'Content-Type': 'application/json' } }, o || {}))
    .then(r => r.json());

  let showLogs = false;
  const logbox = box.querySelector('#wsw-logbox');
  box.querySelector('#wsw-logs').onclick = async () => {
    showLogs = !showLogs;
    logbox.style.display = showLogs ? 'block' : 'none';
    if (showLogs) await pullLogs();
  };
  box.querySelector('#wsw-start').onclick = async () => { await api('/api/engine/start', { method: 'POST', body: '{}' }); tick(); };
  box.querySelector('#wsw-restart').onclick = async () => { await api('/api/engine/restart', { method: 'POST', body: '{}' }); tick(); };

  async function pullLogs() {
    try {
      const r = await api('/api/engine/logs?n=40');
      const t = Array.isArray(r && r.lines) ? r.lines.join('\n') : JSON.stringify(r, null, 1);
      logbox.textContent = t.slice(-4000);
      logbox.scrollTop = logbox.scrollHeight;
    } catch (e) { logbox.textContent = '读日志失败: ' + e; }
  }

  const $ = id => box.querySelector('#' + id);
  async function tick() {
    let s;
    try { s = await api('/api/status'); }
    catch (e) {
      $('wsw-dot').className = 'dot bad';
      $('wsw-brief').textContent = '服务无响应';
      return;
    }
    const e = (s && s.engine) || {};
    const a = e.attach || {};
    const att = a.attached || 0;
    const running = !!e.running || !!e.adopted;

    $('wsw-engine').textContent = running ? (e.adopted ? '已运行（复用葫芦娃的）' : '已运行（自起）') : '未运行';
    $('wsw-att').textContent = att > 0 ? (att + ' 个 ✓') : '0 个';
    $('wsw-ctx').textContent = String(a.contexts || 0);
    const p = e.ports || {};
    $('wsw-ports').textContent = `${p.debug || 9421}/${p.ctrl || 9422}/${p.cdp || 62000}`;
    $('wsw-ever').textContent = (a.everConnected ? '是' : '否') +
      (a.refused ? `（被拒 ${a.refused}）` : '');

    const err = a.lastError || a.deniedError || '';
    $('wsw-errw').style.display = err ? 'block' : 'none';
    $('wsw-err').textContent = err;

    let cls = 'bad', brief = '';
    if (att > 0) { cls = 'ok'; brief = '已连上 ' + att + ' 个小程序'; }
    else if (!running) { cls = 'bad'; brief = '引擎没起来'; }
    else { cls = 'warn'; brief = '引擎在跑但没接上'; }
    $('wsw-dot').className = 'dot ' + cls;
    $('wsw-brief').textContent = brief;

    if (showLogs) await pullLogs();
  }
  tick();
  setInterval(tick, 2000);

  // 状态条可拖动
  (function () {
    let dx = 0, dy = 0, drag = false;
    const h = box.querySelector('.h');
    h.addEventListener('mousedown', ev => {
      drag = true;
      const r = box.getBoundingClientRect();
      dx = ev.clientX - r.left; dy = ev.clientY - r.top;
      box.style.right = 'auto'; box.style.top = r.top + 'px'; box.style.left = r.left + 'px';
    });
    window.addEventListener('mousemove', ev => {
      if (!drag) return;
      box.style.left = Math.max(0, ev.clientX - dx) + 'px';
      box.style.top = Math.max(0, ev.clientY - dy) + 'px';
    });
    window.addEventListener('mouseup', () => drag = false);
  })();
})();
"""

# 用 json.dumps 承载源码：JS 里大量反引号（CSS 模板串），用模板字符串包会被截断
INJECT_LOOP_JS = (
    "(function(){"
    "if(window.__wswInjecting)return;"
    "window.__wswInjecting=true;"
    "var src=" + json.dumps(INJECT_JS) + ";"
    "var run=function(){try{eval(src);}catch(e){console.error('wsw inject',e);}};"
    "run();"
    "setInterval(function(){if(!document.getElementById('wsw-hud'))run();},3000);"
    "return true;"
    "})();"
)


PROBE_JS = (
    "(function(){var e=document.getElementById('wsw-hud');"
    "if(!e)return 'MISSING';"
    "var t=e.innerText.replace(/\\s+/g,' ').slice(0,180);"
    "return 'HUD['+t+']';})()"
)

# 适配层是否真的跑起来了（app-wsw.js 定义了全局 WS，并渲染了关键字表）
PROBE_UI_JS = (
    "(function(){try{return JSON.stringify({"
    "ws:typeof WS,"
    "load:typeof loadProducts,"
    "tabs:document.querySelectorAll('.tab').length,"
    "pages:document.querySelectorAll('.page').length,"
    "script:!!document.querySelector('script[src=\"app-wsw.js\"]'),"
    "kwRows:document.querySelectorAll('#kwBody tr').length,"
    "conn:((document.getElementById('connText')||{}).textContent||'').slice(0,40),"
    "hasStatus:!!(typeof WS!=='undefined'&&WS.state&&WS.state.status),"
    "kwN:((typeof WS!=='undefined'&&WS.state&&WS.state.kw)||[]).length,"
    "connHtml:(function(){var e=document.getElementById('connText');return e?e.outerHTML.slice(0,140):'NULL';})(),"
    "connCount:document.querySelectorAll('#connText').length,"
    "kwBodyN:(function(){var e=document.getElementById('kwBody');return e?e.children.length:-1;})(),"
    "kwBodyId:(function(){var e=document.getElementById('kwBody');return e?e.tagName:'NULL';})(),"
    "filterN:(function(){try{return (typeof kwFilter==='function')?kwFilter(WS.state.kw).length:-2;}catch(e){return 'FERR:'+e.message;}})(),"
    "dupOn:(document.getElementById('fDupId')||{}).checked,"
    "kwSample:(function(){try{var o=WS.state.kw[0]||{};return JSON.stringify({id:o.productId,t:(o.title||'').slice(0,18)});}catch(e){return 'SERR';}})(),"
    "flt:(function(){var f=document.getElementById('fShop'),p=document.getElementById('fPriceOn'),s=document.getElementById('fSort');"
    "return JSON.stringify({shop:f?f.value:'NULL',priceOn:p?p.checked:'NULL',sort:s?s.value:'NULL'});})(),"
    "step:(function(){try{var L=WS.state.kw.slice();var a=L.filter(function(o){return !!o.productId;}).length;"
    "var seen=new Set();var b=L.filter(function(o){var k=o.productId;if(!k||seen.has(k))return false;seen.add(k);return true;}).length;"
    "return a+'/'+b+'/'+L.length;}catch(e){return 'ERR';}})(),"
    "boot:(window.__booted||'none'),"
    "err:(window.__err||[]).slice(0,3).join(' | ')"
    "});}catch(e){return 'ERR:'+e.message;}})()"
)


class JsApi:
    """给页面上的最小化/最大化/关闭按钮用（原版调的是 electron 桥）。"""

    def win_min(self):
        try:
            import webview as _w
            _w.windows[0].minimize()
            return True
        except Exception as e:
            say(f"win_min 失败: {e}")
            return False

    def win_max(self):
        try:
            import webview as _w
            w = _w.windows[0]
            w.toggle_fullscreen() if False else None
            return True
        except Exception as e:
            say(f"win_max 失败: {e}")
            return False

    def win_close(self):
        try:
            import webview as _w
            _w.windows[0].destroy()
            return True
        except Exception as e:
            say(f"win_close 失败: {e}")
            return False

    def win_focus_self(self):
        """把本窗口提到最前（需要人操作商品卡时用）。
        页面上弹提示框时如果窗口在后台，人是看不见的，所以要从后台叫上来。"""
        try:
            import webview as _w
            win = _w.windows[0]
            try:
                win.restore()
            except Exception:
                pass
            try:
                win.on_top = True
                win.on_top = False
            except Exception:
                pass
            # 最后用 Win32 强制置前一次（on_top 开关在部分 WebView2 版本上不抢焦点）
            try:
                hwnd = int(win.native_handle) if getattr(win, "native_handle", None) else None
                if hwnd:
                    u = ctypes.windll.user32
                    u.ShowWindow(hwnd, 9)          # SW_RESTORE
                    u.SetForegroundWindow(hwnd)
            except Exception:
                pass
            say("win_focus_self 已把窗口提到最前")
            return True
        except Exception as e:
            say(f"win_focus_self 失败: {e}")
            return False


def boot(window):
    """窗口起来后注入状态条；页面内路由变化/重绘都会自动补回。"""
    time.sleep(1.2)
    for attempt in range(6):
        try:
            window.evaluate_js(INJECT_LOOP_JS)
        except Exception as e:
            say(f"注入失败 {attempt + 1}: {e}")
            time.sleep(1.0)
            continue
        time.sleep(1.5)
        try:
            probe = window.evaluate_js(PROBE_JS)
            say(f"状态条校验 {attempt + 1}: {probe}")
            try:
                say('适配层校验: ' + str(window.evaluate_js(PROBE_UI_JS)))
            except Exception as e:
                say(f'适配层校验失败: {e}')
            if probe and probe != "MISSING":
                time.sleep(4.0)
                try:
                    say('二次校验(4s后): ' + str(window.evaluate_js(PROBE_UI_JS)))
                except Exception as e:
                    say(f'二次校验失败: {e}')
                return
        except Exception as e:
            say(f"校验失败 {attempt + 1}: {e}")
        time.sleep(1.0)


def watchdog_server() -> None:
    """后台盯着 18802：掉线就自己拉起来。

    为什么要有它：客户端只在启动时确保服务在；如果采集途中有个服务崩了，
    窗口会一直转"读取中"，用户只能关掉重开。这里每 10 秒补一次。
    """
    while True:
        time.sleep(10)
        try:
            # 判据只看端口：端口在听就是活着的。/api/status 要扫微信进程+读注册表+扫目录，
            # 慢的时候会被误判成"掉了"，导致反复拉起、日志刷屏（实测 15:35–15:52 连报 8 次）。
            if port_open():
                continue
        except Exception:
            pass
        say("看门狗：18802 掉了，正在重启")
        try:
            ok, why = ensure_server()
            say(f"看门狗：重启结果 {ok} / {why}")
        except Exception as e:
            say(f"看门狗：重启异常 {e}")


def main() -> int:
    import webview

    ok, why = ensure_server()
    say(f"ensure_server → {ok} / {why}")
    threading.Thread(target=watchdog_server, daemon=True, name="svc-watchdog").start()
    say("服务看门狗已启动（每 10 秒检查一次）")
    if not ok:
        ctypes.windll.user32.MessageBoxW(
            None,
            f"服务没能起来：{why}\n\n日志：D:\\huluwa_clone\\logs\\client.log",
            "微上微", 0x10)
        # 仍然开窗口：页面里会显示错误，至少不让人对着空气
    win = webview.create_window(
        APP_TITLE, URL,
        width=1380, height=900, min_size=(1024, 680),
        text_select=True,
        confirm_close=False,
        js_api=JsApi(),
    )
    say("窗口已创建，进入事件循环")
    webview.start(boot, win, private_mode=False, storage_path=str(ROOT / "data" / "webview"))
    say("窗口已关闭，退出")
    return 0


if __name__ == "__main__":
    if not single_instance():
        try:
            ctypes.windll.user32.MessageBoxW(
                None, "微上微已经在运行了。\n请到任务栏找那个窗口。", "正在运行", 0x40)
        except Exception:
            pass
        sys.exit(0)
    try:
        sys.exit(main())
    except Exception:
        crash(traceback.format_exc())
        sys.exit(1)
