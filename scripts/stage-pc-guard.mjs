import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {transform} from 'esbuild';

export async function stagePcGuard(root,dist,publicAssets){
  // The device guard must run before painting or interacting with page content.
  const pcGuardPath='js/pc-only.js';
  if(!publicAssets.includes(pcGuardPath))throw Error('Missing public PC device guard');
  const {code:pcGuard}=await transform(await readFile(join(root,pcGuardPath),'utf8'),{
    minify:true,legalComments:'inline',sourcefile:pcGuardPath,
  });
  if (/<\/script/i.test(pcGuard))throw Error('Invalid inline device guard');
  const guardedPagePaths=['index.html',...publicAssets.filter(path=>path.startsWith('html/')&&path.endsWith('.html')&&path!=='html/pc-only.html')];
  await Promise.all(guardedPagePaths.map(async path=>{
    const target=join(dist,path);
    const html=await readFile(target,'utf8');
    const guardTag=/<script src="(\.\.?\/js\/pc-only\.js)"><\/script>/;
    const charsetTag=/<meta charset=["']utf-8["']\s*\/?>/i;
    const charset=html.match(charsetTag)?.[0];
    if(!charset||!guardTag.test(html))throw Error('Missing encoding or PC device guard: '+path);
    // Put the charset before the script so charset sniffing still finds it in the first 1024 bytes.
    const guarded=html.replace(charsetTag,'').replace(guardTag,(_,source)=>
      charset+'\n  <script data-hanmo-source="'+source+'">'+pcGuard.trim()+'</script>');
    await writeFile(target,guarded);
  }));
}
