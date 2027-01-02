import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assertLedgerUpdate,assertPublishable,assertPublishableFromSource,buildReviewManifest,buildReviewedSnapshot,checkReviewLedger,checkReviewManifest,NOTICE_FIELDS,
 reviewManifestSha256}
  from '../js/academic/core/public-data/review-gate.mjs';
import {assertPublicSnapshot,metadataRowSha256} from '../js/academic/core/public-data/public-snapshot.mjs';
import {searchMetadata} from '../js/academic/core/search/metadata-search.mjs';
import {searchReviewedNotices} from '../js/academic/core/public-data/reviewed-notice-reader.mjs';

// #42 발행 관문. 공지·검수·권리 기록과 주소는 모두 가상 자료입니다. 행은 이슈에 공유한 합성 예시와 같습니다.
const AS_OF='2026-12-27T12:00:00+09:00';
const rows=[
 {id:'SYN-NOTICE-001',title:'가상 수강신청 일정 안내',publishedDate:'2026-12-01',category:'COURSE',campus:'SEOUL',sourceUrl:'https://synthetic-example.hufs.ac.kr/notice/001'},
 {id:'SYN-NOTICE-002',title:'가상 휴학 신청 안내',publishedDate:'2026-12-02',category:'STATUS',campus:'GLOBAL',sourceUrl:'https://synthetic-example.hufs.ac.kr/notice/002'},
];
const entry=(row,n)=>({id:row.id,sha256:metadataRowSha256(row),fields:Object.keys(row),
 source:{url:row.sourceUrl,checkedAt:'2026-12-26T17:00:00+09:00'},rightsRecordId:'SYN-RIGHTS-1',reviewRecordId:'SYN-REVIEW-00'+n});
const review=(row,n)=>({id:'SYN-REVIEW-00'+n,entryId:row.id,sha256:metadataRowSha256(row),preparedBy:'SYN-PREPARER',reviewedBy:'SYN-REVIEWER',
 reviewedAt:'2026-12-26T19:00:00+09:00',decision:'approved'});
/** 원장이 지금의 매니페스트를 승인한 상태로 맞춘다. */
const approve=f=>{f.ledger.currentSnapshotId=f.manifest.snapshotId;f.ledger.currentManifestSha256=reviewManifestSha256(f.manifest);return f;};
/** 매번 새 객체를 만들어 시험끼리 값을 공유하지 않는다. */
const fixture=(listed=rows)=>approve({
 rows:structuredClone(listed),asOf:AS_OF,
 manifest:{schemaVersion:1,synthetic:true,snapshotId:'SYN-SNAP-1',scopePolicyVersion:'SYN-POLICY-1',observedFrom:'2026-12-01T00:00:00+09:00',
  observedTo:'2026-12-26T18:00:00+09:00',builtAt:'2026-12-27T09:00:00+09:00',expiresAt:'2027-01-03T09:00:00+09:00',entries:listed.map((r,i)=>entry(r,i+1))},
 ledger:{schemaVersion:1,synthetic:true,revision:1,policy:{current:'SYN-POLICY-1',allowedNoticeFields:[...NOTICE_FIELDS]},currentSnapshotId:null,currentManifestSha256:null,
  rights:[{id:'SYN-RIGHTS-1',scopePolicyVersion:'SYN-POLICY-1',sourceKind:'staff_email',officialConfirmed:false,scope:'공지 메타데이터 후보',status:'allowed_candidate'}],
  reviews:listed.map((r,i)=>review(r,i+1)),withdrawals:[]},
});
const withdraw=(ledger,row,sourceUrl=row.sourceUrl)=>ledger.withdrawals.push({entryId:row.id,sourceUrl,reason:'SYNTHETIC_TEST',withdrawnAt:'2026-12-27T10:00:00+09:00'});
/** 매니페스트를 바꾼 시험은 바뀐 내용이 승인된 것으로 두어, 해시 대조가 아닌 각 규칙이 막는지 확인한다. */
const rejected=(change,rule,listed)=>{
 const f=fixture(listed),before=JSON.stringify(f.manifest);change(f);
 if(JSON.stringify(f.manifest)!==before)approve(f);
 assert.throws(()=>buildReviewedSnapshot(f),rule);
};

