# 협업자 에이전트 인계

저장소는 `ot4562-glitch/Hanmo_develop`입니다. 각 작업 전에 `git fetch origin main`과 관련 이슈·PR의 최신 상태를 확인합니다. [아키텍처](architecture.md)와 [학사 개발 범위](academic-development.md)를 적용합니다.

합의된 범위의 구현과 합성 검증은 담당자가 이어서 처리합니다. 되돌릴 수 있는 선택과 실제 승인이 필요한 작업의 구분은 [저장소 작업 지침](../AGENTS.md)에 있습니다.

## 현재 작업 순서

| 담당 | 바로 이어갈 작업 | 완료 근거 |
|---|---|---|
| 김채윤 | #154의 분야 필터·화면 분류·중복 철회·만료 회귀를 최신 SHA에서 재검토 | 현재 SHA의 독립 리뷰와 CI. [#154](https://github.com/ot4562-glitch/Hanmo_develop/pull/154) |
| 이의상 | #148을 최신 `main`과 맞추고 `test:academic`·`test:tools`를 모두 보존. 요청된 회귀를 보강하고 CI에서 `test:tools` 실행 확인 | 최신 SHA와 `test:tools` CI 로그. [#148](https://github.com/ot4562-glitch/Hanmo_develop/pull/148) |
| 이의상 | #150의 초기 로딩·달력·전략 계산·검색 결과를 최신 SHA에서 독립 검토 | 화면·계산·검색 결과 동등성, 측정 조건과 CI. [#150](https://github.com/ot4562-glitch/Hanmo_develop/pull/150) |
| 심민성 | #154 병합 후 합성 #42 관문 → 공개판 → 검색 → 화면을 검증 | #39·#57의 정상·누락·철회·오류 브라우저 결과와 #126의 복원 결과. |

내정보 저장·삭제 검증은 #149 병합 후 [#45](https://github.com/ot4562-glitch/Hanmo_develop/issues/45)를 완료했습니다. 합성 매니페스트 관문 [#152](https://github.com/ot4562-glitch/Hanmo_develop/pull/152)과 로컬 미리보기 복원 회귀 [#153](https://github.com/ot4562-glitch/Hanmo_develop/pull/153)은 병합됐습니다. 원격 원장, 운영 CDN·DB·색인 철회, 실제 학사자료 연결은 계속 추적합니다.

## 김채윤 · 데이터 검수와 발행 관문

> #42의 합성 공지 두 건, 매니페스트, 원장 예시부터 사용해 주세요. 담당 범위는 검수 매니페스트 생성과 발행 직전 원장 대조입니다. 먼저 합성 입력으로 구현하고, 원장 조회는 이후에 독립 원격 저장소를 붙일 수 있도록 입력으로 분리해 주세요. 제안된 `review-ledger` 보호 브랜치의 운영 설정은 심민성이 관리합니다. 구현 단계에서는 브랜치 보호·권한을 변경하거나 실제 자료를 연결할 필요가 없습니다.
>
> 정상 두 건이 통과하고, 원장 미확인, 과거 공개판과 과거 매니페스트 동시 복원, 정책판본 불일치, 자기 검수, 철회 원문을 새 ID로 재등록하는 경우가 거부되도록 합성 테스트를 추가해 주세요. 철회 이력은 남기고 재공개 판단은 별도 기록으로 설계합니다. 첫 관문에서는 철회 상태를 자동 해제하지 않습니다.
>
> Node 22에서 `npm run test:academic`과 `npm run build`를 실행하고, 매니페스트 예시·실패 사유·테스트 경로·PR의 최신 SHA를 #42에 기록해 주세요. 이의상님에게는 어댑터가 읽을 필드와 합성 입력만 전달합니다.

[합성 입력과 원장 예시 #42](https://github.com/ot4562-glitch/Hanmo_develop/issues/42#issuecomment-8119674205) · [필드 검수 #41](https://github.com/ot4562-glitch/Hanmo_develop/issues/41) · [내정보 PR #149](https://github.com/ot4562-glitch/Hanmo_develop/pull/149)

## 이의상 · 공개판 매핑과 합성 검색

> #44의 담당 범위는 #42의 매니페스트를 `js/academic/core/public-data/public-snapshot.mjs`의 입력으로 연결하는 작업입니다. #42 예시가 올라왔으므로 합성 매핑은 지금 진행할 수 있습니다. `scopePolicyVersion`을 `policyVersion`으로 매핑하고, 검수 관문을 통과한 원장의 철회 ID를 `withdrawn[]`에 전달해 주세요. 권리·검수 원장과 발행 가능 판정의 소유 범위는 김채윤님의 #42입니다.
>
> 같은 예시의 두 행을 `metadataRowSha256()`과 대조합니다. 정상 검색에서는 검사를 통과한 공지만 반환하고, 누락·해시 불일치·철회·현행 정책판본 불일치에서 결과가 생기지 않는지 검증해 주세요. 과거 자료의 거부는 최신 원장을 받는 #42 관문에서 통합 검증합니다. 학생 화면 연결은 합성 매핑을 검토한 뒤 별도로 진행합니다.
>
> Node 22에서 `npm run test:academic`과 `npm run build`를 실행하고, 매핑 필드·테스트 결과·최신 SHA를 #44에 기록해 주세요. 별도의 #148은 기존 변경 요청대로 대기열 중단·과목별 보장 판정·고정 시드 회귀를 보강하고 `npm run test:tools`가 CI에서 실제 실행된 로그를 남겨 주세요.

[공개판 연결 #44](https://github.com/ot4562-glitch/Hanmo_develop/issues/44) · [검수 입력 #42](https://github.com/ot4562-glitch/Hanmo_develop/issues/42#issuecomment-8119674205) · [도구 회귀 PR #148](https://github.com/ot4562-glitch/Hanmo_develop/pull/148)

## 심민성 · 웹 통합과 배포 인수

> #42 관문과 #44 매핑이 준비되면 #39·#57에서 공지 화면의 정상·빈 결과·철회·오류·미연결 상태를 Windows Chrome·Edge로 검증합니다. 배포 검증은 #126에 기록하고, 로컬 미리보기 CI 결과와 실제 CDN·운영 DB·검색 색인 철회 증거를 각각 기록합니다.
>
> 문서만 변경할 때는 `main`에 직접 커밋합니다. 코드 PR은 기존 승인 절차를 적용하고, 본인 PR은 최신 커밋의 협업자 승인 전까지 병합을 보류합니다. #150 최적화는 독립 검토를 기다립니다. #125의 원개발자 인계는 선행 인수가 끝난 뒤 진행합니다.

[학생 화면 #39](https://github.com/ot4562-glitch/Hanmo_develop/issues/39) · [웹 통합 #57](https://github.com/ot4562-glitch/Hanmo_develop/issues/57) · [철회·복구 #126](https://github.com/ot4562-glitch/Hanmo_develop/issues/126) · [최적화 PR #150](https://github.com/ot4562-glitch/Hanmo_develop/pull/150)

## 공통 완료 보고

- `mode: disabled` 상태에서 합성 입력만 사용합니다. 실제 학교 URL 자동 수집, 운영 Supabase 연결, 실제 공지 원문·첨부·개인정보의 공개 저장소 반입은 보류합니다.
- 담당 이슈에 변경 파일, 최신 PR SHA, 실행 명령과 결과, 여전히 차단된 작업을 남깁니다. #151은 비교 기준을 먼저 결정해야 하는 설계 이슈입니다. [반응속도 비교 #151](https://github.com/ot4562-glitch/Hanmo_develop/issues/151)
