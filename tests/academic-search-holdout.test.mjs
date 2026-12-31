import assert from 'node:assert/strict';
import {test} from 'node:test';
import {noticeTopics} from '../js/academic/core/campus-assist/notice-topics.js';
import {searchMetadata} from '../js/academic/core/search/metadata-search.mjs';

// A family stays in one split. All titles and URLs are invented and no network is used.
const corpus=[
  ['T1','registration','TUNE','가상 수강신청 일정 안내',['COURSE'],'SEOUL'],
  ['T2','major','TUNE','가상 이중전공 변경 안내',['MAJOR'],'GLOBAL'],
  ['T3','status','TUNE','가상 휴학신청 및 복학신청 안내',['STATUS'],'SEOUL'],
  ['T4','scholarship','TUNE','가상 국가장학금 서류 안내',['SCHOLARSHIP'],'GLOBAL'],
  ['H1','seasonal','HOLDOUT','가상 계절학기 일정 안내',['COURSE'],'SEOUL'],
  ['H2','exchange','HOLDOUT','가상 교환학생 파견 설명회',['EXCHANGE'],'GLOBAL'],
  ['H3','grade','HOLDOUT','가상 성적정정 안내',['GRADE'],'SEOUL'],
  ['H4','multi-topic','HOLDOUT','가상 학점교류 및 교환학생 설명회',['GRADE','EXCHANGE'],'SEOUL'],
  ['H5','evaluation','HOLDOUT','가상 강의평가 기간 안내',['COURSE'],'GLOBAL'],
  ['H6','library','HOLDOUT','가상 도서관 운영 안내',['OTHER'],'GLOBAL'],
];
const rows=corpus.map(([id,,,title,[category],campus])=>({
  id,title,category,campus,publishedDate:'2026-12-01',
  sourceUrl:'https://synthetic-example.hufs.ac.kr/evaluation/'+id,
}));
const cases={
  TUNE:[
    ['수강신쳥 일정',['T1']],
    ['복전 변경',['T2']],
    ['휴 학 신 청',['T3']],
    ['국장',['T4']],
    ['화성 탐사선',[]],
  ],
  HOLDOUT:[
    ['계 절 학 기 일정',['H1']],
    ['교환학생',['H2','H4']],
    ['성 적 정 정',['H3']],
    ['학점교류 또는 교환학생',['H4','H2']],
    ['강의평가',['H5'],'GLOBAL'],
    ['강의평가',[],'SEOUL'],
    ['도서관 운영',['H6']],
    ['해저 지질 관측',[]],
  ],
};

test('합성 공지 검색: 문서 계열 분리, Recall@5·MRR·오탐률·주제 macro-F1·p95',t=>{
  const families=new Map();
  for(const [,family,split] of corpus){
    assert.equal(families.get(family)??split,split,'document family leaked across splits');
    families.set(family,split);
  }
  for(const [split,queries] of Object.entries(cases)){
    const documents=corpus.filter(([, ,partition])=>split===partition);
    const expectedIds=new Set(documents.map(([id])=>id));
    const labels=new Map();
    let positives=0,negatives=0,recall=0,rr=0,falsePositives=0;
    const durations=[];
    const missed=[];
    for(const [query,expected,campus] of queries){
      assert.ok(expected.every(id=>expectedIds.has(id)));
      const start=performance.now();
      // Search sees all documents. Split isolation applies to labels and query tuning.
      const {hits}=searchMetadata({kind:'notice',query,rows,campus,limit:5});
      durations.push(performance.now()-start);
      const result=hits.map(({id})=>id);
      if(expected.length){
        positives++;
        recall+=expected.filter(id=>result.includes(id)).length/expected.length;
        const rank=result.findIndex(id=>expected.includes(id));
        rr+=rank<0?0:1/(rank+1);
        assert.ok(rank>=0, split + ": " + query);
        const missing=expected.filter(id=>!result.includes(id));
        if(missing.length)missed.push({query,missing});
      }else{
        negatives++;
        falsePositives+=Number(result.length>0);
      }
    }
    for(const [, , ,title,expected] of documents){
      const predicted=noticeTopics(title);
      for(const label of new Set([...expected,...predicted])){
        const count=labels.get(label)??{tp:0,fp:0,fn:0};
        if(expected.includes(label)&&predicted.includes(label))count.tp++;
        else if(predicted.includes(label))count.fp++;
        else count.fn++;
        labels.set(label,count);
      }
    }
    const metrics={
      recallAt5:recall/positives,
      mrr:rr/positives,
      falsePositiveRate:falsePositives/negatives,
      macroF1:[...labels.values()].reduce((sum,{tp,fp,fn})=>sum+2*tp/(2*tp+fp+fn),0)/labels.size,
      p95Ms:+durations.sort((a,b)=>a-b)[Math.ceil(durations.length*.95)-1].toFixed(2),
    };
    assert.equal(falsePositives,0,split);
    assert.ok(Object.values(metrics).every(Number.isFinite));
    t.diagnostic(JSON.stringify({split,queries:queries.length,positives,negatives,documents:documents.length,...metrics,missed}));
  }
});