test('검수된 두 건은 입력 순서와 무관하게 같은 공개판이 되고 검색된다',()=>{
 assert.deepEqual(rows.map(metadataRowSha256),['9f9ae89959cb0c652a37b36f1aa616f459c5dd6c3fdfc7c0e02a85d07389e4bf','e78cdbbee0bb1f296796f4015ded5eb7a03f8d1b012f16c337217166f40b25ea']);
 const snapshot=buildReviewedSnapshot(fixture());
 assert.equal(snapshot.count,2);
 assert.deepEqual(buildReviewedSnapshot({...fixture(),rows:[...rows].reverse()}),snapshot);
 assert.deepEqual(searchMetadata({kind:'notice',rows:snapshot.rows,query:'휴학'}).hits.map(r=>r.id),['SYN-NOTICE-002']);
 // 빈 판본도 정상 결과이며 오류나 미연결과 구분된다.
 assert.equal(buildReviewedSnapshot(fixture([])).count,0);
});
test('과거 공개판과 과거 매니페스트를 함께 되돌려도 최신 원장과 다르면 거부한다',()=>{
 const old=fixture(),snapshot=buildReviewedSnapshot(old),m=old.manifest;
 // 공개판 코어만으로는 서로 맞는 과거 한 쌍을 구분할 수 없다.
 assert.equal(assertPublicSnapshot(snapshot,{asOf:AS_OF,manifest:{snapshotId:m.snapshotId,policyVersion:m.scopePolicyVersion,builtAt:m.builtAt,
  observedFrom:m.observedFrom,observedTo:m.observedTo,entries:m.entries.map(({id,sha256})=>({id,sha256})),withdrawn:[]}}),true);
 const ledger=structuredClone(old.ledger);ledger.currentSnapshotId='SYN-SNAP-2';
 assert.throws(()=>assertPublishable({snapshot,manifest:m,ledger,asOf:AS_OF}),/SNAPSHOT_NOT_CURRENT/);
 ledger.currentSnapshotId=ledger.currentManifestSha256=null;
 assert.throws(()=>assertPublishable({snapshot,manifest:m,ledger,asOf:AS_OF}),/SNAPSHOT_NOT_CURRENT/);
 for(const missing of [undefined,null])
  assert.throws(()=>assertPublishable({snapshot,manifest:m,ledger:missing,asOf:AS_OF}),/ledger UNAVAILABLE/);
});
test('같은 판본 ID로 매니페스트의 행을 빼거나 필드를 바꾸면 거부한다',()=>{
 // #152 리뷰 재현: 매니페스트와 공개판에서 같은 행을 함께 빼면 남은 행의 검수 기록은 모두 맞는다.
 const approved=fixture(),reduced=approve(fixture([rows[0]])),snapshot=buildReviewedSnapshot(reduced);
 assert.equal(reduced.manifest.snapshotId,approved.manifest.snapshotId);
 assert.throws(()=>assertPublishable({snapshot,manifest:reduced.manifest,ledger:approved.ledger,asOf:AS_OF}),/NOT_APPROVED_CONTENT/);
 for(const change of [m=>{m.entries.pop();},m=>{m.entries.reverse();},m=>{m.entries[0].source.checkedAt='2026-12-26T16:00:00+09:00';},
  m=>{m.entries[0].source.url+='?x=1';},m=>{m.observedFrom='2026-12-02T00:00:00+09:00';},m=>{m.observedTo='2026-12-26T17:30:00+09:00';},
  m=>{m.builtAt='2026-12-27T09:30:00+09:00';},m=>{m.expiresAt='2027-12-31T00:00:00+09:00';}]){
  const f=fixture();change(f.manifest);
  f.rows=f.rows.filter(row=>f.manifest.entries.some(e=>e.id===row.id));
  assert.throws(()=>buildReviewedSnapshot(f),/NOT_APPROVED_CONTENT/,String(change));
 }
 // 키 순서만 다른 같은 매니페스트는 그대로 통과한다.
 const f=fixture();f.manifest=Object.fromEntries(Object.entries(f.manifest).reverse());
 assert.equal(buildReviewedSnapshot(f).count,2);
});
test('만료 시각에 도달했거나 지난 매니페스트는 발행하지 않는다',()=>{
 const at=asOf=>buildReviewedSnapshot({...fixture(),asOf});
 assert.equal(at('2027-01-03T08:59:59+09:00').count,2);
 // 시간대 표기가 달라도 같은 시각이면 만료로 본다.
 for(const asOf of ['2027-01-03T09:00:00+09:00','2027-01-03T00:00:00Z','2027-01-03T09:00:01+09:00'])assert.throws(()=>at(asOf),/manifest EXPIRED/,asOf);
});
test('철회한 공지는 같은 ID나 같은 원문 주소로 다시 발행할 수 없다',()=>{
 rejected(f=>withdraw(f.ledger,rows[1]),/entries\[1\] WITHDRAWN/);
 // 새 ID와 새 검수 기록을 갖춰도 원문이 같으면 거부한다. 주소 표기만 바꾼 경우도 같다.
 for(const url of ['https://synthetic-example.hufs.ac.kr/notice/002','https://SYNTHETIC-example.hufs.ac.kr/notice/002/#top']){
  const renamed={...rows[1],id:'SYN-NOTICE-003',sourceUrl:url};
  rejected(f=>withdraw(f.ledger,rows[1]),/entries\[1\] WITHDRAWN/,[rows[0],renamed]);
 }
 // 질의로 구분되는 다른 공지는 막지 않는다.
 const query=n=>({...rows[1],id:'SYN-NOTICE-Q'+n,sourceUrl:'https://synthetic-example.hufs.ac.kr/view?no='+n+'&board=1'});
 const other=fixture([query(1)]);withdraw(other.ledger,query(2));
 assert.equal(buildReviewedSnapshot(other).count,1);
 rejected(f=>withdraw(f.ledger,{id:'SYN-OLD'},'https://synthetic-example.hufs.ac.kr/view?board=1&no=1'),/WITHDRAWN/,[query(1)]);
 // 철회분을 뺀 매니페스트는 발행할 수 있다.
 const rest=fixture([rows[0]]);withdraw(rest.ledger,rows[1]);
 assert.equal(buildReviewedSnapshot(rest).count,1);
});
test('정책판본·권리 판단·허용 필드가 현행 원장과 다르면 거부한다',()=>{
 rejected(f=>{f.ledger.policy.current='SYN-POLICY-2';},/POLICY_NOT_CURRENT/);
 // 매니페스트만 새 정책판본으로 바꿔도 권리 판단이 이전 판본이면 막힌다.
 rejected(f=>{f.ledger.policy.current=f.manifest.scopePolicyVersion='SYN-POLICY-2';},/RIGHTS_NOT_ALLOWED/);
 for(const status of ['blocked','needs_review'])rejected(f=>{f.ledger.rights[0].status=status;},/RIGHTS_NOT_ALLOWED/);
 rejected(f=>{f.manifest.entries[0].rightsRecordId='SYN-NONE';},/RIGHTS_NOT_ALLOWED/);
 rejected(f=>{f.ledger.policy.allowedNoticeFields=NOTICE_FIELDS.filter(x=>x!=='campus');},/FIELD_NOT_ALLOWED/);
 rejected(f=>{f.ledger.policy.allowedNoticeFields.push('instructor');},/FORBIDDEN_FIELD/);
});
test('독립 검수가 없거나 내용·시각이 맞지 않으면 거부한다',()=>{
 rejected(f=>{f.manifest.entries[0].reviewRecordId='SYN-NONE';},/REVIEW_MISMATCH/);
 rejected(f=>{f.manifest.entries[0].reviewRecordId='SYN-REVIEW-002';},/REVIEW_MISMATCH/);
 rejected(f=>{f.ledger.reviews[0].sha256='0'.repeat(64);},/REVIEW_MISMATCH/);
 rejected(f=>{f.ledger.reviews[0].decision='rejected';},/REVIEW_NOT_APPROVED/);
 // 승인 뒤 같은 내용을 반려했다면 이전 승인 기록을 가리켜도 쓸 수 없다.
 rejected(f=>{f.ledger.reviews.push({...review(rows[0],9),decision:'rejected'});},/REVIEW_NOT_APPROVED/);
 rejected(f=>{f.ledger.reviews[0].reviewedBy='syn-preparer';},/NOT_INDEPENDENT/);
 rejected(f=>{f.ledger.reviews[0].reviewedAt='2026-12-26T16:59:59+09:00';},/REVIEW_TIME/);
 rejected(f=>{f.ledger.reviews[0].reviewedAt='2026-12-27T09:00:01+09:00';},/REVIEW_TIME/);
});
test('행 누락·변경·미등재와 매니페스트의 출처·필드 불일치를 거부한다',()=>{
 rejected(f=>{f.rows.pop();},/INCOMPLETE/);
 rejected(f=>{f.rows[0].title='가상 변경 안내';},/INCOMPLETE/);
 rejected(f=>{f.rows.push({...rows[0],id:'SYN-NOTICE-009'});},/INCOMPLETE/);
 rejected(f=>{f.manifest.entries[0].source.url='https://synthetic-example.hufs.ac.kr/notice/999';},/SOURCE_MISMATCH/);
 rejected(f=>{f.manifest.entries[0].fields=NOTICE_FIELDS.filter(x=>x!=='campus');},/FIELDS_MISMATCH/);
 rejected(f=>{f.asOf='2026-12-27T08:59:59+09:00';},/BUILT_AFTER_AS_OF|builtAt is after asOf/);
});
test('매니페스트와 원장의 형식 오류, 실제 자료 표시, 무효 날짜를 거부한다',()=>{
 const bad=(check,key,change,rule)=>{const v=fixture()[key];change(v);assert.throws(()=>check(v),rule);};
 const m=(change,rule)=>bad(checkReviewManifest,'manifest',change,rule),l=(change,rule)=>bad(checkReviewLedger,'ledger',change,rule);
 for(const f of [m,l]){
  f(v=>{v.synthetic=false;},/REAL_DATA_DISABLED/);f(v=>{delete v.synthetic;},/MISSING_KEY/);
  f(v=>{v.body='가상';},/UNKNOWN_KEY/);f(v=>{v.schemaVersion=2;},/SCHEMA_VERSION/);
 }
 m(v=>{v.entries[0].fields.push('instructor');},/FORBIDDEN_FIELD/);
 m(v=>{v.entries[0].fields=['id','title'];},/MISSING_REQUIRED/);
 m(v=>{v.entries[1].id=v.entries[0].id;},/entries\.id DUPLICATE/);
 m(v=>{v.entries[1].source.url=v.entries[0].source.url+'/';},/source\.url DUPLICATE/);
 m(v=>{v.entries[0].source.checkedAt='2026-12-26T18:00:01+09:00';},/CHECKED_OUTSIDE_OBSERVATION/);
 m(v=>{v.entries[0].source.url='http://synthetic-example.hufs.ac.kr/1';},/INVALID_URL/);
 m(v=>{v.observedFrom='2026-02-30T00:00:00+09:00';},/INVALID_TIME/);
 m(v=>{v.observedTo='2026-12-27T09:00:01+09:00';},/TIME_ORDER/);
 m(v=>{v.expiresAt=v.builtAt;},/TIME_ORDER/);
 m(v=>{v.expiresAt='2027-02-29T00:00:00+09:00';},/expiresAt INVALID_TIME/);
 m(v=>{delete v.expiresAt;},/MISSING_KEY/);
 l(v=>{v.currentManifestSha256=null;},/CURRENT_INCOMPLETE/);
 l(v=>{v.currentSnapshotId=null;},/CURRENT_INCOMPLETE/);
 l(v=>{v.revision=0;},/REVISION/);
 l(v=>{v.reviews[1].id=v.reviews[0].id;},/reviews\.id DUPLICATE/);
 l(v=>{v.rights.push({...v.rights[0]});},/rights\.id DUPLICATE/);
 l(v=>{v.rights[0].officialConfirmed=true;},/OFFICIAL_MISMATCH/);
 l(v=>{withdraw(v,rows[0]);delete v.withdrawals[0].sourceUrl;},/MISSING_KEY/);
});
test('원장은 다음 개정으로만 바뀌고 검수·철회 기록과 막은 권리를 되돌리지 못한다',()=>{
 const previous=fixture().ledger;withdraw(previous,rows[1]);
 const next=change=>{const v=structuredClone(previous);v.revision++;change(v);return v;};
 assert.equal(assertLedgerUpdate(previous,next(v=>withdraw(v,rows[0]))),true);
 assert.equal(assertLedgerUpdate(previous,next(v=>{v.rights[0].status='blocked';})),true);
 assert.throws(()=>assertLedgerUpdate(previous,next(v=>{v.withdrawals=[];})),/withdrawals HISTORY_CHANGED/);
 assert.throws(()=>assertLedgerUpdate(previous,next(v=>{v.withdrawals[0].sourceUrl='https://synthetic-example.hufs.ac.kr/other';})),/withdrawals HISTORY_CHANGED/);
 assert.throws(()=>assertLedgerUpdate(previous,next(v=>{v.reviews.reverse();})),/reviews HISTORY_CHANGED/);
 assert.throws(()=>assertLedgerUpdate(previous,next(v=>{v.rights=[];})),/rights HISTORY_CHANGED/);
 assert.throws(()=>assertLedgerUpdate(previous,previous),/REVISION_NOT_NEXT/);
 assert.throws(()=>assertLedgerUpdate(undefined,previous),/UNAVAILABLE/);
 assert.throws(()=>assertLedgerUpdate(previous,next(v=>{v.currentManifestSha256='0'.repeat(64);})),/SNAPSHOT_ID_REUSED/);
 assert.equal(assertLedgerUpdate(previous,next(v=>{v.retiredSnapshotIds=[v.currentSnapshotId];v.currentSnapshotId='SYN-SNAP-2';v.currentManifestSha256='0'.repeat(64);})),true);
 const blocked=next(v=>{v.rights[0].status='blocked';}),reopened=structuredClone(blocked);
 reopened.revision++;reopened.rights[0].status='allowed_candidate';
 assert.throws(()=>assertLedgerUpdate(blocked,reopened),/REOPENED/);
});
test('매니페스트와 원장의 각 값은 정해진 형식만 받는다',()=>{
 const cases={
  manifest:[checkReviewManifest,[['snapshotId','INVALID_ID'],['scopePolicyVersion','INVALID_ID'],['entries','NOT_LIST'],['entries.0','NOT_OBJECT'],
   ['entries.0.id','INVALID_ID'],['entries.0.sha256','INVALID_SHA256'],['entries.0.rightsRecordId','INVALID_ID'],['entries.0.reviewRecordId','INVALID_ID']]],
  ledger:[checkReviewLedger,[['policy.current','INVALID_ID'],['currentSnapshotId','INVALID_ID'],['currentManifestSha256','INVALID_SHA256'],['rights.0.id','INVALID_ID'],['rights.0.scopePolicyVersion','INVALID_ID'],
   ['rights.0.sourceKind','SOURCE_KIND'],['rights.0.scope','SCOPE'],['rights.0.status','STATUS'],['reviews.0.sha256','INVALID_SHA256'],['reviews.0.reviewedAt','INVALID_TIME'],
   ['reviews.0.decision','DECISION'],['withdrawals.0.entryId','INVALID_ID'],['withdrawals.0.reason','INVALID_ID'],['withdrawals.0.sourceUrl','INVALID_URL'],
   ['withdrawals.0.withdrawnAt','INVALID_TIME']]],
 };
 for(const [key,[check,paths]] of Object.entries(cases))for(const [path,rule] of paths){
  const value=fixture()[key];if(key==='ledger')withdraw(value,rows[1]);
  const steps=path.split('.'),last=steps.pop();
  // 공백만 있는 문자열은 ID·해시·시각·주소·목록 어느 쪽으로도 쓸 수 없다.
  steps.reduce((at,step)=>at[step],value)[last]=' ';
  assert.throws(()=>check(value),new RegExp(rule+'$'),key+'.'+path);
 }
 const repeated=fixture().manifest;repeated.entries[0].fields.push('title');
 assert.throws(()=>checkReviewManifest(repeated),/fields DUPLICATE/);
});
test('발행 관문은 만들어진 공개판의 내용·종류·기준 시각도 다시 검사한다',()=>{
 const f=fixture(),snapshot=buildReviewedSnapshot(f);
 const publish=(changed,asOf=AS_OF,g=f)=>assertPublishable({snapshot:changed,manifest:g.manifest,ledger:g.ledger,asOf});
 assert.equal(publish(snapshot),true);
 assert.throws(()=>publish({...snapshot,rows:[{...snapshot.rows[0],title:'가상 변조 안내'},snapshot.rows[1]]}),/Public snapshot rejected/);
 assert.throws(()=>publish({...snapshot,rows:[snapshot.rows[0]],count:1}),/Public snapshot rejected/);
 assert.throws(()=>publish(snapshot,'2026-12-27T08:59:59+09:00'),/BUILT_AFTER_AS_OF/);
 const empty=fixture([]);
 assert.throws(()=>publish({...buildReviewedSnapshot(empty),kind:'course'},AS_OF,empty),/snapshot KIND/);
});
test('원장에서 매니페스트를 만들고 원장이 새 판본을 가리킬 때만 발행된다',()=>{
 const f=fixture();f.ledger.currentSnapshotId=f.ledger.currentManifestSha256=null;
 const input=()=>({snapshotId:'SYN-SNAP-2',observedFrom:f.manifest.observedFrom,observedTo:f.manifest.observedTo,builtAt:f.manifest.builtAt,expiresAt:f.manifest.expiresAt,
  items:rows.map(row=>({row:{...row},checkedAt:'2026-12-26T17:00:00+09:00',rightsRecordId:'SYN-RIGHTS-1'})),ledger:structuredClone(f.ledger)});
 const manifest=buildReviewManifest(input());
 assert.equal(manifest.scopePolicyVersion,'SYN-POLICY-1');
 assert.deepEqual(manifest.entries.map(e=>[e.id,e.sha256,e.source.url,e.reviewRecordId]),
  rows.map((r,i)=>[r.id,metadataRowSha256(r),r.sourceUrl,'SYN-REVIEW-00'+(i+1)]));
 const reversed=input();reversed.items.reverse();
 assert.deepEqual(buildReviewManifest(reversed),manifest);
 assert.throws(()=>buildReviewedSnapshot({rows,manifest,ledger:f.ledger,asOf:AS_OF}),/SNAPSHOT_NOT_CURRENT/);
 assert.equal(buildReviewedSnapshot({rows,manifest,ledger:{...f.ledger,currentSnapshotId:'SYN-SNAP-2',currentManifestSha256:reviewManifestSha256(manifest)},asOf:AS_OF}).count,2);
 const fails=(change,rule)=>{const v=input();change(v);assert.throws(()=>buildReviewManifest(v),rule);};
 fails(v=>{v.items[0].row.title='가상 변경 안내';},/items\[0\] REVIEW_NOT_APPROVED/);
 fails(v=>{v.ledger.reviews.push({...review(rows[0],9),decision:'rejected'});},/REVIEW_NOT_APPROVED/);
 fails(v=>withdraw(v.ledger,rows[1]),/WITHDRAWN/);
 fails(v=>{v.ledger.rights[0].status='blocked';},/RIGHTS_NOT_ALLOWED/);
 fails(v=>{v.items[0].row=null;},/NOT_OBJECT/);
 fails(v=>{delete v.items[0].checkedAt;},/MISSING_KEY/);
 // 검수 기록이 있어도 기존 금지 제목 검사는 그대로 적용된다.
 fails(v=>{const row={...rows[0],title:'가상 졸업요건 안내'};v.items=[{...v.items[0],row}];v.ledger.reviews=[review(row,1)];},/RULE_OR_GRADUATION_REQUIREMENT/);
});
test('원장을 새로 읽어 대조하며 읽기 실패·빈 응답·잘못된 본문이면 발행을 막는다',async()=>{
 const f=fixture(),snapshot=buildReviewedSnapshot(f);
 const publish=readLedger=>assertPublishableFromSource({snapshot,manifest:f.manifest,asOf:AS_OF,readLedger});
 assert.equal(await publish(async()=>JSON.stringify(f.ledger)),true);
 const secret='https://가상토큰@example.invalid';
 for(const read of [async()=>{throw new Error(secret);},()=>{throw new Error(secret);},async()=>'',async()=>'null',async()=>'<html>',async()=>undefined,undefined])
  await assert.rejects(publish(read),error=>error instanceof RangeError&&/ledger UNAVAILABLE/.test(error.message)&&!error.message.includes(secret));
 // 처음 통과한 뒤 철회되면 다음 발행은 새로 읽은 원장으로 막힌다.
 withdraw(f.ledger,rows[1]);
 await assert.rejects(publish(async()=>JSON.stringify(f.ledger)),/WITHDRAWN/);
});
test('최신 원장의 철회가 이전 공개판 복원을 막고 새 판본의 화면 DTO에도 유지된다',async()=>{
 const old=fixture(),oldSnapshot=buildReviewedSnapshot(old);
 const candidate=fixture([rows[0]]);
 candidate.manifest.snapshotId='SYN-SNAP-2';
 const latest={...structuredClone(old.ledger),revision:old.ledger.revision+1,
  retiredSnapshotIds:[old.manifest.snapshotId],currentSnapshotId:candidate.manifest.snapshotId,currentManifestSha256:reviewManifestSha256(candidate.manifest)};
 withdraw(latest,rows[1]);
 assert.equal(assertLedgerUpdate(old.ledger,latest),true);
 const nextSnapshot=buildReviewedSnapshot({...candidate,ledger:latest});
 let current=old.ledger;
 const readLedger=async()=>JSON.stringify(current);
 const search=async(snapshot,manifest,query)=>{
  await assertPublishableFromSource({snapshot,manifest,asOf:AS_OF,readLedger});
  return searchReviewedNotices({snapshot,reviewManifest:manifest,withdrawals:current.withdrawals,asOf:AS_OF,query});
 };
 assert.equal((await search(oldSnapshot,old.manifest,'휴학')).hits[0]?.id,rows[1].id);
 current=latest;
 await assert.rejects(search(oldSnapshot,old.manifest,'휴학'),/SNAPSHOT_NOT_CURRENT/);
 assert.deepEqual((await search(nextSnapshot,candidate.manifest,'휴학')).hits,[]);
 assert.deepEqual((await search(nextSnapshot,candidate.manifest,'수강신청')).hits,[
  {id:rows[0].id,title:rows[0].title,publishedDate:rows[0].publishedDate,sourceUrl:rows[0].sourceUrl,type:'COURSE'}
 ]);
});
test('긴급 OFF 이후에는 같은 매니페스트로 폐기된 판본을 다시 활성화할 수 없다',()=>{
 const old=fixture();
 const off={...old.ledger,revision:2,currentSnapshotId:null,currentManifestSha256:null};
 assert.throws(()=>assertLedgerUpdate(old.ledger,off),/RETIRED_HISTORY/);
 off.retiredSnapshotIds=[old.manifest.snapshotId];
 assert.equal(assertLedgerUpdate(old.ledger,off),true);
 const replay={...off,revision:3,currentSnapshotId:old.manifest.snapshotId,
  currentManifestSha256:old.ledger.currentManifestSha256};
 assert.throws(()=>assertLedgerUpdate(off,replay),/SNAPSHOT_RETIRED/);
 assert.throws(()=>assertLedgerUpdate(off,{...replay,retiredSnapshotIds:[]}),/RETIRED_HISTORY/);
 const fresh=fixture();
 fresh.manifest.snapshotId='SYN-SNAP-NEW';
 const next={...off,revision:3,currentSnapshotId:fresh.manifest.snapshotId,
  currentManifestSha256:reviewManifestSha256(fresh.manifest)};
 assert.equal(assertLedgerUpdate(off,next),true);
 assert.equal(buildReviewedSnapshot({...fresh,ledger:next}).count,2);
 assert.throws(()=>assertPublishable({snapshot:buildReviewedSnapshot(old),manifest:old.manifest,ledger:replay,asOf:AS_OF}),
  /SNAPSHOT_RETIRED/);
});
test('오류 메시지에 입력값을 넣지 않는다',()=>{
 const secret='가상비밀값123';
 for(const change of [f=>{f.manifest[secret]=1;},f=>{f.manifest.entries[0].source.url=secret;},f=>{f.manifest.builtAt=secret;},f=>{f.ledger.reviews[0].reviewedBy=secret;}]){
  const f=fixture();change(f);
  assert.throws(()=>buildReviewedSnapshot(f),e=>e instanceof RangeError&&!e.message.includes(secret));
 }
});
