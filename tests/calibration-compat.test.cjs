const assert = require('node:assert/strict');
const { test } = require('node:test');
const { registerCalibrationIpc } = require('../main/calibration');

test('calibration bridge uses the current single-sensor JSON endpoints', async () => {
  const handlers = new Map();
  registerCalibrationIpc({ ipcMain: { handle: (name, fn) => handlers.set(name, fn) } });
  const request = handlers.get('imu-calibration-request');
  const previous = global.fetch;
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, json: async () => ({ ok: true }) };
  };
  try {
    assert.deepEqual(await request(null, { ip: '192.168.1.2', action: 'upload', sensor: 0, payload: '{"accel":{}}' }), { ok: true });
    assert.equal(calls[0].url, 'http://192.168.1.2/api/calibration/upload');
    assert.equal(calls[0].options.headers['Content-Type'], 'application/json');
    assert.equal((await request(null, { ip: '192.168.1.2', action: 'reset', sensor: 1 })).ok, false);
    assert.equal(calls.length, 1);
    await request(null, { ip: '192.168.1.2', action: 'current' });
    assert.equal(calls[1].url, 'http://192.168.1.2/api/calibration/current');
  } finally { global.fetch = previous; }
});
