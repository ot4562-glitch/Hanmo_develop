// 설정 페이지의 함수는 vsugang.html의 인라인 onclick에서 호출하므로 전역으로 유지한다.
// 이벤트 연결 방식을 바꿀 때는 별도 PR에서 회귀 테스트를 수행한다.
const printValue=document.getElementsByClassName('printValue')[0];
const settingSection=document.getElementsByClassName('settingSection')[0];
const psugangInput=document.getElementsByClassName('psugangVal')[0];
const vsugangInput=document.getElementsByClassName('vsugangVal')[0];

let isSettedValue=false;

/** SETTING 창 열기·저장을 돌발상황 스크립트에 알린다. 이벤트를 지원하지 않는 환경에서는 생략한다. */
function notifySettingPanel(type){
  if(typeof document.dispatchEvent==='function'&&typeof Event==='function')
    document.dispatchEvent(new Event(type));
}

/** 이 저장 키들은 기존 페이지 간 계약이므로 이름을 변경하지 않는다. */
function validSetting(preselected,requested,waiting){
  return Number.isInteger(preselected)&&preselected>=1&&preselected<=15
    &&Number.isInteger(requested)&&requested>=1&&requested<=preselected
    &&(waiting==='yes'||waiting==='no');
}

function hasValidPracticeSettings(){
  const preselected=Number(localStorage.getItem('psubjectValue'));
  const requested=Number(localStorage.getItem('subjectValue'));
  const waiting=localStorage.getItem('waitingValue');
  return validSetting(preselected,requested,waiting);
}

function setValue(){
  isSettedValue=hasValidPracticeSettings();
  // 두 메뉴 타일의 배경을 통일하고 설정 상태는 문구와 글자색으로 구별합니다.
  printValue.innerText=isSettedValue
    ?'올바른 설정값이 들어갔어요.'
    :'연습 전 과목 수를 설정해 주세요.';
  printValue.style.color=isSettedValue?'#e9f0f4':'#e9c7a8';
}

/** 인라인 HTML의 모드 식별값: BASIC=1, TIME=2, SELECT=3. */
function goPractice(mode){
  if(!isSettedValue){
    alert('SETTINGS에서 과목 수를 지정해주세요.');
    return;
  }
  localStorage.setItem('practiceSetter',mode);
  location.href='practice.html';
}

function getSettingValue(){
  const preselected=Number(psugangInput.value);
  const requested=Number(vsugangInput.value);
  // 대기조건은 하나로 통합해 강의 신청·페이지 접속 대기열에 같은 값을 쓴다.
  const waiting=document.querySelector('input[name="waitingYN"]:checked')?.value;
  if(!validSetting(preselected,requested,waiting)){
    alert('설정 값을 다시 확인해주세요.');
    return;
  }
  localStorage.setItem('psubjectValue',preselected);
  localStorage.setItem('subjectValue',requested);
  // 기존 저장 키(강의 신청 waitingValue, 페이지 접속 waitingEntryValue)는 그대로 두고 같은 값을 저장한다.
  localStorage.setItem('waitingValue',waiting);
  localStorage.setItem('waitingEntryValue',waiting);
  notifySettingPanel('hanmo-settings-saved');
  settingSection.style.display='none';
  setValue();
}

function openSettingPanel(){
  settingSection.style.display='flex';
  psugangInput.value=localStorage.getItem('psubjectValue')??'';
  vsugangInput.value=localStorage.getItem('subjectValue')??'';
  // 저장된 사용자 선택을 복원하며, 최초 방문은 HTML의 기본값(모두 예)을 사용한다.
  // 통합 전 두 값이 달랐다면 강의 신청 대기열 값을 기준으로 복원한다.
  const storedWaiting=localStorage.getItem('waitingValue');
  if(storedWaiting==='yes'||storedWaiting==='no'){
    const choice=document.querySelector('input[name="waitingYN"][value="'+storedWaiting+'"]');
    if(choice)choice.checked=true;
  }
  notifySettingPanel('hanmo-settings-open');
}

function closeSettingPanel(){
  settingSection.style.display='none';
}

setValue();

/** 설정 창의 예/아니오 선택에 맞춰 각 옵션 아래 안내 문구를 바꾼다. 아니오 문구는 small의 data-desc-no에 둔다. */
function syncSettingDescriptions(){
  for(const desc of document.querySelectorAll('.settingPanel small[data-desc-no]')){
    if(desc.dataset.descYes===undefined)desc.dataset.descYes=desc.textContent;
    const yes=desc.closest('fieldset')?.querySelector('input[type="radio"][value="yes"]');
    desc.textContent=yes&&!yes.checked?desc.dataset.descNo:desc.dataset.descYes;
  }
}
// 돌발상황 스크립트가 창을 열 때 선택을 복원한 다음에 문구를 맞춘다.
document.addEventListener('hanmo-settings-open',()=>setTimeout(syncSettingDescriptions,0));
document.addEventListener('change',event=>{
  if(event.target?.closest?.('.settingPanel fieldset'))syncSettingDescriptions();
});
syncSettingDescriptions();
