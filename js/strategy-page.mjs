// @ts-check
// 학생이 직접 넣는 정보는 가상 과목 4개 항목뿐입니다.
import {validateScenario} from './strategy-engine.mjs';
import {REACTION_KEY,readProfile,deriveActionTimes,automaticSeed} from './reaction-profile.mjs';
const form=document.getElementById('strategy-form');
if(form){
  const body=document.getElementById('strategy-courses');
  const add=document.getElementById('strategy-add');
  const cancel=document.getElementById('strategy-cancel');
  const status=document.getElementById('strategy-status');
  const result=document.getElementById('strategy-result');
  const inputPanel=document.getElementById('strategy-input');
  const orderList=document.getElementById('strategy-order');
  const comparisons=document.getElementById('strategy-first-comparisons');
  const method=document.getElementById('strategy-method');
  const redo=document.getElementById('strategy-back');
  const reaction=document.getElementById('strategy-reaction');
  let worker=null;
  let lastRun=null;
  const initial=[
    {id:'A',name:'과목 A',rank:1,capacity:8,rivals:30},
    {id:'B',name:'과목 B',rank:2,capacity:20,rivals:50},
    {id:'C',name:'과목 C',rank:3,capacity:20,rivals:30},
  ];
  function readRows(){
    return [...body.querySelectorAll('tr')].map(row=>{
      const input=name=>row.querySelector('[data-field="'+name+'"]')?.value??'';
      return {id:row.dataset.id,name:input('name').trim(),
        rank:Number(input('rank')),capacity:Number(input('capacity')),rivals:Number(input('rivals'))};
    });
  }
  function renderRows(items){
    body.replaceChildren();
    for(const item of items){
      const tr=document.createElement('tr');tr.dataset.id=item.id;
      for(const field of ['name','rank','capacity','rivals']){
        const td=document.createElement('td'),input=document.createElement('input');
        input.dataset.field=field;input.required=true;
        input.setAttribute('aria-label',item.id+' '+({name:'과목 이름',rank:'중요 순위',capacity:'정원',rivals:'경쟁자'}[field]));
        input.type=field==='name'?'text':'number';
        if(field==='name')input.maxLength=30;
        else{
          input.min=field==='rivals'?'0':'1';
          input.max=field==='rank'?String(items.length):field==='capacity'?'300':'200';
          input.step='1';
        }
        input.value=String(item[field]);td.append(input);tr.append(td);
      }
      const td=document.createElement('td'),remove=document.createElement('button');
      remove.type='button';remove.className='lab-text-button';remove.textContent='삭제';
      remove.disabled=items.length<=2;
      remove.setAttribute('aria-label',item.id+' 삭제');
      remove.addEventListener('click',()=>{
        const next=readRows().filter(c=>c.id!==item.id);
        next.sort((a,b)=>a.rank-b.rank);
        next.forEach((c,index)=>c.rank=index+1);
        renderRows(next);
      });
      td.append(remove);tr.append(td);body.append(tr);
    }
    add.disabled=items.length>=8;
  }
  function refreshProfile(){
    const p=readProfile();
    reaction.textContent=p
      ?'반응속도 중앙값 '+p.medianMs+'ms · 행동시간 자동 적용'
      :'반응속도 측정 결과 없음 · 먼저 테스트를 완료하세요.';
    return p;
  }
  function scenario(seed){
    const profile=refreshProfile();
    if(!profile)throw new RangeError('반응속도 테스트를 먼저 완료해야 전략을 계산할 수 있어요.');
    return validateScenario({
      courses:readRows(),seed,trials:1000,...deriveActionTimes(profile),
    });
  }
  function busy(active){
    for(const input of form.querySelectorAll('input,button'))input.disabled=active;
    cancel.hidden=!active;
    add.disabled=active||body.rows.length>=8;
    for(const button of body.querySelectorAll('button'))button.disabled=active||body.rows.length<=2;
  }
  renderRows(initial);
  refreshProfile();
  window.addEventListener('storage',event=>{
    if(event.key===REACTION_KEY||event.key===null)refreshProfile();
  });
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden)refreshProfile();
  });
  add.addEventListener('click',()=>{
    const items=readRows();if(items.length>=8)return;
    const id='ABCDEFGH'.split('').find(c=>!items.some(row=>row.id===c));
    if(!id)return;
    items.push({id,name:'과목 '+id,rank:items.length+1,capacity:15,rivals:30});
    renderRows(items);
  });
  cancel.addEventListener('click',()=>{
    if(!worker)return;
    worker.terminate();worker=null;busy(false);
    status.textContent='계산을 취소했어요.';
  });
  redo.addEventListener('click',()=>{
    result.hidden=true;inputPanel.hidden=false;refreshProfile();
    form.querySelector('input').focus();
  });
  form.addEventListener('submit',event=>{
    event.preventDefault();if(worker)return;
    const {seed}=automaticSeed();
    let input;
    try{input=scenario(seed);}
    catch(error){status.textContent=error instanceof Error?error.message:'입력값을 확인하세요.';return;}
    if(typeof Worker!=='function'){
      status.textContent='이 브라우저는 별도 계산 스레드를 지원하지 않아요.';return;
    }
    const signature=JSON.stringify(input);
    function showResult(r){
      const outcome=(wins,guaranteed=r.guaranteed,showCount=true)=>{
        if(guaranteed)return '100%';
        if(wins===0||wins===r.trials){
          const label=wins===0?'성공 미관측':'실패 미관측';
          return showCount?label+' ('+wins+'/'+r.trials+'회)':label;
        }
        return (100*wins/r.trials).toFixed(1)+'%';
      };
      /** @param {number} x 0~1 비율 */
      const pct=x=>(100*x).toFixed(1)+'%';
      const set=(id,value)=>{document.getElementById(id).textContent=value;};
      orderList.replaceChildren(...r.order.map((name,slot)=>{
        const item=document.createElement('li');
        const rank=document.createElement('span');rank.className='strategy-order-rank';rank.textContent=(slot+1)+'번째';
        const course=document.createElement('strong');course.textContent=name;
        const rate=document.createElement('span');rate.className='strategy-course-rate';
        const wins=Math.round(r.courseSuccess[slot]*r.trials);
        rate.textContent=outcome(wins,r.courseGuaranteed[slot],false);
        rate.title=outcome(wins,r.courseGuaranteed[slot]);
        const bar=document.createElement('div');bar.className='strategy-course-track';bar.setAttribute('aria-hidden','true');
        const fill=document.createElement('span');
        // 추천 순서와 관측 성공률을 같은 카드에서 확인합니다.
        fill.style.width=pct(r.courseSuccess[slot]);bar.append(fill);
        const headline=document.createElement('div');headline.className='strategy-card-head';
        headline.append(rank,rate);
        item.append(headline,course,bar);
        return item;
      }));
      set('strategy-overall-value',outcome(r.allWins));
      set('strategy-expected-value',r.expectedCourses.toFixed(2)+' / '+r.order.length+'개');
      set('strategy-completion-value',(r.timing.meanCompletionMs/1000).toFixed(1)+'초');
      comparisons.replaceChildren(...r.firstCourseComparisons.map(row=>{
        const tr=document.createElement('tr');
        if(row.recommended)tr.className='strategy-baseline';
        const first=document.createElement('th');
        first.scope='row';
        first.textContent=row.order[0]+(row.recommended?' (추천)':'');
        const sequence=document.createElement('td');
        sequence.textContent=row.order.join(' → ');
        const allSuccess=document.createElement('td');
        allSuccess.textContent=outcome(row.allWins);
        const average=document.createElement('td');
        average.textContent=row.expectedCourses.toFixed(2)+'개';
        tr.append(first,sequence,allSuccess,average);
        return tr;
      }));
      method.open=false;
      result.hidden=false;inputPanel.hidden=true;
      result.scrollTop=0;
      result.focus({preventScroll:true});
    }
    if(lastRun?.signature===signature){
      showResult(lastRun.result);
      return;
    }
    try{worker=new Worker(new URL('./strategy-worker.mjs',import.meta.url),{type:'module'});}
    catch{status.textContent='계산 스레드를 실행하지 못했어요.';return;}
    const active=worker;busy(true);
    status.textContent='1,000회 반복 실험 중이에요.';
    active.addEventListener('message',event=>{
      if(worker!==active)return;
      const message=event.data;
      active.terminate();worker=null;busy(false);
      if(message.type==='error'){status.textContent=message.message;return;}
      lastRun={signature,result:message.result};
      showResult(message.result);
    });
    active.addEventListener('error',()=>{
      if(worker!==active)return;
      active.terminate();worker=null;busy(false);
      status.textContent='계산 중 오류가 발생했어요.';
    });
    active.postMessage(input);
  });
}
