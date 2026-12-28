/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { WORKER_CRON_JOBS } from '../src/scheduler.js';

interface CronManifestJob {
  name: string;
  cronExpression: string;
  timezone: string;
  httpRequest: {
    url: string;
  };
}

interface CronManifest {
  jobs: CronManifestJob[];
}

describe('vipaa-worker cron manifest alignment', () => {
  it('matches deploy/vipaa-worker/cron-jobs.sample.json 1:1', () => {
    const manifestPath = path.resolve(
      __dirname,
      '../../deploy/vipaa-worker/cron-jobs.sample.json',
    );
    const manifest = JSON.parse(
      fs.readFileSync(manifestPath, 'utf8'),
    ) as CronManifest;

    expect(manifest.jobs).toHaveLength(WORKER_CRON_JOBS.length);

    for (const spec of WORKER_CRON_JOBS) {
      const matched = manifest.jobs.find((job) => job.name === spec.jobKey);
      expect(matched).toBeDefined();
      expect(matched?.cronExpression).toBe(spec.cronExpression);
      expect(matched?.timezone).toBe('Asia/Shanghai');
      expect(spec.timezone).toBe('Asia/Shanghai');
      expect(matched?.httpRequest.url.endsWith(spec.routePath)).toBe(true);
    }

    const specKeys = WORKER_CRON_JOBS.map((job) => job.jobKey).sort();
    const manifestKeys = manifest.jobs.map((job) => job.name).sort();
    expect(manifestKeys).toEqual(specKeys);
  });
});
