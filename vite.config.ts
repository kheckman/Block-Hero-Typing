import { defineConfig } from 'vite';
import { mkdirSync, writeFileSync } from 'node:fs';

// Dev-only helper: the game's F6 key posts camera pictures here, saved to public/cams/ for the setup screen.
export default defineConfig({
  plugins: [{
    name: 'bht-dev-shots',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__shot', (req, res) => {
        const name = new URL(req.url ?? '', 'http://x').searchParams.get('name') ?? '';
        if (req.method !== 'POST' || !/^(still|follow|pov)(_\d+)?$/.test(name)) { res.statusCode = 400; res.end(); return; }
        let body = '';
        req.on('data', (c) => { body += c; if (body.length > 5_000_000) req.destroy(); });
        req.on('end', () => {
          mkdirSync('public/cams', { recursive: true });
          writeFileSync(`public/cams/${name}.jpg`, Buffer.from(body.split(',')[1] ?? '', 'base64'));
          res.end('ok');
        });
      });
    },
  }],
});
