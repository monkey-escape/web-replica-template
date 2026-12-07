import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isPrivateHostname } from './route-browser.js'

test('private and local hosts are recognized', () => {
  for (const host of [
    'localhost',
    'app.localhost',
    'printer.local',
    '127.0.0.1',
    '10.0.0.5',
    '172.16.1.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '::1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '::ffff:127.0.0.1',
  ]) {
    assert.equal(isPrivateHostname(host), true, host)
  }
  for (const host of ['example.com', '8.8.8.8', '172.32.0.1', '1.1.1.1', '2001:4860:4860::8888']) {
    assert.equal(isPrivateHostname(host), false, host)
  }
})
