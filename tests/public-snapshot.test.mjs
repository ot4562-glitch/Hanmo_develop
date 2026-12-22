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
 assert.equal(assertPublicSnapshot(r.snapshot,{asOf:AS_OF}),true);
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
 assert.deepEqual(r.snapshot.rows,[]);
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
 const ok=s=>assertPublicSnapshot(s,{asOf:AS_OF});
 assert.throws(()=>ok({rows:[]}),/MISSING_KEY snapshotId/);
 assert.throws(()=>ok({...snapshot,faq:[]}),/UNKNOWN_KEY faq/);
 assert.throws(()=>ok({...snapshot,count:5}),/COUNT_MISMATCH/);
 assert.throws(()=>ok({...snapshot,rowsSha256:'0'.repeat(64)}),/ROWS_SHA256_MISMATCH/);
 const dup=[snapshot.rows[0],snapshot.rows[0]];
 assert.throws(()=>ok({...snapshot,rows:dup,count:2}),/rows: Invalid or duplicate metadata/);
 const reversed=[...snapshot.rows].reverse();
 assert.throws(()=>ok({...snapshot,rows:reversed}),/sorted/);
 assert.throws(()=>assertPublicSnapshot(snapshot,{asOf:'2026-12-20T00:00:00+09:00'}),/time order/);
 assert.throws(()=>ok({...snapshot,rows:[{...snapshot.rows[0],instructor:'가상'}],count:1}),/Unsupported metadata field/);
 assert.throws(()=>ok([]),/not an object/);
});
test('오류 메시지에는 행의 값이 들어가지 않는다',()=>{
 const {snapshot}=build();
 const secret='가상비밀값123';
 assert.throws(()=>assertPublicSnapshot({...snapshot,rows:[{id:'N1',title:'가상 안내',memo:secret}],count:1},{asOf:AS_OF}),
  error=>error instanceof RangeError&&!error.message.includes(secret));
});
