import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseDevice, hasTunnel } from '../scripts/connect-android.mjs';

const header = '* daemon started successfully\r\nList of devices attached\r\n';

test('USB setup requires a unique authorized phone or an explicitly selected device', () => {
    const devices = header + 'A1B2\tdevice\r\nemulator-5554\tdevice\r\n';
    assert.equal(chooseDevice(header + 'A1B2\tdevice\r\n'), 'A1B2');
    assert.equal(chooseDevice(devices, 'emulator-5554'), 'emulator-5554');
    assert.throws(() => chooseDevice(devices), /여러 대/);
    assert.throws(() => chooseDevice(devices, 'nonexistent'), /찾지 못/);
    assert.throws(() => chooseDevice(header), /데이터 USB/);
    assert.throws(() => chooseDevice(header + 'A1B2\tunauthorized'), /허용/);
    assert.throws(() => chooseDevice(header + 'A1B2\toffline'), /오프라인/);
    assert.throws(() => chooseDevice(header + 'emulator-5554 device'), /--serial/);
    assert.throws(() => chooseDevice(header + '10.0.0.42:5555 device'), /--serial/);
});

test('reverse setup preserves existing port forwards and recognizes an active tunnel', () => {
    assert.equal(hasTunnel(''), false);
    assert.equal(hasTunnel('UsbFfs tcp:3000 tcp:4000\n'), false);
    assert.equal(hasTunnel('host-17 tcp:1000 tcp:2000\r\nhost-17 tcp:4000 tcp:4000\r\n'), true);
    assert.throws(() => hasTunnel('host-17 tcp:4000 tcp:9000'), /기존 연결/);
});
