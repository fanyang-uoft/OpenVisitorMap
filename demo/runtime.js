import { example, instant } from './visits.js';

// esbuild injects these bindings only into the static demo bundle.
// No changes to window.fetch, the system clock or the live Worker.
const clock = () => instant;
const read = async (path) => Response.json(example(path));
export { clock as 'Date.now', read as fetch };
