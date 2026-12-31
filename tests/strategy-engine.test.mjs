// 현행 전략 실험 엔진의 합성 회귀 테스트(#139). 모형·모수는 바꾸지 않고 현재 동작과 불변식만 고정합니다.
// 모든 입력은 가상 값이며 실제 학교 수강 데이터나 성공 확률이 아닙니다.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateScenario,simulate,bestOrder,wilsonInterval,runSharedQueue,serviceFinishMs,
  requestWaitMs,REQUEST_WAIT_MIN_MS,REQUEST_WAIT_MAX_EXCLUSIVE_MS,SERVER_SERVICE_MS} from '../js/strategy-engine.mjs';

/** 가상 시나리오를 만듭니다. cap·riv는 숫자 하나 또는 과목별 배열입니다. */
const scenario=(n,cap,riv,seed=7,trials=300)=>({seed,trials,startDelayMs:0,actionMs:600,jitterMs:100,
  courses:Array.from({length:n},(_,i)=>({id:'c'+i,name:'가상'+i,rank:i+1,
    capacity:Array.isArray(cap)?cap[i]:cap,rivals:Array.isArray(riv)?riv[i]:riv}))});
const accepts=input=>{try{validateScenario(input);return true;}catch{return false;}};
/** 결정적 의사난수(테스트 전용). */
const lcg=seed=>()=>((seed=(Math.imul(seed,1103515245)+12345)>>>0)/4294967296);

