// Debug: node trailer/eval.mjs '<expression using T = window.__trailer>' [aspect]
import { startServer, openPage } from './lib.mjs';
const expr = process.argv[2];
const aspect = process.argv[3] ?? '16x9';
const { server, url } = await startServer(5197);
const { browser, page } = await openPage(url, aspect);
const r = await page.evaluate(`(async () => { const T = window.__trailer; return (${expr}); })()`);
console.log(JSON.stringify(r, null, 0).replace(/\},\{/g, '},\n{'));
await browser.close();
await server.close();
