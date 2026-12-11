import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createRecording } from '../renderer/recording.js';

const require = createRequire(import.meta.url);
const { registerFileIpc } = require('../main/files.js');

function element() {
  return {
    dataset: {}, classList: { add() {}, remove() {} }, hidden: false,
    listeners: {}, addEventListener(name, callback) { this.listeners[name] = callback; },
    click() { return this.listeners.click?.(); }, focus() {}, querySelector() { return element(); },
  };
}

function harness(selectedIps, selectedGroups) {
  const controls = new Map();
  const root = {
    querySelector(selector) {
      if (!controls.has(selector)) controls.set(selector, element());
      return controls.get(selector);
    },
    querySelectorAll(selector) {
      if (selector === '#recordDevices input:checked') return selectedIps.map(ip => ({ dataset: { ip } }));
      if (selector === '#recordGroups input:checked') return selectedGroups.map(group => ({ dataset: { group } }));
      return [];
    },
  };
  const saved = [];
  const storage = new Map();
  globalThis.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  globalThis.document = { getElementById: () => element() };
  const dialogs = { content: root, show() {}, hide() {} };
  const recording = createRecording({
    electronAPI: {
      selectRecordingFolder: async () => 'D:\\chosen',
      saveRecordingFiles: async payload => {
        saved.push(payload);
        return { success: true, files: payload.files.map(file => ({ ...file, path: file.name })) };
      },
    },
    dialogs,
    showNotification() {},
  });
  const devices = {
    getConnections: () => [{ ip: '10.0.0.1' }, { ip: '10.0.0.2' }],
    getDeviceName: ip => ip === '10.0.0.1' ? '左,脚' : '右脚',
  };
  return { recording, devices, controls, saved, storage };
}

test('selected devices, fields, host time, alias and folder are saved together', async () => {
  const h = harness(['10.0.0.1'], ['raw_accel']);
  h.recording.showSetup(h.devices);
  await h.controls.get('#chooseRecordFolder').click();
  h.controls.get('#startConfiguredRecord').click();
  const frame = {
    timestamp: 12345, protocolFamily: 'all_sensors', packetType: 1, sensorCount: 1,
    raw_accel: [[1, 2, 3]], raw_gyro: [[4, 5, 6]],
  };
  h.recording.recordIMUData('10.0.0.2', frame, 1700000000000);
  h.recording.recordIMUData('10.0.0.1', frame, 1700000000000);
  await h.recording.stopRecording();
  assert.equal(h.saved.length, 1);
  assert.equal(h.saved[0].folder, 'D:\\chosen');
  assert.equal(h.saved[0].files.length, 1);
  const [headers, row] = h.saved[0].files[0].content.trim().split('\n');
  assert.match(headers, /host_received_at_ms/);
  assert.match(headers, /sensor_index/);
  assert.match(headers, /raw_accel_x/);
  assert.doesNotMatch(headers, /raw_gyro_x/);
  assert.match(row, /"左,脚"/);
  assert.match(row, /1700000000000/);
  assert.match(row, /12345/);
});

test('all sensors retain magnetic, barometric and ready data across selected devices', async () => {
  const h = harness(['10.0.0.1', '10.0.0.2'], ['raw_accel', 'magnetic_field', 'baro', 'ready']);
  h.recording.showSetup(h.devices);
  h.controls.get('#startConfiguredRecord').click();
  const frame = {
    timestamp: 9, protocolFamily: 'all_sensors', sensorCount: 1,
    magnetic_field: [[7, 8, 9]], baro_pressure_pa: [101000],
    baro_temperature_c: [23], bmp580_ready: [true],
  };
  h.recording.recordIMUData('10.0.0.1', frame, 1700000000010);
  h.recording.recordIMUData('10.0.0.2', frame, 1700000000020);
  await h.recording.stopRecording();
  assert.equal(h.saved[0].files.length, 2);
  for (const file of h.saved[0].files) {
    assert.match(file.content, /magnetic_field_x/);
    assert.match(file.content, /baro_pressure_pa/);
    assert.match(file.content, /bmp580_ready/);
    assert.match(file.content, /101000/);
  }
});

test('main process writes recordings to the selected directory', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wj-recording-'));
  try {
    const handlers = new Map();
    registerFileIpc({
      ipcMain: { on() {}, handle: (name, handler) => handlers.set(name, handler) },
      shell: {}, dialog: {}, getWindow: () => null, rootDir: folder,
    });
    const output = path.join(folder, 'chosen');
    const result = await handlers.get('save-recording-files')(null, {
      folder: output, files: [{ name: 'sample.csv', content: 'a,b\n1,2\n' }],
    });
    assert.equal(result.success, true);
    assert.equal(fs.readFileSync(path.join(output, 'sample.csv'), 'utf8'), 'a,b\n1,2\n');
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
