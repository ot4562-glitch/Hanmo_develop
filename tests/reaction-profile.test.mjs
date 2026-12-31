// 현행 반응속도 측정 코어의 합성 회귀 테스트(#139). 측정 규칙과 화면 문구는 바꾸지 않습니다.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initialReactionState,reactionStep,saveProfile,profileFromSamples,readProfile,deriveActionTimes,REACTION_KEY,REACTION_COUNT,DIRECT_SUBMIT_MS} from '../js/reaction-profile.mjs';

/** 신호를 1000ms에 띄우고 ms 뒤에 입력한 결과를 돌려줍니다. */
const afterSignal=(ms,extra={})=>{
  let s=reactionStep(initialReactionState(),{type:'start'}).state;
  s=reactionStep(s,{type:'signal',at:1000}).state;
  return reactionStep(s,{type:'input',timeStamp:1000+ms,...extra});
};

test('유효 샘플은 신호 후 80~3000ms(양 끝 포함)이고, 범위 밖은 처음부터 다시 측정한다',()=>{
  for(const ms of [80,250,3000]){const r=afterSignal(ms);assert.equal(r.outcome,'SAMPLE',String(ms));assert.equal(r.sample,ms);}
  for(const ms of [79,3001]){const r=afterSignal(ms);assert.equal(r.outcome,'OUT_OF_RANGE',String(ms));assert.deepEqual(r.state,initialReactionState());}
  assert.equal(afterSignal(250.4).sample,250);
});
test('신호 전 입력과 신호 시각보다 이른 입력은 EARLY로 초기화한다',()=>{
  const waiting=reactionStep(initialReactionState(),{type:'start'}).state;
  assert.equal(reactionStep(waiting,{type:'input',timeStamp:10}).outcome,'EARLY');
  assert.equal(afterSignal(-1).outcome,'EARLY');
});
test('숨긴 탭·반복 키 입력과 측정 전·쉬는 중 입력은 무시한다',()=>{
  assert.equal(afterSignal(250,{hidden:true}).outcome,'IGNORED');
  assert.equal(afterSignal(250,{repeat:true}).outcome,'IGNORED');
  assert.equal(reactionStep(initialReactionState(),{type:'input',timeStamp:5}).outcome,'IGNORED');
  const rest=afterSignal(250).state;
  assert.equal(rest.phase,'break');
  assert.equal(reactionStep(rest,{type:'input',timeStamp:5000}).outcome,'IGNORED');
});
test('탭 숨김·취소는 모은 샘플을 버리고, 측정 전에는 무시한다',()=>{
  const rest=afterSignal(250).state;
  for(const type of ['hide','cancel']){
    const r=reactionStep(rest,{type});
    assert.equal(r.outcome,type==='hide'?'HIDDEN':'CANCELLED');
    assert.deepEqual(r.state,initialReactionState());
    assert.equal(reactionStep(initialReactionState(),{type}).outcome,'IGNORED');
  }
});
test(REACTION_COUNT+'개를 모으면 COMPLETE이고 샘플을 보존한다, 중복 시작과 잘못된 신호는 무시한다',()=>{
  let s=reactionStep(initialReactionState(),{type:'start'}).state;
  assert.equal(reactionStep(s,{type:'start'}).outcome,'IGNORED');
  assert.equal(reactionStep(s,{type:'signal',at:NaN}).outcome,'IGNORED');
  let last;
  for(let i=0;i<REACTION_COUNT;i++){
    s=reactionStep(s,{type:'signal',at:i*10000}).state;
    s=reactionStep(s,{type:'input',timeStamp:i*10000+200+i}).state;
    last=reactionStep(s,{type:'next'});
    s=last.state;
  }
  assert.equal(last.outcome,'COMPLETE');
  assert.deepEqual(s.samples,Array.from({length:REACTION_COUNT},(_,i)=>200+i));
  assert.equal(s.phase,'idle');
});
test('저장 실패는 예외 없이 false이고, 저장한 프로필을 다시 읽을 수 있다',()=>{
  assert.equal(saveProfile({setItem(){throw new Error('가상 저장 실패');}},profileFromSamples([200,210,220,230,240,250,260,270],0)),false);
  const map=new Map();
  const store={setItem:(k,v)=>map.set(k,v),getItem:k=>map.get(k)??null};
  const profile=profileFromSamples([200,210,220,230,240,250,260,270],Date.parse('2026-12-27T00:00:00Z'));
  assert.equal(saveProfile(store,profile),true);
  assert.ok(map.has(REACTION_KEY));
  assert.ok(readProfile(store,Date.parse('2026-12-27T00:01:00Z')));
});

// 리뷰(#148) 보강: 프로필 계산·읽기 검증·전략 입력 변환.
const samples=[200,210,220,230,240,250,260,270];
test('프로필은 중앙값·p90(선형 보간)·변동을 계산하고 8개 유효 샘플만 받는다',()=>{
  const p=profileFromSamples([...samples].reverse(),123);
  assert.deepEqual(p,{version:1,medianMs:235,p90Ms:263,variationMs:28,count:8,measuredAt:123});
  for(const bad of [samples.slice(1),[...samples.slice(1),79],[...samples.slice(1),3001],[...samples.slice(1),NaN]])
    assert.throws(()=>profileFromSamples(bad),RangeError);
});
test('저장된 프로필은 30일이 지나거나 미래 시각이거나 값이 맞지 않으면 읽지 않는다',()=>{
  const at=Date.parse('2026-12-01T00:00:00Z');
  const store=value=>({getItem:k=>k===REACTION_KEY?JSON.stringify(value):null});
  const p=profileFromSamples(samples,at);
  assert.ok(readProfile(store(p),at+30*86400000),'30일째는 유효');
  assert.equal(readProfile(store(p),at+30*86400000+1),null,'30일 초과');
  assert.equal(readProfile(store(p),at-1),null,'미래 측정 시각');
  for(const bad of [{...p,version:2},{...p,count:7},{...p,medianMs:79},{...p,p90Ms:p.medianMs-1},{...p,variationMs:p.variationMs+1},{...p,medianMs:235.5}])
    assert.equal(readProfile(store(bad),at+1000),null,JSON.stringify(bad));
  assert.equal(readProfile({getItem:()=>'{깨진 JSON'},at),null);
  assert.equal(readProfile({getItem:()=>{throw new Error('가상');}},at),null);
});
test('전략 입력 변환: 조작 시간 = 중앙값+직접 제출 시간(최대 3000), 변동은 40~1500ms로 제한',()=>{
  assert.throws(()=>deriveActionTimes(null),RangeError);
  assert.deepEqual(deriveActionTimes({medianMs:235,variationMs:28}),{startDelayMs:0,actionMs:235+DIRECT_SUBMIT_MS,jitterMs:40});
  assert.deepEqual(deriveActionTimes({medianMs:2900,variationMs:2000}),{startDelayMs:0,actionMs:3000,jitterMs:1500});
  assert.equal(deriveActionTimes({medianMs:300,variationMs:120.4}).jitterMs,120);
});
