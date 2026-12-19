import { markdownForPath } from '@/lib/site-markdown';

/** Target of the proxy rewrite for `Accept: text/markdown` requests. */
export async function GET(request: Request) {
  const path =
    request.headers.get('x-markdown-path') || new URL(request.url).searchParams.get('path') || '/ru';
  const body = await markdownForPath(path);
  return new Response(body, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': 'public, max-age=600',
      Vary: 'Accept',
      'X-Markdown-Tokens': String(Math.ceil(body.length / 4)),
    },
  });
}
