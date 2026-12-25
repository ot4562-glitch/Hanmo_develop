import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildPublicSnapshot,assertPublicSnapshot,metadataRowSha256} from '../js/academic/core/public-data/public-snapshot.mjs';

// #44 공개판 생성·검사. 모든 공지·매니페스트는 가상 자료이며 실제 학교 공지나 검수 기록이 아니다.
const AS_OF='2026-12-22T12:00:00+09:00';
const rows=[
 {id:'N2',title:'가상 휴학 신청 안내',category:'STATUS'},
 {id:'N1',title:'가상 수강신청 일정 안내',category:'COURSE'},
];
const manifest=(listed=rows,patch={})=>({snapshotId:'SYN-SNAP-1',policyVersion:'SYN-POLICY-1',
 builtAt:'2026-12-21T09:00:00+09:00',observedFrom:'2026-12-01T00:00:00+09:00',observedTo:'2026-12-21T00:00:00+09:00',
 entries:listed.map(r=>({id:r.id,sha256:metadataRowSha256(r)})),withdrawn:[],...patch});
const build=(input={})=>buildPublicSnapshot({kind:'notice',rows,manifest:manifest(),asOf:AS_OF,...input});

test('매니페스트와 해시가 맞는 행만 ID 순으로 담고 건수·해시를 기록한다',()=>{
 const r=build();
 assert.equal(r.status,'READY');
 assert.deepEqual(r.snapshot.rows.map(x=>x.id),['N1','N2']);
 assert.equal(r.snapshot.count,2);
 assert.match(r.snapshot.rowsSha256,/^[0-9a-f]{64}$/);
 assert.equal(assertPublicSnapshot(r.snapshot,{asOf:AS_OF,manifest:manifest()}),true);
 // 키 순서가 달라도 같은 행 해시다.
 assert.equal(metadataRowSha256({category:'COURSE',title:'가상 수강신청 일정 안내',id:'N1'}),metadataRowSha256(rows[1]));
});
test('철회 목록이 해시 일치보다 앞서고, 미등재·내용 변경·행 누락은 사유를 남기며 PARTIAL이다',()=>{
 const changed={...rows[0],title:'가상 휴학 신청 안내 변경'};
 const r=buildPublicSnapshot({kind:'notice',rows:[changed,rows[1],{id:'N3',title:'가상 장학 안내'}],
  manifest:manifest([...rows,{id:'N4',title:'가상 없는 행'}],{withdrawn:['N1']}),asOf:AS_OF});
 assert.equal(r.status,'PARTIAL');
 assert.deepEqual(r.dispositions,[
  {id:'N1',disposition:'WITHDRAWN'},{id:'N2',disposition:'HASH_MISMATCH'},
  {id:'N3',disposition:'NOT_IN_MANIFEST'},{id:'N4',disposition:'MISSING_ROW'},
 ]);
 // PARTIAL이면 발행 후보 판본 자체를 만들지 않는다.
 assert.equal(r.snapshot,null);
 // 철회만 있는 경우는 정상 완료로 본다.
 assert.equal(build({manifest:manifest(rows,{withdrawn:['N1']})}).status,'READY');
});
test('매니페스트 시간 순서: 관측 시작 ≤ 끝 ≤ 생성 ≤ 기준 시각',()=>{
 assert.throws(()=>build({manifest:manifest(rows,{observedFrom:'2026-12-22T00:00:00+09:00'})}),/observedFrom is after observedTo/);
 assert.throws(()=>build({manifest:manifest(rows,{observedTo:'2026-12-21T10:00:00+09:00'})}),/observedTo is after builtAt/);
 assert.throws(()=>build({manifest:manifest(rows,{builtAt:'2026-12-23T00:00:00+09:00',observedTo:'2026-12-22T00:00:00+09:00'})}),/builtAt is after asOf/);
 assert.throws(()=>build({asOf:'2026-12-22'}),/asOf/);
});
test('매니페스트 형식 오류와 금지·잘못된 행은 공개판을 만들지 않는다',()=>{
 assert.throws(()=>build({manifest:manifest(rows,{snapshotId:'bad id'})}),/snapshotId/);
 assert.throws(()=>build({manifest:{...manifest(),entries:[...manifest().entries,manifest().entries[0]]}}),/duplicate manifest entry/);
 assert.throws(()=>build({manifest:manifest(rows,{entries:[{id:'N1',sha256:'xyz'}]})}),/sha256/);
 assert.throws(()=>build({rows:[...rows,{id:'N9',title:'가상',body:'본문'}]}),/Unsupported metadata field/);
 assert.throws(()=>build({rows:[...rows,{...rows[0]}]}),/duplicate/);
 assert.throws(()=>build({kind:'faq'}),/kind/);
});
test('공개판 검사는 누락·추가 키, 건수·해시 위조, 중복 행, 정렬·시간 순서 위반을 거부한다',()=>{
 const {snapshot}=build();
 const ok=s=>assertPublicSnapshot(s,{asOf:AS_OF,manifest:manifest()});
 assert.throws(()=>ok({rows:[]}),/MISSING_KEY snapshotId/);
 assert.throws(()=>ok({...snapshot,faq:[]}),/UNKNOWN_KEY faq/);
 assert.throws(()=>ok({...snapshot,count:5}),/COUNT_MISMATCH/);
 assert.throws(()=>ok({...snapshot,rowsSha256:'0'.repeat(64)}),/ROWS_SHA256_MISMATCH/);
 const dup=[snapshot.rows[0],snapshot.rows[0]];
 assert.throws(()=>ok({...snapshot,rows:dup,count:2}),/rows: Invalid or duplicate metadata/);
 const reversed=[...snapshot.rows].reverse();
 assert.throws(()=>ok({...snapshot,rows:reversed}),/sorted/);
 assert.throws(()=>assertPublicSnapshot(snapshot,{asOf:'2026-12-20T00:00:00+09:00',manifest:manifest()}),/time order/);
 assert.throws(()=>ok({...snapshot,rows:[{...snapshot.rows[0],instructor:'가상'}],count:1}),/Unsupported metadata field/);
 assert.throws(()=>ok([]),/not an object/);
});
test('오류 메시지에는 행의 값이 들어가지 않는다',()=>{
 const {snapshot}=build();
 const secret='가상비밀값123';
 assert.throws(()=>assertPublicSnapshot({...snapshot,rows:[{id:'N1',title:'가상 안내',memo:secret}],count:1},{asOf:AS_OF,manifest:manifest()}),
  error=>error instanceof RangeError&&!error.message.includes(secret));
});

