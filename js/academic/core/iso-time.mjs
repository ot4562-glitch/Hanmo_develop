// @ts-check
const ISO=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-](\d{2}):(\d{2}))$/;

/** @param {number} y @param {number} m @returns {number} 그 달의 날 수 */
const daysInMonth=(y,m)=>m===2?((y%4===0&&y%100!==0)||y%400===0?29:28):[4,6,9,11].includes(m)?30:31;
/**
 * 시간대가 붙은 ISO 시각을 밀리초로 바꿉니다. Date.parse는 2026-02-30을 3월로 넘겨 버리므로,
 * 시간대를 적용하기 전에 입력 문자열의 달력일·시각·시간대 범위를 직접 확인합니다.
 * @param {unknown} value @param {string} name @returns {number} 밀리초 시각
 */
export function isoTimeMs(value,name){
  const m=typeof value==='string'?ISO.exec(value):null;
  const [y,mo,d,h,mi,se,oh,om]=(m?m.slice(1):[]).map(x=>x===undefined?0:Number(x));
  const valid=m&&mo>=1&&mo<=12&&d>=1&&d<=daysInMonth(y,mo)&&h<=23&&mi<=59&&se<=59&&oh<=23&&om<=59;
  const ms=valid?Date.parse(/** @type {string} */(value)):NaN;
  if(!Number.isFinite(ms))throw new RangeError(name+' must be a valid ISO datetime with offset');
  return ms;
}
