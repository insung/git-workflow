---
name: issue-create
description: '“이슈를 만들어줘”, “이슈 본문을 보완해줘”, “같은 내용의 이슈가 이미 있는지 확인해줘”, “Issue #12의 계획을 작성·보완해줘”, “독립 작업으로 나눠줘”처럼 Issue 작성·중복 확인·계획·작업 분해를 요청할 때 사용한다. 단순 Issue 목록 조회나 구현 자체에는 쓰지 않는다.'
---

# Issue 작성·계획·작업 분해

## 읽을 기준

[공통 실행 경계](../git-workflow/references/execution-boundaries.md)를 적용한다.
제목은 [change-conventions](../git-workflow/references/change-conventions.md), 기록은 [writing-conventions](../git-workflow/references/writing-conventions.md), 라벨은 [labels](../git-workflow/references/labels.md), 외부 기록은 [document-links](../git-workflow/references/document-links.md)를 읽는다.
목표 버전과 마일스톤은 [공통 마일스톤 절차](../git-workflow/references/milestones.md)를 적용한다. 저장소 기준과 목표가 결정됐으면 생성 시 연결하고, 미정이면 임의 지정하지 않는다. 저장소 기준이 마일스톤 없음을 허용하면 미정 사유를 묻거나 요구하지 않는다.

릴리즈 중 추가 작업은 `git-release` 스킬의 릴리즈 기록 기준(릴리즈 중 추가 작업)을 적용한다.

## Issue 확인·작성

