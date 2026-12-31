import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {searchMetadata,normalizeAcademicQuery} from '../js/academic/core/search/metadata-search.mjs';
import {offeringHistory} from '../js/academic/core/forecast/offering-history.mjs';
import {academicSourceLink} from '../js/academic/core/academic-source-link.js';
import {noticeTopics} from '../js/academic/core/campus-assist/notice-topics.js';
import {canonicalJson,sha256Hex} from '../js/academic/core/campus-assist/content-hash.js';
const require=createRequire(import.meta.url);
const source=require('../js/academic-data-source.js');
test('공지 제목의 공백과 오타를 검색하고 미연결과 빈 결과를 구별한다',()=>{
 const rows=[{id:'N1',title:'가상 수강신청 일정 안내',category:'COURSE'}];
 assert.ok(normalizeAcademicQuery('수강신철 일정').variants.includes('수강신청 일정'));
 assert.equal(searchMetadata({kind:'notice',query:'수 강 신 청',rows}).hits[0]?.id,'N1');
 assert.equal(searchMetadata({kind:'notice',query:'가상 장학금',rows}).status,'NO_MATCH');
 assert.equal(searchMetadata({kind:'notice',query:'가상'}).status,'NOT_CONNECTED');
 assert.deepEqual(noticeTopics('수 강 신 청 안내'),['COURSE']);
});
test('강의 학수번호 정확 일치와 캠퍼스 필터를 지원하고 금지 필드를 거부한다',()=>{
 const rows=[
  {id:'C1',courseId:'SYN100',title:'가상 경제학',term:'2026-1',campus:'SEOUL'},
  {id:'C2',courseId:'SYN101',title:'가상 경제학',term:'2026-1',campus:'GLOBAL'}
 ];
 assert.equal(searchMetadata({kind:'course',query:'SYN100',rows}).hits[0]?.id,'C1');
 assert.deepEqual(searchMetadata({kind:'course',query:'',campus:'GLOBAL',rows}).hits.map(x=>x.id),['C2']);
 for(const key of ['instructor','capacity','body','faq','studentId'])
  assert.throws(()=>searchMetadata({kind:'course',query:'가상',rows:[{...rows[0],[key]:'금지 필드'}]}),/Unsupported metadata field/);
});
const observation=(year,state='OFFERED',coverage='COMPLETE_TERM_CATALOG')=>({
 term:year+'-1',state,coverage,sourceRef:'synthetic-'+year,
 publishedAt:year+'-02-01T00:00:00Z',verifiedAt:year+'-02-02T00:00:00Z',
 courseIdentity:{state:'RESOLVED',revisionRef:'synthetic-id',checkedAt:year+'-02-02T00:00:00Z'}
});
const base={targetTerm:'2027-1',asOf:'2026-11-01T00:00:00Z',courseIdentity:'RESOLVED'};
test('개설 집계는 동일 과목과 완전 목록만 세고 미관측을 미개설로 간주하지 않는다',()=>{
 const rows=[observation(2023),observation(2024,'CONFIRMED_NOT_OFFERED'),observation(2025),observation(2026,'UNKNOWN','PARTIAL'),observation(2022)];
 const result=offeringHistory({...base,observations:rows});
 assert.equal(result.status,'HISTORICAL_PATTERN');
 assert.equal(result.observed,3);
 assert.equal(result.offered,2);
 assert.equal(offeringHistory({...base,observations:[observation(2026,'OFFERED','PARTIAL')]}).status,'INSUFFICIENT_DATA');
 assert.equal(offeringHistory({...base,courseIdentity:'EQUIVALENCE_UNVERIFIED',observations:rows}).status,'UNKNOWN');
 assert.throws(()=>offeringHistory({...base,observations:[{...rows[0],instructor:'가상'}]}),/unsupported observation/);
});
test('같은 계절 세 건을 만들 때 불가능한 달력일을 집계하지 않고 실제 윤일은 허용한다',()=>{
 const rows=[observation(2026),observation(2027),observation(2028)];
 const target={targetTerm:'2029-1',asOf:'2028-12-29T12:00:00+09:00',courseIdentity:'RESOLVED'};
 const valid={...rows[2],publishedAt:'2028-02-29T09:00:00+09:00',verifiedAt:'2028-03-03T00:00:00Z',
  courseIdentity:{...rows[2].courseIdentity,checkedAt:'2028-02-29T02:00:00.123Z'}};
 const count=observations=>offeringHistory({...target,observations});
 assert.equal(count(rows.slice(0,2)).status,'INSUFFICIENT_DATA');
 assert.equal(count([...rows.slice(0,2),valid]).status,'HISTORICAL_PATTERN');
 const invalid='2028-02-30T09:00:00+09:00';
 for(const [patch,error] of [
  [{publishedAt:invalid},/observation\.publishedAt/],
  [{verifiedAt:invalid},/observation\.verifiedAt/],
  [{courseIdentity:{...valid.courseIdentity,checkedAt:invalid}},/observation\.courseIdentity\.checkedAt/],
 ]){
  assert.throws(()=>count([...rows.slice(0,2),{...valid,...patch}]),error);
 }
 assert.throws(()=>offeringHistory({...target,asOf:invalid,observations:rows}),/asOf/);
});

