import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {cp,mkdtemp,readdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

async function previewFixture(t){
  const project=await mkdtemp(join(tmpdir(),'hanmo-serve-'));
  t.after(()=>rm(project,{recursive:true,force:true}));
  for(const name of ['scripts','dist']){
    await cp(new URL(`../${name}/`,import.meta.url),join(project,name),{recursive:true});
  }
  return project;
}

function startPreview(project,signal){
  const child=spawn(process.execPath,['scripts/serve-static.mjs'],{
    cwd:project,env:{...process.env,PORT:'0'},stdio:['ignore','pipe','pipe'],signal,
  });
  let errors='';
  child.stderr.setEncoding('utf8').on('data',chunk=>{errors+=chunk;});
  const closed=once(child,'close').then(([code])=>({code,errors}));
  let output='';
  const listening=new Promise(resolve=>{
    child.stdout.setEncoding('utf8').on('data',chunk=>{
      output+=chunk;
      const match=output.match(/http:\/\/127\.0\.0\.1:\d+\r?\n/);
      if(match)resolve(match[0].trim());
    });
  });
  return {child,closed,listening};
}

const stalePath='data/previous-public-snapshot.json';
const restoredHtmlPath='html/restored-academic.html';
const configPath='data/academic-source-config.json';
const probePath='data/network-probe.txt';
const disabledConfig=JSON.stringify({schemaVersion:1,mode:'disabled'});
const activeConfig=JSON.stringify({schemaVersion:1,mode:'enabled'});
const alteredProbe='HANMO-CDN-NETWORK-PROBE v1 - altered after preview validation.\n';

test('미리보기는 시작 후 복원된 판본과 활성 설정의 GET·HEAD를 차단한다',{timeout:15000},async t=>{
  const project=await previewFixture(t);
  const {child,closed,listening}=startPreview(project,t.signal);
  try{
    const origin=await Promise.race([
      listening,closed.then(({errors})=>assert.fail('미리보기 시작 실패: '+errors)),
    ]);
    const home=await fetch(origin,{signal:t.signal});
    assert.equal(home.status,200);
    await home.text();
    const config=await fetch(`${origin}/${configPath}`,{signal:t.signal});
    assert.equal(config.headers.get('cache-control'),'no-store');
    assert.deepEqual(await config.json(),{schemaVersion:1,mode:'disabled'});

    await writeFile(join(project,'dist',stalePath),'{}');
    await writeFile(join(project,'dist',restoredHtmlPath),'<!doctype html><title>restored</title>');
    await writeFile(join(project,'dist',configPath),activeConfig);
    await writeFile(join(project,'dist',probePath),alteredProbe);
    for(const method of ['GET','HEAD']){
      for(const path of [stalePath,restoredHtmlPath,configPath,probePath]){
        const response=await fetch(`${origin}/${path}`,{method,signal:t.signal});
        assert.equal(response.status,404,`${method} ${path}`);
        await response.text();
      }
    }
  }finally{
    child.kill();
    await closed;
  }
});

test('복원된 판본 또는 활성 설정이 있으면 미리보기가 시작되지 않는다',{timeout:15000},async t=>{
  const project=await previewFixture(t);
  for(const [path,contents,error,restore] of [
    [stalePath,'{}',/Unexpected staged asset data\/previous-public-snapshot\.json/,null],
    [restoredHtmlPath,'<!doctype html><title>restored</title>',/Unexpected staged asset html\/restored-academic\.html/,null],
    [configPath,activeConfig,/비활성 학사자료 설정만 허용/,disabledConfig],
    [probePath,alteredProbe,/검증된 합성 네트워크 시험 파일이 아닙니다/,null],
  ]){
    const file=join(project,'dist',path);
    await writeFile(file,contents);
    const {child,closed,listening}=startPreview(project,t.signal);
    try{
      const result=await Promise.race([closed,listening.then(()=>assert.fail('미리보기가 시작됐습니다'))]);
      assert.equal(result.code,1);
      assert.match(result.errors,error);
    }finally{
      child.kill();
      await closed;
    }
    if(restore===null)await rm(file);
    else await writeFile(file,restore);
  }
});

test('페이지는 UTF-8 선언 다음에 기기 판정을 실행한다',async()=>{
  const dist=new URL('../dist/',import.meta.url);
  const pages=['index.html',...(await readdir(new URL('html/',dist))).filter(name=>name.endsWith('.html')).map(name=>'html/'+name)];
  for(const page of pages){
    const html=await readFile(new URL(page,dist),'utf8');
    if(page==='html/pc-only.html'){
      assert.doesNotMatch(html,/data-hanmo-source=|<script src="[^"]*pc-only\.js"/);
      continue;
    }
    const charset=html.search(/<meta charset=/i);
    assert.ok(charset>=0&&Buffer.byteLength(html.slice(0,charset))<1024,page);
    const inline=html.indexOf('<script data-hanmo-source=');
    assert.ok(inline>charset&&inline===html.indexOf('<script'),page);
    assert.match(html.slice(inline),page==='index.html'
      ?/^<script data-hanmo-source="\.\/js\/pc-only\.js">/
      :/^<script data-hanmo-source="\.\.\/js\/pc-only\.js">/);
    assert.doesNotMatch(html,/<script src="[^"]*pc-only\.js"/);
  }
});
