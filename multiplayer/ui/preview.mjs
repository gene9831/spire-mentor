import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const vite = path.join(here, '../../sts2-pycli/web/node_modules/vite/dist/node/index.js');
const {preview} = await import(pathToFileURL(vite));
const proxy = {'/api': {target: 'http://127.0.0.1:' + (process.env.PORT || '3000'), changeOrigin: false}};
if (process.env.ART_ORIGIN) {
  const target = new URL(process.env.ART_ORIGIN).origin;
  proxy['/assets'] = {target, changeOrigin: true};
  proxy['/wb-art-list.json'] = {target, changeOrigin: true};
}
const server = await preview({
  root: here, configFile: false, publicDir: false, appType: 'mpa',
  build: {outDir: path.join(here, '../public')},
  preview: {host: '127.0.0.1', port: Number(process.env.PREVIEW_PORT || 4173), strictPort: true, proxy},
});
server.printUrls();
