'use strict';
/**
 * 微上微采集助手 · 启动入口
 *   node app.js            启动服务并打开界面
 *   node app.js --no-open  只启动服务
 */
const { exec } = require('child_process');
const path = require('path');

const PORT = Number(process.env.WSW_PORT || 18802);
const URL_ = `http://127.0.0.1:${PORT}/`;

process.on('uncaughtException', (e) => {
  console.error('[未捕获异常] ' + (e && e.stack || e));
});

require('./server');

if (!process.argv.includes('--no-open')) {
  setTimeout(() => {
    try { exec(`start "" "${URL_}"`, { windowsHide: true }); } catch (_) {}
  }, 1200);
}

console.log('');
console.log('  微上微采集助手 v' + require('./package.json').version);
console.log('  界面  ' + URL_);
console.log('  数据  ' + path.join(__dirname, 'data'));
console.log('  关闭：直接关掉这个窗口即可（引擎会一起退出）');
console.log('');