test('미래 검수와 충돌하는 관측은 과거 집계에서 제외한다',()=>{
 const a=observation(2025);
 const result=offeringHistory({...base,observations:[a,{...a,state:'CONFIRMED_NOT_OFFERED',sourceRef:'conflict'}, {...observation(2026),verifiedAt:'2027-01-01T00:00:00Z'}]});
 assert.equal(result.observed,0);
 assert.equal(result.status,'INSUFFICIENT_DATA');
});
test('개설 집계를 여러 기준 시점으로 재실행해 미검수·결측·충돌의 시점 누수를 차단한다',()=>{
 const upcoming={
  ...observation(2026),verifiedAt:'2026-07-02T09:00:00+09:00',
  courseIdentity:{state:'RESOLVED',revisionRef:'synthetic-id',checkedAt:'2026-06-20T09:00:00+09:00'}
 };
 const futureIdentity={
  ...observation(2027),
  courseIdentity:{state:'RESOLVED',revisionRef:'synthetic-id',checkedAt:'2027-07-03T09:00:00+09:00'}
 };
 const conflicting={
  ...futureIdentity,sourceRef:'synthetic-2027-conflict',state:'CONFIRMED_NOT_OFFERED',
  verifiedAt:'2027-08-01T09:00:00+09:00'
 };
 const observations=[
  observation(2022),observation(2023,'CONFIRMED_NOT_OFFERED'),observation(2024),
  observation(2025,'UNKNOWN','PARTIAL'),upcoming,{...observation(2026),term:'2026-2'},
  futureIdentity,conflicting
 ];
 const cases=[
  ['2026-1','2026-06-30T23:59:59+09:00','HISTORICAL_PATTERN',3,2,['2022-1','2023-1','2024-1','2025-1']],
  ['2027-1','2026-07-01T00:00:00+09:00','INSUFFICIENT_DATA',2,1,['2023-1','2024-1','2025-1']],
  ['2027-1','2026-07-02T00:00:00Z','HISTORICAL_PATTERN',3,2,['2023-1','2024-1','2025-1','2026-1']],
  ['2028-1','2027-07-02T23:59:59+09:00','INSUFFICIENT_DATA',2,2,['2024-1','2025-1','2026-1']],
  ['2028-1','2027-07-03T09:00:00+09:00','HISTORICAL_PATTERN',3,3,['2024-1','2025-1','2026-1','2027-1']],
  ['2028-1','2027-08-01T09:00:00+09:00','INSUFFICIENT_DATA',2,2,['2024-1','2025-1','2026-1']],
 ];
 for(const [targetTerm,asOf,status,n,k,terms] of cases){
  const input={...base,targetTerm,asOf,observations};
  const result=offeringHistory(input);
  assert.deepEqual([result.status,result.observed,result.offered,result.observations.map(row=>row.term)],
    [status,n,k,terms],targetTerm+' · '+asOf);
  assert.deepEqual(offeringHistory({...input,observations:[...observations].reverse()}),result);
 }
});

