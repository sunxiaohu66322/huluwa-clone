# -*- coding: utf-8 -*-
"""
验证「导出 CSV」在真实 pywebview(WebView2) 里能落盘。
做法与用户点按钮完全等价：同一个 WebView2、同一个页面、调用同一个 saveCsv()。
判定不看 toast，只看 data\\exports 里有没有新文件、字节数对不对。
"""
import sys
import time
import threading
from pathlib import Path

ROOT = Path(r"D:\huluwa_clone")
EXPORTS = ROOT / "data" / "exports"
URL = "http://127.0.0.1:18802/"

result = {"ok": False, "detail": "", "before": 0}


def snapshot():
    return {p.name: p.stat().st_mtime for p in EXPORTS.glob("*") if p.is_file()}


def worker(window):
    time.sleep(6)  # 等页面 boot 完（wswBoot 要拉 /api/status + /api/products）
    try:
        boot = window.evaluate_js("String(window.__booted)")
        rows = window.evaluate_js("(window.WS && window.WS.state && window.WS.state.kw || []).length")
    except Exception as e:
        result["detail"] = f"读状态失败: {e}"
        window.destroy()
        return

    before = snapshot()
    result["before"] = len(before)

    try:
        # 直接调用界面上的导出函数（等价于点"保存 CSV"）
        window.evaluate_js("saveCsv('kw')")
    except Exception as e:
        result["detail"] = f"调用 saveCsv 失败: {e}"
        window.destroy()
        return

    # 最多等 8 秒看新文件
    new_file = None
    for _ in range(16):
        time.sleep(0.5)
        now = snapshot()
        added = [n for n in now if n not in before]
        if added:
            new_file = max(added, key=lambda n: now[n])
            break

    if new_file:
        p = EXPORTS / new_file
        result["ok"] = True
        result["detail"] = f"booted={boot} 表格行数={rows} 新文件={new_file} 字节={p.stat().st_size}"
    else:
        result["detail"] = f"booted={boot} 表格行数={rows} 未生成新文件（导出链路仍不通）"

    try:
        window.destroy()
    except Exception:
        pass


def main():
    import webview

    EXPORTS.mkdir(parents=True, exist_ok=True)
    win = webview.create_window("导出验证", URL, width=1200, height=800,
                                js_api=None, text_select=True)
    threading.Thread(target=worker, args=(win,), daemon=True).start()
    webview.start(private_mode=False, storage_path=str(ROOT / "data" / "webview-verify"))

    print("RESULT_OK=" + str(result["ok"]))
    print("RESULT_DETAIL=" + result["detail"])
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
