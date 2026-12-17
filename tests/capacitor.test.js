import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { XMLParser } from 'fast-xml-parser';

const read = path => readFile(path, 'utf8');

test('Capacitor의 공개 API 주소와 Android 앱 식별자, 버전, 필수 권한', async () => {
  const config = JSON.parse(await read('capacitor.config.json'));
  const pkg = JSON.parse(await read('package.json'));
  assert.equal(config.appId, 'com.bundang.busalert');
  assert.equal(config.appName, '분당 버스 알리미');
  assert.equal(config.webDir, 'dist');
  assert.deepEqual(config.server, { androidScheme: 'https' });
  assert.deepEqual((await read('.env.capacitor')).split(/\r?\n/).filter(line => line && !line.startsWith('#')),
    ['VITE_API_BASE_URL=https://bundang-bus-alert.vercel.app']);
  const gradle = await read('android/app/build.gradle');
  assert.ok(gradle.includes('applicationId "' + config.appId + '"'));
  assert.ok(gradle.includes('versionName "' + pkg.version + '"'));
  const xml = new XMLParser({ ignoreAttributes: false }).parse(await read('android/app/src/main/AndroidManifest.xml'));
  const declared = xml.manifest['uses-permission'].map(p => p['@_android:name']);
  for (const name of ['INTERNET', 'ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION',
    'ACCESS_BACKGROUND_LOCATION', 'ACTIVITY_RECOGNITION', 'POST_NOTIFICATIONS',
    'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_LOCATION', 'RECORD_AUDIO']) {
    assert.ok(declared.includes('android.permission.' + name), name);
  }
  assert.equal(new Set(declared).size, declared.length);
});