test('출처 구분과 해시는 검수 증명이 아니라 입력 확인용이다',()=>{
 assert.equal(academicSourceLink('https://www.hufs.ac.kr/'),'HUFS_DOMAIN');
 assert.equal(academicSourceLink('https://hufs.ac.kr.example.invalid/'),'OTHER_HTTPS');
 assert.equal(sha256Hex(canonicalJson({b:2,a:1})),sha256Hex(canonicalJson({a:1,b:2})));
 assert.equal(sha256Hex('abc'),'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
test('구형 데이터 연결은 거부하고 설정 파일 외 네트워크를 요청하지 않는다',async()=>{
 for(const [config,status] of [
  [{schemaVersion:1,mode:'disabled'},'NOT_CONNECTED'],
  [{schemaVersion:1,mode:'supabase',projectUrl:'https://test.invalid',publishableKey:'synthetic'},'INVALID'],
  [{schemaVersion:1,mode:'disabled',extra:true},'INVALID']
 ]){
  const calls=[];
  const result=await source.load({fetcher:async url=>{calls.push(url);return {ok:true,json:async()=>config}}});
  assert.equal(result.status,status);
  assert.deepEqual(result.notices,[]);
  assert.deepEqual(result.offerings,[]);
  assert.equal(calls.length,1);
 }
});

// #53 (2026-12-22): 이전 리뷰에서 지적된 원문 링크·제목 금지 내용 검사를 새 메타데이터 검색에 적용한다. 모든 행은 가상 자료다.
test('원문 링크는 사용자정보 없는 학교 도메인 https만 허용한다',()=>{
 const row=sourceUrl=>({id:'N1',title:'가상 수강신청 안내',category:'COURSE',sourceUrl});
 for(const ok of ['https://www.hufs.ac.kr/hufs/11282/subview.do','https://hufs.ac.kr/notice'])
  assert.equal(searchMetadata({kind:'notice',query:'수강신청',rows:[row(ok)]}).hits[0]?.id,'N1');
 for(const bad of ['https://example.org/notice','https://hufs.ac.kr.evil.example/notice','https://evilhufs.ac.kr/notice',
  'http://www.hufs.ac.kr/notice','https://user:pw@www.hufs.ac.kr/notice','javascript:alert(1)','not a url'])
  assert.throws(()=>searchMetadata({kind:'notice',query:'수강신청',rows:[row(bad)]}),/Unsupported metadata source URL/,bad);
 // 링크가 없는 합성 행은 그대로 허용한다.
 assert.equal(searchMetadata({kind:'notice',query:'수강신청',rows:[{id:'N2',title:'가상 수강신청 안내'}]}).hits[0]?.id,'N2');
});
test('제목의 교수명·연락처·학칙/졸업요건·수강 현황은 띄어쓰기·전각 문자로도 통과하지 못한다',()=>{
 const bad=['가상 홍길동 교수 특강 안내','가상 홍길동교수님 면담','가상 학 칙 개정 안내','가상 2027 졸업 요건 안내',
  '가상 문의 ghost@example.org','가상 문의 ０２-１２３４-５６７８','가상 과목별 수강 인원 현황','가상 잔여석 안내'];
 for(const title of bad){
  assert.throws(()=>searchMetadata({kind:'notice',query:'가상',rows:[{id:'X',title}]}),/Forbidden metadata content/,title);
 }
 // 기관명처럼 '교수' 뒤에 글자가 붙는 제목은 막지 않는다.
 assert.equal(searchMetadata({kind:'notice',query:'교수학습센터',rows:[{id:'OK',title:'가상 교수학습센터 프로그램'}]}).hits[0]?.id,'OK');
 // 오류 메시지에는 규칙 이름만 있고 제목 원문은 없다.
 assert.throws(()=>searchMetadata({kind:'notice',query:'가상',rows:[{id:'X',title:'가상 홍길동 교수 특강'}]}),
  error=>error instanceof TypeError&&!error.message.includes('홍길동'));
});
test('금지 행이 하나라도 섞이면 정상 행도 결과로 내보내지 않는다(입력 전체 거부)',()=>{
 const rows=[{id:'N1',title:'가상 수강신청 안내'},{id:'N2',title:'가상 홍길동 교수 수강신청 특강'}];
 assert.throws(()=>searchMetadata({kind:'notice',query:'수강신청',rows}),/Forbidden metadata content/);
 const courses=[{id:'C1',courseId:'SYN100',title:'가상 경제학',term:'2026-1',campus:'SEOUL',sourceUrl:'https://example.org/c1'}];
 assert.throws(()=>searchMetadata({kind:'course',query:'SYN100',rows:courses}),/source URL/);
});

test('명시적인 또는 검색은 각 주제의 관련 공지를 중복 없이 반환한다',()=>{
 const rows=[
  {id:'EXCHANGE',title:'가상 교환학생 파견 설명회',category:'EXCHANGE',campus:'GLOBAL'},
  {id:'CREDIT',title:'가상 학점교류 접수 안내',category:'GRADE',campus:'SEOUL'},
  {id:'BOTH',title:'가상 학점교류 및 교환학생 설명회',category:'GRADE',campus:'SEOUL'},
  {id:'UNRELATED',title:'가상 도서관 운영 안내',category:'OTHER',campus:'SEOUL'},
 ];
 const search=(query,options={})=>searchMetadata({kind:'notice',query,rows,...options}).hits.map(({id})=>id).sort();
 for(const query of ['학점교류 또는 교환학생','교환학생 또는\n학점교류','교환학생　또는　학점교류'])
  assert.deepEqual(search(query),['BOTH','CREDIT','EXCHANGE']);
 assert.deepEqual(search('학점교류 또는 교환학생',{campus:'GLOBAL'}),['EXCHANGE']);
 assert.deepEqual(search('학점교류 교환학생'),['BOTH']);
 assert.deepEqual(search('별자리 또는 해저지질'),[]);
 const contaminated=[...rows,{id:'FORBIDDEN',title:'가상 잔여석 현황'}];
 assert.throws(()=>search('학점교류 또는 교환학생',{rows:contaminated}),/Forbidden metadata content/);
});
