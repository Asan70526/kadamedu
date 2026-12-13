import { llmsTxt } from '@/lib/site-markdown';

export async function GET() {
  return new Response(await llmsTxt(), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
