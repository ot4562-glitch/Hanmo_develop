// 현행 반응속도 측정 코어의 합성 회귀 테스트(#139). 측정 규칙과 화면 문구는 바꾸지 않습니다.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initialReactionState,reactionStep,saveProfile,profileFromSamples,readProfile,REACTION_KEY,REACTION_COUNT} from '../js/reaction-profile.mjs';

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
