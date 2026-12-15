import type { APIRoute } from 'astro';

type ByteRange = { offset: number; length: number };

interface VideoBucket {
  head(key: string): Promise<{ size: number } | null>;
  get(key: string, options: { range?: ByteRange }): Promise<{ body: ReadableStream } | null>;
}

// Browsers probe the first bytes and request more when seeking. Ignore unsupported
// range formats (including multipart) and return 416 for unsatisfiable offsets.
function videoRange(header: string | null, size: number): ByteRange | undefined | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header ?? '');
  if (!match || (!match[1] && !match[2])) return undefined;

  const offset = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (offset > end) return null;
  return { offset, length: end - offset + 1 };
}

// The private R2 key is the share link. Generate a fresh 128-bit random suffix
// for each upload and never publish the key in the site, sitemap or repository.
export const GET: APIRoute = async ({ request, params, locals }) => {
  const headers = new Headers({
    'cache-control': 'private, no-store',
    'x-robots-tag': 'noindex, nofollow, noarchive',
    'referrer-policy': 'no-referrer',
  });
  const file = params.file;
  const bucket = (locals as any).runtime?.env?.UNLISTED_VIDEOS as VideoBucket | undefined;
  const missing = () => new Response(null, { status: 404, headers });
  if (!bucket || !file || !/^[a-z0-9-]+-[a-f0-9]{32}\.(mp4|jpg)$/.test(file)) return missing();

  const info = await bucket.head(file);
  if (!info) return missing();
  const { size } = info;
  headers.set('accept-ranges', 'bytes');
  const head = request.method === 'HEAD';
  const range = head ? undefined : videoRange(request.headers.get('range'), size);
  if (range === null) {
    headers.set('content-range', `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }

  const video = head ? null : await bucket.get(file, { range });
  if (!head && !video) return missing();
  headers.set('content-type', file.endsWith('.jpg') ? 'image/jpeg' : 'video/mp4');
  headers.set('content-disposition', 'inline');
  headers.set('content-length', String(range?.length ?? size));
  if (range) {
    headers.set('content-range', `bytes ${range.offset}-${range.offset + range.length - 1}/${size}`);
  }
  return new Response(video?.body ?? null, { status: range ? 206 : 200, headers });
};

export const HEAD = GET;
