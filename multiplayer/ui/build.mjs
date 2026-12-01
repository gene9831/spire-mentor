import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {cp, mkdir} from 'node:fs/promises';
const ui=path.dirname(fileURLToPath(import.meta.url));
const upstream=path.resolve(ui,'../../sts2-pycli/web');
const modules=path.join(upstream,'node_modules');
const outDir=path.resolve(ui,'../public');
const {build}=await import(pathToFileURL(path.join(modules,'vite/dist/node/index.js')));
await build({
  root:ui,configFile:false,publicDir:false,
  resolve:{alias:{'@upstream':path.join(upstream,'src'),react:path.join(modules,'react'),'react-dom':path.join(modules,'react-dom')}},
  esbuild:{jsx:'automatic'},define:{'import.meta.env.VITE_WORKBENCH_MODE':JSON.stringify('server')},
  plugins:[{name:'room-server-transport',enforce:'pre',resolveId(source,importer){
    if(importer&&source.startsWith('.')&&path.resolve(path.dirname(importer),source)===path.join(upstream,'src/transport'))return path.join(ui,'httpTransport.ts');
  }}],
  worker:{format:'es'},
  build:{outDir,emptyOutDir:true,assetsDir:'client',chunkSizeWarningLimit:1600},
});
for(const name of ['fonts','favicon.svg','sfx_map.json','card_text.json','glossary.json','zh']){
  await cp(path.join(upstream,'public',name),path.join(outDir,name),{recursive:true});
}
await mkdir(path.join(outDir,'assets'),{recursive:true});
