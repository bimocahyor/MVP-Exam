import { DurableObject } from 'cloudflare:workers';
import { handleAsNodeRequest } from 'cloudflare:node';
import serverCore from './server-core.cjs';
import sqliteAdapter from './durable-sqlite.cjs';

const { createApplication } = serverCore;
const { createDurableSqlite } = sqliteAdapter;
const API_PORT = 8788;
const MAINTENANCE_INTERVAL_MS = 15_000;

export class ExamGuardDatabase extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.database = createDurableSqlite(ctx.storage.sql, ctx.storage);
    this.application = createApplication(this.database, env);
    this.httpServer = this.application.app.listen(API_PORT);
    this.runMaintenance = this.application.runMaintenance;
    this.hasActiveSessions = this.application.hasActiveSessions;
  }

  async fetch(request) {
    const response = await handleAsNodeRequest(API_PORT, request);

    // Schedule maintenance only while an exam session is active. Avoid writing
    // a new alarm on every API request (alarms count toward free SQL writes).
    if (this.hasActiveSessions() && !(await this.ctx.storage.getAlarm())) {
      await this.ctx.storage.setAlarm(Date.now() + MAINTENANCE_INTERVAL_MS);
    }
    return response;
  }

  async alarm() {
    try {
      this.runMaintenance();
    } finally {
      if (this.hasActiveSessions()) {
        await this.ctx.storage.setAlarm(Date.now() + MAINTENANCE_INTERVAL_MS);
      }
    }
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    const id = env.EXAMGUARD.idFromName('examguard-primary');
    return env.EXAMGUARD.get(id).fetch(request);
  }
};
