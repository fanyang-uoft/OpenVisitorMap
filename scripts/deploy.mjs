import { build, publishButton } from './release.mjs';

// Existing Cloudflare button installations provide secrets at runtime.
if (process.argv.length !== 2 || process.env.WORKERS_CI !== '1')
  throw new Error('Use the Deploy map workflow in your fork. For local checks run npm run check.');
build();
publishButton();
