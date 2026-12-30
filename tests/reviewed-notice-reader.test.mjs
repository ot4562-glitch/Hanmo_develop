import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildPublicSnapshot,metadataRowSha256} from '../js/academic/core/public-data/public-snapshot.mjs';
import {
 mapReviewManifestToSnapshotManifest,
 projectNoticeType,
 searchReviewedNotices,
} from '../js/academic/core/public-data/reviewed-notice-reader.mjs';

const AS_OF='2026-12-27T12:00:00+09:00';
const rows=[
 {id:'SYN-NOTICE-001',title:'가상 수강신청 일정 안내',publishedDate:'2026-12-01',category:'COURSE',campus:'SEOUL',sourceUrl:'https://synthetic-example.hufs.ac.kr/notice/001'},
 {id:'SYN-NOTICE-002',title:'가상 휴학 신청 안내',publishedDate:'2026-12-02',category:'STATUS',campus:'GLOBAL',sourceUrl:'https://synthetic-example.hufs.ac.kr/notice/002'},
];
const manifest=(patch={})=>({
 schemaVersion:1,synthetic:true,snapshotId:'SYN-SNAP-20261227-1',scopePolicyVersion:'SYN-POLICY-1',
 observedFrom:'2026-12-01T00:00:00+09:00',observedTo:'2026-12-26T18:00:00+09:00',
 builtAt:'2026-12-27T09:00:00+09:00',expiresAt:'2027-01-03T09:00:00+09:00',
 entries:rows.map(row=>({id:row.id,sha256:metadataRowSha256(row),fields:Object.keys(row),source:{url:row.sourceUrl,checkedAt:'2026-12-26T17:00:00+09:00'},rightsRecordId:'SYN-RIGHTS-1',reviewRecordId:'SYN-REVIEW-'+row.id.slice(-3)})),
 ...patch,
});
const withdrawals=[];
const snapshot=()=>{
 const m=mapReviewManifestToSnapshotManifest(manifest(),withdrawals);
 const built=buildPublicSnapshot({kind:'notice',rows,manifest:m,asOf:AS_OF});
 assert.equal(built.status,'READY');
 return built.snapshot;
};

test('scopePolicyVersion·철회 ID를 공개판 계약으로 매핑한다',()=>{
 const mapped=mapReviewManifestToSnapshotManifest(manifest(),[{entryId:'SYN-NOTICE-002'}]);
 assert.equal(mapped.policyVersion,'SYN-POLICY-1');
 assert.deepEqual(mapped.entries.map(x=>x.id),rows.map(x=>x.id));
 assert.deepEqual(mapped.withdrawn,['SYN-NOTICE-002']);
});

test('두 합성 DTO를 검색하고 category를 화면 type으로 투영한다',()=>{
 const result=searchReviewedNotices({snapshot:snapshot(),reviewManifest:manifest(),withdrawals,asOf:AS_OF,query:'수강신청'});
 assert.equal(result.status,'OK');
 assert.deepEqual(result.hits,[{id:'SYN-NOTICE-001',title:'가상 수강신청 일정 안내',publishedDate:'2026-12-01',sourceUrl:rows[0].sourceUrl,type:'COURSE'}]);
 const other=searchReviewedNotices({snapshot:snapshot(),reviewManifest:manifest(),withdrawals,asOf:AS_OF,query:'휴학'});
 assert.equal(other.hits[0].type,'OTHER');
 assert.equal(other.meta.policyVersion,'SYN-POLICY-1');
});

test('검색 미일치와 분야 필터를 구분하고 철회된 행은 검색에 나오지 않는다',()=>{
 const m=manifest();
 const repeated=[{entryId:'SYN-NOTICE-002'},{entryId:'SYN-NOTICE-002'}];
 const mapped=mapReviewManifestToSnapshotManifest(m,repeated);
 assert.deepEqual(mapped.withdrawn,['SYN-NOTICE-002']);
 const built=buildPublicSnapshot({kind:'notice',rows,manifest:mapped,asOf:AS_OF});
 assert.equal(built.status,'READY');
 const result=searchReviewedNotices({snapshot:built.snapshot,reviewManifest:m,withdrawals:repeated,asOf:AS_OF,query:'휴학'});
 assert.equal(result.status,'NO_MATCH');
 const either=searchReviewedNotices({snapshot:built.snapshot,reviewManifest:m,withdrawals:repeated,asOf:AS_OF,query:'휴학 또는 수강신청'});
 assert.deepEqual(either.hits.map(row=>row.id),['SYN-NOTICE-001']);
 const noMatch=searchReviewedNotices({snapshot:snapshot(),reviewManifest:m,withdrawals,asOf:AS_OF,query:'장학'});
 assert.equal(noMatch.status,'NO_MATCH');
});

