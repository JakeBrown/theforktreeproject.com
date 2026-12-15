import assert from 'node:assert/strict';
import test from 'node:test';
import { GET, HEAD } from '../src/pages/video/[file].ts';

const key = 'sample-' + 'f'.repeat(32) + '.mp4';
const poster = key.replace('.mp4', '.jpg');
const data = '0123456789';

async function fetchVideo(range?: string, file = key, method = 'GET') {
  const bucket = {
    async head(name: string) {
      return name === key || name === poster ? { size: data.length } : null;
    },
    async get(name: string, options: { range?: { offset: number; length: number } }) {
      assert.equal(method, 'GET');
      assert.equal(name, file);
      const r = options.range;
      return { body: new Response(r ? data.slice(r.offset, r.offset + r.length) : data).body };
    },
  };
  const handler = method === 'HEAD' ? HEAD : GET;
  return handler({
    params: { file },
    locals: { runtime: { env: { UNLISTED_VIDEOS: bucket } } },
    request: new Request('https://example.org/video/' + file, {
      method,
      headers: range ? { range } : {},
    }),
  } as unknown as Parameters<typeof GET>[0]);
}

test('unlisted MP4 streams inline with indexing and shared caching disabled', async () => {
  const response = await fetchVideo();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'video/mp4');
  assert.equal(response.headers.get('content-disposition'), 'inline');
  assert.match(response.headers.get('x-robots-tag')!, /noindex/);
  assert.match(response.headers.get('cache-control')!, /private/);
  assert.equal(await response.text(), data);
});

test('the matching JPEG poster is also unlisted', async () => {
  const response = await fetchVideo(undefined, poster);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/jpeg');
  assert.match(response.headers.get('x-robots-tag')!, /noindex/);
  assert.match(response.headers.get('cache-control')!, /private/);
  assert.equal(await response.text(), data);
});

test('HEAD reports size and seek support without reading the body', async () => {
  const response = await fetchVideo(undefined, key, 'HEAD');
  assert.equal(response.headers.get('accept-ranges'), 'bytes');
  assert.equal(response.headers.get('content-length'), '10');
  assert.equal(response.body, null);
});

test('player probes, seeking and suffix ranges return the requested bytes', async () => {
  for (const [range, start, end] of [['0-1', 0, 1], ['4-', 4, 9], ['-3', 7, 9], ['8-99', 8, 9]] as const) {
    const response = await fetchVideo('bytes=' + range);
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-range'), `bytes ${start}-${end}/10`);
    assert.equal(response.headers.get('content-length'), String(end - start + 1));
    assert.equal(await response.text(), data.slice(start, end + 1));
  }
});

test('out-of-bounds ranges report the object size', async () => {
  const response = await fetchVideo('bytes=10-');
  assert.equal(response.status, 416);
  assert.equal(response.headers.get('content-range'), 'bytes */10');
});

test('missing or incomplete links return no video', async () => {
  for (const file of ['sample.mp4', 'other-' + key]) {
    const response = await fetchVideo(undefined, file);
    assert.equal(response.status, 404);
    assert.equal(response.body, null);
  }
});