// #145 리뷰(2026-12-22) 회귀: 누락 행 판본과 실제 달력에 없는 관측일.
test('발행 검사는 현재 매니페스트와 직접 대조해 누락·추가·변경·철회 행이 있는 판본을 거부한다',()=>{
 const {snapshot}=build();
 // 리뷰 재현: 매니페스트에 N1·N2를 등재하고 입력에서 N2를 빼면 PARTIAL이고 판본도 없다.
 const partial=build({rows:[rows[1]]});
 assert.equal(partial.status,'PARTIAL');
 assert.equal(partial.snapshot,null);
 // 다른 경로로 만든 N1만 담긴 판본(건수·해시는 자기 일치)도 현재 매니페스트 대조에서 거부된다.
 const only={...snapshot,rows:[snapshot.rows[0]],count:1};
 only.rowsSha256=buildPublicSnapshot({kind:'notice',rows:[rows[1]],manifest:manifest([rows[1]]),asOf:AS_OF}).snapshot.rowsSha256;
 assert.throws(()=>assertPublicSnapshot(only,{asOf:AS_OF,manifest:manifest()}),/INCOMPLETE missing=1 extra=0 hashMismatch=0/);
 // 발행 시점에 N2가 철회되면 기존 완전 판본도 거부된다(extra).
 assert.throws(()=>assertPublicSnapshot(snapshot,{asOf:AS_OF,manifest:manifest(rows,{withdrawn:['N2']})}),/INCOMPLETE missing=0 extra=1/);
 // 매니페스트의 해시가 바뀐 경우.
 const changed=[rows[0],{...rows[1],title:'가상 수강신청 일정 변경 안내'}];
 assert.throws(()=>assertPublicSnapshot(snapshot,{asOf:AS_OF,manifest:manifest(changed)}),/hashMismatch=1/);
 // 판본 머리값이 매니페스트와 다른 경우와 매니페스트 없이 호출한 경우.
 assert.throws(()=>assertPublicSnapshot(snapshot,{asOf:AS_OF,manifest:manifest(rows,{snapshotId:'SYN-SNAP-2'})}),/snapshotId differs from manifest/);
 assert.throws(()=>assertPublicSnapshot(snapshot,/** @type {any} */({asOf:AS_OF})),/manifest must be an object/);
});
test('존재하지 않는 달력일·시각·시간대는 생성과 발행 검사 모두에서 거부한다',()=>{
 for(const bad of ['2026-02-30T00:00:00Z','2026-04-31T00:00:00+09:00','2026-02-29T00:00:00Z','2100-02-29T00:00:00Z',
  '2026-13-01T00:00:00Z','2026-12-00T00:00:00Z','2026-12-01T24:00:00Z','2026-12-01T00:60:00Z','2026-12-01T00:00:00+24:00']){
  assert.throws(()=>build({manifest:manifest(rows,{observedFrom:bad})}),/valid ISO datetime/,bad);
 }
 // 윤년 2월 29일은 허용한다(2000년은 400의 배수 윤년).
 for(const ok of ['2024-02-29T00:00:00Z','2000-02-29T00:00:00Z'])
  assert.equal(build({manifest:manifest(rows,{observedFrom:ok})}).status,'READY',ok);
 // 리뷰 재현: 3월로 넘어가는 관측일을 넣은 판본도 발행 검사에서 거부된다.
 const {snapshot}=build();
 assert.throws(()=>assertPublicSnapshot({...snapshot,observedFrom:'2026-02-30T00:00:00Z'},{asOf:AS_OF,manifest:manifest()}),/valid ISO datetime/);
});
