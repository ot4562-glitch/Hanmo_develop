// 홈 화면은 알림과 이용 가능 상태만 다룬다. BASIC/TIME/SELECT의 실제 연습 로직은 각 연습 페이지에 있다.
// 모든 시각은 사용자 브라우저의 로컬 시간을 기준으로 한다.
const $NOTICELIST=document.getElementsByClassName('noticeList')[0];
const $GANEUNG=document.getElementsByClassName('ganeung')[0];
const $JEHAN=document.getElementsByClassName('jehan')[0];
const title=document.getElementsByClassName('title')[0];
const nowTime=new Date();

// 원본 Hanmo의 NOTICE 문구와 5초 간격 세로 순환을 복원합니다.
// 링크가 있는 공지는 href를 넣고, 아직 링크가 없으면 href를 비워 글자만 표시합니다.
const notices=[
  {text:'LG Sciencepark <나는 너의 미래> AI 특집에 개발자가 출연했어요.',href:'https://youtu.be/hfAykAlVl8M'},
  {text:'한모 업데이트 내용은 여기를 눌러 확인해주세요.',href:'https://everytime.kr/374012/v/423013914'},
  {text:'1년간 4만 명의 학우가 사용한 한모 (2025)'}
];
const noticeItems=notices.map(notice=>{
  const li=document.createElement('li');
  if(notice.href){
    const link=document.createElement('a');
    link.href=notice.href;
    // 공지 링크는 모두 외부 페이지라 한모 화면을 유지하도록 새 탭으로 연다.
    link.target='_blank';
    link.rel='noopener noreferrer';
    link.textContent=notice.text;
    li.append(link);
  }else{
    li.textContent=notice.text;
  }
  return li;
});
$NOTICELIST.replaceChildren(...noticeItems);
let noticeIndex=0;
// 공지 한 칸의 높이(77px)만큼 올려 다음 공지를 보여 주므로 공지 개수와 상관없이 동작합니다.
const NOTICE_STEP_PX=77;
function showNotice(index){
  $NOTICELIST.style.bottom=(index*NOTICE_STEP_PX)+'px';
}
showNotice(noticeIndex);
if(noticeItems.length>1){
  setInterval(()=>{
    // 사용자가 공지에 집중하는 동안에는 문구를 교체하지 않습니다.
    if(document.hidden||$NOTICELIST.matches(':hover')||$NOTICELIST.matches(':focus-within'))return;
    noticeIndex=(noticeIndex+1)%noticeItems.length;
    showNotice(noticeIndex);
  },5000);
}

function check(){
  // 제한 시간 안내는 유지하되 선택 화면으로 가는 버튼은 항상 표시합니다.
  // 실제 모의신청 진입 제한은 하위 연습 화면에서 유지합니다.
  if((nowTime.getHours()===9&&nowTime.getMinutes()>=58)
    ||(nowTime.getHours()===10&&nowTime.getMinutes()<=10)){
    // 버튼 대신 상태 안내만 변경합니다.
    $GANEUNG.classList.remove('thisTime');
    $JEHAN.classList.add('thisTime');
  }
}

function setSemester(){
  title.innerText=nowTime.getFullYear()+'-'+(nowTime.getMonth()>=6?2:1)+'학기';
}

// 배너별 종료일은 브라우저 현지 날짜 기준으로 해당 날짜까지 포함합니다.
function updateHomeBanners(date=nowTime){
  const region=document.getElementsByClassName('home-banners')[0];
  if(!region)return;
  const today=String(date.getFullYear()).padStart(4,'0')+'-'
    +String(date.getMonth()+1).padStart(2,'0')+'-'+String(date.getDate()).padStart(2,'0');
  let visible=0;
  for(const banner of Array.from(region.children)){
    const end=banner.dataset?.endDate;
    banner.hidden=Boolean(end&&today>end);
    if(!banner.hidden)visible++;
  }
  region.hidden=visible===0;
}
setSemester();
updateHomeBanners();
check();