test('화면 분야를 검색 결과 제한 전에 적용하고 원래 분류와 혼동하지 않는다',()=>{
 const changedRows=[{...rows[0],category:'COURSE_REGISTRATION'},rows[1]];
 const m=manifest();
 m.entries[0].sha256=metadataRowSha256(changedRows[0]);
 const built=buildPublicSnapshot({kind:'notice',rows:changedRows,manifest:mapReviewManifestToSnapshotManifest(m,withdrawals),asOf:AS_OF});
 const search=(category,query='')=>searchReviewedNotices({snapshot:built.snapshot,reviewManifest:m,withdrawals,asOf:AS_OF,query,category,limit:1});
 assert.deepEqual(search('OTHER').hits.map(row=>row.id),['SYN-NOTICE-002']);
 assert.deepEqual(search('COURSE','수강신청').hits.map(row=>row.id),['SYN-NOTICE-001']);
 assert.equal(search('OTHER','수강신청').status,'NO_MATCH');
});

test('해시·정책판본·매니페스트 범위가 어긋나면 fail-closed한다',()=>{
 const good=snapshot();
 const changed={...good,rows:[{...good.rows[0],title:'가상 변경 안내'}],count:1};
 assert.throws(()=>searchReviewedNotices({snapshot:changed,reviewManifest:manifest(),withdrawals,asOf:AS_OF}),/Public snapshot rejected/);
 assert.throws(()=>searchReviewedNotices({snapshot:good,reviewManifest:manifest({scopePolicyVersion:'SYN-POLICY-2'}),withdrawals,asOf:AS_OF}),/differs from manifest|INCOMPLETE/);
 const fewer=manifest({entries:manifest().entries.slice(0,1)});
 assert.throws(()=>searchReviewedNotices({snapshot:good,reviewManifest:fewer,withdrawals,asOf:AS_OF}),/INCOMPLETE/);
});

test('만료·기준 시각·필드 계약을 검증하는 공개 매핑이다',()=>{
 assert.throws(()=>searchReviewedNotices({snapshot:snapshot(),reviewManifest:manifest({expiresAt:'2027-01-03T09:00:00+09:00'}),withdrawals,asOf:'2027-01-03T09:00:00+09:00'}),/time order|asOf|Public snapshot rejected|EXPIRED/);
 assert.equal(searchReviewedNotices({snapshot:snapshot(),reviewManifest:manifest(),withdrawals,asOf:'2027-01-03T08:59:59+09:00'}).status,'OK');
 for(const expiresAt of ['2027','2027-02-30T00:00:00Z']){
   assert.throws(()=>searchReviewedNotices({snapshot:snapshot(),reviewManifest:manifest({expiresAt}),withdrawals,asOf:AS_OF}),/manifest\.expiresAt/);
 }
 assert.throws(()=>mapReviewManifestToSnapshotManifest({...manifest(),entries:[{...manifest().entries[0],fields:['id','title']} ]},withdrawals),/MISSING_REQUIRED/);
 assert.equal(projectNoticeType('COURSE_REGISTRATION'),'COURSE');
 assert.equal(projectNoticeType('GRADUATION_EXAM'),'GRAD');
 assert.equal(projectNoticeType('MAJOR_APPLICATION'),'MAJOR');
 assert.equal(projectNoticeType('STATUS'),'OTHER');
 assert.equal(projectNoticeType('CREDIT_FORFEIT'),'GRAD');
 assert.equal(projectNoticeType('CLASS_CHANGE'),'COURSE');
 assert.equal(projectNoticeType('GRADUATION_MAJOR'),'GRAD');
});
