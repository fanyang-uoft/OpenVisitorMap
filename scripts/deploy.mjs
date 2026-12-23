import { existsSync } from 'node:fs';
import { build, publishButton, publishUnbound, checkWebTemplate, read, template } from './release.mjs';
import { takeDeployment, withSecret } from './predeploy.mjs';

// A Git import passes build secrets. The Cloudflare button supplies runtime
// bindings itself and may already have provisioned the D1 database.
try {
  if (process.argv.length !== 2 || process.env.WORKERS_CI !== '1')
    throw new Error(
      'For a hosted deployment use Cloudflare Workers Builds. For local checks run npm run check.',
    );
  const config = read(template);
  const fromBuild = ['WEBSITE_URL', 'ADMIN_EMAIL', 'ADMIN_PASSWORD'].some((k) => k in process.env);
  if (fromBuild) {
    checkWebTemplate(config);
    const settings = await takeDeployment(process.env);
    build();
    withSecret(settings, (file) => publishUnbound(config, ['--secrets-file', file]));
  } else {
    if (!existsSync('app-dist/index.html') || !existsSync('.wrangler/ovm/app-admin.js')) build();
    publishButton();
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
