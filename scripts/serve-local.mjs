import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 8080);
const page = { file: 'index.html', type: 'text/html' };
const files = new Map([
  ['/', page],
  ['/index.html', page],
  ['/backend.js', { file: 'backend.js', type: 'text/javascript' }],
  ['/supabase-config.js', { file: 'supabase-config.js', type: 'text/javascript' }],
]);

const server = createServer(async (request, response) => {
  const asset = files.get(request.url.split('?')[0]);
  if (!asset || !['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(404).end();
    return;
  }

  try {
    const contents = await readFile(new URL(`../${asset.file}`, import.meta.url));
    response.writeHead(200, {
      'Content-Type': `${asset.type}; charset=utf-8`,
      'Cache-Control': 'no-store',
    });
    response.end(request.method === 'HEAD' ? undefined : contents);
  } catch (error) {
    console.error(error.message);
    response.writeHead(500).end();
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`7Tcc is running at http://localhost:${server.address().port}/`);
});
