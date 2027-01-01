// 제목만 보고는 뜻을 알기 어려운 말에 붙이는 한 줄 설명. 바뀌지 않는 사실만 적는다.
const NOTES = [
  [/BN254|토네이도 ?캐시|Tornado ?Cash|레일건|RAILGUN|프라이버시 ?풀|Privacy ?Pools|privacy protocol/i, 'BN254: 토네이도캐시·레일건·프라이버시풀이 쓰는 암호 방식. 이더리움 재단이 2026-12-06에 안전하지 않다고 경고했습니다. 일반 지갑의 코인은 영향이 없다고 했습니다.'],
  [/1260H|Chinese Military Compan|중국 ?군사기업/i, '1260H: 미 국방부가 정하는 중국 군사기업 명단. 오르면 국방부와 직접 계약할 수 없습니다.'],
  [/Entity List|엔티티 ?리스트|거래 ?제한 ?명단/i, 'Entity List: 미 상무부의 수출통제 명단. 오르면 미국 기술·부품을 사는 데 허가가 필요합니다.'],
  [/Section 232|무역확장법/i, '232조: 국가안보를 이유로 수입품에 관세를 매기는 절차입니다.'],
  [/Section 301|무역법 ?301/i, '301조: 상대국의 불공정 무역을 이유로 관세를 매기는 절차입니다.'],
  [/CXMT|ChangXin|창신 ?메모리/i, 'CXMT(창신메모리): 중국 D램 업체. 삼성전자·SK하이닉스·마이크론과 경쟁합니다.'],
  [/YMTC|Yangtze Memory|양쯔 ?메모리|창장 ?메모리/i, 'YMTC(양쯔메모리): 중국 낸드 업체. 삼성전자·SK하이닉스·키옥시아와 경쟁합니다.'],
  [/\bSMIC\b|Semiconductor Manufacturing International|중신궈지/i, 'SMIC: 중국 최대 반도체 위탁생산 업체입니다.'],
  [/\bCATL\b|Contemporary Amperex|닝더스다이/i, 'CATL: 세계 최대 전기차 배터리 업체. LG에너지솔루션·삼성SDI와 경쟁합니다.'],
  [/\bHesai\b|허사이/i, 'Hesai(허사이): 중국 자율주행 라이다 업체입니다.'],
  [/\bDJI\b/i, 'DJI: 중국 드론 업체입니다.'],
];
export const gloss = (text) => NOTES.filter(([re]) => re.test(text)).map(([, t]) => t).slice(0, 3);
