import { appendFileSync } from 'node:fs';
import { deployFork } from './fork.mjs';

try {
  const url = await deployFork(process.env);
  if (url)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      '[Open your map](' + url + ') → **Login** → **Copy embed code**\n',
    );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
