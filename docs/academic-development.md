# 학사 정보 · 강의 검색

신규 기능 개발은 아래 학사 정보·강의 검색 두 페이지에 한정하고, 이 두 페이지를 우선합니다.

기존 모의수강신청과 PC 도구는 운영 한모의 기본 사용 흐름을 유지합니다. 오류 수정, 안정화, 접근성·사용성 개선은 범위와 검증 기준을 명시한 별도 이슈로 진행할 수 있습니다. 보관한 기능·연구·테스트 체계의 복원은 별도 결정 사항입니다. [아키텍처의 개발 범위](architecture.md#개발-범위)와 같은 기준을 적용합니다.

## 1. 학사 정보

- 공지: 허용·검수된 제목, 게시일, 분야, 캠퍼스, 출처 URL로 정밀 검색 및 필터.
- 검색: 기존 오타·띄어쓰기·약칭 정규화와 문자 2그램 순위 알고리즘을 메타데이터 전용으로 분리했습니다. FAQ·공지 본문 전문·학생별 자격 판정은 포함하지 않습니다.
- 달력: 기존 월간 보기 유지. 허용된 신규 공지에서 검수한 일정 메타데이터 표시만 검토합니다. 학생별 마감·자격 추론이나 별도 달력 크롤러는 대상이 아닙니다. 기존 행사 예측·백테스트는 [#52](https://github.com/ot4562-glitch/Hanmo_develop/issues/52)에서 종료했습니다. [월간 보기 QA #58](https://github.com/ot4562-glitch/Hanmo_develop/issues/58)와 [검수된 날짜 표시 후보 #127](https://github.com/ot4562-glitch/Hanmo_develop/issues/127)를 추적합니다.
- 누락, 빈 결과, 오류 및 미연결을 구분합니다. 정정·철회는 내부 관리로 제한하며 학생용 변경 비교 화면은 만들지 않습니다.

## 2. 강의 검색

- 검수된 과목 식별자·강의명·학기·캠퍼스 및 출처로 검색합니다. 불명확한 수강 관련 필드는 공개 전 보류합니다.
- 동일 과목 여부와 관측 범위를 검증한 개설 이력만 사용합니다. 기존 개설 집계 중 같은 계절 최대 4개 학기, 목표 이전 최대 8개 정규 학기의 계산을 복원했습니다.
- 완전 목록과 검증된 동일 과목의 개설 여부만 분모에 포함합니다. 부분 목록·미확인 학기는 미개설로 추정하지 않습니다. 과거 횟수는 확률이나 개설 보장이 아닙니다.
- 교수명·정원·신청 현황·개별 학생 수강 이력·인사 사건 추론·공식 대체과목 판정은 포함하지 않습니다.

## 3. 현재 코드와 다음 작업

| 기능 | 상태 |
|---|---|
| 기존 공지·달력 및 강의검색 화면 | 구현됨, 자료 미연결 |
| `js/academic/core/search/` | 메타데이터 검색에서 학교 `https` 원문 URL과 제목의 금지 표현을 검사. 화면 미연결. [#144](https://github.com/ot4562-glitch/Hanmo_develop/pull/144) |
| `js/academic/core/forecast/offering-history.mjs` | 이전 개설 이력 집계 부분 복원, 화면 미연결 |
| 출처 URL 구분·공지 제목 주제 분류·정규 JSON 해시 | 기존 순수 함수 복원, 실제 권리 승인이나 검수 증명은 아님 |
| 수집 금지기간·실행 차단 | 기존 스크립트 복원, 실제 크롤러는 없음 |
| 공개판 생성·검사(`js/academic/core/public-data/public-snapshot.mjs`) | 매니페스트 해시·철회·관측 기간 순서·달력일·완전성 검사 순수 함수. 발행 검사는 현재 매니페스트와 직접 대조. 화면·자료 미연결, 해시 대조는 검수·이용 승인 증거가 아님. [#145](https://github.com/ot4562-glitch/Hanmo_develop/pull/145) |
| 검수 매니페스트 생성·원장 검사와 발행 관문(`js/academic/core/public-data/review-gate.mjs`) | 합성 공지 전용 순수 함수. 최신 원장의 승인 매니페스트 해시·정책판본·권리·독립 검수·철회와 대조하고 만료 시각을 검사. 원장은 주입된 함수로 읽고 실패하면 발행을 차단. 실제 원격 원장과 배포 연결은 미구현, 실제 자료는 거부. [#42](https://github.com/ot4562-glitch/Hanmo_develop/issues/42) |
| 실제 공개 데이터의 권리·정책판본 검수, 정정 관계 판단 | 미구현 |
| 실제 수집 예산·전역 잠금·오류 당일 차단 | 미구현 |
| 실제 데이터 연결·검색/달력/집계 UI 통합 | 미구현. 두 페이지는 QA용으로 메뉴에서 접근할 수 있으며 자료는 미연결 |

기존 읽기 어댑터의 구형 교수명·FAQ·Supabase 연결 계약은 제거했습니다. 새 계약과 검수·철회 경계가 구현되기 전에는 활성 설정을 거부합니다. 복원한 내부 모듈은 공개 빌드 허용 목록에 추가하지 않았으며 실제 학교 데이터는 받지 않습니다.

로컬 미리보기는 시작 전에 정적 산출물의 경로와 자료 설정을 검증하고, 실행 중에도 허용 경로와 자료 파일의 내용을 검사합니다. 복원된 학사 스냅샷과 활성 자료 설정을 차단하는 회귀 테스트를 CI에서 실행합니다. 실제 Pages·CDN 캐시, 운영 DB·색인 철회 검증은 [#126](https://github.com/ot4562-glitch/Hanmo_develop/issues/126)에 남아 있습니다. [미리보기 변경 #146](https://github.com/ot4562-glitch/Hanmo_develop/pull/146)

[Supabase 설치 초안 #93](https://github.com/ot4562-glitch/Hanmo_develop/pull/93)은 격리 시험용이며 협업자 재검토와 운영 인수가 필요합니다.

## 4. 검수 빌더와 공개판 연동

협업자별 확인 항목과 검증 명령은 아래 표와 6절에 있습니다.

첫 합성 연동은 공지 제목·게시일·분야·공식 원문 URL을 대상으로 합니다. 개설 관측과 일정 날짜는 각 후속 계약에서 다룹니다. 실제 자료 연결은 `mode: disabled`로 유지합니다. [검수 범위 #41](https://github.com/ot4562-glitch/Hanmo_develop/issues/41) · [검수 빌더 #42](https://github.com/ot4562-glitch/Hanmo_develop/issues/42)

| 담당 | 확인할 산출물 |
|---|---|
| 김채윤 | 공지 두 건의 합성 DTO와 검수 매니페스트. 출처·권리·독립 검수 기록의 위치, `scopePolicyVersion`의 현재 판본을 확인하는 위치, 철회 기록이 보존되는 위치를 명시합니다. [#42](https://github.com/ot4562-glitch/Hanmo_develop/issues/42) |
| 이의상 | 같은 합성 행을 `metadataRowSha256()`으로 대조하고, 검수 매니페스트를 현재 공개판 검사의 입력인 `snapshotId`, `policyVersion`, `builtAt`, `observedFrom`, `observedTo`, `entries[{id, sha256}]`, `withdrawn[]`으로 매핑합니다. `reviewed-notice-reader.mjs`는 category를 화면 type으로 투영하고 검사를 통과한 행만 검색 DTO로 전달합니다. 실제 reader 활성화는 보류합니다. [#44](https://github.com/ot4562-glitch/Hanmo_develop/issues/44) |
| 심민성 | 합성 공지 화면과 개발판 Pages의 기본 OFF 상태를 검증했습니다. 운영 철회와 실자료 연결 전 학생 화면 인수는 계속 추적합니다. [#39](https://github.com/ot4562-glitch/Hanmo_develop/issues/39) · [#57](https://github.com/ot4562-glitch/Hanmo_develop/issues/57) · [#126](https://github.com/ot4562-glitch/Hanmo_develop/issues/126) |

현재 코어는 행이 빠지면 `PARTIAL`을 반환하고 공개판을 만들지 않습니다. 현재 매니페스트에서 철회된 행이 남아 있는 공개판과 정책판본이 다른 공개판도 거부합니다. 과거 공개판과 그에 대응하는 과거 매니페스트를 함께 주면 형식 검사를 통과할 수 있으므로, 발행 경로는 복원 대상과 별도로 관리하는 최신 검수 매니페스트·정책판본·철회 기록을 읽어야 합니다. 합성 발행 관문은 최신 원장을 읽을 수 없거나 원장이 가리키는 판본·매니페스트 해시가 다르면 발행을 차단합니다. 운영 원장 연결은 남아 있습니다. [공개판 검사 코드](../js/academic/core/public-data/public-snapshot.mjs) · [현재 회귀 테스트](../tests/public-snapshot.test.mjs)

## 5. 자료 수집·보존 경계

[공개자료 운영 방침](public-data-operating-decision.md)과 [직원 서면 안내](sources/2026-11-23-hufs-information-office-reply.txt)를 우선합니다. 직원 안내와 운영 해석은 학교의 공식 승인이 아닙니다. 기존에 정한 공지의 보수적 내부 예산은 게시판 1개부터 시작(최대 2개), 첫 목록만, 신규 상세 최대 10개/일, 총 12요청/일 이하, 시작 간격 최소 15초, 전역 동시 1개입니다. 최초 목록은 기준선으로만 기록하고 기존 상세 백필과 누락분 재수집은 하지 않습니다. 강의시간표는 학기당 2회 이하이며 학교 안내의 모든 상한·금지일·오류 차단을 지켜야 합니다.

현재 `mode: disabled`이고 다른 수강신청·정정 기간도 미확인입니다. `npm run collection:gate`는 수집 예산 및 실행 기능이 미구현인 상태에서 실행을 항상 거부합니다. 실제 수집·DB·자료 공개는 별도 승인 전까지 시작하지 않습니다.

## 6. 최소 검증

`npm run test:academic`은 합성 검색·개설 집계, 미연결 및 금지 설정, 공개 데이터 경계와 날짜 차단을 검사합니다. 합성 공지 홀드아웃은 [#40](https://github.com/ot4562-glitch/Hanmo_develop/issues/40), 실제 검수 자료와 화면 연결은 [#53](https://github.com/ot4562-glitch/Hanmo_develop/issues/53), 개설 이력의 날짜 및 검수 자료 백테스트는 [#48](https://github.com/ot4562-glitch/Hanmo_develop/issues/48)에서 추적합니다. 이전 전면 UI 동결·Windows 브라우저 QA·연구 과제별 테스트 체계는 복원하지 않습니다.
