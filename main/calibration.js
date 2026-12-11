'use strict';

const { isIPv4Address } = require('./validation');

// Only registers the HTTP calibration bridge; no request is sent on module load.
function registerCalibrationIpc({ ipcMain }) {
  ipcMain.handle('imu-calibration-request', async (_event, args = {}) => {
    const ip = typeof args.ip === 'string' ? args.ip.trim() : '';
    const sensor = args.sensor === undefined ? 0 : Number(args.sensor);
    const action = args.action;
    if (!isIPv4Address(ip) || sensor !== 0) {
      return { ok: false, error: 'invalid calibration request' };
    }

    const routes = {
      current: { path: '/api/calibration/current', method: 'GET' },
      upload: { path: '/api/calibration/upload', method: 'POST' },
      reset: { path: '/api/calibration/reset', method: 'POST' },
    };
    const route = routes[action];
    if (!route) return { ok: false, error: 'unsupported calibration action' };
    if (action === 'upload' && (typeof args.payload !== 'string' || Buffer.byteLength(args.payload, 'utf8') > 32768)) {
      return { ok: false, error: '标定 JSON 为空或超过 32 KB' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(`http://${ip}${route.path}`, {
        method: route.method,
        headers: action === 'upload' ? { 'Content-Type': 'application/json' } : undefined,
        body: action === 'upload' ? String(args.payload || '') : undefined,
        signal: controller.signal,
      });
      const body = await response.json();
      return response.ok ? body : { ok: false, error: body.error || `HTTP ${response.status}` };
    } catch (error) {
      return { ok: false, error: error.name === 'AbortError' ? 'request timeout' : error.message };
    } finally {
      clearTimeout(timer);
    }
  });
}

module.exports = { registerCalibrationIpc };