test('입력 경계: 정원 1~300, 경쟁자 0~200, 과목 2~8만 허용한다',()=>{
  for(const [cap,ok] of [[0,false],[1,true],[50,true],[51,true],[200,true],[300,true],[301,false]])
    assert.equal(accepts(scenario(3,cap,10)),ok,'정원 '+cap);
  for(const [riv,ok] of [[-1,false],[0,true],[200,true],[201,false]])
    assert.equal(accepts(scenario(3,50,riv)),ok,'경쟁자 '+riv);
  for(const [n,ok] of [[1,false],[2,true],[5,true],[8,true],[9,false]])
    assert.equal(accepts(scenario(n,50,10)),ok,'과목 '+n);
});
test('입력 형식 오류: 순위 중복, 과목 ID 중복, 이름 길이, 시드·반복 수·시간 범위를 거부한다',()=>{
  const dupRank=scenario(3,50,10);dupRank.courses[1].rank=1;
  const dupId=scenario(3,50,10);dupId.courses[1].id='c0';
  const longName=scenario(3,50,10);longName.courses[0].name='가'.repeat(31);
  for(const [label,input] of [['순위 중복',dupRank],['ID 중복',dupId],['이름 31자',longName],
    ['시드 음수',{...scenario(3,50,10),seed:-1}],['시드 상한 초과',{...scenario(3,50,10),seed:4294967296}],
    ['반복 99',{...scenario(3,50,10),trials:99}],['반복 5001',{...scenario(3,50,10),trials:5001}],
    ['행동 299ms',{...scenario(3,50,10),actionMs:299}],['흔들림 1501ms',{...scenario(3,50,10),jitterMs:1501}],
    ['시작 지연 5001ms',{...scenario(3,50,10),startDelayMs:5001}],['소수 정원',scenario(3,50.5,10)]])
    assert.equal(accepts(input),false,label);
  assert.equal(accepts({...scenario(3,50,10),seed:4294967295,trials:5000,actionMs:3000,jitterMs:1500,startDelayMs:5000}),true);
  const name30=scenario(3,50,10);name30.courses[0].name='가'.repeat(30);
  const blank=scenario(3,50,10);blank.courses[0].name='   ';
  assert.equal(accepts(name30),true,'이름 30자');
  assert.equal(accepts(blank),false,'공백 이름');
  assert.equal(accepts({...scenario(3,50,10),seed:0,trials:100,actionMs:300,jitterMs:0,startDelayMs:0}),true,'하한 경계');
});
test('같은 시드는 같은 결과이고, 입력 행 순서를 바꿔도 결과가 같다',()=>{
  const input=()=>scenario(5,[30,50,80,20,60],[60,40,120,90,30],11);
  const a=simulate(input());
  assert.deepEqual(simulate(input()),a);
  const reversed=input();reversed.courses.reverse();
  assert.deepEqual(simulate(reversed),a);
  assert.equal(a.model,'SYNTHETIC_ONLY');
});
test('확률 불변식: 0 ≤ 전체 ≤ 각 과목 ≤ 1, 기대 성공 과목 수 = 과목별 확률 합',()=>{
  for(const [n,seed] of [[3,1],[5,2],[8,3]]){
    const r=simulate(scenario(n,Array.from({length:n},(_,i)=>10+i*7),Array.from({length:n},(_,i)=>40+i*11),seed));
    const all=r.allWins/r.trials;
    assert.ok(all>=0&&all<=1,'전체 '+n);
    for(const p of r.courseSuccess)assert.ok(p>=all-1e-12&&p<=1,'과목 '+n);
    assert.ok(Math.abs(r.expectedCourses-r.courseSuccess.reduce((x,y)=>x+y,0))<1e-9,'기대 과목 수 '+n);
    assert.equal(r.order.length,n);
    assert.deepEqual([...r.ranks].sort((x,y)=>x-y),Array.from({length:n},(_,i)=>i+1));
  }
});
test('정원이 경쟁자보다 많으면 계산상 보장 [1,1], 정원=경쟁자는 보장이 아니다',()=>{
  const g=simulate(scenario(4,100,99));
  assert.equal(g.guaranteed,true);
  assert.equal(g.allWins,g.trials);
  assert.deepEqual(g.uncertainty.allWins,[1,1]);
  assert.ok(g.courseGuaranteed.every(Boolean));
  const eq=simulate(scenario(3,50,50));
  assert.equal(eq.guaranteed,false);
  // 리뷰(#148): 전체뿐 아니라 각 과목도 정원=경쟁자면 보장이 아니다(>를 >=로 바꾸는 변경을 잡는다).
  assert.ok(eq.courseGuaranteed.every(x=>x===false));
  // 보장 과목과 경쟁 과목이 섞이면 과목별로 구분한다.
  const mixed=simulate(scenario(3,[50,10,31],[50,30,30]));
  assert.deepEqual([...mixed.courseGuaranteed].sort(),[false,false,true]);
  // 경쟁자 0명도 보장이다.
  assert.equal(simulate(scenario(2,1,0)).guaranteed,true);
});
test('Wilson 95% 구간: 표본 비율 포함, 0·1 끝값 고정, 가정별 범위가 기준 결과를 포함한다',()=>{
  assert.deepEqual(wilsonInterval(0,1000).map(x=>Math.round(x*1e5)/1e5),[0,0.00383]);
  assert.equal(wilsonInterval(1000,1000)[1],1);
  assert.ok(wilsonInterval(1000,1000)[0]>0.996);
  const r=simulate(scenario(5,[30,50,80,20,60],[60,40,120,90,30],11));
  const p=r.allWins/r.trials,[lo,hi]=r.uncertainty.allWins;
  assert.ok(lo<=p&&p<=hi);
  assert.equal(r.uncertainty.method,'WILSON_95_SAMPLING_ONLY');
  assert.ok(r.uncertainty.assumptionRange.min<=p&&p<=r.uncertainty.assumptionRange.max);
  r.uncertainty.courseAssumptionRange.forEach(([a,b],slot)=>assert.ok(a<=r.courseSuccess[slot]&&r.courseSuccess[slot]<=b,'과목 '+slot));
});
test('추천 순서(bestOrder)는 무작위 2~6과목 표에서 완전탐색 최댓값과 같다',()=>{
  const rnd=lcg(20261227);
  /** @param {number[]} items */
  const perms=items=>items.length<=1?[items]:items.flatMap((x,i)=>perms(items.filter((_,j)=>j!==i)).map(r=>[x,...r]));
  for(let rep=0;rep<40;rep++){
    const n=2+(rep%5);
    const w=Array.from({length:n},()=>1+rnd()*9);
    const pr=Array.from({length:n},()=>Array.from({length:n},()=>rnd()));
    const score=order=>order.reduce((t,c,slot)=>t+w[c]*pr[c][slot],0);
    const best=Math.max(...perms([...Array(n).keys()]).map(score));
    const got=bestOrder(w,pr);
    assert.ok(Math.abs(score(got)-best)<1e-9,'표 '+rep);
    assert.deepEqual([...got].sort((a,b)=>a-b),[...Array(n).keys()]);
  }
});
test('처리율 경계: 개장 20ms → 회복 12.5ms → 정상 10ms, 경계를 걸치면 작업량을 나눠 적분한다',()=>{
  const cases=[[0,20],[1980,2000],[1990,2006.25],[2000,2012.5],[4987.5,5000],[4995,5006],[5000,5010],[9000,9010]];
  for(const [start,finish] of cases)assert.ok(Math.abs(serviceFinishMs(start)-finish)<1e-9,'시작 '+start);
  // 처리 완료 시각은 시작 시각에 대해 연속이고 단조 증가한다.
  let prev=-Infinity;
  for(let t=0;t<=6000;t+=0.5){
    const f=serviceFinishMs(t);
    assert.ok(f>prev&&f>t,'단조 '+t);
    if(t>0)assert.ok(Math.abs(f-serviceFinishMs(t-1e-6))<1e-3,'연속 '+t);
    prev=f;
  }
  assert.equal(SERVER_SERVICE_MS,10);
});
test('가상 대기 시간은 1000~3000ms 정수이고 양 끝을 포함한다',()=>{
  assert.equal(requestWaitMs(0),REQUEST_WAIT_MIN_MS);
  assert.equal(requestWaitMs(0.9999999),REQUEST_WAIT_MAX_EXCLUSIVE_MS-1);
  for(const u of [0.1,0.5,0.75])assert.ok(Number.isInteger(requestWaitMs(u)));
});

