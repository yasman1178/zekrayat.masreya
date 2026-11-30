import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createApiApp, dispatchScheduleWebhook } from './server/app.ts';
import { RADIO_SERIES_CATALOG } from './server/catalogData.ts';
import { resolveSeriesArchiveLinks } from './server/archiveResolver.ts';
import { getSchedules } from './server/store.ts';

const PORT = 3000;

async function startServer() {
  const app = createApiApp();

  setInterval(async () => {
    const now = Date.now();
    const all = getSchedules();
    for (const item of all) {
      if (item.status === 'scheduled' && item.webhookUrl && new Date(item.scheduledAt).getTime() <= now) {
        await dispatchScheduleWebhook(item);
      }
    }
  }, 30000);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Radio Drama Studio server running on http://localhost:${PORT}`);
    Promise.all(RADIO_SERIES_CATALOG.map((s) => resolveSeriesArchiveLinks(s.id, false))).catch(
      () => {}
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
