import { createRequire } from 'node:module';
import path from 'node:path';

// Bun 1.4 treats a CommonJS entrypoint's `module.exports` as a server config.
// The compiled backend is CommonJS, so start it through this ESM wrapper.
const require = createRequire(import.meta.url);
const { startServer } = require(path.resolve('dist/api/server.js'));

startServer(parseInt(process.env.PORT || '3000', 10));

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => process.exit(0));
}