/** 독립 FCFS 기준 구현: 매 단계 대기 중인 요청을 선형 탐색해 (도착, ID)가 가장 이른 것을 처리한다. */
function referenceQueue(agents){
  const events=[];
  const pending=agents.filter(a=>a.actions.length).map(agent=>({agent,slot:0,arrival:agent.startMs+agent.actions[0]}));
  let available=0;
  while(pending.length){
    let k=0;
    for(let i=1;i<pending.length;i++){
      const a=pending[i],b=pending[k];
      if(a.arrival<b.arrival||(a.arrival===b.arrival&&a.agent.id<b.agent.id))k=i;
    }
    const node=pending[k],start=Math.max(node.arrival,available),processed=serviceFinishMs(start);
    const reply=Math.max(processed,start+node.agent.delays[node.slot]);
    available=processed;
    events.push([node.agent.id,node.slot,node.arrival,start,processed,reply]);
    node.slot++;
    if(node.slot<node.agent.actions.length)node.arrival=reply+node.agent.actions[node.slot];
    else pending.splice(k,1);
  }
  return events;
}
const randomAgents=(rnd,count,maxActions)=>Array.from({length:count},(_,id)=>{
  const k=Math.floor(rnd()*(maxActions+1));
  return {id,startMs:Math.floor(rnd()*4)*250,courses:[],
    actions:Array.from({length:k},()=>Math.floor(rnd()*6)*50),
    delays:Array.from({length:k},()=>requestWaitMs(rnd()))};
});
test('공통 대기열은 독립 FCFS 기준 구현과 모든 처리 기록이 같고, 서버는 한 번에 한 요청만 처리한다',()=>{
  const rnd=lcg(139);
  for(let rep=0;rep<30;rep++){
    // 시작 시각·행동 시간을 격자로 뽑아 도착 시각 동률을 일부러 많이 만든다.
    const agents=randomAgents(rnd,2+rep%9,1+rep%5);
    const events=[];
    runSharedQueue(agents,(agent,slot,arrival,start,processed,reply)=>{events.push([agent.id,slot,arrival,start,processed,reply]);});
    assert.deepEqual(events,referenceQueue(agents),'반복 '+rep);
    // 처리 구간이 겹치지 않고, 각 참가자의 순번은 0부터 빠짐없이 증가하며 응답 전 다음 요청이 오지 않는다.
    for(let i=1;i<events.length;i++)assert.ok(events[i][3]>=events[i-1][4],'서버 점유 '+rep);
    for(const agent of agents){
      const mine=events.filter(e=>e[0]===agent.id);
      assert.deepEqual(mine.map(e=>e[1]),agent.actions.map((_,i)=>i),'목록 길이 보존 '+rep);
      for(let i=1;i<mine.length;i++)assert.ok(mine[i][2]>=mine[i-1][5],'응답 후 다음 요청 '+rep);
    }
  }
});
test('처리 중단(false)은 실제로 멈춘다: 본인 마지막 요청 뒤에 다른 요청이 남는 고정 사례',()=>{
  // 경쟁자(ID 0)는 요청이 많고 늦게 끝나며, 본인(ID 1)은 한 번만 요청해 먼저 끝난다.
  const rival={id:0,startMs:0,courses:[],actions:[100,100,100,100],delays:[1000,1000,1000,1000]};
  const player={id:1,startMs:0,courses:[],actions:[150],delays:[1000]};
  const full=[],cut=[];
  runSharedQueue([player,rival],(agent,slot)=>{full.push([agent.id,slot]);});
  runSharedQueue([player,rival],(agent,slot)=>{
    cut.push([agent.id,slot]);
    if(agent===player&&slot===player.actions.length-1)return false;
  });
  assert.deepEqual(cut.at(-1),[1,0],'마지막 처리 기록은 본인의 마지막 요청');
  assert.ok(cut.length<full.length,'중단 뒤 남은 요청은 처리하지 않음');
  assert.deepEqual(cut,full.slice(0,cut.length));
  assert.deepEqual(full,[[0,0],[1,0],[0,1],[0,2],[0,3]]);
});
test('처리 중단(false)은 그 시점까지의 기록을 바꾸지 않는다: 본인 마지막 요청 이후 생략과 끝까지 실행의 동등성',()=>{
  const rnd=lcg(20261225);
  for(let rep=0;rep<20;rep++){
    const agents=randomAgents(rnd,3+rep%6,3);
    agents[agents.length-1].actions.push(100);
    agents[agents.length-1].delays.push(1000);
    const player=agents[agents.length-1];
    const full=[];
    runSharedQueue(agents,(agent,slot,arrival,start,processed,reply)=>{full.push([agent.id,slot,arrival,start,processed,reply]);});
    const cut=[];
    runSharedQueue(agents,(agent,slot,arrival,start,processed,reply)=>{
      cut.push([agent.id,slot,arrival,start,processed,reply]);
      if(agent===player&&slot===player.actions.length-1)return false;
    });
    assert.deepEqual(cut,full.slice(0,cut.length),'접두 일치 '+rep);
    assert.deepEqual(cut.filter(e=>e[0]===player.id),full.filter(e=>e[0]===player.id),'본인 기록 동일 '+rep);
  }
});