1. [작업 단위·Issue 예외·완료 보고](../git-workflow/references/outcome-scope.md)를 먼저 적용한다. 변경 크기와 관계없이 기존 Issue의 의도·영향 범위·달성 조건(AC)을 현재 요청과 대조한다.
   열린 동일 해결 범위 Issue는 재사용한다.
   닫힌 Issue와 관련된 요청은 [닫힌 Issue 뒤의 변경](../git-workflow/references/outcome-scope.md#닫힌-issue-뒤의-변경)의 표로 재오픈 제안·닫힌 채 보완·새 Issue·Issue 없는 PR 중 하나를 고르고 근거를 보고한다.
   새 Issue에 이전 Issue/PR을 배경 링크로 연결하고 새 의도·범위·AC와 검증을 기록한다.
   작은 변경이라는 이유로 닫힌 Issue의 AC를 확장하지 않는다.
   결과 코멘트만으로 새 요구사항의 AC·검증을 대체하지 않는다.
   열린 관련 Issue가 없고 [경미한 정합성 보완 예외](../git-workflow/references/outcome-scope.md#경미한-정합성-보완의-issue-없는-pr)의 조건을 모두 충족하면 PR의 대체 기록으로 진행하며 새 Issue를 강제하지 않는다. 그 외에는 [Issue 상세·양식](references/issue.md)으로 의도·영향/제외 범위·검증 가능한 달성 조건을 작성한다.
   코드·문서에서 알 수 있는 것은 조사하고 인간 결정만 질문한다.
   제시 전 [본문 작성·편집 순서](references/issue.md#본문-작성편집-순서)로 목표·범위·AC·확인된 사실·링크를 구별하고 원문 의미를 대조한다.
2. [Issue 생성 승인](../git-workflow/references/execution-boundaries.md#issue-생성-승인)이 있고 접근 가능하면 본문 파일로 Issue를 만들고 URL/번호를 확인한다. 승인이 없으면 [Issue 필요 판정](../git-workflow/references/outcome-scope.md#issue-필요-판정-기록)과 초안을 보고하고 승인을 받는다.
   원격 Issue 를 만들거나 조회할 수 없을 때만 local-draft를 허용한다.
   경미한 정합성 보완 예외 외의 일반 원격 PR 전에는 실제 Issue가 필요하다. [순수 릴리즈 준비 예외](../git-workflow/references/issue-link.md#순수-릴리즈-준비-예외)는 별도 조건·대체 기록을 적용하며 이슈 생성을 강제하지 않는다.
3. 실제 URL/번호·본문·라벨과 assignee login, 실제 마일스톤 연결 또는 미지정 상태를 재확인한다. 미지정 사유는 마일스톤 없음 허용 기준이 없을 때만 적는다.
   assignee나 마일스톤 연결만 실패하면 이미 만든 Issue를 지우거나 다시 만들지 않고 승인 범위에서 그 연결만 재시도한다. 기존 assignee를 제거하지 않는다.
   Issue가 존재하더라도 의도·영향 범위·달성 조건이 부족하면 보완한다.
4. 요약·진행 상황·사용자 요청 원문·계획·참고 링크 절은 필수이며 정보가 없으면 미확인/미작성 상태를 표시한다. 「사용자 요청 원문」 절은 본문 맨 아래에 작성하고 인용을 `<details>`로 접는다. 최초 요청과 후속 주석·확장·승인은 사용자가 실제 말한 문구와 선택한 설명의 맥락을 함께 보존한다. 직전 AI 답변에 반응한 발화는 그 답변의 요약을 [`AI 답변 요약:` 줄](references/issue.md#사용자-요청과-사실)로 그 발화 인용 바로 앞에 작성한다. AI의 해석·제안·결정을 원문으로 만들지 않는다.
   Issue 작성만 요청된 경우 계획이나 구현을 자동 시작하지 않는다. 하위 Issue도 자동 생성하지 않는다.

## 계획 작성·보완

1. 실제 Issue의 요청 원문·목표·영향 범위·제약·AC를 읽고 원문과 현재 범위를 대조한다. 부족한 사실은 조사하고 사람이 결정해야 할 사항만 질문한다. 기존 Issue의 계획 요청은 새 Issue 생성 없이 현재 Issue를 보완한다.
2. [Issue 안의 계획](references/plan.md#issue-안의-계획)의 단계 표에 실행 순서·할 일·끝나는 조건·AC·운영 접근·수행 주체·상태를 쓰고, 중요한 이유·전달/배포/롤백을 필요한 만큼 쓴다. 「진행 상황」의 내용을 단계 표와 일치시킨다. 사실·제안·사용자 결정·미확인·보류를 구별한다.
3. 기본은 Issue 하나다. [분리 판단](references/plan.md#sub-issue-분리-판단)의 독립 완료·검증과 별도 추적 필요를 모두 확인할 때만 분리 단위·이유·부모 AC 대응을 제시한다. [Sub-issue 절차](references/sub-issues.md)에 따라 작업 분해·생성까지 승인된 범위만 생성·연결·재조회한다. 계획만 요청됐으면 구성 초안을 반환하고 구현하거나 자식을 자동 생성하지 않는다.
4. 구현 전 AC별 판정 기준을 준비한다. 별도 고정 입력이 필요할 때만 [검토 기준·입력](../git-workflow/references/review-criteria.md)을 적용한다. 보관 위치·접근 경계·고정 상태를 인계한다.
5. 초안을 원문 의미와 사실·제안·결정에 대조한다. 중요한 결정이 보류면 해당 단계만 상태를 `보류(<결정 ID>)`로 쓴다. 다음 두 조건을 모두 충족하면 Issue 본문을 갱신한다. (1) 사용자가 이 Issue 의 계획 작성·보완을 요청했거나 본문 갱신을 승인했다. (2) GitHub 쓰기 권한이 있다. 두 조건 가운데 하나라도 충족하지 않으면 대화에 초안을 반환한다. 댓글은 자동 게시하지 않는다.

기존 작업은 [재개 규칙](references/plan.md#기존-작업-재개), 원격 불가는 [로컬 파일럿](references/plan.md#로컬-파일럿-디렉토리-규칙)을 따른다.

## 출력

보고할 것:

- Issue URL 과 번호. 원격 Issue 가 없으면 local-draft 로 표시한다. local-draft 는 원격 Issue 를 만들거나 조회할 수 없을 때의 로컬 초안이며 원격 Issue 를 대신하지 않는다.
- 변경 의도, 영향 범위, 달성 조건
- 적용한 라벨과 실제 assignee login. 적용하지 못한 것은 그 사유
- 마일스톤을 연결했으면 이름, 번호, 연결 결과
- 마일스톤을 연결하지 않았으면 미지정, 실패, 미확인 중 하나와 그 사유. 미지정 사유는 저장소 기준에 마일스톤 없음 허용이 없을 때만 쓴다.
- 남은 결정

필수 입력(의도, 영향 범위, 달성 조건)이 하나라도 없으면 결과 상태는 issue-incomplete 다. issue-incomplete 는 Issue 에 필수 입력이 빠져 있다는 뜻이다.
Issue 가 있다는 것만으로 구현 준비가 끝났다고 보고하지 않는다.

계획 요청이면 아래도 보고한다.

- 계획한 Issue URL. 하위 Issue 로 나눴으면 부모 Issue URL 과 각 하위 Issue URL
- 본문에 쓴 계획
- 분리 또는 미분리 이유
- 실제 Issue 관계와 부모 AC 대응
- 검증 사례
- [숨긴 검증 기준](../git-workflow/references/review-criteria.md)을 쓴 경우 그 접근 경계와 고정 상태. 쓰지 않았으면 해당 없음
- 준비된 범위
- 남은 결정
- 승인 범위

계획이 준비되어도 구현이나 배포가 끝난 것은 아니다. 구현까지 요청되면 `git-workflow` 스킬의 [공통 구현 절차](../git-workflow/references/implementation.md)에 인계한다.
