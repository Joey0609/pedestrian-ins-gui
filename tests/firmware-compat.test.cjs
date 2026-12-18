const assert = require('node:assert/strict');
const { test } = require('node:test');
const { WSManager, decodeUsbJsonlLine } = require('../src/wsManager');
const decoder = require('../src/imuDataProcessor');

test('USB JSONL v1 discards invalid residual lines and unwraps telemetry and responses', () => {
  const manager = Object.create(WSManager.prototype);
  manager.serialConns = { COM9: { rawBuffer: '', usbProtocolReady: false } };
  manager._incPerfMsg = () => {};
  const received = [];
  manager.emit = (_event, value) => received.push(value.msg);
  manager._handleSerialChunk('COM9', Buffer.from('broken residual\r\n{"type":"ready","protocol":"esp-usb-jsonl","version":1}\r\n{"type":"tele'));
  manager._handleSerialChunk('COM9', Buffer.from('metry","ts":42,"battery":70,"data":"AAAA"}\r\n{"type":"log","text":"ignored"}\r\n'));
  assert.equal(received.length, 1);
  assert.deepEqual(received[0], { ts: 42, type: 1, protocol: 'all_sensors', battery: 70, data: 'AAAA' });
  const response = decodeUsbJsonlLine('{"type":"response","payload":{"ts":3,"deviceid":"abc","ip_addr":"1.2.3.4","wifi_mac":"aa"}}');
  assert.equal(response.message.deviceid, 'abc');
  assert.equal(decodeUsbJsonlLine('{"type":"packet","encoding":"base64","data":"AAAA"}'), null);
});

test('current single BMI088/BMP580 wire payload decodes all external fields', () => {
  const bytes = Buffer.alloc(184);
  bytes.writeBigUInt64LE(1234n, 0);
  bytes.writeFloatLE(1.25, 8);
  bytes.writeFloatLE(42, 160);
  bytes.writeFloatLE(23.5, 172);
  bytes.writeFloatLE(101325, 176);
  bytes[180] = 1;
  bytes[181] = 1;
  bytes[182] = 1;
  const value = decoder.decodeIMUData({ protocol: 'all_sensors', type: 1, data: bytes.toString('base64') });
  assert.equal(value.sensorCount, 1);
  assert.equal(value.raw_accel[0][0], 1.25);
  assert.equal(value.magnetic_field[0][0], 42);
  assert.equal(value.baro_temperature_c[0], 23.5);
  assert.equal(value.baro_pressure_pa[0], 101325);
  assert.deepEqual(value.bmp580_ready, [true]);
  assert.deepEqual(value.stationary, [true]);
});

for (const [type, length, angles] of [[1,200,184],[2,136,124],[3,128,112]]) {
  test('S3 telemetry type '+type+' uses anchor extension rather than floor',()=>{
    const b=Buffer.alloc(length);
    b.writeBigUInt64LE(100000n);
    b[angles-(type===1?1:2)]=1;
    [34.25,-2.5,36.75].forEach((v,i)=>b.writeFloatLE(v,angles+4*i));
    const v=decoder.decodeIMUData({type,protocol:'all_sensors',data:b.toString('base64')});
    assert.equal(v.anchor_locked,true);
    assert.equal(v.delta_anchor_deg,34.25);
    assert.equal(v.mag_declination_deg,-2.5);
    assert.equal(v.mag_north_align_deg,36.75);
    assert.equal(v.estimated_floor,undefined);
    assert.equal(v.timestamp,100000);
  });
}