// 리뷰(#148): 시작 지연이 0이 아닌 고정 시드 시나리오의 기준값. 모형·모수를 의도적으로 바꾸면 이 값도 함께 갱신해야 한다.
// 기준값은 main 0d0adcf 이후(#157 성능 변경 전후 동일 결과 보고) 현행 엔진에서 계산한 가상 결과이며 실제 성공 확률이 아니다.
test('고정 시드 기준값: 순서·성공 횟수·과목별 성공률·가정별 민감도·시간 요약이 바뀌지 않는다',()=>{
  const r=simulate({seed:621,trials:400,startDelayMs:150,actionMs:500,jitterMs:60,courses:[
    {id:'a',name:'가상A',rank:1,capacity:18,rivals:40},{id:'b',name:'가상B',rank:2,capacity:30,rivals:55},
    {id:'c',name:'가상C',rank:3,capacity:12,rivals:12},{id:'d',name:'가상D',rank:4,capacity:40,rivals:90},
    {id:'e',name:'가상E',rank:5,capacity:25,rivals:24}]});
  assert.deepEqual(r.order,['가상A','가상D','가상B','가상C','가상E']);
  assert.deepEqual(r.ranks,[1,4,2,3,5]);
  assert.equal(r.allWins,384);
  assert.ok(Math.abs(r.meanScore-99.01666666666667)<1e-9);
  assert.deepEqual(r.courseSuccess,[1,1,0.96,1,1]);
  assert.ok(Math.abs(r.expectedCourses-4.96)<1e-9);
  // 이 시드는 네 가지 가정의 결과가 모두 기준(384)과 달라 민감도 계산 생략·공유를 잡는다.
  assert.deepEqual(r.sensitivity,{lessOverlap:379,moreOverlap:373,synchronized:369,stableWait:357});
  assert.deepEqual(r.courseGuaranteed,[false,false,false,false,true]);
  assert.equal(r.guaranteed,false);
  assert.deepEqual(r.timing,{meanWaitMs:10946,meanQueueWaitMs:968,meanCompletionMs:13680,meanSubmissionMs:[1611,4209,6668,9159,11697]});
});
